package imapengine

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Local attachment cache policy (docs/BLUEPRINT.md §5.1): attachment bytes are
// never stored in SQLite, so a downloaded file is kept on disk under a size cap
// and evicted least-recently-used first. The target machine has 1GB of RAM and a
// small disk, hence the modest default.
const (
	// AttachmentCacheDir is the default cache directory, relative to the
	// process working directory.
	AttachmentCacheDir = "./data/cache/attachments"
	// AttachmentCacheDefaultMB is the default cache cap in megabytes.
	AttachmentCacheDefaultMB = 500
	// AttachmentCacheEnv overrides the cap in megabytes.
	AttachmentCacheEnv = "UNIFOLD_ATTACHMENT_CACHE_MB"
	// attachmentCacheFileExt is appended to the attachment id to name the file.
	attachmentCacheFileExt = ".bin"
	// attachmentTempExt marks a download still in flight.
	attachmentTempExt = ".part"
)

// CacheStore is the repository slice the cache pool needs to keep its bookkeeping
// in step with the disk. Every user-scoped method takes the user id first; the
// two system-level methods (the LRU listing and the eviction clear) address rows
// by primary key, which is what a shared disk cache requires (AGENTS.md 铁律 3).
type CacheStore interface {
	UpdateAttachmentCache(ctx context.Context, userID, attachmentID, localCachePath string, accessedAt int64) error
	TouchAttachmentAccess(ctx context.Context, userID, attachmentID string, accessedAt int64) error
	ListCachedAttachmentsByLRU(ctx context.Context) ([]repository.CachedAttachmentEntry, error)
	ClearAttachmentCachePath(ctx context.Context, attachmentID string) error
}

// AttachmentCache is the on-disk LRU pool of downloaded attachments. Its root
// directory and cap are fixed at construction; the pool is safe for concurrent
// use, and the mutex serialises eviction so two downloads cannot both believe
// there is room.
type AttachmentCache struct {
	root     string
	maxBytes int64
	store    CacheStore
	now      func() time.Time
	mu       sync.Mutex
}

// NewAttachmentCache builds a pool rooted at dir with a cap of maxBytes. A
// non-positive cap selects the default, so a misconfigured deployment still
// caches instead of failing every download.
func NewAttachmentCache(dir string, maxBytes int64, store CacheStore) *AttachmentCache {
	if strings.TrimSpace(dir) == "" {
		dir = AttachmentCacheDir
	}
	if maxBytes <= 0 {
		maxBytes = AttachmentCacheDefaultMB << 20
	}
	return &AttachmentCache{
		root:     filepath.Clean(dir),
		maxBytes: maxBytes,
		store:    store,
		now:      time.Now,
	}
}

// NewDefaultAttachmentCache builds the pool from the environment: the directory
// is the default one and UNIFOLD_ATTACHMENT_CACHE_MB, when set to a positive
// integer, overrides the cap.
func NewDefaultAttachmentCache(store CacheStore) *AttachmentCache {
	return NewAttachmentCache(AttachmentCacheDir, cacheBytesFromEnv(), store)
}

// cacheBytesFromEnv reads the cap override, ignoring an unparsable value.
func cacheBytesFromEnv() int64 {
	raw := strings.TrimSpace(os.Getenv(AttachmentCacheEnv))
	if raw == "" {
		return AttachmentCacheDefaultMB << 20
	}
	mb, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || mb <= 0 {
		return AttachmentCacheDefaultMB << 20
	}
	return mb << 20
}

// Root returns the cache directory.
func (c *AttachmentCache) Root() string { return c.root }

// MaxBytes returns the cache cap.
func (c *AttachmentCache) MaxBytes() int64 { return c.maxBytes }

// Open returns the cached file of one attachment. ok is false when the file is
// not cached or has disappeared from disk; a hit refreshes the LRU stamp so the
// eviction order follows real use.
func (c *AttachmentCache) Open(ctx context.Context, userID, attachmentID string) (*os.File, bool, error) {
	path, err := c.pathOf(attachmentID)
	if err != nil {
		return nil, false, err
	}
	file, err := os.Open(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, false, nil
		}
		return nil, false, fmt.Errorf("imapengine: open cached attachment: %w", err)
	}
	if c.store != nil {
		// A failed stamp update must not fail the read: the bytes are there.
		_ = c.store.TouchAttachmentAccess(ctx, userID, attachmentID, c.now().UnixMilli())
	}
	return file, true, nil
}

