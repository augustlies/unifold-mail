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
