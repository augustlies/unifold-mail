package imapengine

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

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
			if err := manager.WithWorker(context.Background(), selectInbox); err != nil {
				failures.Add(1)
			}
		}()
	}
	wg.Wait()
	if got := failures.Load(); got != 0 {
		t.Fatalf("%d of 10 worker tasks failed", got)
	}
	if peak := server.MaxIMAPConns(); peak > MaxConnectionsPerAccount || peak < 2 {
		t.Fatalf("MaxIMAPConns() = %d, want 2", peak)
	}
	if stats := server.IMAPStats(); stats.IDLEStarts < 1 {
		t.Fatalf("want IDLE started, got %+v", stats)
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
	if err := manager.WithWorker(context.Background(), selectInbox); err != nil {
		t.Fatalf("worker task after IDLE wake-up: %v", err)
	}
	if peak := server.MaxIMAPConns(); peak > MaxConnectionsPerAccount {
		t.Fatalf("server saw %d concurrent connections, want <= %d", peak, MaxConnectionsPerAccount)
	}
}

// TestConnPoolIdleFetchWakesWorker proves an unsolicited FETCH wakes the worker.
func TestConnPoolIdleFetchWakesWorker(t *testing.T) {
	var woke atomic.Int32
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password",
	}, ConnManagerOptions{WorkerIdle: 2 * time.Second, OnNewMail: func(string) { woke.Add(1) }})
	if !server.WaitIMAPIdle(1, 5*time.Second) {
		t.Fatal("IDLE watcher never entered IDLE")
	}
	if notified := server.NotifyIMAPFetch(1); notified != 1 {
		t.Fatalf("NotifyIMAPFetch reached %d connections, want 1", notified)
	}
	select {
	case <-manager.NewMail():
	case <-time.After(5 * time.Second):
		t.Fatal("IDLE FETCH notification never reached the manager")
	}
	if woke.Load() != 1 {
		t.Fatalf("OnNewMail called %d times, want 1", woke.Load())
	}
}

func TestConnPoolWorkerIdleClose(t *testing.T) {
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password",
	}, ConnManagerOptions{WorkerIdle: 150 * time.Millisecond})
	if err := manager.WithWorker(context.Background(), noopTask); err != nil {
		t.Fatalf("first task: %v", err)
	}
	opened := server.ActiveIMAPConns()
	if opened < 2 {
		t.Fatalf("open connections = %d, want the IDLE slot plus the worker", opened)
	}
	deadline := time.Now().Add(3 * time.Second)
	for server.ActiveIMAPConns() >= opened && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	if got := server.ActiveIMAPConns(); got >= opened {
		t.Fatalf("worker connection was not released after the idle timeout: %d open", got)
	}
	if err := manager.WithWorker(context.Background(), noopTask); err != nil {
		t.Fatalf("task after idle close: %v", err)
	}
	if peak := server.MaxIMAPConns(); peak > MaxConnectionsPerAccount {
		t.Fatalf("server saw %d concurrent connections, want <= %d", peak, MaxConnectionsPerAccount)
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
	var resyncs, newMail atomic.Int32
	cfg := fakemail.Config{
		Username: "alice@163.com", Password: "app-password", NoIDLE: true,
	}
	server, err := fakemail.New(cfg)
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	server.AddMailbox("INBOX", nil, 1)
	manager := NewAccountConnManager(connConfig(t, server, cfg), ConnManagerOptions{
		WorkerIdle:   2 * time.Second,
		PollInterval: 80 * time.Millisecond,
		OnNewMail:    func(string) { newMail.Add(1) },
		OnResync:     func(string) { resyncs.Add(1) },
	})
	manager.Start()
	defer manager.Close()
	if !waitForCount(&resyncs, 1, 2*time.Second) {
		t.Fatal("first successful poll did not request an initial resync")
	}
	server.AddMessage("INBOX", fakemail.Message{
		Raw: []byte("Message-ID: <poll@example.com>\r\nSubject: poll\r\n\r\n"),
	})
	deadline := time.Now().Add(5 * time.Second)
	for newMail.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	if newMail.Load() == 0 {
		t.Fatal("polling fallback never reported new mail")
	}
	stats := server.IMAPStats()
	if stats.IDLEStarts != 0 || stats.Peak > MaxConnectionsPerAccount {
		t.Fatalf("unexpected stats for a server without IDLE: %+v", stats)
	}
}

func waitForCount(count *atomic.Int32, want int32, timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	for count.Load() < want && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	return count.Load() >= want
}
