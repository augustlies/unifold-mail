package imapengine

import (
	"bytes"
	"context"
	"database/sql"
	"net"
	"path/filepath"
	"strconv"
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
