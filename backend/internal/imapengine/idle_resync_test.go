package imapengine

import (
	"context"
	"sync/atomic"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// mailCounter records OnNewMail calls and signals each one on a channel.
type mailCounter struct {
	calls atomic.Int32
	ch    chan string
}

func newMailCounter() *mailCounter { return &mailCounter{ch: make(chan string, 64)} }

func (c *mailCounter) onNewMail(accountID string) {
	c.calls.Add(1)
	select {
	case c.ch <- accountID:
	default:
	}
}

// waitCalls polls until at least n calls were seen or the timeout expires.
func (c *mailCounter) waitCalls(n int32, timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	for c.calls.Load() < n {
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(5 * time.Millisecond)
	}
	return true
}

// silentDialer opens real connections but drops unsolicited EXISTS/FETCH
// notifications, so any OnNewMail call must come from the resync paths.
func silentDialer(ctx context.Context, cfg AccountConnConfig, _ func()) (*imapclient.Client, error) {
	return dialAccount(ctx, cfg, nil)
}

// closeWithin fails the test when Close does not return within d.
func closeWithin(t *testing.T, manager *AccountConnManager, d time.Duration) {
	t.Helper()
	done := make(chan struct{})
	go func() { _ = manager.Close(); close(done) }()
	select {
	case <-done:
	case <-time.After(d):
		t.Fatalf("Close did not return within %v", d)
	}
}

// TestIdleResyncAfterReconnect proves a dropped IDLE connection resyncs once it
// is back, catching mail delivered during the outage without any EXISTS, and
// that the very first connection does not trigger an extra sync.
func TestIdleResyncAfterReconnect(t *testing.T) {
	counter := newMailCounter()
	server, _ := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password",
	}, ConnManagerOptions{
		Dialer:         silentDialer,
		Backoff:        NewBackoffWith(150*time.Millisecond, 300*time.Millisecond, 2, 0),
		WorkerIdle:     2 * time.Second,
		ResyncInterval: -1,
		OnNewMail:      counter.onNewMail,
	})
	if !server.WaitIMAPIdle(1, 5*time.Second) {
		t.Fatal("IDLE watcher never entered IDLE")
	}
	time.Sleep(100 * time.Millisecond)
	if got := counter.calls.Load(); got != 0 {
		t.Fatalf("OnNewMail called %d times on the first connection, want 0", got)
	}

	if dropped := server.DropIMAPConnections(); dropped < 1 {
		t.Fatalf("DropIMAPConnections closed %d connections, want >= 1", dropped)
	}
	// Delivered while slot 1 is down: the server sends no EXISTS for it.
	server.AddMessage("INBOX", fakemail.Message{
		Subject: "during outage", From: "Bob <bob@example.com>", To: "alice@163.com",
		Raw: []byte("Subject: during outage\r\n\r\nhello\r\n"),
	})

	select {
	case accountID := <-counter.ch:
		if accountID != "account-1" {
			t.Fatalf("OnNewMail account = %q, want account-1", accountID)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("OnNewMail was not called after the IDLE connection came back")
	}
	if !server.WaitIMAPIdle(2, 5*time.Second) {
		t.Fatal("IDLE watcher did not re-enter IDLE after the reconnect")
	}
	time.Sleep(100 * time.Millisecond)
	if got := counter.calls.Load(); got != 1 {
		t.Fatalf("OnNewMail called %d times after one reconnect, want 1", got)
	}
	if stats := server.IMAPStats(); stats.Peak > MaxConnectionsPerAccount {
		t.Fatalf("server saw %d concurrent connections, want <= %d", stats.Peak, MaxConnectionsPerAccount)
	}
}

// TestIdleResyncRepeatsPerReconnect proves every reconnect, not just the
// first one, triggers a resync.
func TestIdleResyncRepeatsPerReconnect(t *testing.T) {
	counter := newMailCounter()
	server, _ := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password",
	}, ConnManagerOptions{
		Dialer:         silentDialer,
		Backoff:        NewBackoffWith(40*time.Millisecond, 80*time.Millisecond, 2, 0),
		ResyncInterval: -1,
		OnNewMail:      counter.onNewMail,
	})
	for round := 1; round <= 2; round++ {
		if !server.WaitIMAPIdle(round, 5*time.Second) {
			t.Fatalf("round %d: IDLE watcher never entered IDLE", round)
		}
		server.DropIMAPConnections()
		if !counter.waitCalls(int32(round), 5*time.Second) {
			t.Fatalf("round %d: OnNewMail calls = %d, want %d", round, counter.calls.Load(), round)
		}
	}
}

