package smtpengine

import (
	"bytes"
	"context"
	"errors"
	"net"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wneessen/go-mail"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

const (
	testUserID    = "user-1"
	testPassword  = "app-password"
	testLocalID   = "msg-local-1"
	testSentBox   = "Sent"
	testFromEmail = "alice@example.com"
)

// fakeAccounts is the account slice of the repository the sender reads.
type fakeAccounts struct {
	accounts map[string]*repository.Account
}

func (f *fakeAccounts) GetAccount(_ context.Context, userID, accountID string) (*repository.Account, error) {
	account, ok := f.accounts[accountID]
	if !ok || account.UserID != userID {
		return nil, repository.ErrNotFound
	}
	return account, nil
}

// fakeMarker records the messages flagged as answered.
type fakeMarker struct {
	mu      sync.Mutex
	actions []string
	ids     []string
	err     error
}

func (f *fakeMarker) ApplyBatchAction(_ context.Context, _ string, messageIDs []string, actionType, _ string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return f.err
	}
	f.actions = append(f.actions, actionType)
	f.ids = append(f.ids, messageIDs...)
	return nil
}

// fakeFolders serves the folder list of one account.
type fakeFolders struct {
	folders []repository.Folder
}

func (f *fakeFolders) ListFoldersByAccount(_ context.Context, userID, accountID string) ([]repository.Folder, error) {
	out := make([]repository.Folder, 0, len(f.folders))
	for _, folder := range f.folders {
		if folder.UserID == userID && folder.AccountID == accountID {
			out = append(out, folder)
		}
	}
	return out, nil
}

// fakePuller records the incremental pulls of the 'sent' folder.
type fakePuller struct {
	mu      sync.Mutex
	folders []string
}

func (f *fakePuller) PullSentFolder(_ context.Context, _, _, folderID string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.folders = append(f.folders, folderID)
	return nil
}

func (f *fakePuller) pulled() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.folders...)
}

// fakeLocal records the copies stored in the local database.
type fakeLocal struct {
	mu    sync.Mutex
	count int
}

func (f *fakeLocal) StoreSentCopy(_ context.Context, _ string, _ *repository.Account, _ *repository.Folder, _ []byte, _ int64) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.count++
	return nil
}

// newTestAccount seals the credential of one mailbox account.
func newTestAccount(t *testing.T, kek []byte, id, email, provider, smtpHost string) *repository.Account {
	t.Helper()
	cred, dek, _, err := crypto.SealCredential(kek, 1, []byte(testPassword))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	return &repository.Account{
		ID: id, UserID: testUserID, EmailAddress: email, DisplayName: "Alice",
		ProviderCode: provider, SMTPHost: smtpHost, SMTPPort: 587,
		SMTPSecurity: "none", SMTPUsername: email,
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1,
	}
}

// newFakeServer starts the in-memory SMTP + IMAP pair.
func newFakeServer(t *testing.T) *fakemail.Server {
	t.Helper()
	server, err := fakemail.New(fakemail.Config{Username: testFromEmail, Password: testPassword})
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	return server
}

// smtpHostPort splits the fake SMTP listener into host and port.
func smtpHostPort(t *testing.T, server *fakemail.Server) (string, int) {
	t.Helper()
	host, port, err := splitHostPort(server.SMTPAddr())
	if err != nil {
		t.Fatalf("split SMTPAddr: %v", err)
	}
	return host, port
}

// newTestSender wires a sender to the fake accounts and the fake SMTP server.
func newTestSender(t *testing.T, accounts *fakeAccounts, marker AnswerMarker, kek []byte) *Sender {
	t.Helper()
	sender := NewSender(accounts, marker, kek)
	sender.RateWait = 200 * time.Millisecond
	sender.Timeout = 10 * time.Second
	return sender
}

func TestSendEmailDeliversMessage(t *testing.T) {
	server := newFakeServer(t)
	host, port := smtpHostPort(t, server)
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	account := newTestAccount(t, kek, "acc-1", testFromEmail, "netease", host)
	account.SMTPPort = port
	sender := newTestSender(t, &fakeAccounts{accounts: map[string]*repository.Account{"acc-1": account}}, nil, kek)

	result, err := sender.SendEmail(context.Background(), testUserID, SendRequest{
		AccountID: "acc-1",
		To:        []string{"bob@example.org"},
		CC:        []string{"carol@example.org"},
		Subject:   "季度报告",
		BodyText:  "见附件。",
		BodyHTML:  "<p>见附件。</p>",
	})
	if err != nil {
		t.Fatalf("SendEmail: %v", err)
	}
	if result.MessageID == "" || strings.ContainsAny(result.MessageID, "<>") {
		t.Fatalf("MessageID = %q, want a bare id", result.MessageID)
	}
	if result.SkippedAppend {
		t.Fatalf("SkippedAppend = true for a NetEase account")
	}
	if server.SentCount() != 1 {
		t.Fatalf("SentCount = %d, want 1", server.SentCount())
	}
	sent := server.SentMessages()[0]
	if sent.From != testFromEmail {
		t.Fatalf("MAIL FROM = %q, want %q", sent.From, testFromEmail)
	}
	if len(sent.To) != 2 || sent.To[0] != "bob@example.org" || sent.To[1] != "carol@example.org" {
		t.Fatalf("RCPT TO = %v", sent.To)
	}
	raw := string(sent.Data)
	for _, want := range []string{
		"<" + result.MessageID + ">",
		"X-Mailer: Unifold",
		"multipart/alternative",
		"text/plain",
		"text/html",
	} {
		if !strings.Contains(raw, want) {
			t.Fatalf("message is missing %q:\n%s", want, raw)
		}
	}
	if !strings.Contains(raw, "Date: ") {
		t.Fatalf("message has no Date header:\n%s", raw)
	}
	if !bytes.Equal(result.Raw, sent.Data) {
		t.Fatalf("SendResult.Raw differs from the submitted bytes:\n--- raw ---\n%q\n--- sent ---\n%q", result.Raw, sent.Data)
	}
}

