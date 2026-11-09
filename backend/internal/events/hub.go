// Package events is Unifold's in-memory real-time event bus: one EventHub
// fans published events out to the SSE connections of the same user, so a
// read on one device shows up on every other device within a second
// (docs/BLUEPRINT.md §5.2, M3-T03).
//
// The hub is deliberately small and process-local: the deployment is a single
// container on 1 vCPU, so there is no broker to talk to and no event needs to
// survive a restart. A slow subscriber can never block a publisher: each
// subscription owns a buffered channel and a full buffer drops the oldest
// frame, then queues one resync_required so the client re-reads its state.
package events

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"time"
)

// Event types the hub carries. They are the wire values of the SSE "event:"
// field, so a client switches on them directly.
const (
	// TypeMessageNew is published when a new message lands in a mailbox.
	TypeMessageNew = "message.new"
	// TypeMessageUpdated is published when a message's flags or folder change.
	TypeMessageUpdated = "message.updated"
	// TypeAccountStatus is published when a mailbox's sync state changes.
	TypeAccountStatus = "account.status"
	// TypeApprovalPending is published when an outbound send waits for the
	// human confirmation lock (M4).
	TypeApprovalPending = "approval.pending"
	// TypeResyncRequired tells a slow client that frames were dropped and it
	// must re-read its state instead of trusting the stream.
	TypeResyncRequired = "resync_required"
)

// SubscriberBuffer is the number of frames one subscription holds before the
// hub starts dropping. It bounds the memory a stuck client can pin.
const SubscriberBuffer = 32

// Event is one publishable frame. Data is marshalled to JSON on the wire, so
// it must stay free of credentials (AGENTS.md 铁律 6).
type Event struct {
	Type      string    `json:"type"`
	UserID    string    `json:"user_id,omitempty"`
	AccountID string    `json:"account_id,omitempty"`
	MessageID string    `json:"message_id,omitempty"`
	ThreadID  string    `json:"thread_id,omitempty"`
	Data      any       `json:"data,omitempty"`
	At        time.Time `json:"at"`
}

// Marshal renders the event as one SSE frame: an "event:" line, a "data:"
// line and the blank line that flushes it.
func (e Event) Marshal() ([]byte, error) {
	payload, err := json.Marshal(e)
	if err != nil {
		return nil, fmt.Errorf("events: marshal %q: %w", e.Type, err)
	}
	return []byte("event: " + e.Type + "\ndata: " + string(payload) + "\n\n"), nil
}

// Subscription is one client's view of the hub: a channel of frames and the
// cancel function that unregisters it.
type Subscription struct {
	Frames  <-chan []byte
	cancel  context.CancelFunc
	release func()
}

// Cancel unregisters the subscription and closes its channel. It is safe to
// call more than once.
func (s *Subscription) Cancel() {
	if s == nil {
		return
	}
	if s.cancel != nil {
		s.cancel()
	}
	if s.release != nil {
		s.release()
	}
}

// Hub is the process-wide event bus, partitioned by user id. The zero value
// is not usable; build one with NewHub.
type Hub struct {
	mu     sync.Mutex
	subs   map[string]map[*subscription]struct{}
	closed bool
}

// subscription is one live connection of one user.
type subscription struct {
	userID string
	frames chan []byte
	// resync is set when a frame was dropped. It is guarded by the hub mutex
	// because the publisher and the reader goroutine both touch it.
	resync bool
	// closed is guarded by the hub mutex and makes shutdown idempotent: the
	// context watcher, Cancel and Close can all race to end one subscription.
	closed bool
	done   chan struct{}
}

// NewHub returns an empty event bus.
func NewHub() *Hub {
	return &Hub{subs: make(map[string]map[*subscription]struct{})}
}

