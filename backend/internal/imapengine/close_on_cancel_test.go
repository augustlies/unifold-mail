package imapengine

import (
	"context"
	"sync/atomic"
	"testing"
	"time"
)

// countingCloser records how many times Close ran.
type countingCloser struct{ closes atomic.Int32 }

func (c *countingCloser) Close() error {
	c.closes.Add(1)
	return nil
}

// TestCloseOnCancelNeverClosesAfterUnhook reproduces the worker-connection
// flake: dial unhooks and then cancels its dial context. The old watcher
// goroutine could still be unscheduled at that moment, see both channels ready
// and pick ctx.Done at random, closing a connection already handed to a task.
func TestCloseOnCancelNeverClosesAfterUnhook(t *testing.T) {
	const rounds = 500
	closers := make([]*countingCloser, rounds)
	for i := range closers {
		closers[i] = &countingCloser{}
		ctx, cancel := context.WithCancel(context.Background())
		unhook := closeOnCancel(ctx, closers[i])
		unhook()
		cancel()
	}
	// Give any stray watcher a chance to run before counting; the fixed code
	// needs no wait, the wait only lets the old race show itself.
	time.Sleep(200 * time.Millisecond)
	for i, c := range closers {
		if n := c.closes.Load(); n != 0 {
			t.Fatalf("round %d: Close ran %d times after unhook", i, n)
		}
	}
}

// TestCloseOnCancelClosesWhileHooked proves a cancel before unhook still
// closes the connection, and unhook then reports that it did.
func TestCloseOnCancelClosesWhileHooked(t *testing.T) {
	c := &countingCloser{}
	ctx, cancel := context.WithCancel(context.Background())
	unhook := closeOnCancel(ctx, c)
	cancel()
	deadline := time.Now().Add(2 * time.Second)
	for c.closes.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if c.closes.Load() != 1 {
		t.Fatalf("Close ran %d times, want 1", c.closes.Load())
	}
	if unhook() {
		t.Fatal("unhook must report that the cancel already closed the connection")
	}
}
