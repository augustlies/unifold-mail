package imapengine

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// trimFixture is a migrated database with one user, one account, one message and
// a cache directory whose cap the test controls. It reuses the attachment
// fixture so the schema and the repository wiring stay in one place.
type trimFixture struct {
	*attachmentFixture
	ctx context.Context
}

// newTrimFixture builds the fixture with a cache cap of capBytes.
func newTrimFixture(t *testing.T, capBytes int64) *trimFixture {
	t.Helper()
	base := newAttachmentFixture(t, 500)
	base.cache = NewAttachmentCache(base.cacheDir, capBytes, base.repo)
	return &trimFixture{attachmentFixture: base, ctx: context.Background()}
}

// seedCachedAttachments stores one attachment row per part of the fixture
// message, each with its own size and LRU stamp, and returns their ids in the
// given order. ReplaceMessageAttachments replaces the whole message, so all rows
// are written in one call.
func (f *trimFixture) seedCachedAttachments(t *testing.T, parts []trimPart) []string {
	t.Helper()
	records := make([]repository.AttachmentRecord, 0, len(parts))
	for _, part := range parts {
		records = append(records, repository.AttachmentRecord{
			PartID: part.partID, Filename: part.partID + ".bin",
			ContentType: "application/octet-stream", Encoding: "base64",
			SizeBytes: part.sizeBytes, LocalCachePath: part.partID + attachmentCacheFileExt,
			LastAccessedAt: part.accessedAt,
		})
	}
	if err := f.repo.ReplaceMessageAttachments(f.ctx, f.userID, f.messageID, records); err != nil {
		t.Fatalf("ReplaceMessageAttachments: %v", err)
	}
	items, err := f.repo.ListAttachmentsByMessage(f.ctx, f.userID, f.messageID)
	if err != nil {
		t.Fatalf("ListAttachmentsByMessage: %v", err)
	}
	byPart := make(map[string]string, len(items))
	for _, item := range items {
		byPart[item.PartID] = item.ID
	}
	ids := make([]string, 0, len(parts))
	for _, part := range parts {
		id, ok := byPart[part.partID]
		if !ok {
			t.Fatalf("part %s was not stored", part.partID)
		}
		ids = append(ids, id)
	}
	return ids
}

// trimPart is one seeded attachment: its part id, size and LRU stamp.
type trimPart struct {
	partID     string
	sizeBytes  int64
	accessedAt int64
}

// writeCacheFile puts a file of sizeBytes into the cache directory under the
// name the pool uses for attachmentID.
func (f *trimFixture) writeCacheFile(t *testing.T, attachmentID string, sizeBytes int) {
	t.Helper()
	if err := os.MkdirAll(f.cacheDir, 0o750); err != nil {
		t.Fatalf("MkdirAll: %v", err)
	}
	name, err := cacheFileName(attachmentID)
	if err != nil {
		t.Fatalf("cacheFileName(%s): %v", attachmentID, err)
	}
	if err := os.WriteFile(filepath.Join(f.cacheDir, name), make([]byte, sizeBytes), 0o600); err != nil {
		t.Fatalf("WriteFile(%s): %v", name, err)
	}
}

// cacheUsage sums the bytes currently on disk in the cache directory.
func (f *trimFixture) cacheUsage(t *testing.T) int64 {
	t.Helper()
	used, err := f.cache.usage()
	if err != nil {
		t.Fatalf("usage: %v", err)
	}
	return used
}

// cachedPath returns the recorded cache path of one attachment.
func (f *trimFixture) cachedPath(t *testing.T, attachmentID string) string {
	t.Helper()
	item, err := f.repo.GetAttachment(f.ctx, f.userID, attachmentID)
	if err != nil {
		t.Fatalf("GetAttachment(%s): %v", attachmentID, err)
	}
	return item.LocalCachePath
}

// TestAttachmentCacheTrimEvictsOldestOverCap proves Trim pushes an over-cap
// cache back under the cap, evicting least-recently-used first and clearing the
// bookkeeping of every evicted file.
func TestAttachmentCacheTrimEvictsOldestOverCap(t *testing.T) {
	const kb = 1024
	f := newTrimFixture(t, 3*kb)
	parts := make([]trimPart, 0, 5)
	for i := 0; i < 5; i++ {
		parts = append(parts, trimPart{partID: string(rune('a' + i)), sizeBytes: kb, accessedAt: int64(1000 + i)})
	}
	ids := f.seedCachedAttachments(t, parts)
	for _, id := range ids {
		f.writeCacheFile(t, id, kb)
	}
	if used := f.cacheUsage(t); used != 5*kb {
		t.Fatalf("seeded usage = %d, want %d", used, 5*kb)
	}
	if err := f.cache.Trim(f.ctx); err != nil {
		t.Fatalf("Trim: %v", err)
	}
	if used := f.cacheUsage(t); used > f.cache.MaxBytes() {
		t.Fatalf("usage after Trim = %d, want <= %d", used, f.cache.MaxBytes())
	}
	// Reserve(1) evicts until used+1 <= cap, so with 1KB files and a 3KB cap the
	// three oldest stamps (a, b, c) go and the two newest stay cached.
	for i, id := range ids {
		path := f.cachedPath(t, id)
		if i < 3 {
			if path != "" {
				t.Fatalf("attachment %d kept cache path %q, want evicted", i, path)
			}
			name, err := cacheFileName(id)
			if err != nil {
				t.Fatalf("cacheFileName: %v", err)
			}
			if _, err := os.Stat(filepath.Join(f.cacheDir, name)); !os.IsNotExist(err) {
				t.Fatalf("attachment %d file still on disk, stat err = %v", i, err)
			}
			continue
		}
		if path == "" {
			t.Fatalf("attachment %d was evicted, want kept", i)
		}
	}
}

// TestAttachmentCacheTrimKeepsUnderCap proves Trim is a no-op when the cache is
// already within its cap.
func TestAttachmentCacheTrimKeepsUnderCap(t *testing.T) {
	const kb = 1024
	f := newTrimFixture(t, 3*kb)
	id := f.seedCachedAttachments(t, []trimPart{{partID: "a", sizeBytes: kb, accessedAt: 1000}})[0]
	f.writeCacheFile(t, id, kb)
	if err := f.cache.Trim(f.ctx); err != nil {
		t.Fatalf("Trim: %v", err)
	}
	if used := f.cacheUsage(t); used != kb {
		t.Fatalf("usage after Trim = %d, want %d", used, kb)
	}
	if path := f.cachedPath(t, id); path == "" {
		t.Fatal("an under-cap cache must not evict anything")
	}
}

// TestAttachmentCacheTrimRemovesOrphanFiles proves Trim also sweeps .bin files
// that no attachment row points at.
func TestAttachmentCacheTrimRemovesOrphanFiles(t *testing.T) {
	const kb = 1024
	f := newTrimFixture(t, 3*kb)
	orphan := filepath.Join(f.cacheDir, "orphan-trim.bin")
	if err := os.MkdirAll(f.cacheDir, 0o750); err != nil {
		t.Fatalf("MkdirAll: %v", err)
	}
	if err := os.WriteFile(orphan, make([]byte, kb), 0o600); err != nil {
		t.Fatalf("WriteFile(orphan): %v", err)
	}
	if err := f.cache.Trim(f.ctx); err != nil {
		t.Fatalf("Trim: %v", err)
	}
	if _, err := os.Stat(orphan); !os.IsNotExist(err) {
		t.Fatalf("orphan .bin file must be removed, stat err = %v", err)
	}
}
