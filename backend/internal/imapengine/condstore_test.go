package imapengine

import (
	"bytes"
	"context"
	"database/sql"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

type condstoreFixture struct {
	repo    *repository.Repository
	sqlDB   *sql.DB
	userID  string
	account *repository.Account
	server  *fakemail.Server
	manager *AccountConnManager
	worker  *SyncWorker
}

func newCondstoreFixture(t *testing.T, cfg fakemail.Config) *condstoreFixture {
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
		EmailAddress: "alice@example.com", DisplayName: "Mail", ProviderCode: "custom",
		IMAPHost: "127.0.0.1", IMAPUsername: "alice@example.com",
		SMTPHost: "127.0.0.1", SMTPUsername: "alice@example.com", SyncDays: -1,
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	if cfg.Username == "" {
		cfg.Username = "alice@example.com"
	}
	if cfg.Password == "" {
		cfg.Password = "app-password"
	}
	server, err := fakemail.New(cfg)
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	connCfg := syncConnConfig(t, server)
	connCfg.UserID, connCfg.AccountID = user.ID, account.ID
	connCfg.EmailAddress, connCfg.IMAPUsername = "alice@example.com", "alice@example.com"
	manager := NewAccountConnManager(connCfg, ConnManagerOptions{WorkerIdle: 2 * time.Second})
	manager.Start()
	t.Cleanup(func() { _ = manager.Close() })

	worker := NewSyncWorker(repo, manager, account)
	worker.Now = func() time.Time { return time.Date(2026, 11, 9, 10, 0, 0, 0, time.UTC) }
	return &condstoreFixture{
		repo: repo, sqlDB: database.SQLDB(), userID: user.ID,
		account: account, server: server, manager: manager, worker: worker,
	}
}

func inboxFolder(t *testing.T, f *condstoreFixture) repository.Folder {
	t.Helper()
	folders, err := f.repo.ListFoldersByAccount(context.Background(), f.userID, f.account.ID)
	if err != nil {
		t.Fatalf("ListFoldersByAccount: %v", err)
	}
	for _, folder := range folders {
		if folder.RemoteName == "INBOX" {
			return folder
		}
	}
	t.Fatalf("INBOX not found in %+v", folders)
	return repository.Folder{}
}

func messageByUID(t *testing.T, f *condstoreFixture, folderID string, uid int64) repository.MessageHeader {
	t.Helper()
	var id string
	if err := f.sqlDB.QueryRow(
		`SELECT id FROM messages WHERE user_id = ? AND folder_id = ? AND remote_uid = ?`,
		f.userID, folderID, uid).Scan(&id); err != nil {
		t.Fatalf("lookup uid %d: %v", uid, err)
	}
	msg, err := f.repo.GetMessage(context.Background(), f.userID, id)
	if err != nil {
		t.Fatalf("GetMessage(%s): %v", id, err)
	}
	return *msg
}

func countFolderMessages(t *testing.T, f *condstoreFixture, folderID string) int {
	t.Helper()
	var n int
	if err := f.sqlDB.QueryRow(
		`SELECT COUNT(*) FROM messages WHERE user_id = ? AND folder_id = ?`,
		f.userID, folderID).Scan(&n); err != nil {
		t.Fatalf("count messages: %v", err)
	}
	return n
}

// TestCondstoreUIDValidityChangeRebuilds verifies that when remote UIDVALIDITY
// changes, SyncFolderIncremental clears the folder's cached messages and
// rebuilds from the remote state.
func TestCondstoreUIDValidityChangeRebuilds(t *testing.T) {
	ctx := context.Background()
	f := newCondstoreFixture(t, fakemail.Config{})
	f.server.AddMailbox("INBOX", nil, 10)
	f.server.AddMessage("INBOX", fakemail.Message{
		Flags: []string{`\Seen`}, Subject: "old-1", From: "a@example.com", To: "alice@example.com",
		Raw: []byte("Subject: old-1\r\n\r\n"),
	})
	f.server.AddMessage("INBOX", fakemail.Message{
		Flags: []string{`\Seen`}, Subject: "old-2", From: "b@example.com", To: "alice@example.com",
		Raw: []byte("Subject: old-2\r\n\r\n"),
	})
	if err := f.worker.SyncAccount(ctx, f.userID, f.account.ID); err != nil {
		t.Fatalf("initial SyncAccount: %v", err)
	}
	inbox := inboxFolder(t, f)
	if inbox.UIDValidity != 10 || countFolderMessages(t, f, inbox.ID) != 2 {
		t.Fatalf("initial state: validity=%d count=%d", inbox.UIDValidity, countFolderMessages(t, f, inbox.ID))
	}
	if inbox.TotalCount != 2 || inbox.UnreadCount != 0 {
		t.Fatalf("initial counters = total %d unread %d, want 2/0", inbox.TotalCount, inbox.UnreadCount)
	}

	// Simulate server rebuilding mailbox with new UIDVALIDITY = 25 and 1 message.
	f.server.SetMailboxUIDValidity("INBOX", 25, true)
	f.server.AddMessage("INBOX", fakemail.Message{
		Flags: []string{`\Flagged`}, Subject: "rebuilt-only", From: "c@example.com", To: "alice@example.com",
		Raw: []byte("Subject: rebuilt-only\r\n\r\n"),
	})
	if err := f.worker.SyncAccount(ctx, f.userID, f.account.ID); err != nil {
		t.Fatalf("incremental SyncAccount after UIDVALIDITY change: %v", err)
	}
	inbox = inboxFolder(t, f)
	if inbox.UIDValidity != 25 || inbox.UIDNext != 2 {
		t.Fatalf("rebuilt folder cursors = validity %d uid_next %d, want 25/2", inbox.UIDValidity, inbox.UIDNext)
	}
	if got := countFolderMessages(t, f, inbox.ID); got != 1 {
		t.Fatalf("expected 1 message after rebuild, got %d", got)
	}
	if inbox.TotalCount != 1 || inbox.UnreadCount != 1 {
		t.Fatalf("rebuilt counters = total %d unread %d, want 1/1", inbox.TotalCount, inbox.UnreadCount)
	}
	msg := messageByUID(t, f, inbox.ID, 1)
	if msg.Subject != "rebuilt-only" || !msg.IsStarred || msg.IsRead {
		t.Fatalf("unexpected rebuilt message: %+v", msg)
	}
}

// TestCondstoreIncrementalNewUIDsAndChangedFlags verifies that new UIDs >= uid_next
// are pulled and CONDSTORE CHANGEDSINCE updates only modified message flags.
func TestCondstoreIncrementalNewUIDsAndChangedFlags(t *testing.T) {
	ctx := context.Background()
	f := newCondstoreFixture(t, fakemail.Config{})
	f.server.AddMailbox("INBOX", nil, 1)
	uid1 := f.server.AddMessage("INBOX", fakemail.Message{
		Flags: nil, Subject: "msg-1", From: "a@example.com", To: "alice@example.com",
		Raw: []byte("Subject: msg-1\r\n\r\n"),
	})
	uid2 := f.server.AddMessage("INBOX", fakemail.Message{
		Flags: []string{`\Seen`}, Subject: "msg-2", From: "b@example.com", To: "alice@example.com",
		Raw: []byte("Subject: msg-2\r\n\r\n"),
	})
	if err := f.worker.SyncAccount(ctx, f.userID, f.account.ID); err != nil {
		t.Fatalf("initial SyncAccount: %v", err)
	}
	inbox := inboxFolder(t, f)
	if inbox.UIDNext != 3 || inbox.HighestModSeq != 2 {
		t.Fatalf("initial cursors: uid_next=%d highest_modseq=%d", inbox.UIDNext, inbox.HighestModSeq)
	}

	// Mutate flags on uid1 (mark read, starred, answered) and append uid3.
	newMod := f.server.SetMessageFlags("INBOX", uid1, []string{`\Seen`, `\Flagged`, `\Answered`})
	uid3 := f.server.AddMessage("INBOX", fakemail.Message{
		Flags: nil, Subject: "msg-3-new", From: "c@example.com", To: "alice@example.com",
		Raw: []byte("Subject: msg-3-new\r\n\r\n"),
	})
	if err := f.worker.SyncAccount(ctx, f.userID, f.account.ID); err != nil {
		t.Fatalf("incremental SyncAccount: %v", err)
	}

	lastFetch := strings.ToUpper(f.server.LastFetch())
	if !strings.Contains(lastFetch, "CHANGEDSINCE 2") {
		t.Fatalf("expected CONDSTORE fetch with CHANGEDSINCE 2, got %q", lastFetch)
	}
	m1 := messageByUID(t, f, inbox.ID, int64(uid1))
	if !m1.IsRead || !m1.IsStarred || !m1.IsAnswered || m1.ModSeq != int64(newMod) {
		t.Fatalf("uid1 flags not updated via CONDSTORE: %+v", m1)
	}
	m2 := messageByUID(t, f, inbox.ID, int64(uid2))
	if !m2.IsRead || m2.IsStarred || m2.IsAnswered {
		t.Fatalf("uid2 flags unexpectedly changed: %+v", m2)
	}
	m3 := messageByUID(t, f, inbox.ID, int64(uid3))
	if m3.Subject != "msg-3-new" || m3.IsRead {
		t.Fatalf("new message uid3 not fetched accurately: %+v", m3)
	}
	inbox = inboxFolder(t, f)
	if inbox.UIDNext != 4 || inbox.HighestModSeq < int64(newMod) {
		t.Fatalf("updated cursors = uid_next %d highest_modseq %d", inbox.UIDNext, inbox.HighestModSeq)
	}
	if inbox.TotalCount != 3 || inbox.UnreadCount != 1 {
		t.Fatalf("folder counters = total %d unread %d, want 3/1", inbox.TotalCount, inbox.UnreadCount)
	}
}

// TestCondstoreFallbackBatchesOf200 verifies that when the server does not
// advertise CONDSTORE, SyncFolderIncremental reconciles recent messages in
// batches of 200 UIDs without sending CHANGEDSINCE.
func TestCondstoreFallbackBatchesOf200(t *testing.T) {
	ctx := context.Background()
	f := newCondstoreFixture(t, fakemail.Config{NoCondStore: true})
	f.server.AddMailbox("INBOX", nil, 1)
	for i := 1; i <= 250; i++ {
		f.server.AddMessage("INBOX", fakemail.Message{
			Flags:   nil,
			Subject: fmt.Sprintf("mail-%d", i),
			From:    "sender@example.com",
			To:      "alice@example.com",
			Raw:     []byte("Subject: batch\r\n\r\n"),
		})
	}
	if err := f.worker.SyncAccount(ctx, f.userID, f.account.ID); err != nil {
		t.Fatalf("initial SyncAccount: %v", err)
	}
	// Mark UID 1 and UID 205 as read/starred on the remote server.
	f.server.SetMessageFlags("INBOX", 1, []string{`\Seen`})
	f.server.SetMessageFlags("INBOX", 205, []string{`\Seen`, `\Flagged`})

	beforeFetches := f.server.FetchCount()
	inbox := inboxFolder(t, f)
	if err := f.worker.SyncFolderIncremental(ctx, f.userID, f.account, &inbox); err != nil {
		t.Fatalf("SyncFolderIncremental fallback: %v", err)
	}
	// 250 existing messages -> 2 batches (200 + 50) of UID FETCH (FLAGS).
	if delta := f.server.FetchCount() - beforeFetches; delta != 2 {
		t.Fatalf("expected 2 fallback flag FETCH batches (200 + 50), got %d", delta)
	}
	if strings.Contains(strings.ToUpper(f.server.LastFetch()), "CHANGEDSINCE") {
		t.Fatalf("fallback must not use CHANGEDSINCE: %q", f.server.LastFetch())
	}
	m1 := messageByUID(t, f, inbox.ID, 1)
	m205 := messageByUID(t, f, inbox.ID, 205)
	if !m1.IsRead || !m205.IsRead || !m205.IsStarred {
		t.Fatalf("fallback did not reconcile flags across batches: m1=%+v m205=%+v", m1, m205)
	}
	inbox = inboxFolder(t, f)
	if inbox.TotalCount != 250 || inbox.UnreadCount != 248 {
		t.Fatalf("folder counters = total %d unread %d, want 250/248", inbox.TotalCount, inbox.UnreadCount)
	}
}

// TestCondstoreQResyncAndValidation verifies QRESYNC capability detection and
// argument validation on SyncFolderIncremental.
func TestCondstoreQResyncAndValidation(t *testing.T) {
	ctx := context.Background()
	f := newCondstoreFixture(t, fakemail.Config{QResync: true})
	f.server.AddMailbox("INBOX", nil, 1)
	uid := f.server.AddMessage("INBOX", fakemail.Message{
		Flags: nil, Subject: "qresync-1", From: "a@example.com", To: "alice@example.com",
		Raw: []byte("Subject: qresync-1\r\n\r\n"),
	})
	if err := f.worker.SyncAccount(ctx, f.userID, f.account.ID); err != nil {
		t.Fatalf("initial SyncAccount: %v", err)
	}
	f.server.SetMessageFlags("INBOX", uid, []string{`\Flagged`})
	if err := f.worker.SyncAccount(ctx, f.userID, f.account.ID); err != nil {
		t.Fatalf("QRESYNC SyncAccount: %v", err)
	}
	inbox := inboxFolder(t, f)
	if !messageByUID(t, f, inbox.ID, int64(uid)).IsStarred {
		t.Fatal("QRESYNC must update starred flag via CHANGEDSINCE")
	}
	if err := f.worker.SyncFolderIncremental(ctx, f.userID, nil, &inbox); err == nil {
		t.Fatal("nil account must fail")
	}
	if err := f.worker.SyncFolderIncremental(ctx, f.userID, f.account, nil); err == nil {
		t.Fatal("nil folder must fail")
	}
	if err := f.worker.SyncFolderIncremental(ctx, "other-user", f.account, &inbox); err == nil {
		t.Fatal("foreign user must fail")
	}
}

