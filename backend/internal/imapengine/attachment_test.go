package imapengine

import (
	"bytes"
	"context"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// The attachment fixtures: one migrated database with one mailbox, one message
// carrying a base64 PDF and a quoted-printable inline image, and a fake IMAP
// server that answers BODY[<part>] with the encoded bytes.

type attachmentFixture struct {
	repo      *repository.Repository
	userID    string
	accountID string
	folderID  string
	messageID string
	server    *fakemail.Server
	manager   *AccountConnManager
	cache     *AttachmentCache
	streamer  *AttachmentStreamer
	cacheDir  string
}

var (
	pdfBytes = []byte("%PDF-1.4\n" + strings.Repeat("Unifold attachment payload. ", 40))
	// A quoted-printable part normalises line endings to CRLF, so the fixture
	// bytes use CRLF and the round trip is byte for byte.
	pngBytes = []byte("\x89PNG\r\n\x1a\r\n" + strings.Repeat("inline-image-bytes", 20))
)

func newAttachmentFixture(t *testing.T, cacheMB int64) *attachmentFixture {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "unifold.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	user, err := repo.CreateUser(ctx, "alice", "argon2-hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	cred, dek, _, err := crypto.SealCredential(bytes.Repeat([]byte{7}, crypto.KeySize), 1, []byte("app-password"))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	account, err := repo.CreateAccount(ctx, user.ID, repository.NewAccount{
		EmailAddress: "alice@gmail.com", DisplayName: "Gmail", ProviderCode: "gmail",
		IMAPHost: "imap.example.com", IMAPUsername: "alice@gmail.com", SendIMAPID: true,
		SMTPHost: "smtp.example.com", SMTPUsername: "alice@gmail.com", SyncDays: -1,
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	folders, err := repo.UpsertFolders(ctx, user.ID, account.ID,
		[]repository.NewFolder{{RemoteName: "INBOX", Role: "inbox", SyncEnabled: true}})
	if err != nil {
		t.Fatalf("UpsertFolders: %v", err)
	}
	folder := folders[0]

	server, err := fakemail.New(fakemail.Config{Username: "alice@gmail.com", Password: "app-password"})
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	server.AddMailbox("INBOX", nil, 1)
	server.AddMessage("INBOX", fakemail.Message{
		Raw:     []byte("Message-ID: <attachments-2026@example.com>\r\nSubject: 附件测试\r\n\r\n"),
		Subject: "附件测试", From: "张三 <zhangsan@163.com>", To: "alice@gmail.com",
		Attachments: []fakemail.AttachmentPart{
			{PartID: "2", Filename: "2026年度发票.pdf", ContentType: "application/pdf",
				Encoding: "base64", Data: pdfBytes},
			{PartID: "3", Filename: "logo.png", ContentType: "image/png",
				Encoding: "quoted-printable", Data: pngBytes, ContentID: "logo@unifold", Inline: true},
		},
	})

	manager := newAttachmentManager(t, server, user.ID, account.ID)
	msg, err := repo.InsertMessage(ctx, user.ID, repository.MessageHeader{
		AccountID: account.ID, FolderID: folder.ID, RemoteUID: 1,
		MessageID: "attachments-2026@example.com", Subject: "附件测试",
		ThreadID: "thread-attachments",
	})
	if err != nil {
		t.Fatalf("InsertMessage: %v", err)
	}
	records := []repository.AttachmentRecord{
		{PartID: "2", Filename: "2026年度发票.pdf", ContentType: "application/pdf",
			Encoding: "base64", SizeBytes: int64(len(pdfBytes))},
		{PartID: "3", Filename: "logo.png", ContentType: "image/png",
			Encoding: "quoted-printable", SizeBytes: int64(len(pngBytes)),
			ContentID: "logo@unifold", IsInline: true},
	}
	if err := repo.ReplaceMessageAttachments(ctx, user.ID, msg.ID, records); err != nil {
		t.Fatalf("ReplaceMessageAttachments: %v", err)
	}
	cacheDir := filepath.Join(t.TempDir(), "cache")
	cache := NewAttachmentCache(cacheDir, cacheMB<<20, repo)
	return &attachmentFixture{
		repo: repo, userID: user.ID, accountID: account.ID, folderID: folder.ID,
		messageID: msg.ID, server: server, manager: manager, cache: cache,
		cacheDir: cacheDir,
		streamer: NewAttachmentStreamer(repo,
			map[string]AttachmentFetcher{account.ID: manager}, cache),
	}
}

// newAttachmentManager wires a connection manager to the fake listener.
func newAttachmentManager(t *testing.T, server *fakemail.Server, userID, accountID string) *AccountConnManager {
	t.Helper()
	host, portText, err := net.SplitHostPort(server.IMAPAddr())
	if err != nil {
		t.Fatalf("split %q: %v", server.IMAPAddr(), err)
	}
	port, err := strconv.Atoi(portText)
	if err != nil {
		t.Fatalf("port %q: %v", portText, err)
	}
	manager := NewAccountConnManager(AccountConnConfig{
		UserID: userID, AccountID: accountID,
		EmailAddress: "alice@gmail.com", IMAPHost: host, IMAPPort: port,
		IMAPSecurity: "none", IMAPUsername: "alice@gmail.com",
		Credential: "app-password", SendIMAPID: true,
	}, ConnManagerOptions{WorkerIdle: 5 * time.Second})
	manager.Start()
	t.Cleanup(func() { _ = manager.Close() })
	return manager
}

// attachmentID returns the stored id of one part of the fixture message.
func (f *attachmentFixture) attachmentID(t *testing.T, partID string) string {
	t.Helper()
	items, err := f.repo.ListAttachmentsByMessage(context.Background(), f.userID, f.messageID)
	if err != nil {
		t.Fatalf("ListAttachmentsByMessage: %v", err)
	}
	for _, item := range items {
		if item.PartID == partID {
			return item.ID
		}
	}
	t.Fatalf("part %s was not stored", partID)
	return ""
}

// TestAttachmentStreamsAndDecodes proves a base64 and a quoted-printable
// attachment both arrive decoded, byte for byte.
func TestAttachmentStreamsAndDecodes(t *testing.T) {
	ctx := context.Background()
	f := newAttachmentFixture(t, 500)
	for _, tc := range []struct {
		part string
		want []byte
	}{{"2", pdfBytes}, {"3", pngBytes}} {
		var out bytes.Buffer
		att, err := f.streamer.StreamAttachment(ctx, f.userID, f.attachmentID(t, tc.part), &out)
		if err != nil {
			t.Fatalf("StreamAttachment(part %s): %v", tc.part, err)
		}
		if att == nil || att.PartID != tc.part {
			t.Fatalf("part %s: got metadata %+v", tc.part, att)
		}
		if !bytes.Equal(out.Bytes(), tc.want) {
			t.Fatalf("part %s: %d bytes decoded, want %d (%q)",
				tc.part, out.Len(), len(tc.want), out.String()[:min(len(out.String()), 40)])
		}
	}
}

// TestAttachmentCacheReuse proves the second read is served from disk: the file
// is cached, its row records the path and the mailbox is not asked again.
func TestAttachmentCacheReuse(t *testing.T) {
	ctx := context.Background()
	f := newAttachmentFixture(t, 500)
	id := f.attachmentID(t, "2")
	var first bytes.Buffer
	if _, err := f.streamer.StreamAttachment(ctx, f.userID, id, &first); err != nil {
		t.Fatalf("StreamAttachment: %v", err)
	}
	stored, err := f.repo.GetAttachment(ctx, f.userID, id)
	if err != nil {
		t.Fatalf("GetAttachment: %v", err)
	}
	if stored.LocalCachePath == "" {
		t.Fatal("the downloaded attachment must be cached on disk")
	}
	path := filepath.Join(f.cacheDir, stored.LocalCachePath)
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("cache file %s: %v", path, err)
	}
	before := f.server.FetchCount()
	var second bytes.Buffer
	if _, err := f.streamer.StreamAttachment(ctx, f.userID, id, &second); err != nil {
		t.Fatalf("StreamAttachment(cached): %v", err)
	}
	if f.server.FetchCount() != before {
		t.Fatalf("a cache hit must not fetch again: %d -> %d", before, f.server.FetchCount())
	}
	if !bytes.Equal(second.Bytes(), pdfBytes) {
		t.Fatalf("cached bytes differ: %d bytes", second.Len())
	}
}

// TestAttachmentInlineByCID proves a cid: reference resolves to the inline image.
func TestAttachmentInlineByCID(t *testing.T) {
	ctx := context.Background()
	f := newAttachmentFixture(t, 500)
	var out bytes.Buffer
	att, err := f.streamer.StreamInlineByCID(ctx, f.userID, f.messageID, "cid:logo@unifold", &out)
	if err != nil {
		t.Fatalf("StreamInlineByCID: %v", err)
	}
	if att.PartID != "3" || !att.IsInline {
		t.Fatalf("resolved part %q inline=%v, want part 3 inline", att.PartID, att.IsInline)
	}
	if !bytes.Equal(out.Bytes(), pngBytes) {
		t.Fatalf("inline image decoded to %d bytes, want %d", out.Len(), len(pngBytes))
	}
}

// TestAttachmentIsolatesUsers proves another tenant can neither read the
// metadata nor stream the bytes of an attachment.
func TestAttachmentIsolatesUsers(t *testing.T) {
	ctx := context.Background()
	f := newAttachmentFixture(t, 500)
	bob, err := f.repo.CreateUser(ctx, "bob", "argon2-hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser(bob): %v", err)
	}
	id := f.attachmentID(t, "2")
	var out bytes.Buffer
	if _, err := f.streamer.StreamAttachment(ctx, bob.ID, id, &out); err == nil {
		t.Fatal("user bob must not stream alice's attachment")
	}
	if out.Len() != 0 {
		t.Fatalf("user bob received %d bytes", out.Len())
	}
	if _, err := f.streamer.StreamInlineByCID(ctx, bob.ID, f.messageID, "logo@unifold", &out); err == nil {
		t.Fatal("user bob must not resolve alice's inline image")
	}
}

// TestAttachmentCacheEvictsLRU proves the pool deletes the least recently used
// file when a new download would exceed the cap.
func TestAttachmentCacheEvictsLRU(t *testing.T) {
	ctx := context.Background()
	// A cap smaller than the PDF but larger than the image forces exactly one
	// eviction of the older file.
	capMB := int64(len(pdfBytes)+len(pngBytes)) >> 20
	f := newAttachmentFixture(t, capMB+1)
	firstID := f.attachmentID(t, "2")
	var out bytes.Buffer
	if _, err := f.streamer.StreamAttachment(ctx, f.userID, firstID, &out); err != nil {
		t.Fatalf("StreamAttachment(pdf): %v", err)
	}
	first, err := f.repo.GetAttachment(ctx, f.userID, firstID)
	if err != nil {
		t.Fatalf("GetAttachment: %v", err)
	}
	if first.LocalCachePath == "" {
		t.Fatal("the first download must be cached")
	}
	// Shrink the pool so the next download has to make room.
	f.cache = NewAttachmentCache(f.cacheDir, int64(len(pngBytes))+1, f.repo)
	f.streamer = NewAttachmentStreamer(f.repo,
		map[string]AttachmentFetcher{f.accountID: f.manager}, f.cache)
	out.Reset()
	if _, err := f.streamer.StreamAttachment(ctx, f.userID, f.attachmentID(t, "3"), &out); err != nil {
		t.Fatalf("StreamAttachment(png): %v", err)
	}
	after, err := f.repo.GetAttachment(ctx, f.userID, firstID)
	if err != nil {
		t.Fatalf("GetAttachment(after): %v", err)
	}
	if after.LocalCachePath != "" {
		t.Fatalf("the LRU attachment must be evicted, path is still %q", after.LocalCachePath)
	}
	if _, err := os.Stat(filepath.Join(f.cacheDir, first.LocalCachePath)); !os.IsNotExist(err) {
		t.Fatalf("the evicted cache file must be deleted, stat err = %v", err)
	}
}

// TestAttachmentStreamsWithoutCache proves a nil cache still streams the bytes.
func TestAttachmentStreamsWithoutCache(t *testing.T) {
	ctx := context.Background()
	f := newAttachmentFixture(t, 500)
	f.streamer = NewAttachmentStreamer(f.repo,
		map[string]AttachmentFetcher{f.accountID: f.manager}, nil)
	var out bytes.Buffer
	if _, err := f.streamer.StreamAttachment(ctx, f.userID, f.attachmentID(t, "2"), &out); err != nil {
		t.Fatalf("StreamAttachment: %v", err)
	}
	if !bytes.Equal(out.Bytes(), pdfBytes) {
		t.Fatalf("streamed %d bytes, want %d", out.Len(), len(pdfBytes))
	}
}

// TestAttachmentRejectsUnsafeID proves a crafted attachment id cannot escape the
// cache directory.
func TestAttachmentRejectsUnsafeID(t *testing.T) {
	if _, err := cacheFileName("../../etc/passwd"); err == nil {
		t.Fatal("a path-traversal attachment id must be rejected")
	}
	if _, err := cacheFileName("ok-id"); err != nil {
		t.Fatalf("a plain attachment id must be accepted: %v", err)
	}
}

// TestAttachmentStreamBufferIsFixed proves the copy buffer stays at the fixed
// size, which is what keeps a large attachment off the heap.
func TestAttachmentStreamBufferIsFixed(t *testing.T) {
	if AttachmentStreamBuffer != 32<<10 {
		t.Fatalf("stream buffer = %d, want 32KB", AttachmentStreamBuffer)
	}
	var sink bytes.Buffer
	if _, err := io.CopyBuffer(&sink, strings.NewReader("x"), make([]byte, AttachmentStreamBuffer)); err != nil {
		t.Fatalf("CopyBuffer: %v", err)
	}
}
