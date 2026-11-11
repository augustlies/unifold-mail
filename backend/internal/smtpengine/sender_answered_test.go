package smtpengine

import (
	"bytes"
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/wneessen/go-mail"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// answeredFixture is a real migrated repository (accounts + messages) wired
// into a Sender that delivers to the in-memory fake SMTP server.
type answeredFixture struct {
	repo    *repository.Repository
	sender  *Sender
	userID  string
	account *repository.Account
	folder  repository.Folder
}

func newAnsweredFixture(t *testing.T, smtpHost string, smtpPort int) *answeredFixture {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "answered.db"))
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
	kek := bytes.Repeat([]byte{9}, crypto.KeySize)
	cred, dek, _, err := crypto.SealCredential(kek, 1, []byte(testPassword))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	account, err := repo.CreateAccount(ctx, user.ID, repository.NewAccount{
		EmailAddress: testFromEmail, DisplayName: "Alice", ProviderCode: "netease",
		IMAPHost: "imap.example.com", IMAPUsername: testFromEmail,
		SMTPHost: smtpHost, SMTPPort: smtpPort, SMTPSecurity: "none", SMTPUsername: testFromEmail,
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1, SyncDays: -1,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	folders, err := repo.UpsertFolders(ctx, user.ID, account.ID, []repository.NewFolder{
		{RemoteName: "INBOX", DisplayName: "收件箱", Role: "inbox", SyncEnabled: true}})
	if err != nil || len(folders) != 1 {
		t.Fatalf("UpsertFolders = %d rows, err %v", len(folders), err)
	}
	sender := NewSender(repo, repo, kek)
	sender.RateWait = 200 * time.Millisecond
	sender.Timeout = 10 * time.Second
	return &answeredFixture{repo: repo, sender: sender, userID: user.ID, account: account, folder: folders[0]}
}

// original stores the mail the reply answers and returns its local id.
func (f *answeredFixture) original(t *testing.T) string {
	t.Helper()
	msg, err := f.repo.InsertMessage(context.Background(), f.userID, repository.MessageHeader{
		AccountID: f.account.ID, FolderID: f.folder.ID, RemoteUID: 7,
		MessageID: "orig-1@example.org", Subject: "季度报告", FromName: "Bob",
		FromAddress: "bob@example.org", ThreadID: "thread-report", ReceivedAt: time.Now().UnixMilli(),
	})
	if err != nil {
		t.Fatalf("InsertMessage: %v", err)
	}
	return msg.ID
}

func (f *answeredFixture) reply(replyToID string) SendRequest {
	return SendRequest{AccountID: f.account.ID, To: []string{"bob@example.org"},
		Subject: "Re: 季度报告", BodyText: "收到。", InReplyToMessageID: replyToID}
}

func TestSenderAnsweredMarkDeletedOriginalStillSucceeds(t *testing.T) {
	server := newFakeServer(t)
	host, port := smtpHostPort(t, server)
	f := newAnsweredFixture(t, host, port)
	ctx := context.Background()
	origID := f.original(t)
	if err := f.repo.DeleteMessagesByFolder(ctx, f.userID, f.folder.ID); err != nil {
		t.Fatalf("DeleteMessagesByFolder: %v", err)
	}
	if _, err := f.repo.GetMessage(ctx, f.userID, origID); !errors.Is(err, repository.ErrNotFound) {
		t.Fatalf("GetMessage after delete err = %v, want ErrNotFound", err)
	}

	result, err := f.sender.SendEmail(ctx, f.userID, f.reply(origID))
	if err != nil {
		t.Fatalf("SendEmail = %v, want nil once the mail is delivered", err)
	}
	if result == nil || !result.AnsweredMarkFailed {
		t.Fatalf("result = %+v, want AnsweredMarkFailed", result)
	}
	if result.MessageID == "" || result.AnsweredMessageID != origID || len(result.Raw) == 0 {
		t.Fatalf("result = %+v, want a complete send result", result)
	}
	if server.SentCount() != 1 {
		t.Fatalf("SentCount = %d, want exactly 1", server.SentCount())
	}
}

func TestSenderAnsweredMarkExistingOriginalIsMarked(t *testing.T) {
	server := newFakeServer(t)
	host, port := smtpHostPort(t, server)
	f := newAnsweredFixture(t, host, port)
	ctx := context.Background()
	origID := f.original(t)

	result, err := f.sender.SendEmail(ctx, f.userID, f.reply(origID))
	if err != nil {
		t.Fatalf("SendEmail: %v", err)
	}
	if result.AnsweredMarkFailed {
		t.Fatalf("AnsweredMarkFailed = true for an existing original")
	}
	if server.SentCount() != 1 {
		t.Fatalf("SentCount = %d, want 1", server.SentCount())
	}
	if raw := string(server.SentMessages()[0].Data); !strings.Contains(raw, "In-Reply-To: <orig-1@example.org>") {
		t.Fatalf("reply lacks the original's Message-ID:\n%s", raw)
	}
	stored, err := f.repo.GetMessage(ctx, f.userID, origID)
	if err != nil {
		t.Fatalf("GetMessage: %v", err)
	}
	if !stored.IsAnswered || !stored.IsRead {
		t.Fatalf("original = answered %v read %v, want both true", stored.IsAnswered, stored.IsRead)
	}
}

func TestSenderAnsweredMarkInjectedErrorStillSucceeds(t *testing.T) {
	server := newFakeServer(t)
	host, port := smtpHostPort(t, server)
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	account := newTestAccount(t, kek, "acc-1", testFromEmail, "netease", host)
	account.SMTPPort = port
	accounts := &fakeAccounts{accounts: map[string]*repository.Account{"acc-1": account}}

	for _, markErr := range []error{repository.ErrNotFound, errors.New("database is locked")} {
		marker := &fakeMarker{err: markErr}
		sender := newTestSender(t, accounts, marker, kek)
		before := server.SentCount()
		result, err := sender.SendEmail(context.Background(), testUserID, SendRequest{
			AccountID: "acc-1", To: []string{"bob@example.org"}, Subject: "Re: hi",
			BodyText: "ok", InReplyToMessageID: testLocalID,
		})
		if err != nil {
			t.Fatalf("marker err %v: SendEmail = %v, want nil", markErr, err)
		}
		if !result.AnsweredMarkFailed || result.AnsweredMessageID != testLocalID {
			t.Fatalf("marker err %v: result = %+v, want AnsweredMarkFailed", markErr, result)
		}
		if got := server.SentCount() - before; got != 1 {
			t.Fatalf("marker err %v: delivered %d mails, want 1", markErr, got)
		}
	}
}

func TestSenderAnsweredMarkHealthyMarkerNotFlagged(t *testing.T) {
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	account := newTestAccount(t, kek, "acc-1", testFromEmail, "netease", "smtp.example.com")
	marker := &fakeMarker{}
	sender := newTestSender(t, &fakeAccounts{accounts: map[string]*repository.Account{"acc-1": account}}, marker, kek)
	var sent int
	sender.SendFunc = func(context.Context, *repository.Account, string, *mail.Msg) error { sent++; return nil }

	for _, replyTo := range []string{testLocalID, ""} {
		result, err := sender.SendEmail(context.Background(), testUserID, SendRequest{
			AccountID: "acc-1", To: []string{"bob@example.org"}, BodyText: "ok", InReplyToMessageID: replyTo,
		})
		if err != nil {
			t.Fatalf("reply-to %q: SendEmail: %v", replyTo, err)
		}
		if result.AnsweredMarkFailed {
			t.Fatalf("reply-to %q: AnsweredMarkFailed = true with a healthy marker", replyTo)
		}
	}
	if sent != 2 || len(marker.ids) != 1 || marker.ids[0] != testLocalID {
		t.Fatalf("sent = %d, marked = %v; want 2 sends and only the reply marked", sent, marker.ids)
	}
}

func TestSenderAnsweredMarkSMTPFailureStillErrors(t *testing.T) {
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	account := newTestAccount(t, kek, "acc-1", testFromEmail, "netease", "smtp.example.com")
	marker := &fakeMarker{}
	sender := newTestSender(t, &fakeAccounts{accounts: map[string]*repository.Account{"acc-1": account}}, marker, kek)
	smtpErr := errors.New("550 mailbox unavailable")
	sender.SendFunc = func(context.Context, *repository.Account, string, *mail.Msg) error { return smtpErr }

	result, err := sender.SendEmail(context.Background(), testUserID, SendRequest{
		AccountID: "acc-1", To: []string{"bob@example.org"}, BodyText: "ok", InReplyToMessageID: testLocalID,
	})
	if !errors.Is(err, smtpErr) || result != nil {
		t.Fatalf("SendEmail = (%+v, %v), want (nil, the SMTP error)", result, err)
	}
	if len(marker.ids) != 0 {
		t.Fatalf("marked %v answered although SMTP refused the mail", marker.ids)
	}
}

func TestSenderAnsweredMarkRealSMTPFailureStillErrors(t *testing.T) {
	server := newFakeServer(t)
	host, port := smtpHostPort(t, server)
	f := newAnsweredFixture(t, host, port)
	origID := f.original(t)
	_ = server.Close() // SMTP is gone: the dial itself must fail.

	result, err := f.sender.SendEmail(context.Background(), f.userID, f.reply(origID))
	if err == nil || result != nil {
		t.Fatalf("SendEmail = (%+v, %v), want an error", result, err)
	}
	stored, gerr := f.repo.GetMessage(context.Background(), f.userID, origID)
	if gerr != nil || stored.IsAnswered {
		t.Fatalf("original after failed send = %+v, %v; want unanswered", stored, gerr)
	}
}
