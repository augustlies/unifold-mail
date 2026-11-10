package handlers_test

import (
	"bufio"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/events"
)

// TestEventsStreamRequiresAuthentication proves the stream is behind the
// session guard and never leaks frames to an anonymous caller.
func TestEventsStreamRequiresAuthentication(t *testing.T) {
	f := newMailFixture(t)
	rec := f.call(http.MethodGet, "/api/v1/events", map[string]string{})
	if code := f.errorCode(rec, http.StatusUnauthorized); code != "UNAUTHORIZED" {
		t.Fatalf("error code = %s", code)
	}
	if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, "application/json") {
		t.Fatalf("content type = %q, want the JSON error envelope", got)
	}
}

// TestEventsStreamHeadersAndPing proves the response is a real SSE stream: the
// documented headers, an immediate flush and the keep-alive comment frame.
func TestEventsStreamHeadersAndPing(t *testing.T) {
	f := newMailFixture(t)
	// A short cadence keeps the test fast; the production default is asserted
	// separately below.
	handler := handlers.NewEventsHandler(f.auth, f.hub)
	handler.PingInterval = 40 * time.Millisecond
	server := httptest.NewServer(handler.Auth.Middleware(http.HandlerFunc(handler.Stream)))
	defer server.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/api/v1/events", nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	for name, value := range f.cookies {
		req.AddCookie(&http.Cookie{Name: name, Value: value})
	}
	resp, err := server.Client().Do(req)
	if err != nil {
		t.Fatalf("dial events: %v", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d", resp.StatusCode)
	}
	for header, want := range map[string]string{
		"Content-Type":           "text/event-stream",
		"Cache-Control":          "no-cache",
		"Connection":             "keep-alive",
		"X-Accel-Buffering":      "no",
		"X-Content-Type-Options": "nosniff",
	} {
		if got := resp.Header.Get(header); got != want {
			t.Fatalf("%s = %q, want %q", header, got, want)
		}
	}

	lines := make(chan string, 8)
	go func() {
		defer close(lines)
		scanner := bufio.NewScanner(resp.Body)
		for scanner.Scan() {
			if line := scanner.Text(); strings.HasPrefix(line, ":") {
				lines <- line
			}
		}
	}()
	select {
	case line := <-lines:
		if line != ": ping" {
			t.Fatalf("keep-alive line = %q", line)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("no keep-alive comment frame arrived")
	}
	if handlers.EventsPingInterval != 25*time.Second {
		t.Fatalf("production ping interval = %v, want 25s", handlers.EventsPingInterval)
	}
}

// TestEventsStreamDeliversOwnEvents proves a published event reaches every
// connection of its user in standard SSE form.
func TestEventsStreamDeliversOwnEvents(t *testing.T) {
	f := newMailFixture(t)
	first := f.openEvents()
	second := f.openEvents()
	waitSubscribers(t, f.hub, f.userID, 2)

	f.hub.Publish(events.Event{Type: events.TypeMessageUpdated, UserID: f.userID,
		MessageID: f.message.ID, Data: map[string]any{"is_read": true}})

	for name, stream := range map[string]*sseStream{"first": first, "second": second} {
		frame := stream.next()
		if frame.Name != events.TypeMessageUpdated {
			t.Fatalf("%s: event name = %q", name, frame.Name)
		}
		if frame.Data["message_id"] != f.message.ID || frame.Data["type"] != events.TypeMessageUpdated {
			t.Fatalf("%s: payload = %v", name, frame.Data)
		}
		if frame.Data["data"].(map[string]any)["is_read"] != true {
			t.Fatalf("%s: payload data = %v", name, frame.Data["data"])
		}
	}
}

// TestEventsStreamIsolatesTenants proves another user's events never reach
// this stream, even while both are connected.
func TestEventsStreamIsolatesTenants(t *testing.T) {
	f := newMailFixture(t)
	stream := f.openEvents()
	waitSubscribers(t, f.hub, f.userID, 1)

	f.hub.Publish(events.Event{Type: events.TypeMessageNew, UserID: f.otherID, MessageID: "bob-msg"})
	stream.expectSilence()

	f.hub.Publish(events.Event{Type: events.TypeAccountStatus, UserID: f.userID, AccountID: f.account.ID})
	if frame := stream.next(); frame.Name != events.TypeAccountStatus {
		t.Fatalf("event name = %q", frame.Name)
	}
}

// TestEventsStreamSlowClientGetsResync proves a client that stops reading is
// told to resync instead of stalling the publisher.
func TestEventsStreamSlowClientGetsResync(t *testing.T) {
	f := newMailFixture(t)
	// Freeze the reader before the first frame can be read: the handler then
	// blocks on the socket and the subscription buffer fills up, which is
	// exactly a slow client.
	stream := f.openEventsPaused(true)
	waitSubscribers(t, f.hub, f.userID, 1)
	// Let the handler reach its select loop, so the frames really queue in the
	// subscription buffer instead of waiting in the socket.
	time.Sleep(50 * time.Millisecond)
	// Publishing far more than the buffer plus the socket window guarantees
	// a drop. The bound is generous on purpose: it only proves the publisher
	// is not blocked by the slow client, not how fast the machine is.
	published := 0
	pubDeadline := time.Now().Add(30 * time.Second)
	for published < events.SubscriberBuffer*64 {
		f.hub.Publish(events.Event{Type: events.TypeMessageNew, UserID: f.userID, MessageID: "msg"})
		published++
		if time.Now().After(pubDeadline) {
			t.Fatalf("publishing blocked after %d events", published)
		}
	}
	stream.resume()

	// Drain until the hint arrives. The deadline is generous because the
	// socket window can hold a few hundred frames before the drop happens,
	// and -race on a shared CI runner makes draining them several times slower.
	sawResync := false
	deadline := time.After(90 * time.Second)
	for !sawResync {
		select {
		case frame, ok := <-stream.frames:
			if !ok {
				t.Fatal("the stream closed while draining")
			}
			sawResync = frame.Name == events.TypeResyncRequired
		case <-deadline:
			t.Fatal("timed out draining the stream")
		}
	}
	if !sawResync {
		t.Fatal("no resync_required frame reached the slow client")
	}
}

// TestEventsStreamCleansUpOnDisconnect proves a closed connection unregisters
// its subscription instead of leaking a channel.
func TestEventsStreamCleansUpOnDisconnect(t *testing.T) {
	f := newMailFixture(t)
	stream := f.openEvents()
	waitSubscribers(t, f.hub, f.userID, 1)

	stream.close()
	waitSubscribers(t, f.hub, f.userID, 0)

	// Publishing to a user with no connection must stay a no-op.
	f.hub.Publish(events.Event{Type: events.TypeMessageNew, UserID: f.userID})
	if got := f.hub.SubscriberCount(f.userID); got != 0 {
		t.Fatalf("subscribers after disconnect = %d", got)
	}
}

// TestEventsStreamAcceptsBearerToken proves a mobile access token opens the
// stream without a session cookie.
func TestEventsStreamAcceptsBearerToken(t *testing.T) {
	f := newMailFixture(t)
	issuer, err := middleware.NewTokenIssuer(f.signingKey)
	if err != nil {
		t.Fatalf("NewTokenIssuer: %v", err)
	}
	token, err := issuer.Issue(middleware.Claims{Subject: f.userID, Role: "member",
		Type: middleware.TokenTypeAccess}, time.Minute)
	if err != nil {
		t.Fatalf("Issue: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, f.server.URL+"/api/v1/events", nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := f.server.Client().Do(req)
	if err != nil {
		t.Fatalf("dial events: %v", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d", resp.StatusCode)
	}
	waitSubscribers(t, f.hub, f.userID, 1)
}

// TestEventsRouteIsMountedOnce proves the router exposes the stream on the
// documented path and rejects other methods.
func TestEventsRouteIsMountedOnce(t *testing.T) {
	f := newMailFixture(t)
	rec := f.call(http.MethodPost, "/api/v1/events", nil)
	if rec.Code != http.StatusMethodNotAllowed && rec.Code != http.StatusUnauthorized {
		t.Fatalf("POST /api/v1/events status = %d", rec.Code)
	}
}
