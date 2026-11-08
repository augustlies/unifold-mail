package imapengine

import (
	"context"
	"errors"
	"net"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2/imapclient"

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

// newFakeAccount starts a fake IMAP server and returns a manager wired to it.
func newFakeAccount(t *testing.T, cfg fakemail.Config, opts ConnManagerOptions) (*fakemail.Server, *AccountConnManager) {
	t.Helper()
	server, err := fakemail.New(cfg)
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	host, port := splitHostPort(t, server.IMAPAddr())
	connCfg := AccountConnConfig{
		UserID: "user-1", AccountID: "account-1",
		EmailAddress: cfg.Username, IMAPHost: host, IMAPPort: port,
		IMAPSecurity: "none", IMAPUsername: cfg.Username,
		Credential: cfg.Password, SendIMAPID: true,
	}
	manager := NewAccountConnManager(connCfg, opts)
	manager.Start()
	t.Cleanup(func() { _ = manager.Close() })
	return server, manager
}

func splitHostPort(t *testing.T, addr string) (string, int) {
	t.Helper()
	host, portText, err := net.SplitHostPort(addr)
	if err != nil {
		t.Fatalf("split %q: %v", addr, err)
	}
	port, err := strconv.Atoi(portText)
	if err != nil {
		t.Fatalf("port %q: %v", portText, err)
	}
	return host, port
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
			err := manager.Do(context.Background(), func(client *imapclient.Client) error {
				if _, err := client.Select("INBOX", nil).Wait(); err != nil {
					return err
				}
				return client.Noop().Wait()
			})
			if err != nil {
				failures.Add(1)
			}
		}()
	}
	wg.Wait()

	if got := failures.Load(); got != 0 {
		t.Fatalf("%d of 10 worker tasks failed", got)
	}
	stats := server.IMAPStats()
	if stats.Peak > MaxConnectionsPerAccount {
		t.Fatalf("server saw %d concurrent connections, want <= %d", stats.Peak, MaxConnectionsPerAccount)
	}
	if stats.Peak < 2 {
		t.Fatalf("server saw only %d concurrent connections, want the IDLE slot plus the worker", stats.Peak)
	}
	if stats.IDLEStarts < 1 {
		t.Fatalf("IDLE was never issued: %+v", stats)
	}
}

// TestConnPoolIdleWakesWorker proves an unsolicited EXISTS on the IDLE slot
// wakes the worker, which then fetches the new mail.
func TestConnPoolIdleWakesWorker(t *testing.T) {
	var woke atomic.Int32
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password",
	}, ConnManagerOptions{
		WorkerIdle: 2 * time.Second,
		OnNewMail:  func(string) { woke.Add(1) },
	})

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

	// The worker must be usable right after the wake-up.
	if err := manager.Do(context.Background(), func(client *imapclient.Client) error {
		_, err := client.Select("INBOX", nil).Wait()
		return err
	}); err != nil {
		t.Fatalf("worker task after IDLE wake-up: %v", err)
	}
	if stats := server.IMAPStats(); stats.Peak > MaxConnectionsPerAccount {
		t.Fatalf("server saw %d concurrent connections, want <= %d", stats.Peak, MaxConnectionsPerAccount)
	}
}

// TestConnPoolAuthErrorStopsReconnect proves a rejected credential stops the
// manager immediately and records auth_error.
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
	if status, _ := manager.Status(); status != AccountStatusAuthError {
		t.Fatalf("status = %q, want %q", status, AccountStatusAuthError)
	}
	if got := recorder.last(); got != AccountStatusAuthError {
		t.Fatalf("persisted status = %q, want %q", got, AccountStatusAuthError)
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

// TestConnPoolWorkerIdleClose proves the worker connection is closed after the
// idle timeout and reopened on demand.
func TestConnPoolWorkerIdleClose(t *testing.T) {
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password",
	}, ConnManagerOptions{WorkerIdle: 150 * time.Millisecond})

	task := func(client *imapclient.Client) error { return client.Noop().Wait() }
	if err := manager.Do(context.Background(), task); err != nil {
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

	if err := manager.Do(context.Background(), task); err != nil {
		t.Fatalf("task after idle close: %v", err)
	}
	if stats := server.IMAPStats(); stats.Peak > MaxConnectionsPerAccount {
		t.Fatalf("server saw %d concurrent connections, want <= %d", stats.Peak, MaxConnectionsPerAccount)
	}
}

// TestConnPoolNoIdleFallsBackToPolling proves a server without IDLE closes the
// IDLE slot and the worker polls INBOX instead.
func TestConnPoolNoIdleFallsBackToPolling(t *testing.T) {
	var woke atomic.Int32
	server, _ := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password", NoIDLE: true,
	}, ConnManagerOptions{
		WorkerIdle:   2 * time.Second,
		PollInterval: 80 * time.Millisecond,
		OnNewMail:    func(string) { woke.Add(1) },
	})

	// The first poll only records the baseline count, so mail has to arrive
	// between two polls for the fallback to report it.
	time.Sleep(200 * time.Millisecond)
	server.SetMailboxCount(4)

	deadline := time.Now().Add(5 * time.Second)
	for woke.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	if woke.Load() == 0 {
		t.Fatal("polling fallback never reported new mail")
	}
	if stats := server.IMAPStats(); stats.IDLEStarts != 0 {
		t.Fatalf("IDLE was issued to a server without the extension: %+v", stats)
	}
	if stats := server.IMAPStats(); stats.Peak > MaxConnectionsPerAccount {
		t.Fatalf("server saw %d concurrent connections, want <= %d", stats.Peak, MaxConnectionsPerAccount)
	}
}

// TestConnPoolBackoffSchedule checks the reconnect policy: 5s base, 2.0
// multiplier, 15m cap and ±20% jitter.
func TestConnPoolBackoffSchedule(t *testing.T) {
	b := NewBackoff()
	want := []time.Duration{5 * time.Second, 10 * time.Second, 20 * time.Second,
		40 * time.Second, 80 * time.Second, 160 * time.Second, 320 * time.Second, 640 * time.Second}
	for i, base := range want {
		got := b.Next()
		low := time.Duration(float64(base) * (1 - BackoffJitter))
		high := time.Duration(float64(base) * (1 + BackoffJitter))
		if got < low || got > high {
			t.Fatalf("attempt %d = %v, want within [%v, %v]", i+1, got, low, high)
		}
	}
	for i := 0; i < 20; i++ {
		if got := b.Next(); got > time.Duration(float64(BackoffMax)*(1+BackoffJitter)) {
			t.Fatalf("delay %v exceeds the 15m cap plus jitter", got)
		}
	}
	b.Reset()
	if got := b.Next(); got > time.Duration(float64(BackoffBase)*(1+BackoffJitter)) {
		t.Fatalf("delay after Reset = %v, want about %v", got, BackoffBase)
	}
}

// TestConnPoolAuthErrorDetection checks the credential-failure classifier.
func TestConnPoolAuthErrorDetection(t *testing.T) {
	cases := []struct {
		name string
		err  error
		want bool
	}{
		{"nil", nil, false},
		{"sentinel", ErrAuthFailed, true},
		{"imap code", errors.New("imap: NO [AUTHENTICATIONFAILED] Authentication failed"), true},
		{"netease unsafe login", errors.New("imap: NO [UNAVAILABLE] Unsafe Login"), true},
		{"network", errors.New("dial tcp: connection refused"), false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := IsAuthError(tc.err); got != tc.want {
				t.Fatalf("IsAuthError(%v) = %v, want %v", tc.err, got, tc.want)
			}
		})
	}
}
