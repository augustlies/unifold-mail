package search

import (
	"bytes"
	"context"
	"database/sql"
	"net"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// searchFixture is one migrated database with two mailboxes of one user and a fake IMAP server.
type searchFixture struct {
	repo      *repository.Repository
	db        *sql.DB
	userID    string
	gmailID   string
	schoolID  string
	inboxID   string
	workID    string
	sentID    string
	server    *fakemail.Server
	manager   *imapengine.AccountConnManager
	engine    *Engine
	nowMillis int64
}

const gbkInvoiceSubject = "=?GBK?B?1PbWtcuwtefX08bVzai3osaxzajWqg==?="

func newSearchFixture(t *testing.T) *searchFixture {
	t.Helper()
	f := newLocalSearchFixture(t)
	f.server = newFakeServer(t)
	f.manager = newManager(t, f.server, f.userID, f.gmailID)
	f.engine.Remote = &WorkerRemoteSearcher{Repo: f.repo,
		Managers: map[string]*imapengine.AccountConnManager{f.gmailID: f.manager}}
	return f
}

func newLocalSearchFixture(t *testing.T) *searchFixture {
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
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	gmail := createAccount(t, repo, user.ID, kek, "alice@gmail.com", "gmail")
	school := createAccount(t, repo, user.ID, kek, "alice@school.edu.cn", "netease")

	f := &searchFixture{repo: repo, db: database.SQLDB(), userID: user.ID,
		gmailID: gmail.ID, schoolID: school.ID, nowMillis: time.Now().UnixMilli()}
	f.inboxID = f.addFolder(t, gmail.ID, "INBOX", "inbox")
	f.workID = f.addFolder(t, gmail.ID, "Work", "custom")
	f.sentID = f.addFolder(t, gmail.ID, "[Gmail]/Sent Mail", "sent")
	f.addFolder(t, school.ID, "INBOX", "inbox")

	f.engine = NewEngine(repo, database.SQLDB())
	return f
}

// createAccount stores one mailbox with a sealed credential.
func createAccount(t *testing.T, repo *repository.Repository, userID string, kek []byte, email, provider string) *repository.Account {
	t.Helper()
	cred, dek, _, err := crypto.SealCredential(kek, 1, []byte("app-password"))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	account, err := repo.CreateAccount(context.Background(), userID, repository.NewAccount{
		EmailAddress: email, DisplayName: provider, ProviderCode: provider,
		IMAPHost: "imap.example.com", IMAPUsername: email, SendIMAPID: true,
		SMTPHost: "smtp.example.com", SMTPUsername: email, SyncDays: -1,
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1,
	})
	if err != nil {
		t.Fatalf("CreateAccount(%s): %v", email, err)
	}
	return account
}

// addFolder upserts one folder and returns its id.
func (f *searchFixture) addFolder(t *testing.T, accountID, remoteName, role string) string {
	t.Helper()
	folders, err := f.repo.UpsertFolders(context.Background(), f.userID, accountID,
		[]repository.NewFolder{{RemoteName: remoteName, Role: role, SyncEnabled: true}})
	if err != nil {
		t.Fatalf("UpsertFolders(%s): %v", remoteName, err)
	}
	for _, folder := range folders {
		if folder.RemoteName == remoteName {
			return folder.ID
		}
	}
	t.Fatalf("folder %s was not stored", remoteName)
	return ""
}

// insert stores one message envelope and returns the stored row.
func (f *searchFixture) insert(t *testing.T, msg repository.MessageHeader) *repository.MessageHeader {
	t.Helper()
	if msg.ThreadID == "" {
		msg.ThreadID = "thread-" + msg.Subject
	}
	if msg.ReceivedAt == 0 {
		msg.ReceivedAt = f.nowMillis
	}
	stored, err := f.repo.InsertMessage(context.Background(), f.userID, msg)
	if err != nil {
		t.Fatalf("InsertMessage(%s): %v", msg.Subject, err)
	}
	return stored
}

// insertWithBody stores one message and its compressed body, which is what the
// background backfill does in production.
func (f *searchFixture) insertWithBody(t *testing.T, msg repository.MessageHeader, plain string) *repository.MessageHeader {
	t.Helper()
	stored := f.insert(t, msg)
	if err := f.repo.SaveMessageBody(context.Background(), f.userID, stored.ID, plain, ""); err != nil {
		t.Fatalf("SaveMessageBody(%s): %v", msg.Subject, err)
	}
	return stored
}

// newFakeServer starts the fake IMAP server the remote pass talks to.
func newFakeServer(t *testing.T) *fakemail.Server {
	t.Helper()
	server, err := fakemail.New(fakemail.Config{Username: "alice@gmail.com", Password: "app-password"})
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	server.AddMailbox("INBOX", nil, 1)
	return server
}

// newManager wires an AccountConnManager to the fake listener.
func newManager(t *testing.T, server *fakemail.Server, userID, accountID string) *imapengine.AccountConnManager {
	t.Helper()
	host, portText, err := net.SplitHostPort(server.IMAPAddr())
	if err != nil {
		t.Fatalf("split %q: %v", server.IMAPAddr(), err)
	}
	port, err := strconv.Atoi(portText)
	if err != nil {
		t.Fatalf("port %q: %v", portText, err)
	}
	manager := imapengine.NewAccountConnManager(imapengine.AccountConnConfig{
		UserID: userID, AccountID: accountID,
		EmailAddress: "alice@gmail.com", IMAPHost: host, IMAPPort: port,
		IMAPSecurity: "none", IMAPUsername: "alice@gmail.com",
		Credential: "app-password", SendIMAPID: true,
	}, imapengine.ConnManagerOptions{WorkerIdle: 2 * time.Second})
	manager.Start()
	t.Cleanup(func() { _ = manager.Close() })
	return manager
}

// subjects returns the subjects of a result, in order.
func subjects(messages []repository.MessageSummary) []string {
	out := make([]string, 0, len(messages))
	for _, msg := range messages {
		out = append(out, msg.Subject)
	}
	return out
}

// contains reports whether the result holds one message with the subject.
func contains(messages []repository.MessageSummary, subject string) bool {
	for _, msg := range messages {
		if msg.Subject == subject {
			return true
		}
	}
	return false
}

// schoolFolderID returns the INBOX folder of the school account.
func (f *searchFixture) schoolFolderID(t *testing.T) string {
	t.Helper()
	folders, err := f.repo.ListFoldersByAccount(context.Background(), f.userID, f.schoolID)
	if err != nil {
		t.Fatalf("ListFoldersByAccount: %v", err)
	}
	for _, folder := range folders {
		if folder.RemoteName == "INBOX" {
			return folder.ID
		}
	}
	t.Fatal("the school INBOX was not stored")
	return ""
}

// TestSearchRemoteSubjectFallback verifies that when a server rejects
// UID SEARCH CHARSET UTF-8, WorkerRemoteSearcher falls back to SEARCH SUBJECT.
func TestSearchRemoteSubjectFallback(t *testing.T) {
	ctx := context.Background()
	f := newLocalSearchFixture(t)
	srv, err := fakemail.New(fakemail.Config{
		Username: "alice@gmail.com", Password: "app-password", RejectText: true,
	})
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = srv.Close() })
	srv.AddMailbox("INBOX", nil, 1)
	srv.AddMessage("INBOX", fakemail.Message{
		Raw:     []byte("Message-ID: <fallback-2026@example.com>\r\nSubject: Special Report\r\n\r\n"),
		Subject: "Special Report", From: "Bob <bob@example.com>", To: "alice@gmail.com",
	})
	mgr := newManager(t, srv, f.userID, f.gmailID)
	f.engine.Remote = &WorkerRemoteSearcher{
		Repo:     f.repo,
		Managers: map[string]*imapengine.AccountConnManager{f.gmailID: mgr},
	}
	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: "发票", Remote: true, AccountID: f.gmailID,
	})
	if err != nil {
		t.Fatalf("SearchMessages(fallback): %v", err)
	}
	if len(result.RemoteSkipped) != 0 {
		t.Fatalf("expected fallback to succeed without skipping, got %v", result.RemoteSkipped)
	}
	result2, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: "Special", Remote: true, AccountID: f.gmailID,
	})
	if err != nil || !contains(result2.Messages, "Special Report") {
		t.Fatalf("expected Special Report from remote search, got %v (err=%v)", subjects(result2.Messages), err)
	}
}

