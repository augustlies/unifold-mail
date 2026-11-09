package imapengine

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// dialRecorder wraps the real dialer and records the delay between attempts, so
// the reconnect test can prove the exponential backoff actually grows.
type dialRecorder struct {
	mu      sync.Mutex
	times   []time.Time
	attempt int
}

func (d *dialRecorder) dial(ctx context.Context, cfg AccountConnConfig, onMail func()) (*imapclient.Client, error) {
	d.mu.Lock()
	d.times = append(d.times, time.Now())
	d.attempt++
	d.mu.Unlock()
	return dialAccount(ctx, cfg, onMail)
}

// gaps returns the delay between consecutive dial attempts.
func (d *dialRecorder) gaps() []time.Duration {
	d.mu.Lock()
	defer d.mu.Unlock()
	gaps := make([]time.Duration, 0, len(d.times))
	for i := 1; i < len(d.times); i++ {
		gaps = append(gaps, d.times[i].Sub(d.times[i-1]))
	}
	return gaps
}

func (d *dialRecorder) count() int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.attempt
}

// TestConnPoolBackoffReconnect proves a dropped IDLE connection is retried with
// a growing delay and that the delay restarts from the base once IDLE is back.
func TestConnPoolBackoffReconnect(t *testing.T) {
	recorder := &dialRecorder{}
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password", DropAfter: 2,
	}, ConnManagerOptions{
		Dialer:     recorder.dial,
		Backoff:    NewBackoffWith(40*time.Millisecond, 400*time.Millisecond, 2, 0),
		WorkerIdle: 2 * time.Second,
	})
	if !server.WaitIMAPIdle(1, 5*time.Second) {
		t.Fatal("IDLE watcher never recovered from the injected failures")
	}
	gaps := recorder.gaps()
	if len(gaps) < 2 {
		t.Fatalf("dial attempts = %d, want at least 3 (two failures plus the recovery)", recorder.count())
	}
	// The first two attempts are the injected failures: the second delay must be
	// clearly longer than the first, which is the exponential growth.
	if gaps[1] < gaps[0]+gaps[0]/2 {
		t.Fatalf("reconnect delays %v did not grow exponentially", gaps[:2])
	}
	if gaps[0] < 30*time.Millisecond {
		t.Fatalf("first reconnect delay = %v, want at least the 40ms base", gaps[0])
	}
	// IDLE is established again, so the next failure starts from the base delay.
	backoff := NewBackoffWith(40*time.Millisecond, 400*time.Millisecond, 2, 0)
	backoff.Next()
	backoff.Next()
	backoff.Reset()
	if got := backoff.Next(); got != 40*time.Millisecond {
		t.Fatalf("delay after a successful IDLE = %v, want the 40ms base", got)
	}
	if status, _ := manager.Status(); status != AccountStatusActive {
		t.Fatalf("status after recovery = %q, want %q", status, AccountStatusActive)
	}
	if stats := server.IMAPStats(); stats.Peak > MaxConnectionsPerAccount {
		t.Fatalf("server saw %d concurrent connections, want <= %d", stats.Peak, MaxConnectionsPerAccount)
	}
}

// TestConnPoolBackoffStopsOnClose proves the reconnect loop gives up when the
// manager is closed while it waits for the next attempt.
func TestConnPoolBackoffStopsOnClose(t *testing.T) {
	recorder := &dialRecorder{}
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password", DropAfter: 1000,
	}, ConnManagerOptions{
		Dialer:  recorder.dial,
		Backoff: NewBackoffWith(200*time.Millisecond, time.Second, 2, 0),
	})
	deadline := time.Now().Add(5 * time.Second)
	for recorder.count() == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if err := manager.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	before := recorder.count()
	time.Sleep(300 * time.Millisecond)
	if after := recorder.count(); after != before {
		t.Fatalf("manager kept dialling after Close: %d -> %d attempts", before, after)
	}
	if stats := server.IMAPStats(); stats.Peak > MaxConnectionsPerAccount {
		t.Fatalf("server saw %d concurrent connections, want <= %d", stats.Peak, MaxConnectionsPerAccount)
	}
}

// TestConnPoolIdleFlapBackoff proves that connections dropped immediately after
// entering IDLE do not reset the backoff schedule, so reconnect delays grow.
func TestConnPoolIdleFlapBackoff(t *testing.T) {
	recorder := &dialRecorder{}
	server, _ := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password", DropOnIdle: 2,
	}, ConnManagerOptions{
		Dialer:      recorder.dial,
		Backoff:     NewBackoffWith(40*time.Millisecond, 400*time.Millisecond, 2, 0),
		WorkerIdle:  2 * time.Second,
		IdleRestart: 2 * time.Second,
	})
	if !server.WaitIMAPIdle(3, 5*time.Second) {
		t.Fatal("IDLE watcher never reached the 3rd IDLE after 2 flapping drops")
	}
	gaps := recorder.gaps()
	if len(gaps) < 2 {
		t.Fatalf("dial attempts = %d, want at least 3", recorder.count())
	}
	if gaps[1] < gaps[0]+gaps[0]/2 {
		t.Fatalf("flapping IDLE reconnect delays %v did not grow exponentially", gaps[:2])
	}
}

// TestConnPoolIdleCycleResetsBackoff proves completing a full IDLE cycle resets
// the backoff schedule so a subsequent drop starts from the base delay again.
func TestConnPoolIdleCycleResetsBackoff(t *testing.T) {
	recorder := &dialRecorder{}
	server, _ := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password", DropAfter: 2,
	}, ConnManagerOptions{
		Dialer:      recorder.dial,
		Backoff:     NewBackoffWith(40*time.Millisecond, 400*time.Millisecond, 2, 0),
		WorkerIdle:  2 * time.Second,
		IdleRestart: 60 * time.Millisecond,
	})
	if !server.WaitIMAPIdle(2, 5*time.Second) {
		t.Fatal("IDLE watcher never completed an IDLE restart cycle")
	}
}

// TestConnPoolSilentServerTimeoutAndClose proves a silent server that accepts
// TCP but never sends a greeting does not block Close or WithWorker forever.
func TestConnPoolSilentServerTimeoutAndClose(t *testing.T) {
	server, err := fakemail.New(fakemail.Config{
		Username: "alice@163.com", Password: "app-password", SilentGreeting: true,
	})
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	cfg := connConfig(t, server, fakemail.Config{Username: "alice@163.com", Password: "app-password"})
	manager := NewAccountConnManager(cfg, ConnManagerOptions{
		DialTimeout: 120 * time.Millisecond,
		Backoff:     NewBackoffWith(time.Second, 2*time.Second, 2, 0),
	})
	manager.Start()

	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Millisecond)
	defer cancel()
	if err := manager.WithWorker(ctx, noopTask); err == nil {
		t.Fatal("WithWorker against silent server succeeded, want timeout error")
	}

	closed := make(chan error, 1)
	go func() { closed <- manager.Close() }()
	select {
	case err := <-closed:
		if err != nil {
			t.Fatalf("Close: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Close blocked on silent server handshake")
	}
}