// Subscribe registers one connection of userID and returns its frames. The
// subscription ends when ctx is cancelled or Cancel is called; both close
// the channel, so a reader ranging over Frames always terminates.
func (h *Hub) Subscribe(ctx context.Context, userID string) *Subscription {
	if ctx == nil {
		ctx = context.Background()
	}
	sub := &subscription{
		userID: strings.TrimSpace(userID),
		frames: make(chan []byte, SubscriberBuffer),
		done:   make(chan struct{}),
	}
	h.mu.Lock()
	if h.closed || sub.userID == "" {
		h.mu.Unlock()
		close(sub.done)
		close(sub.frames)
		return &Subscription{Frames: sub.frames}
	}
	set := h.subs[sub.userID]
	if set == nil {
		set = make(map[*subscription]struct{})
		h.subs[sub.userID] = set
	}
	set[sub] = struct{}{}
	h.mu.Unlock()

	subCtx, cancel := context.WithCancel(ctx)
	go func() {
		<-subCtx.Done()
		h.remove(sub)
	}()
	return &Subscription{
		Frames:  sub.frames,
		cancel:  cancel,
		release: func() { h.remove(sub) },
	}
}

// Publish delivers one event to every subscriber of its user and to nobody
// else. It never blocks: a subscriber whose buffer is full loses its oldest
// frame and is flagged for a resync_required.
func (h *Hub) Publish(event Event) {
	if event.At.IsZero() {
		event.At = time.Now().UTC()
	}
	frame, err := event.Marshal()
	if err != nil {
		return
	}
	h.mu.Lock()
	targets := make([]*subscription, 0, len(h.subs[event.UserID]))
	for sub := range h.subs[event.UserID] {
		targets = append(targets, sub)
	}
	h.mu.Unlock()
	for _, sub := range targets {
		h.deliver(sub, frame)
	}
}

// SubscriberCount reports how many connections one user holds. It exists for
// tests and for the health probe.
func (h *Hub) SubscriberCount(userID string) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.subs[strings.TrimSpace(userID)])
}

// Close unregisters every subscription and closes every channel. Publishing
// afterwards is a no-op.
func (h *Hub) Close() {
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return
	}
	h.closed = true
	all := make([]*subscription, 0)
	for _, set := range h.subs {
		for sub := range set {
			all = append(all, sub)
		}
	}
	h.subs = make(map[string]map[*subscription]struct{})
	h.mu.Unlock()
	for _, sub := range all {
		h.shutdown(sub)
	}
}

// remove unregisters one subscription and closes its channel exactly once.
func (h *Hub) remove(sub *subscription) {
	h.mu.Lock()
	if set := h.subs[sub.userID]; set != nil {
		delete(set, sub)
		if len(set) == 0 {
			delete(h.subs, sub.userID)
		}
	}
	h.mu.Unlock()
	h.shutdown(sub)
}

// deliver queues one frame without ever blocking the publisher. The
// closed-check, the non-blocking sends and the channel close in shutdown all
// happen under the hub mutex, so a concurrent Cancel/Close can never close
// the channel between the check and the send (send on closed channel).
// When the buffer is full the oldest frame is dropped and a resync_required
// frame takes its place, so the client learns on the wire that it must
// re-read its state.
func (h *Hub) deliver(sub *subscription, frame []byte) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if sub.closed {
		return
	}
	select {
	case sub.frames <- frame:
		return
	default:
	}
	// The buffer is full: drop the oldest frame to make room for the hint.
	select {
	case <-sub.frames:
	default:
	}
	sub.resync = true
	select {
	case sub.frames <- resyncFrame():
	default:
	}
}

// resyncFrame renders the hint that tells a client its stream lost frames.
func resyncFrame() []byte {
	frame, err := Event{Type: TypeResyncRequired, At: time.Now().UTC()}.Marshal()
	if err != nil {
		return []byte("event: " + TypeResyncRequired + "\ndata: {}\n\n")
	}
	return frame
}

// shutdown closes the channel once, however many paths reach it. The flag is
// read and written under the hub mutex, so two racing callers cannot both
// close the channel, and deliver — which sends under the same mutex — can
// never observe a closed-but-not-yet-marked channel.
func (h *Hub) shutdown(sub *subscription) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if sub.closed {
		return
	}
	sub.closed = true
	close(sub.done)
	close(sub.frames)
}

// takeResync reports and clears the resync flag; the handler calls it before
// writing each frame so the hint rides along with the next event.
func (h *Hub) takeResync(sub *subscription) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if !sub.resync {
		return false
	}
	sub.resync = false
	return true
}
