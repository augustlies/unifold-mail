package imapengine

import (
	"bytes"
	"context"
	"net"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

func newCustomSyncFixture(t *testing.T, cfg fakemail.Config) *syncFixture {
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
		EmailAddress: "alice@example.com", DisplayName: "Exmail", ProviderCode: "custom",
		IMAPHost: "imap.exmail.qq.com", IMAPUsername: "alice@example.com", SendIMAPID: true,
		SMTPHost: "smtp.exmail.qq.com", SMTPUsername: "alice@example.com", SyncDays: -1,
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	cfg.Username = "alice@example.com"
	cfg.Password = "app-password"
	srv, err := fakemail.New(cfg)
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = srv.Close() })
	host, portStr, err := net.SplitHostPort(srv.IMAPAddr())
	if err != nil {
		t.Fatalf("SplitHostPort: %v", err)
	}
	port, _ := strconv.Atoi(portStr)
	mgr := NewAccountConnManager(AccountConnConfig{
		UserID: user.ID, AccountID: account.ID, EmailAddress: account.EmailAddress,
		IMAPHost: host, IMAPPort: port, IMAPSecurity: "none",
		IMAPUsername: account.IMAPUsername, Credential: "app-password", SendIMAPID: true,
	}, ConnManagerOptions{DialTimeout: 2 * time.Second})
	t.Cleanup(func() { _ = mgr.Close() })
	return &syncFixture{
		repo: repo, sqlDB: database.SQLDB(), userID: user.ID, accountID: account.ID,
		server: srv, manager: mgr, worker: NewSyncWorker(repo, mgr, account),
	}
}

func TestSyncAccountNoListExtended(t *testing.T) {
	f := newCustomSyncFixture(t, fakemail.Config{NoListExtended: true})
	f.server.AddMailbox("INBOX", nil, 1)
	f.server.AddMessage("INBOX", fakemail.Message{
		UID: 101, Subject: "QQ Welcome", From: "Notice <notice@example.com>",
		Date: time.Now().Add(-time.Hour).Format("02-Jan-2006 15:04:05 -0700"),
	})
	f.server.AddMailbox("Sent Messages", []string{`\Sent`}, 2)
	f.server.AddMailbox("Deleted Messages", []string{`\Trash`}, 3)
	f.server.AddMailbox("Junk", []string{`\Junk`}, 4)

	if err := f.worker.SyncAccount(context.Background(), f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}
	folders, err := f.repo.ListFoldersByAccount(context.Background(), f.userID, f.accountID)
	if err != nil {
		t.Fatalf("ListFoldersByAccount: %v", err)
	}
	roles := map[string]string{}
	for _, fld := range folders {
		roles[fld.RemoteName] = fld.Role
	}
	if roles["Sent Messages"] != "sent" || roles["Deleted Messages"] != "trash" || roles["Junk"] != "junk" {
		t.Fatalf("unexpected folder roles: %+v", roles)
	}
	msgs, err := f.repo.ListMessages(context.Background(), f.userID, repository.MessageFilter{AccountID: f.accountID, Limit: 10})
	if err != nil || len(msgs.Messages) != 1 || msgs.Messages[0].Subject != "QQ Welcome" {
		t.Fatalf("ListMessages = %+v, err=%v", msgs, err)
	}
}

func TestSyncAccountListExtendedUsesReturnSpecialUse(t *testing.T) {
	f := newCustomSyncFixture(t, fakemail.Config{})
	f.server.AddMailbox("INBOX", nil, 1)
	err := f.manager.WithWorker(context.Background(), func(client *imapclient.Client) error {
		opts := listOptions(client)
		if opts == nil || !opts.ReturnSpecialUse {
			t.Fatalf("expected ReturnSpecialUse=true when LIST-EXTENDED is advertised, got %+v", opts)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("WithWorker: %v", err)
	}
}

func TestSyncAccountListReturnRejectedRetriesPlainList(t *testing.T) {
	f := newCustomSyncFixture(t, fakemail.Config{RejectListReturn: true})
	f.server.AddMailbox("INBOX", nil, 1)
	f.server.AddMessage("INBOX", fakemail.Message{
		UID: 201, Subject: "Retry OK", From: "Sender <s@example.com>",
		Date: time.Now().Add(-time.Hour).Format("02-Jan-2006 15:04:05 -0700"),
	})
	f.server.AddMailbox("Sent Messages", nil, 2)

	if err := f.worker.SyncAccount(context.Background(), f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount with RejectListReturn: %v", err)
	}
	msgs, err := f.repo.ListMessages(context.Background(), f.userID, repository.MessageFilter{AccountID: f.accountID, Limit: 10})
	if err != nil || len(msgs.Messages) != 1 || msgs.Messages[0].Subject != "Retry OK" {
		t.Fatalf("ListMessages = %+v, err=%v", msgs, err)
	}
}
