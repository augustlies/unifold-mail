package imapengine

import (
	"bytes"
	"context"
	"database/sql"
	"net"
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

// syncFixture is one migrated database plus a fake Gmail mailbox.
type syncFixture struct {
	repo      *repository.Repository
	sqlDB     *sql.DB
	userID    string
	accountID string
	server    *fakemail.Server
	manager   *AccountConnManager
	worker    *SyncWorker
}

// gbkInvoiceSubject is the GBK encoded-word of 增值税电子普通发票通知.
const gbkInvoiceSubject = "=?GBK?B?1PbWtcuwtefX08bVzai3osaxzajWqg==?="

func newSyncFixture(t *testing.T) *syncFixture {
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
		IMAPHost: "imap.gmail.com", IMAPUsername: "alice@gmail.com", SendIMAPID: true,
		SMTPHost: "smtp.gmail.com", SMTPUsername: "alice@gmail.com", SyncDays: -1,
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}

	server, err := fakemail.New(fakemail.Config{Username: "alice@gmail.com", Password: "app-password"})
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	seedGmailMailbox(server)

	manager := NewAccountConnManager(syncConnConfig(t, server), ConnManagerOptions{
		WorkerIdle: 2 * time.Second,
	})
	manager.Start()
	t.Cleanup(func() { _ = manager.Close() })

	return &syncFixture{repo: repo, sqlDB: database.SQLDB(), userID: user.ID,
		accountID: account.ID, server: server, manager: manager,
		worker: NewSyncWorker(repo, manager, account)}
}

// syncConnConfig points an AccountConnConfig at the fake IMAP listener.
func syncConnConfig(t *testing.T, server *fakemail.Server) AccountConnConfig {
	t.Helper()
	host, portText, err := net.SplitHostPort(server.IMAPAddr())
	if err != nil {
		t.Fatalf("split %q: %v", server.IMAPAddr(), err)
	}
	port, err := strconv.Atoi(portText)
	if err != nil {
		t.Fatalf("port %q: %v", portText, err)
	}
	return AccountConnConfig{
		UserID: "user-1", AccountID: "account-1",
		EmailAddress: "alice@gmail.com", IMAPHost: host, IMAPPort: port,
		IMAPSecurity: "none", IMAPUsername: "alice@gmail.com",
		Credential: "app-password", SendIMAPID: true,
	}
}

// seedGmailMailbox reproduces a Gmail label layout: one invoice in INBOX,
// mirrored in [Gmail]/All Mail and [Gmail]/Important.
func seedGmailMailbox(server *fakemail.Server) {
	server.AddMailbox("INBOX", nil, 1)
	server.AddMailbox("[Gmail]/All Mail", []string{`\All`}, 1)
	server.AddMailbox("[Gmail]/Important", []string{`\Important`}, 1)
	server.AddMailbox("[Gmail]/Sent Mail", []string{`\Sent`}, 1)
	invoice := fakemail.Message{
		Flags:   []string{`\Seen`},
		Raw:     []byte("Message-ID: <invoice-2026@example.com>\r\nSubject: " + gbkInvoiceSubject + "\r\nContent-Type: multipart/mixed\r\n\r\n"),
		Subject: "增值税电子普通发票通知",
		From:    "张三 <zhangsan@163.com>",
		To:      "alice@gmail.com",
	}
	server.AddMessage("INBOX", invoice)
	server.AddMessage("[Gmail]/All Mail", invoice)
	server.AddMessage("[Gmail]/Important", invoice)
}

