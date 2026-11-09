package imapengine

import (
	"bytes"
	"context"
	"net"
	"path/filepath"
	"strconv"
	"sync"
	"testing"

	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// Shared fixtures for the AccountConnManager tests: the status recorder, the
// fake-server wiring and the SQLite seed used by the auth_error test.

type statusRecorder struct {
	mu     sync.Mutex
	status []string
}

func (r *statusRecorder) GetAccount(_ context.Context, _, _ string) (*repository.Account, error) {
	return &repository.Account{ID: "account-1"}, nil
}

func (r *statusRecorder) UpdateAccount(_ context.Context, _ string, account *repository.Account) (*repository.Account, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.status = append(r.status, account.Status)
	return account, nil
}

func (r *statusRecorder) last() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.status) == 0 {
		return ""
	}
	return r.status[len(r.status)-1]
}

// noopTask is the cheapest worker task: a single NOOP round trip.
func noopTask(client *imapclient.Client) error { return client.Noop().Wait() }

// newFakeAccount starts a fake IMAP server and a manager wired to it.
func newFakeAccount(t *testing.T, cfg fakemail.Config, opts ConnManagerOptions) (*fakemail.Server, *AccountConnManager) {
	t.Helper()
	server, err := fakemail.New(cfg)
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	manager := NewAccountConnManager(connConfig(t, server, cfg), opts)
	manager.Start()
	t.Cleanup(func() { _ = manager.Close() })
	return server, manager
}

// connConfig points an AccountConnConfig at the fake IMAP listener.
func connConfig(t *testing.T, server *fakemail.Server, cfg fakemail.Config) AccountConnConfig {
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
		EmailAddress: cfg.Username, IMAPHost: host, IMAPPort: port,
		IMAPSecurity: "none", IMAPUsername: cfg.Username,
		Credential: cfg.Password, SendIMAPID: true,
	}
}

// newConnRepo opens a migrated SQLite database and seeds one mailbox.
func newConnRepo(t *testing.T) (*repository.Repository, *repository.User, *repository.Account) {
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
		EmailAddress: "alice@163.com", DisplayName: "Personal", ProviderCode: "netease",
		IMAPHost: "imap.163.com", IMAPUsername: "alice@163.com", SendIMAPID: true,
		SMTPHost: "smtp.163.com", SMTPUsername: "alice@163.com", SyncDays: -1,
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	return repo, user, account
}

// selectInbox is the worker task used by most tests.
func selectInbox(client *imapclient.Client) error {
	if _, err := client.Select("INBOX", nil).Wait(); err != nil {
		return err
	}
	return client.Noop().Wait()
}

// TestConnPoolConcurrencyCap proves the account never opens more than two IMAP