// TestIdleResyncPeriodic proves the safety-net timer keeps calling OnNewMail,
// that Close returns promptly and that no call happens after Close.
func TestIdleResyncPeriodic(t *testing.T) {
	counter := newMailCounter()
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password",
	}, ConnManagerOptions{
		Dialer:         silentDialer,
		ResyncInterval: 30 * time.Millisecond,
		OnNewMail:      counter.onNewMail,
	})
	if !counter.waitCalls(3, 3*time.Second) {
		t.Fatalf("periodic resync calls = %d, want >= 3", counter.calls.Load())
	}
	closeWithin(t, manager, 2*time.Second)
	before := counter.calls.Load()
	time.Sleep(150 * time.Millisecond)
	if after := counter.calls.Load(); after != before {
		t.Fatalf("OnNewMail called after Close: %d -> %d", before, after)
	}
	if stats := server.IMAPStats(); stats.Peak > MaxConnectionsPerAccount {
		t.Fatalf("server saw %d concurrent connections, want <= %d", stats.Peak, MaxConnectionsPerAccount)
	}
}

// TestIdleResyncCloseWithDefaultInterval proves the default 15-minute wait
// does not hold up Close.
func TestIdleResyncCloseWithDefaultInterval(t *testing.T) {
	counter := newMailCounter()
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password",
	}, ConnManagerOptions{OnNewMail: counter.onNewMail})
	if !server.WaitIMAPIdle(1, 5*time.Second) {
		t.Fatal("IDLE watcher never entered IDLE")
	}
	closeWithin(t, manager, 2*time.Second)
	if got := counter.calls.Load(); got != 0 {
		t.Fatalf("OnNewMail called %d times, want 0", got)
	}
}

// TestIdleResyncStopsOnAuthFailure proves the periodic resync stops once the
// credential is rejected.
func TestIdleResyncStopsOnAuthFailure(t *testing.T) {
	counter := newMailCounter()
	_, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password", RejectAuth: true,
	}, ConnManagerOptions{
		ResyncInterval: 20 * time.Millisecond,
		OnNewMail:      counter.onNewMail,
	})
	deadline := time.Now().Add(5 * time.Second)
	for !manager.AuthFailed() {
		if time.Now().After(deadline) {
			t.Fatal("manager never latched the authentication failure")
		}
		time.Sleep(5 * time.Millisecond)
	}
	time.Sleep(60 * time.Millisecond)
	before := counter.calls.Load()
	time.Sleep(200 * time.Millisecond)
	if after := counter.calls.Load(); after != before {
		t.Fatalf("periodic resync kept running after auth_error: %d -> %d", before, after)
	}
	closeWithin(t, manager, 2*time.Second)
}

// TestIdleResyncLoopExits drives runPeriodicResync directly: it returns
// without calling OnNewMail when auth already failed, returns at once when
// disabled, and returns on Close while waiting.
func TestIdleResyncLoopExits(t *testing.T) {
	cases := []struct {
		name     string
		interval time.Duration
		authFail bool
		close    bool
	}{
		{name: "auth failed", interval: 20 * time.Millisecond, authFail: true},
		{name: "disabled", interval: -1},
		{name: "closed while waiting", interval: time.Hour, close: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			counter := newMailCounter()
			manager := NewAccountConnManager(AccountConnConfig{AccountID: "account-1"},
				ConnManagerOptions{ResyncInterval: tc.interval, OnNewMail: counter.onNewMail})
			manager.authFail = tc.authFail
			done := make(chan struct{})
			go func() { manager.runPeriodicResync(); close(done) }()
			if tc.close {
				time.Sleep(20 * time.Millisecond)
				closeWithin(t, manager, time.Second)
			}
			select {
			case <-done:
			case <-time.After(time.Second):
				t.Fatal("runPeriodicResync did not return")
			}
			if got := counter.calls.Load(); got != 0 {
				t.Fatalf("OnNewMail called %d times, want 0", got)
			}
		})
	}
}

// TestIdleResyncIntervalDefaults proves zero selects the 15-minute default and
// a negative value is kept as "disabled".
func TestIdleResyncIntervalDefaults(t *testing.T) {
	if got := (ConnManagerOptions{}).withDefaults().PollInterval; got != InboxPollInterval {
		t.Fatalf("default PollInterval = %v, want %v", got, InboxPollInterval)
	}
	if InboxPollInterval != 30*time.Second {
		t.Fatalf("InboxPollInterval = %v, want 30s", InboxPollInterval)
	}
	if got := (ConnManagerOptions{}).withDefaults().ResyncInterval; got != PeriodicResyncInterval {
		t.Fatalf("default ResyncInterval = %v, want %v", got, PeriodicResyncInterval)
	}
	if PeriodicResyncInterval != 15*time.Minute {
		t.Fatalf("PeriodicResyncInterval = %v, want 15m", PeriodicResyncInterval)
	}
	if got := (ConnManagerOptions{ResyncInterval: -1}).withDefaults().ResyncInterval; got != -1 {
		t.Fatalf("negative ResyncInterval rewritten to %v", got)
	}
}