// TestSyncInitialHeaderBodySplit proves the first sync stores envelopes only:
// duplicate labels are skipped and the preview and attachment metadata land.
func TestSyncInitialHeaderBodySplit(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}

	folders, err := f.repo.ListFoldersByAccount(ctx, f.userID, f.accountID)
	if err != nil {
		t.Fatalf("ListFoldersByAccount: %v", err)
	}
	byName := make(map[string]repository.Folder, len(folders))
	for _, folder := range folders {
		byName[folder.RemoteName] = folder
	}
	for _, name := range []string{"[Gmail]/All Mail", "[Gmail]/Important"} {
		folder, ok := byName[name]
		if !ok {
			t.Fatalf("folder %s was not discovered: %+v", name, folders)
		}
		if folder.SyncEnabled {
			t.Fatalf("Gmail duplicate label %s must stay sync_enabled = 0", name)
		}
		if folder.TotalCount != 0 {
			t.Fatalf("Gmail duplicate label %s must not be synced, got %d messages", name, folder.TotalCount)
		}
	}
	inbox, ok := byName["INBOX"]
	if !ok || !inbox.SyncEnabled {
		t.Fatalf("INBOX must be discovered and enabled: %+v", folders)
	}
	if inbox.UIDValidity != 1 || inbox.UIDNext != 2 || inbox.TotalCount != 1 || inbox.UnreadCount != 0 {
		t.Fatalf("INBOX state = %+v, want validity=1 next=2 total=1 unread=0", inbox)
	}

	messages, err := f.repo.ListRecentUnfetchedMessages(ctx, f.userID, f.accountID, 0, 0)
	if err != nil {
		t.Fatalf("ListRecentUnfetchedMessages: %v", err)
	}
	if len(messages) != 1 {
		t.Fatalf("got %d stored messages, want 1 (All Mail / Important must be skipped): %+v", len(messages), messages)
	}
	msg := messages[0]
	if msg.BodyFetched {
		t.Fatal("the initial sync must leave body_fetched = 0")
	}
	if msg.Subject != "增值税电子普通发票通知" {
		t.Fatalf("subject = %q, want the decoded Chinese subject", msg.Subject)
	}
	if msg.FromName != "张三" || msg.FromAddress != "zhangsan@163.com" {
		t.Fatalf("from = %q <%q>", msg.FromName, msg.FromAddress)
	}
	if !msg.IsRead || msg.IsStarred || msg.IsAnswered {
		t.Fatalf("flags = read %v starred %v answered %v, want read only", msg.IsRead, msg.IsStarred, msg.IsAnswered)
	}
	if msg.MessageID != "invoice-2026@example.com" {
		t.Fatalf("message id = %q, want the header fallback", msg.MessageID)
	}
	if msg.ThreadID == "" {
		t.Fatal("thread id must be resolved before the insert")
	}
	if !strings.Contains(msg.Snippet, "增值税电子普通发票通知") {
		t.Fatalf("snippet = %q, want the decoded Chinese preview", msg.Snippet)
	}
	if runes := []rune(msg.Snippet); len(runes) > snippetRunes {
		t.Fatalf("snippet has %d runes, want at most %d", len(runes), snippetRunes)
	}

	attachments, err := f.repo.ListAttachmentsByMessage(ctx, f.userID, msg.ID)
	if err != nil {
		t.Fatalf("ListAttachmentsByMessage: %v", err)
	}
	if len(attachments) != 1 {
		t.Fatalf("got %d attachments, want 1: %+v", len(attachments), attachments)
	}
	att := attachments[0]
	if att.Filename != "2024年度劳务合同.pdf" || att.ContentType != "application/pdf" ||
		att.PartID != "2" || att.SizeBytes != 51200 || att.IsInline {
		t.Fatalf("unexpected attachment metadata: %+v", att)
	}
	if !msg.HasAttachments || !strings.Contains(msg.AttachmentNames, "2024年度劳务合同.pdf") {
		t.Fatalf("message attachment summary = %v %q", msg.HasAttachments, msg.AttachmentNames)
	}
	if _, _, found, err := f.repo.GetMessageBody(ctx, f.userID, msg.ID); err != nil || found {
		t.Fatalf("GetMessageBody before backfill = found %v, err %v", found, err)
	}
}

// TestSyncInitialBackfillFetchesRecentBodies proves the backfill flips
// body_fetched to 1 and stores the body compressed in message_bodies.
func TestSyncInitialBackfillFetchesRecentBodies(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	f.worker.Now = func() time.Time { return time.Date(2026, 11, 9, 10, 0, 0, 0, time.UTC) }
	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}
	bf := &BodyBackfiller{
		Repo:       f.repo,
		FetcherFor: func(context.Context, string, string) (BodyFetcher, error) { return f.manager, nil },
		MaxCacheMB: 10,
	}
	if _, _, err := bf.BackfillAccountOnce(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("BackfillAccountOnce: %v", err)
	}

	messages, err := f.repo.ListRecentUnfetchedMessages(ctx, f.userID, f.accountID, 0, 0)
	if err != nil {
		t.Fatalf("ListRecentUnfetchedMessages: %v", err)
	}
	if len(messages) != 0 {
		t.Fatalf("backfill left %d messages unfetched: %+v", len(messages), messages)
	}
	stored, err := f.repo.GetMessage(ctx, f.userID, firstMessageID(t, f))
	if err != nil {
		t.Fatalf("GetMessage: %v", err)
	}
	if !stored.BodyFetched {
		t.Fatal("body_fetched must be 1 after the backfill")
	}
	plain, _, found, err := f.repo.GetMessageBody(ctx, f.userID, stored.ID)
	if err != nil || !found {
		t.Fatalf("GetMessageBody = found %v, err %v", found, err)
	}
	if !strings.Contains(plain, "增值税电子普通发票通知") {
		t.Fatalf("stored body = %q, want the decoded Chinese text", plain)
	}
	var compression string
	var blob []byte
	if err := f.sqlDB.QueryRowContext(ctx,
		`SELECT compression, body_plain_zstd FROM message_bodies
		 WHERE user_id = ? AND message_id = ?`, f.userID, stored.ID).
		Scan(&compression, &blob); err != nil {
		t.Fatalf("read message_bodies: %v", err)
	}
	if compression != "zstd" || !bytes.HasPrefix(blob, []byte{0x28, 0xb5, 0x2f, 0xfd}) {
		t.Fatalf("body must be stored as a zstd frame, got %q %x", compression, blob[:4])
	}
}