// Reserve makes room for one attachment of sizeBytes by deleting cached files
// least-recently-used first. It reports an error only when the bookkeeping
// itself fails; a file that cannot be removed is skipped so one bad path does
// not block every download.
func (c *AttachmentCache) Reserve(ctx context.Context, sizeBytes int64) error {
	if sizeBytes <= 0 || c.store == nil {
		return nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	used, err := c.usage()
	if err != nil {
		return err
	}
	if used+sizeBytes <= c.maxBytes {
		return nil
	}
	entries, err := c.store.ListCachedAttachmentsByLRU(ctx)
	if err != nil {
		return err
	}
	known := make(map[string]struct{}, len(entries))
	for _, entry := range entries {
		if name, err := cacheFileName(entry.ID); err == nil {
			known[name] = struct{}{}
		}
	}
	if dirEntries, err := os.ReadDir(c.root); err == nil {
		for _, de := range dirEntries {
			if de.IsDir() || !strings.HasSuffix(de.Name(), attachmentCacheFileExt) {
				continue
			}
			if _, ok := known[de.Name()]; ok {
				continue
			}
			path := filepath.Join(c.root, de.Name())
			if info, err := de.Info(); err == nil {
				if os.Remove(path) == nil {
					used -= info.Size()
				}
			}
		}
	}
	for _, entry := range entries {
		if used+sizeBytes <= c.maxBytes {
			return nil
		}
		path, err := c.pathOf(entry.ID)
		if err != nil {
			continue
		}
		info, statErr := os.Stat(path)
		if statErr == nil {
			if err := os.Remove(path); err != nil {
				continue
			}
			used -= info.Size()
		}
		if err := c.store.ClearAttachmentCachePath(ctx, entry.ID); err != nil {
			return err
		}
	}
	return nil
}

// TempFile creates the staging file of one download. The caller writes into it,
// closes it and hands the path to Commit, which renames it into place, so a
// reader never sees a half-written attachment.
func (c *AttachmentCache) TempFile(attachmentID string) (*os.File, string, error) {
	if err := os.MkdirAll(c.root, 0o750); err != nil {
		return nil, "", fmt.Errorf("imapengine: create attachment cache dir: %w", err)
	}
	name, err := cacheFileName(attachmentID)
	if err != nil {
		return nil, "", err
	}
	file, err := os.CreateTemp(c.root, name+".*"+attachmentTempExt)
	if err != nil {
		return nil, "", fmt.Errorf("imapengine: create attachment temp file: %w", err)
	}
	return file, file.Name(), nil
}

// Commit moves a finished staging file into the cache and records its relative
// path and size in the database. The relative path is what the repository
// stores, so the cache directory can be relocated without rewriting rows.
func (c *AttachmentCache) Commit(ctx context.Context, userID, attachmentID string, sizeBytes int64, tempPath string) (string, error) {
	name, err := cacheFileName(attachmentID)
	if err != nil {
		return "", err
	}
	final := filepath.Join(c.root, name)
	if err := os.Rename(tempPath, final); err != nil {
		return "", fmt.Errorf("imapengine: store cached attachment: %w", err)
	}
	if c.store != nil {
		if err := c.store.UpdateAttachmentCache(ctx, userID, attachmentID, name, c.now().UnixMilli()); err != nil {
			// The bytes are cached; a bookkeeping failure only costs an
			// eviction candidate, so the download still succeeds.
			return name, nil
		}
	}
	return name, nil
}

// usage sums the size of every regular file in the cache directory.
func (c *AttachmentCache) usage() (int64, error) {
	var total int64
	err := filepath.WalkDir(c.root, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			if os.IsNotExist(err) {
				return nil
			}
			return err
		}
		if entry.IsDir() {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return nil
		}
		total += info.Size()
		return nil
	})
	if err != nil {
		return 0, fmt.Errorf("imapengine: measure attachment cache: %w", err)
	}
	return total, nil
}

// pathOf returns the absolute path of one attachment's cache file.
func (c *AttachmentCache) pathOf(attachmentID string) (string, error) {
	name, err := cacheFileName(attachmentID)
	if err != nil {
		return "", err
	}
	return filepath.Join(c.root, name), nil
}

// cacheFileName turns an attachment id into a safe file name: only the base name
// is kept and path separators are rejected, so a crafted id can never escape the
// cache directory.
func cacheFileName(attachmentID string) (string, error) {
	id := strings.TrimSpace(attachmentID)
	if id == "" {
		return "", fmt.Errorf("imapengine: attachment id is required")
	}
	if id != filepath.Base(id) || strings.ContainsAny(id, `/\`) || id == "." || id == ".." {
		return "", fmt.Errorf("imapengine: unsafe attachment id %q", attachmentID)
	}
	return id + attachmentCacheFileExt, nil
}
