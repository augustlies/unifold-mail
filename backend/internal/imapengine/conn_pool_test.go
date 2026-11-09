package imapengine

import (
	"bytes"
	"context"
	"errors"
	"net"
	"path/filepath"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// statusRecorder captures the account status transitions the manager persists.
type statusRecorder struct {
	mu     sync.Mutex
	status []string
}

func (r *statusRecorder) UpdateAccountStatus(_ context.Context, _, _, status, _ string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.status = append(r.status, status)
	return nil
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
// connections while ten worker tasks and the IDLE watcher run together.
func TestConnPoolConcurrencyCap(t *testing.T) {
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password",
	}, ConnManagerOptions{WorkerIdle: 2 * time.Second})
	if !server.WaitIMAPIdle(1, 5*time.Second) {
		t.Fatal("IDLE watcher never entered IDLE")
	}
	var wg sync.WaitGroup
	var failures atomic.Int32
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := manager.Do(context.Background(), selectInbox); err != nil {
				failures.Add(1)
			}
		}()
	}
	wg.Wait()
	if got := failures.Load(); got != 0 {
		t.Fatalf("%d of 10 worker tasks failed", got)
	}
	stats := server.IMAPStats()
	if stats.Peak > MaxConnectionsPerAccount || stats.Peak < 2 || stats.IDLEStarts < 1 {
		t.Fatalf("want the IDLE slot plus the worker, got %+v", stats)
	}
}

// TestConnPoolIdleWakesWorker proves an unsolicited EXISTS wakes the worker.
func TestConnPoolIdleWakesWorker(t *testing.T) {
	var woke atomic.Int32
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password",
	}, ConnManagerOptions{WorkerIdle: 2 * time.Second, OnNewMail: func(string) { woke.Add(1) }})
	if !server.WaitIMAPIdle(1, 5*time.Second) {
		t.Fatal("IDLE watcher never entered IDLE")
	}
	if notified := server.NotifyIMAP(); notified != 1 {
		t.Fatalf("NotifyIMAP reached %d connections, want 1", notified)
	}
	select {
	case <-manager.NewMail():
	case <-time.After(5 * time.Second):
		t.Fatal("IDLE notification never reached the manager")
	}
	if woke.Load() != 1 {
		t.Fatalf("OnNewMail called %d times, want 1", woke.Load())
	}
	if err := manager.Do(context.Background(), selectInbox); err != nil {
		t.Fatalf("worker task after IDLE wake-up: %v", err)
	}
	if stats := server.IMAPStats(); stats.Peak > MaxConnectionsPerAccount {
		t.Fatalf("server saw %d concurrent connections, want <= %d", stats.Peak, MaxConnectionsPerAccount)
	}
}

// TestConnPoolAuthErrorStopsReconnect proves a rejected credential stops the
// manager and records auth_error.
func TestConnPoolAuthErrorStopsReconnect(t *testing.T) {
	recorder := &statusRecorder{}
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password", RejectAuth: true,
	}, ConnManagerOptions{StatusStore: recorder, WorkerIdle: time.Second})
	err := manager.Do(context.Background(), func(*imapclient.Client) error { return nil })
	if !errors.Is(err, ErrAuthFailed) && !IsAuthError(err) {
		t.Fatalf("Do() = %v, want an authentication error", err)
	}
	if !manager.AuthFailed() {
		t.Fatal("manager did not latch the authentication failure")
	}
	if status, _ := manager.Status(); status != AccountStatusAuthError || recorder.last() != status {
		t.Fatalf("status = %q, persisted = %q, want %q", status, recorder.last(), AccountStatusAuthError)
	}
	// Every later attempt fails fast without dialling again.
	before := server.IMAPStats().Total
	if err := manager.Do(context.Background(), func(*imapclient.Client) error { return nil }); !errors.Is(err, ErrAuthFailed) {
		t.Fatalf("second Do() = %v, want ErrAuthFailed", err)
	}
	time.Sleep(100 * time.Millisecond)
	if after := server.IMAPStats().Total; after != before {
		t.Fatalf("manager kept reconnecting after auth_error: %d -> %d connections", before, after)
	}
}

