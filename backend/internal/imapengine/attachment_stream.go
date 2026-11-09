package imapengine

import (
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"mime/quotedprintable"
	"os"
	"strings"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Streaming policy (docs/BLUEPRINT.md §5.1, AGENTS.md 铁律 2): an attachment is
// never held in memory. It is copied from the IMAP literal through a fixed
// buffer into the response and the cache file, so a 50MB attachment costs the
// same heap as a 50KB one.
const (
	// AttachmentStreamBuffer is the fixed copy buffer of every stream.
	AttachmentStreamBuffer = 32 << 10
)

// AttachmentRepository is the repository slice the streamer needs. Every
// user-scoped method takes the user id first, so a download can never reach
// another tenant's attachment (AGENTS.md 铁律 3).
type AttachmentRepository interface {
	GetAttachment(ctx context.Context, userID, attachmentID string) (*repository.AttachmentRecord, error)
	GetInlineAttachmentByCID(ctx context.Context, userID, messageID, contentID string) (*repository.AttachmentRecord, error)
	GetMessage(ctx context.Context, userID, messageID string) (*repository.MessageHeader, error)
	ListFoldersByAccount(ctx context.Context, userID, accountID string) ([]repository.Folder, error)
}

// AttachmentFetcher is the worker connection the streamer reads through. It is
// the AccountConnManager in production and a fake in the tests.
type AttachmentFetcher interface {
	WithWorker(ctx context.Context, fn func(client *imapclient.Client) error) error
}

// AttachmentStreamer streams attachment bytes on demand: a cached file is
// copied from disk, a missing one is fetched from the IMAP server through the
// account's worker connection, decoded as it arrives and cached on the way.
type AttachmentStreamer struct {
	repo     AttachmentRepository
	fetchers map[string]AttachmentFetcher
	cache    *AttachmentCache
}

// NewAttachmentStreamer wires the streamer to its repository, the connection
// manager of every account it may read from and the disk cache (nil disables
// caching).
func NewAttachmentStreamer(repo AttachmentRepository, fetchers map[string]AttachmentFetcher, cache *AttachmentCache) *AttachmentStreamer {
	return &AttachmentStreamer{repo: repo, fetchers: fetchers, cache: cache}
}

// StreamAttachment writes the decoded bytes of one attachment to w and returns
// its metadata. A cache hit is served from disk; a miss is streamed from the
// mailbox and stored in the cache for the next read.
func (s *AttachmentStreamer) StreamAttachment(ctx context.Context, userID, attachmentID string, w io.Writer) (*repository.AttachmentRecord, error) {
	if s == nil || s.repo == nil {
		return nil, fmt.Errorf("imapengine: attachment streamer is not configured")
	}
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(attachmentID) == "" {
		return nil, fmt.Errorf("imapengine: user id and attachment id are required")
	}
	if w == nil {
		return nil, fmt.Errorf("imapengine: attachment writer is required")
	}
	att, err := s.repo.GetAttachment(ctx, userID, attachmentID)
	if err != nil {
		return nil, err
	}
	if s.serveFromCache(ctx, userID, att, w) {
		return att, nil
	}
	msg, err := s.repo.GetMessage(ctx, userID, att.MessageID)
	if err != nil {
		return nil, err
	}
	if err := s.fetchAndCache(ctx, userID, att, msg, w); err != nil {
		return nil, err
	}
	return att, nil
}

// StreamInlineByCID streams the inline image an HTML body references through
// cid:, which is what the sandboxed reader resolves <img src="cid:..."> with.
func (s *AttachmentStreamer) StreamInlineByCID(ctx context.Context, userID, messageID, cid string, w io.Writer) (*repository.AttachmentRecord, error) {
	if s == nil || s.repo == nil {
		return nil, fmt.Errorf("imapengine: attachment streamer is not configured")
	}
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(messageID) == "" || strings.TrimSpace(cid) == "" {
		return nil, fmt.Errorf("imapengine: user id, message id and content id are required")
	}
	att, err := s.repo.GetInlineAttachmentByCID(ctx, userID, messageID, normalizeCID(cid))
	if err != nil {
		return nil, err
	}
	return s.StreamAttachment(ctx, userID, att.ID, w)
}

// normalizeCID strips the "cid:" scheme and the angle brackets a reader may
// carry over from an HTML src attribute, so both spellings resolve to the same
// Content-ID.
func normalizeCID(cid string) string {
	value := strings.TrimSpace(cid)
	if len(value) >= 4 && strings.EqualFold(value[:4], "cid:") {
		value = value[4:]
	}
	return strings.Trim(strings.TrimSpace(value), "<>")
}

// serveFromCache copies a cached file to w and reports whether it did. A cache
// error is not fatal: the caller falls back to the mailbox, so a broken cache
// directory degrades to a slow download instead of a failed one.
func (s *AttachmentStreamer) serveFromCache(ctx context.Context, userID string, att *repository.AttachmentRecord, w io.Writer) bool {
	if s.cache == nil || strings.TrimSpace(att.LocalCachePath) == "" {
		return false
	}
	file, ok, err := s.cache.Open(ctx, userID, att.ID)
	if err != nil || !ok {
		return false
	}
	defer func() { _ = file.Close() }()
	if _, err := io.CopyBuffer(w, file, make([]byte, AttachmentStreamBuffer)); err != nil {
		return false
	}
	return true
}

// fetchAndCache streams one attachment from its mailbox. The bytes are decoded
// on the fly and written to w and, when caching is enabled, to a staging file
// that is renamed into the cache only after the whole part arrived.
func (s *AttachmentStreamer) fetchAndCache(ctx context.Context, userID string, att *repository.AttachmentRecord, msg *repository.MessageHeader, w io.Writer) error {
	fetcher, ok := s.fetchers[msg.AccountID]
	if !ok || fetcher == nil {
		return fmt.Errorf("imapengine: no connection manager for account %s", msg.AccountID)
	}
	folders, err := s.repo.ListFoldersByAccount(ctx, userID, msg.AccountID)
	if err != nil {
		return err
	}
	folder, ok := folderByID(folders, msg.FolderID)
	if !ok {
		return fmt.Errorf("imapengine: folder %s: %w", msg.FolderID, repository.ErrNotFound)
	}
	temp, tempPath := s.stage(ctx, att)
	committed := false
	defer func() {
		if temp != nil {
			_ = temp.Close()
		}
		if !committed && tempPath != "" {
			_ = os.Remove(tempPath)
		}
	}()

	err = fetcher.WithWorker(ctx, func(client *imapclient.Client) error {
		if _, err := client.Select(folder.RemoteName, nil).Wait(); err != nil {
			return fmt.Errorf("imapengine: select %s: %w", folder.RemoteName, err)
		}
		return s.streamPart(client, msg.RemoteUID, att, w, temp)
	})
	if err != nil {
		return err
	}
	if temp != nil {
		if err := temp.Close(); err != nil {
			return fmt.Errorf("imapengine: close attachment cache file: %w", err)
		}
		temp = nil
	}
	if tempPath != "" {
		if _, err := s.cache.Commit(ctx, userID, att.ID, att.SizeBytes, tempPath); err != nil {
			return err
		}
		committed = true
	}
	return nil
}

// stage reserves cache room and opens the staging file of one download. A
// caching failure degrades to "no cache" rather than to a failed download: the
// bytes can still go to the client.
func (s *AttachmentStreamer) stage(ctx context.Context, att *repository.AttachmentRecord) (*os.File, string) {
	if s.cache == nil {
		return nil, ""
	}
	if err := s.cache.Reserve(ctx, att.SizeBytes); err != nil {
		return nil, ""
	}
	file, path, err := s.cache.TempFile(att.ID)
	if err != nil {
		return nil, ""
	}
	return file, path
}

// streamPart issues the BODY.PEEK fetch of one part and copies its literal out.
func (s *AttachmentStreamer) streamPart(client *imapclient.Client, remoteUID int64, att *repository.AttachmentRecord, w io.Writer, temp *os.File) error {
	part := partPath(att.PartID)
	if len(part) == 0 {
		return fmt.Errorf("imapengine: attachment %s has no usable part id %q", att.ID, att.PartID)
	}
	cmd := client.Fetch(imap.UIDSetNum(imap.UID(remoteUID)), &imap.FetchOptions{
		UID: true,
		BodySection: []*imap.FetchItemBodySection{{
			Part: part, Peek: true,
		}},
	})
	defer func() { _ = cmd.Close() }()

	for {
		data := cmd.Next()
		if data == nil {
			break
		}
		for {
			item := data.Next()
			if item == nil {
				break
			}
			section, ok := item.(imapclient.FetchItemDataBodySection)
			if !ok || section.Literal == nil {
				continue
			}
			return copyDecoded(section.Literal, att.Encoding, w, temp)
		}
	}
	return fmt.Errorf("imapengine: attachment %s is gone from message %d", att.ID, remoteUID)
}

// copyDecoded decodes one transfer encoding while copying, so neither the
// encoded nor the decoded form is ever buffered whole. The staging file receives
// the decoded bytes, which is what a later cache hit serves.
func copyDecoded(src io.Reader, encoding string, w io.Writer, temp *os.File) error {
	var decoded io.Reader = src
	switch strings.ToLower(strings.TrimSpace(encoding)) {
	case "base64":
		decoded = base64.NewDecoder(base64.StdEncoding, src)
	case "quoted-printable":
		decoded = quotedprintable.NewReader(src)
	}
	buf := make([]byte, AttachmentStreamBuffer)
	if temp == nil {
		if _, err := io.CopyBuffer(w, decoded, buf); err != nil {
			return fmt.Errorf("imapengine: stream attachment: %w", err)
		}
		return nil
	}
	// TeeReader writes every decoded chunk to the cache file as it is read, so
	// the client and the cache advance together and the heap stays flat.
	if _, err := io.CopyBuffer(w, io.TeeReader(decoded, temp), buf); err != nil {
		return fmt.Errorf("imapengine: stream attachment: %w", err)
	}
	return nil
}