// TestSyncBuildRemoteRowEpochAndPre1970Times proves buildRemoteRow uses IsZero()
// instead of <= 0 for fallback checks, preserving Unix Epoch and pre-1970 timestamps.
func TestSyncBuildRemoteRowEpochAndPre1970Times(t *testing.T) {
	epoch := time.Unix(0, 0).UTC()
	pre1970 := time.Date(1969, 12, 31, 12, 0, 0, 0, time.UTC)

	r1 := buildRemoteRow("acc-1", "fld-1", &imapclient.FetchMessageBuffer{
		UID: 1, InternalDate: epoch, Envelope: &imap.Envelope{Date: pre1970},
	})
	if r1.ReceivedAt != 0 || r1.SentAt != pre1970.UnixMilli() {
		t.Fatalf("r1 got recv=%d sent=%d, want 0/%d", r1.ReceivedAt, r1.SentAt, pre1970.UnixMilli())
	}

	r2 := buildRemoteRow("acc-1", "fld-1", &imapclient.FetchMessageBuffer{
		UID: 2, Envelope: &imap.Envelope{Date: epoch},
	})
	if r2.ReceivedAt != 0 || r2.SentAt != 0 {
		t.Fatalf("r2 got recv=%d sent=%d, want 0/0", r2.ReceivedAt, r2.SentAt)
	}

	r3 := buildRemoteRow("acc-1", "fld-1", &imapclient.FetchMessageBuffer{
		UID: 3, InternalDate: pre1970, Envelope: &imap.Envelope{},
	})
	if r3.ReceivedAt != pre1970.UnixMilli() || r3.SentAt != pre1970.UnixMilli() {
		t.Fatalf("r3 got recv=%d sent=%d, want %d", r3.ReceivedAt, r3.SentAt, pre1970.UnixMilli())
	}
}

