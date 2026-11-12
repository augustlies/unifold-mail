package imapengine

import (
	"context"
	"errors"
	"io"
	"net"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// stallProxy relays IMAP traffic to the fake server. stall makes every
// connection open at that moment half-open: bytes from the client are
// swallowed, so the server never sees (and never answers) the next command.
// Connections accepted afterwards relay normally.
type stallProxy struct {
	ln    net.Listener
	mu    sync.Mutex
	flags []*atomic.Bool
}

func newStallProxy(t *testing.T, target string) *stallProxy {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	p := &stallProxy{ln: ln}
	t.Cleanup(func() { _ = ln.Close() })
	go func() {
		for {
			client, err := ln.Accept()
			if err != nil {
				return
			}
			upstream, err := net.Dial("tcp", target)
			if err != nil {
				_ = client.Close()
				continue
			}
			stalled := &atomic.Bool{}
			p.mu.Lock()
			p.flags = append(p.flags, stalled)
			p.mu.Unlock()
			go func() {
				_, _ = io.Copy(client, upstream)
				_ = client.Close()
			}()
			go func() {
				defer upstream.Close()
				defer client.Close()
				buf := make([]byte, 4096)
				for {
					n, err := client.Read(buf)
					if n > 0 && !stalled.Load() {
						if _, werr := upstream.Write(buf[:n]); werr != nil {
							return
						}
					}
					if err != nil {
						return
					}
				}
			}()
		}
	}()
	return p
}

func (p *stallProxy) stall() {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, f := range p.flags {
		f.Store(true)
	}
}

// newStalledWorker returns a manager whose live worker connection runs through
// a proxy that has just gone half-open.
func newStalledWorker(t *testing.T) (*fakemail.Server, *AccountConnManager) {
	t.Helper()
	cfg := fakemail.Config{Username: "alice@163.com", Password: "app-password"}
	server, err := fakemail.New(cfg)
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	proxy := newStallProxy(t, server.IMAPAddr())
	conn := connConfig(t, server, cfg)
	host, port, _ := net.SplitHostPort(proxy.ln.Addr().String())
	conn.IMAPHost = host
	conn.IMAPPort, _ = strconv.Atoi(port)
	manager := NewAccountConnManager(conn, ConnManagerOptions{WorkerIdle: 30 * time.Second})
	t.Cleanup(func() { _ = manager.Close() })
	if err := manager.Do(context.Background(), noopTask); err != nil {
		t.Fatalf("warm-up task: %v", err)
	}
	proxy.stall()
	return server, manager
}

// TestReviewWorkerTaskHonoursContextCancel reproduces P1-04: on a half-open
// worker connection the blocking go-imap call ignores the task context, so
// without a cancel hook the task never returns and the mailbox stays locked.
func TestReviewWorkerTaskHonoursContextCancel(t *testing.T) {
	_, manager := newStalledWorker(t)

	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- manager.Do(ctx, noopTask) }()
	select {
	case err := <-done:
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("cancelled task error = %v, want context.DeadlineExceeded", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("worker task ignored its context and never returned: the mailbox stays locked")
	}

	// The stuck connection must be dropped so the next task dials a fresh one.
	next, cancelNext := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelNext()
	if err := manager.Do(next, noopTask); err != nil {
		t.Fatalf("task after the cancelled one: %v", err)
	}
}

// TestReviewWorkerTaskCancelKeepsHealthyConnection proves the hook only drops
// an interrupted connection: cancelling after the task finished keeps it.
func TestReviewWorkerTaskCancelKeepsHealthyConnection(t *testing.T) {
	server, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password",
	}, ConnManagerOptions{WorkerIdle: 30 * time.Second})
	if err := manager.Do(context.Background(), noopTask); err != nil {
		t.Fatalf("warm-up task: %v", err)
	}
	baseline := server.IMAPStats().Total

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	if err := manager.Do(ctx, noopTask); err != nil {
		t.Fatalf("task: %v", err)
	}
	cancel()
	time.Sleep(100 * time.Millisecond)
	if err := manager.Do(context.Background(), noopTask); err != nil {
		t.Fatalf("task after the cancelled context: %v", err)
	}
	if got := server.IMAPStats().Total; got != baseline {
		t.Fatalf("worker reconnected %d times after completed tasks, want 0", got-baseline)
	}
}
