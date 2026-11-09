package events

import (
	"context"
	"strings"
	"testing"
	"time"
)

// drain reads every frame currently queued, without blocking.
func drain(sub *Subscription) [][]byte {
	var out [][]byte
	for {
		select {
		case frame, ok := <-sub.Frames:
			if !ok {
				return out
			}
			out = append(out, frame)
		default:
			return out
		}
	}
}

// TestHubFansOutToEverySubscriberOfOneUser proves one publish reaches every
// connection of the same user.
func TestHubFansOutToEverySubscriberOfOneUser(t *testing.T) {
	hub := NewHub()
	defer hub.Close()
	ctx := context.Background()
	first := hub.Subscribe(ctx, "user-1")
	second := hub.Subscribe(ctx, "user-1")
	defer first.Cancel()
	defer second.Cancel()

	hub.Publish(Event{Type: TypeMessageNew, UserID: "user-1", MessageID: "msg-1"})

	for name, sub := range map[string]*Subscription{"first": first, "second": second} {
		frames := drain(sub)
		if len(frames) != 1 {
			t.Fatalf("%s: %d frames, want 1", name, len(frames))
		}
		if !strings.Contains(string(frames[0]), "event: message.new") ||
			!strings.Contains(string(frames[0]), `"message_id":"msg-1"`) {
			t.Fatalf("%s: frame = %q", name, frames[0])
		}
	}
}

// TestHubIsolatesUsers proves one user's events never reach another user.
func TestHubIsolatesUsers(t *testing.T) {
	hub := NewHub()
	defer hub.Close()
	ctx := context.Background()
	alice := hub.Subscribe(ctx, "user-alice")
	bob := hub.Subscribe(ctx, "user-bob")
	defer alice.Cancel()
	defer bob.Cancel()

	hub.Publish(Event{Type: TypeMessageUpdated, UserID: "user-alice", MessageID: "msg-9"})
	hub.Publish(Event{Type: TypeAccountStatus, UserID: "user-bob", AccountID: "acc-1"})

	if frames := drain(alice); len(frames) != 1 ||
		!strings.Contains(string(frames[0]), "message.updated") {
		t.Fatalf("alice frames = %q", frames)
	}
	if frames := drain(bob); len(frames) != 1 ||
		!strings.Contains(string(frames[0]), "account.status") {
		t.Fatalf("bob frames = %q", frames)
	}
}

// TestHubSlowSubscriberGetsResync proves a subscriber that never reads is
// never blocking and is told to resync once its buffer overflows.
func TestHubSlowSubscriberGetsResync(t *testing.T) {
	hub := NewHub()
	defer hub.Close()
	sub := hub.Subscribe(context.Background(), "user-1")
	defer sub.Cancel()

	start := time.Now()
	for i := 0; i < SubscriberBuffer*3; i++ {
		hub.Publish(Event{Type: TypeMessageNew, UserID: "user-1", MessageID: "msg"})
	}
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Fatalf("publishing blocked for %v", elapsed)
	}

	frames := drain(sub)
	if len(frames) > SubscriberBuffer {
		t.Fatalf("%d frames queued, want at most %d", len(frames), SubscriberBuffer)
	}
	if len(frames) == 0 {
		t.Fatal("no frames were delivered")
	}
	// The newest frame must carry the resync hint.
	last := string(frames[len(frames)-1])
	if !strings.Contains(last, "resync_required") {
		t.Fatalf("newest frame = %q, want a resync_required hint", last)
	}
}

// TestHubCancelUnregisters proves a cancelled subscription stops receiving and
// is removed from the hub.
func TestHubCancelUnregisters(t *testing.T) {
	hub := NewHub()
	defer hub.Close()
	sub := hub.Subscribe(context.Background(), "user-1")
	if got := hub.SubscriberCount("user-1"); got != 1 {
		t.Fatalf("subscribers = %d, want 1", got)
	}
	sub.Cancel()
	if got := hub.SubscriberCount("user-1"); got != 0 {
		t.Fatalf("subscribers after cancel = %d, want 0", got)
	}
	if _, ok := <-sub.Frames; ok {
		t.Fatal("the frame channel must be closed after cancel")
	}
	// A second cancel must not panic.
	sub.Cancel()
}

// TestHubContextCancelUnregisters proves a cancelled context cleans up the
// subscription on its own.
func TestHubContextCancelUnregisters(t *testing.T) {
	hub := NewHub()
	defer hub.Close()
	ctx, cancel := context.WithCancel(context.Background())
	sub := hub.Subscribe(ctx, "user-1")
	cancel()
	deadline := time.Now().Add(2 * time.Second)
	for hub.SubscriberCount("user-1") != 0 {
		if time.Now().After(deadline) {
			t.Fatal("the subscription was not cleaned up after context cancel")
		}
		time.Sleep(5 * time.Millisecond)
	}
	select {
	case _, ok := <-sub.Frames:
		if ok {
			t.Fatal("the frame channel must be closed after context cancel")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the frame channel was not closed")
	}
}

// TestHubCloseClosesEveryChannel proves Close ends every subscription.
func TestHubCloseClosesEveryChannel(t *testing.T) {
	hub := NewHub()
	first := hub.Subscribe(context.Background(), "user-1")
	second := hub.Subscribe(context.Background(), "user-2")
	hub.Close()
	for name, sub := range map[string]*Subscription{"first": first, "second": second} {
		select {
		case _, ok := <-sub.Frames:
			if ok {
				t.Fatalf("%s: channel still open after Close", name)
			}
		case <-time.After(2 * time.Second):
			t.Fatalf("%s: channel not closed by Close", name)
		}
	}
	// Publishing after Close must be a no-op, not a panic.
	hub.Publish(Event{Type: TypeMessageNew, UserID: "user-1"})
}

// TestEventMarshal proves the wire format is a standard SSE frame.
func TestEventMarshal(t *testing.T) {
	frame, err := Event{Type: TypeMessageNew, UserID: "user-1", MessageID: "msg-1"}.Marshal()
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}
	text := string(frame)
	if !strings.HasPrefix(text, "event: message.new\ndata: ") || !strings.HasSuffix(text, "\n\n") {
		t.Fatalf("frame = %q", text)
	}
	if !strings.Contains(text, `"type":"message.new"`) {
		t.Fatalf("frame = %q, want the type in the JSON payload too", text)
	}
}

// TestHubPublishCancelCloseConcurrent is the regression test for the
// "send on closed channel" race: Publish must never send on a channel that a
// racing Cancel, context cancellation or Hub.Close is about to close.
// Run with -race.
func TestHubPublishCancelCloseConcurrent(t *testing.T) {
	hub := NewHub()
	defer hub.Close()

	const rounds = 200
	for i := 0; i < rounds; i++ {
		ctx, cancel := context.WithCancel(context.Background())
		sub := hub.Subscribe(ctx, "user-race")
		go func() {
			hub.Publish(Event{Type: TypeMessageNew, UserID: "user-race"})
		}()
		go func() {
			cancel()
		}()
		go func() {
			sub.Cancel()
		}()
		go func() {
			hub.Publish(Event{Type: TypeMessageUpdated, UserID: "user-race"})
		}()
		// Drain whatever arrived; the channel close ends the loop.
		for range sub.Frames {
		}
	}

	// Same storm against Hub.Close itself.
	for i := 0; i < rounds; i++ {
		sub := hub.Subscribe(context.Background(), "user-close")
		go hub.Publish(Event{Type: TypeMessageNew, UserID: "user-close"})
		go hub.Close()
		for range sub.Frames {
		}
	}
}