// TestSearchEnvelopeFTSAndCleanRecipients proves that body_fetched=0 messages are
// indexed in FTS5 on InsertMessage and JSON keys do not pollute to_text.
func TestSearchEnvelopeFTSAndCleanRecipients(t *testing.T) {
	ctx := context.Background()
	f := newLocalSearchFixture(t)
	f.insert(t, repository.MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 50,
		MessageID: "unfetched@example.com", Subject: "季度财务审计报告",
		FromName: "王会计", FromAddress: "audit@corp.example",
		ToJSON:  `[{"name":"李总监","address":"director@corp.example"}]`,
		Snippet: "请查阅本季度核心经营指标摘要",
	})
	for _, q := range []string{"财务审计", "王会计", "李总监", "核心经营指标"} {
		res, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{Query: q})
		if err != nil || res.Engine != "fts" || !contains(res.Messages, "季度财务审计报告") {
			t.Fatalf("query %q should hit unfetched envelope via fts, got %v (err=%v)", q, subjects(res.Messages), err)
		}
	}
	for _, bogus := range []string{"address", "name"} {
		res, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{Query: bogus})
		if err != nil || len(res.Messages) != 0 {
			t.Fatalf("JSON key %q must not match recipient field, got %v (err=%v)", bogus, subjects(res.Messages), err)
		}
	}
}

// TestSearchShortWildcardEscapeAndFolderIDFilter proves short queries escape LIKE
// wildcards, FolderID restricts results, and groupHits re-orders representatives.
func TestSearchShortWildcardEscapeAndFolderIDFilter(t *testing.T) {
	ctx := context.Background()
	f := newLocalSearchFixture(t)
	seedLocalMail(t, f)
	trashID := f.addFolder(t, f.gmailID, "[Gmail]/Trash", "trash")
	f.insertWithBody(t, repository.MessageHeader{
		AccountID: f.gmailID, FolderID: trashID, RemoteUID: 1,
		MessageID: "trash-note@example.com", Subject: "已删除归档备忘录",
		Snippet: "折扣率 50% 明细_v1",
	}, "归档备忘录正文")

	for _, wildcard := range []string{"%", "_"} {
		res, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{Query: wildcard})
		if err != nil || len(res.Messages) != 0 {
			t.Fatalf("wildcard %q must not match general mail, got %v (err=%v)", wildcard, subjects(res.Messages), err)
		}
	}
	inTrash, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{Query: "0%", FolderID: trashID})
	if err != nil || len(inTrash.Messages) != 1 || inTrash.Messages[0].Subject != "已删除归档备忘录" {
		t.Fatalf("FolderID trash search = %v (err=%v)", subjects(inTrash.Messages), err)
	}
	inWork, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: "电子普通发票", FolderID: f.workID, Dedup: new(bool),
	})
	if err != nil || len(inWork.Messages) != 1 || inWork.Messages[0].FolderID != f.workID {
		t.Fatalf("FolderID work search = %+v (err=%v)", inWork.Messages, err)
	}

	// Verify groupHits re-orders representatives by received_at DESC when a newer
	// non-inbox copy of a forwarded mail is replaced by an older inbox copy.
	f.insert(t, repository.MessageHeader{
		AccountID: f.gmailID, FolderID: f.workID, RemoteUID: 60,
		MessageID: "reord-a@example.com", Subject: "专项进度通报 A", ReceivedAt: f.nowMillis + 3000,
	})
	f.insert(t, repository.MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 61,
		MessageID: "reord-b@example.com", Subject: "专项进度通报 B", ReceivedAt: f.nowMillis + 2000,
	})
	f.insert(t, repository.MessageHeader{
		AccountID: f.schoolID, FolderID: f.schoolFolderID(t), RemoteUID: 62,
		MessageID: "reord-a@example.com", Subject: "专项进度通报 A", ReceivedAt: f.nowMillis + 1000,
	})
	reord, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{Query: "专项进度通报"})
	if err != nil || len(reord.Messages) != 2 || reord.Messages[0].Subject != "专项进度通报 B" {
		t.Fatalf("reordered search = %v (err=%v), want [专项进度通报 B, 专项进度通报 A]", subjects(reord.Messages), err)
	}
}