func TestSendEmailReplyHeadersAndAnswered(t *testing.T) {
	server := newFakeServer(t)
	host, port := smtpHostPort(t, server)
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	account := newTestAccount(t, kek, "acc-1", testFromEmail, "netease", host)
	account.SMTPPort = port
	marker := &fakeMarker{}
	sender := newTestSender(t, &fakeAccounts{accounts: map[string]*repository.Account{"acc-1": account}}, marker, kek)

	result, err := sender.SendEmail(context.Background(), testUserID, SendRequest{
		AccountID:          "acc-1",
		To:                 []string{"bob@example.org"},
		Subject:            "Re: 季度报告",
		BodyText:           "收到。",
		InReplyToMessageID: testLocalID,
	})
	if err != nil {
		t.Fatalf("SendEmail: %v", err)
	}
	if result.AnsweredMessageID != testLocalID {
		t.Fatalf("AnsweredMessageID = %q, want %q", result.AnsweredMessageID, testLocalID)
	}
	raw := string(server.SentMessages()[0].Data)
	if !strings.Contains(raw, "In-Reply-To: <"+testLocalID+">") {
		t.Fatalf("message has no In-Reply-To:\n%s", raw)
	}
	if !strings.Contains(raw, "References: <"+testLocalID+">") {
		t.Fatalf("message has no References:\n%s", raw)
	}
	if len(marker.ids) != 1 || marker.ids[0] != testLocalID {
		t.Fatalf("marked answered = %v, want [%s]", marker.ids, testLocalID)
	}
	if marker.actions[0] != actionMarkAnswered {
		t.Fatalf("action = %q, want %q", marker.actions[0], actionMarkAnswered)
	}
}

func TestSendEmailRejectsReceiveOnly(t *testing.T) {
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	account := newTestAccount(t, kek, "acc-1", testFromEmail, "netease", "smtp.example.com")
	account.ReceiveOnly = true
	sender := newTestSender(t, &fakeAccounts{accounts: map[string]*repository.Account{"acc-1": account}}, nil, kek)

	_, err := sender.SendEmail(context.Background(), testUserID, SendRequest{
		AccountID: "acc-1", To: []string{"bob@example.org"}, BodyText: "hi",
	})
	if !errors.Is(err, ErrAccountReceiveOnly) {
		t.Fatalf("err = %v, want ErrAccountReceiveOnly", err)
	}
}

func TestSendEmailRejectsForeignAccount(t *testing.T) {
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	account := newTestAccount(t, kek, "acc-1", testFromEmail, "netease", "smtp.example.com")
	sender := newTestSender(t, &fakeAccounts{accounts: map[string]*repository.Account{"acc-1": account}}, nil, kek)

	_, err := sender.SendEmail(context.Background(), "someone-else", SendRequest{
		AccountID: "acc-1", To: []string{"bob@example.org"}, BodyText: "hi",
	})
	if !errors.Is(err, ErrAccountNotFound) {
		t.Fatalf("err = %v, want ErrAccountNotFound", err)
	}
}

func TestSendEmailRejectsEmptyRequest(t *testing.T) {
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	account := newTestAccount(t, kek, "acc-1", testFromEmail, "netease", "smtp.example.com")
	sender := newTestSender(t, &fakeAccounts{accounts: map[string]*repository.Account{"acc-1": account}}, nil, kek)

	if _, err := sender.SendEmail(context.Background(), testUserID, SendRequest{AccountID: "acc-1", BodyText: "hi"}); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("err = %v, want ErrInvalidRequest for a message without recipients", err)
	}
	if _, err := sender.SendEmail(context.Background(), testUserID, SendRequest{AccountID: "acc-1", To: []string{"bob@example.org"}}); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("err = %v, want ErrInvalidRequest for a message without a body", err)
	}
}

func TestSendEmailRateLimit(t *testing.T) {
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	account := newTestAccount(t, kek, "acc-1", testFromEmail, "163", "smtp.163.com")
	sender := newTestSender(t, &fakeAccounts{accounts: map[string]*repository.Account{"acc-1": account}}, nil, kek)
	sender.RateLimit = 1
	sender.RateWait = 50 * time.Millisecond
	sender.SendFunc = func(context.Context, *repository.Account, string, *mail.Msg) error { return nil }

	req := SendRequest{AccountID: "acc-1", To: []string{"bob@example.org"}, BodyText: "hi"}
	if _, err := sender.SendEmail(context.Background(), testUserID, req); err != nil {
		t.Fatalf("first SendEmail: %v", err)
	}
	if _, err := sender.SendEmail(context.Background(), testUserID, req); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("second err = %v, want ErrRateLimited", err)
	}
}

func splitHostPort(addr string) (string, int, error) {
	host, portStr, err := net.SplitHostPort(addr)
	if err != nil {
		return "", 0, err
	}
	port, err := strconv.Atoi(portStr)
	if err != nil {
		return "", 0, err
	}
	return host, port, nil
}