// TestConnPoolAuthErrorPersistsToSQLite proves the real repository store is
// wired in: a wrong app password leaves auth_error in the database.
func TestConnPoolAuthErrorPersistsToSQLite(t *testing.T) {
	ctx := context.Background()
	repo, user, account := newConnRepo(t)
	server, _ := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password", RejectAuth: true,
	}, ConnManagerOptions{WorkerIdle: time.Second})
	cfg := connConfig(t, server, fakemail.Config{Username: "alice@163.com", Password: "app-password"})
	cfg.UserID, cfg.AccountID = user.ID, account.ID
	manager := NewAccountConnManager(cfg, ConnManagerOptions{StatusStore: repo, WorkerIdle: time.Second})
	manager.Start()
	t.Cleanup(func() { _ = manager.Close() })

	if err := manager.Do(ctx, func(*imapclient.Client) error { return nil }); !IsAuthError(err) {
		t.Fatalf("Do() = %v, want an authentication error", err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		stored, err := repo.GetAccount(ctx, user.ID, account.ID)
		if err != nil {
			t.Fatalf("GetAccount: %v", err)
		}
		if stored.Status == repository.AccountStatusAuthError {
			if stored.LastError == "" {
				t.Fatal("auth_error was stored without a last_error text")
			}
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("database status = %q, want %q", stored.Status, repository.AccountStatusAuthError)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// TestConnPoolWorkerIdleClose proves the worker closes when idle and reopens.
func TestConnPoolWorkerIdleClose(t *testing.T) {
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password",
	}, ConnManagerOptions{WorkerIdle: 150 * time.Millisecond})
	if err := manager.Do(context.Background(), noopTask); err != nil {
		t.Fatalf("first task: %v", err)
	}
	opened := server.IMAPStats().Open
	if opened < 2 {
		t.Fatalf("open connections = %d, want the IDLE slot plus the worker", opened)
	}
	deadline := time.Now().Add(3 * time.Second)
	for server.IMAPStats().Open >= opened && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	if got := server.IMAPStats().Open; got >= opened {
		t.Fatalf("worker connection was not released after the idle timeout: %d open", got)
	}
	if err := manager.Do(context.Background(), noopTask); err != nil {
		t.Fatalf("task after idle close: %v", err)
	}
	if stats := server.IMAPStats(); stats.Peak > MaxConnectionsPerAccount {
		t.Fatalf("server saw %d concurrent connections, want <= %d", stats.Peak, MaxConnectionsPerAccount)
	}
}

// TestConnPoolWorkerStaysOpenWhileBusy proves the idle timer follows real work:
// steady work keeps the connection open, a task outliving the idle timeout is never interrupted.
func TestConnPoolWorkerStaysOpenWhileBusy(t *testing.T) {
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password",
	}, ConnManagerOptions{WorkerIdle: 120 * time.Millisecond})
	// The first task opens the worker; the IDLE slot's own dial is not churn.
	if err := manager.Do(context.Background(), noopTask); err != nil {
		t.Fatalf("warm-up task: %v", err)
	}
	baseline := server.IMAPStats().Total
	for i := 0; i < 8; i++ {
		if err := manager.Do(context.Background(), noopTask); err != nil {
			t.Fatalf("task %d: %v", i, err)
		}
		time.Sleep(60 * time.Millisecond)
	}
	long := func(client *imapclient.Client) error {
		time.Sleep(3 * 120 * time.Millisecond)
		return client.Noop().Wait()
	}
	if err := manager.Do(context.Background(), long); err != nil {
		t.Fatalf("long task was interrupted: %v", err)
	}
	if got := server.IMAPStats().Total; got != baseline {
		t.Fatalf("worker reconnected %d times while busy, want 0", got-baseline)
	}
	deadline := time.Now().Add(3 * time.Second)
	for server.IMAPStats().Open > 1 && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	if got := server.IMAPStats().Open; got > 1 {
		t.Fatalf("%d connections still open after the work stopped, want only the IDLE slot", got)
	}
}

// TestConnPoolCloseRejectsTasks proves Close latches the closed state.
func TestConnPoolCloseRejectsTasks(t *testing.T) {
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password",
	}, ConnManagerOptions{WorkerIdle: 2 * time.Second})
	if err := manager.Do(context.Background(), noopTask); err != nil {
		t.Fatalf("first task: %v", err)
	}
	if err := manager.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	before := server.IMAPStats().Total
	for i := 0; i < 3; i++ {
		if err := manager.Do(context.Background(), noopTask); !errors.Is(err, ErrConnClosed) {
			t.Fatalf("Do() after Close = %v, want ErrConnClosed", err)
		}
	}
	time.Sleep(100 * time.Millisecond)
	if after := server.IMAPStats().Total; after != before {
		t.Fatalf("manager dialled %d connections after Close", after-before)
	}
}

// TestConnPoolNoIdleFallsBackToPolling proves a server without IDLE polls INBOX.
func TestConnPoolNoIdleFallsBackToPolling(t *testing.T) {
	var woke atomic.Int32
	server, _ := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password", NoIDLE: true,
	}, ConnManagerOptions{
		WorkerIdle:   2 * time.Second,
		PollInterval: 80 * time.Millisecond,
		OnNewMail:    func(string) { woke.Add(1) },
	})
	// The first poll only records the baseline, so mail must arrive between polls.
	time.Sleep(200 * time.Millisecond)
	server.SetMailboxCount(4)
	deadline := time.Now().Add(5 * time.Second)
	for woke.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	if woke.Load() == 0 {
		t.Fatal("polling fallback never reported new mail")
	}
	stats := server.IMAPStats()
	if stats.IDLEStarts != 0 || stats.Peak > MaxConnectionsPerAccount {
		t.Fatalf("unexpected stats for a server without IDLE: %+v", stats)
	}
}
