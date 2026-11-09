package imapengine

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// TestConnPoolAuthErrorStopsReconnect proves a rejected credential stops the
// manager and records auth_error.
func TestConnPoolAuthErrorStopsReconnect(t *testing.T) {
	recorder := &statusRecorder{}
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password", RejectAuth: true,
	}, ConnManagerOptions{StatusStore: recorder, WorkerIdle: time.Second})
	err := manager.WithWorker(context.Background(), func(*imapclient.Client) error { return nil })
	if !errors.Is(err, ErrAuthFailed) && !IsAuthFailed(err) {
		t.Fatalf("WithWorker() = %v, want an authentication error", err)
	}
	if !manager.AuthFailed() {
		t.Fatal("manager did not latch the authentication failure")
	}
	if status, _ := manager.Status(); status != AccountStatusAuthError || recorder.last() != status {
		t.Fatalf("status = %q, persisted = %q, want %q", status, recorder.last(), AccountStatusAuthError)
	}
	// Wait for the concurrent IDLE watcher's initial dial to settle, then verify
	// that no further reconnects happen after auth_error is latched.
	deadline := time.Now().Add(time.Second)
	for server.ActiveIMAPConns() > 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	time.Sleep(20 * time.Millisecond)
	before := server.IMAPStats().Total
	if err := manager.WithWorker(context.Background(), func(*imapclient.Client) error { return nil }); !errors.Is(err, ErrAuthFailed) {
		t.Fatalf("second WithWorker() = %v, want ErrAuthFailed", err)
	}
	time.Sleep(100 * time.Millisecond)
	if after := server.IMAPStats().Total; after != before || after > MaxConnectionsPerAccount {
		t.Fatalf("manager kept reconnecting after auth_error: %d -> %d connections", before, after)
	}
}

// TestConnPoolNeteaseAutoSendID proves a NetEase domain (163.com, 126.com,
// yeah.net, 188.com) automatically sends RFC 2971 ID even when SendIMAPID is false.
func TestConnPoolNeteaseAutoSendID(t *testing.T) {
	server, err := fakemail.New(fakemail.Config{
		Username: "alice@163.com", Password: "app-password", RequireID: true,
	})
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	cfg := connConfig(t, server, fakemail.Config{Username: "alice@163.com", Password: "app-password"})
	cfg.SendIMAPID = false
	manager := NewAccountConnManager(cfg, ConnManagerOptions{WorkerIdle: time.Second})
	manager.Start()
	t.Cleanup(func() { _ = manager.Close() })

	if !server.WaitIMAPIdle(1, 5*time.Second) {
		t.Fatal("IDLE watcher failed to log in with SendIMAPID=false on 163.com")
	}
	if err := manager.WithWorker(context.Background(), selectInbox); err != nil {
		t.Fatalf("WithWorker with SendIMAPID=false on 163.com: %v", err)
	}
	if manager.AuthFailed() {
		t.Fatal("NetEase account with SendIMAPID=false was falsely marked auth_error")
	}
	if ids := server.IDPayloads(); len(ids) < 2 {
		t.Fatalf("IDPayloads = %d, want at least 2 (IDLE + worker)", len(ids))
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

	if err := manager.WithWorker(ctx, func(*imapclient.Client) error { return nil }); !IsAuthFailed(err) {
		t.Fatalf("WithWorker() = %v, want an authentication error", err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		stored, err := repo.GetAccount(ctx, user.ID, account.ID)
		if err != nil {
			t.Fatalf("GetAccount: %v", err)
		}
		if stored.Status == AccountStatusAuthError {
			if stored.LastError == "" {
				t.Fatal("auth_error was stored without a last_error text")
			}
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("database status = %q, want %q", stored.Status, AccountStatusAuthError)
		}
		time.Sleep(20 * time.Millisecond)
	}
}