// TestSyncInitialSkipsOldMail proves a message older than sync_days is skipped.
func TestSyncInitialSkipsOldMail(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	f.server.AddMessage("INBOX", fakemail.Message{
		Raw: []byte("Subject: old\r\n\r\n"), Subject: "old",
		From: "bob@example.com", To: "alice@gmail.com",
		Date: "01-Jan-2020 09:00:00 +0800",
	})
	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}
	messages, err := f.repo.ListRecentUnfetchedMessages(ctx, f.userID, f.accountID, 0, 0)
	if err != nil {
		t.Fatalf("ListRecentUnfetchedMessages: %v", err)
	}
	if len(messages) != 1 || messages[0].Subject != "增值税电子普通发票通知" {
		t.Fatalf("the 30-day window must skip the 2020 message, got %+v", messages)
	}
}

// TestSyncInitialRejectsForeignAccount proves a worker cannot sync a foreign mailbox.
func TestSyncInitialRejectsForeignAccount(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	if err := f.worker.SyncAccount(ctx, f.userID, "other-account"); err == nil {
		t.Fatal("syncing another account must fail")
	}
	if err := f.worker.SyncAccount(ctx, "other-user", f.accountID); err == nil {
		t.Fatal("syncing another user must fail")
	}
	if err := f.worker.SyncInitialFolder(ctx, f.userID, nil); err == nil {
		t.Fatal("a nil folder must be rejected")
	}
}

// TestSyncGmailXGMHeadersAndTimes proves X-GM-MSGID / X-GM-THRID are stored and
// merge same-thread Gmail mail, and that received_at keeps the INTERNALDATE
// while sent_at keeps the Envelope.Date.
func TestSyncGmailXGMHeadersAndTimes(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	f.server.AddMessage("INBOX", fakemail.Message{Subject: "gm-a",
		From: "a@example.com", To: "alice@gmail.com",
		Raw:      []byte("Message-ID: <gm-a@example.com>\r\nDate: Sat, 07 Nov 2026 18:00:00 +0000\r\nSubject: gm-a\r\n\r\n"),
		XGMMsgID: "1001", XGMThrid: "777",
		Date: "08-Nov-2026 10:00:00 +0800"})
	f.server.AddMessage("INBOX", fakemail.Message{Flags: []string{`\Seen`},
		Subject: "gm-b", From: "b@example.com", To: "alice@gmail.com",
		Raw:      []byte("Message-ID: <gm-b@example.com>\r\nSubject: gm-b\r\n\r\n"),
		XGMMsgID: "1002", XGMThrid: "777"})
	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}
	messages, err := f.repo.ListRecentUnfetchedMessages(ctx, f.userID, f.accountID, 0, 0)
	if err != nil {
		t.Fatalf("ListRecentUnfetchedMessages: %v", err)
	}
	stored := map[string]repository.MessageHeader{}
	for _, msg := range messages {
		if msg.MessageID == "gm-a@example.com" || msg.MessageID == "gm-b@example.com" {
			stored[msg.MessageID] = msg
		}
	}
	if len(stored) != 2 {
		t.Fatalf("got %d gm messages, want 2: %+v", len(stored), stored)
	}
	a, b := stored["gm-a@example.com"], stored["gm-b@example.com"]
	if a.XGMMsgID != "1001" || a.XGMThrid != "777" || b.XGMMsgID != "1002" || b.XGMThrid != "777" {
		t.Fatalf("x-gm fields = a(%q,%q) b(%q,%q)", a.XGMMsgID, a.XGMThrid, b.XGMMsgID, b.XGMThrid)
	}
	if a.ThreadID == "" || a.ThreadID != b.ThreadID {
		t.Fatalf("same X-GM-THRID must merge threads: %q vs %q", a.ThreadID, b.ThreadID)
	}
	wantRecv := time.Date(2026, 11, 8, 2, 0, 0, 0, time.UTC).UnixMilli()
	wantSent := time.Date(2026, 11, 7, 18, 0, 0, 0, time.UTC).UnixMilli()
	if a.ReceivedAt != wantRecv || a.SentAt != wantSent {
		t.Fatalf("gm-a times = received %d sent %d, want %d/%d",
			a.ReceivedAt, a.SentAt, wantRecv, wantSent)
	}
}

// firstMessageID returns the id of the newest stored message of the fixture.
func firstMessageID(t *testing.T, f *syncFixture) string {
	t.Helper()
	var id string
	if err := f.sqlDB.QueryRow(
		`SELECT id FROM messages WHERE user_id = ? ORDER BY received_at DESC LIMIT 1`,
		f.userID).Scan(&id); err != nil {
		t.Fatalf("read stored message id: %v", err)
	}
	return id
}
