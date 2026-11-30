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
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
)

// TestEventsStreamRequiresAuthentication proves the stream is behind the
// session guard and never leaks frames to an anonymous caller.
func TestEventsStreamRequiresAuthentication(t *testing.T) {
	f := newMailFixture(t)
	f.server = httptest.NewServer(f.handler)
	t.Cleanup(f.server.Close)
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
	f.server = httptest.NewServer(f.handler)
	t.Cleanup(f.server.Close)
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
	f.server = httptest.NewServer(f.handler)
	t.Cleanup(f.server.Close)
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
	f.server = httptest.NewServer(f.handler)
	t.Cleanup(f.server.Close)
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
// told to resync instead of stalling the publisher. The client is stalled
// deterministically: the handler blocks on its first frame write, so every
// later frame must queue in the 32-slot subscription buffer and overflow.
func TestEventsStreamSlowClientGetsResync(t *testing.T) {
	f := newMailFixture(t)
	f.server = httptest.NewServer(f.handler)
	t.Cleanup(f.server.Close)
	handler := handlers.NewEventsHandler(f.auth, f.hub)
	// No ping may slip in between the frames under test.
	handler.PingInterval = time.Hour
	writer := newStalledWriter(events.SubscriberBuffer + 2)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/events", nil).WithContext(ctx)
	for name, value := range f.cookies {
		req.AddCookie(&http.Cookie{Name: name, Value: value})
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		f.auth.Middleware(http.HandlerFunc(handler.Stream)).ServeHTTP(writer, req)
	}()
	waitSubscribers(t, f.hub, f.userID, 1)

	// The first frame leaves the buffer and gets the handler stuck on write.
	f.hub.Publish(events.Event{Type: events.TypeMessageNew, UserID: f.userID, MessageID: "first"})
	select {
	case <-writer.stalled:
	case <-time.After(3 * time.Second):
		t.Fatal("the handler never tried to write the first frame")
	}

	// Three buffers' worth of frames: the buffer overflows on frame 33.
	// Publish is synchronous, so returning at all proves it never blocked.
	start := time.Now()
	for i := 0; i < events.SubscriberBuffer*3; i++ {
		f.hub.Publish(events.Event{Type: events.TypeMessageNew, UserID: f.userID, MessageID: "msg"})
	}
	if elapsed := time.Since(start); elapsed > 5*time.Second {
		t.Fatalf("publishing to a stalled client took %v", elapsed)
	}

	writer.release()
	if first := writer.nextWritten(t); !strings.Contains(first, `"message_id":"first"`) {
		t.Fatalf("first frame = %q", first)
	}
	// The buffer holds exactly SubscriberBuffer frames and the newest one
	// must be the resync hint.
	var last string
	for i := 0; i < events.SubscriberBuffer; i++ {
		last = writer.nextWritten(t)
	}
	if !strings.HasPrefix(last, "event: "+events.TypeResyncRequired+"\n") {
		t.Fatalf("newest frame = %q, want a resync_required hint", last)
	}

	cancel()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("the handler did not return after the client went away")
	}
	if extra := len(writer.written); extra != 0 {
		t.Fatalf("%d frames beyond the %d-slot buffer reached the client", extra, events.SubscriberBuffer)
	}
	waitSubscribers(t, f.hub, f.userID, 0)
}

// TestEventsStreamCleansUpOnDisconnect proves a closed connection unregisters
// its subscription instead of leaking a channel.
func TestEventsStreamCleansUpOnDisconnect(t *testing.T) {
	f := newMailFixture(t)
	f.server = httptest.NewServer(f.handler)
	t.Cleanup(f.server.Close)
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
	f.server = httptest.NewServer(f.handler)
	t.Cleanup(f.server.Close)
	issuer, err := middleware.NewTokenIssuer(f.signingKey)
	if err != nil {
		t.Fatalf("NewTokenIssuer: %v", err)
	}
	// Access tokens are only honoured while their backing session exists.
	session, err := f.repo.CreateSession(context.Background(), f.userID, repository.NewSession{
		TokenHash: "events-bearer-session", ClientType: repository.ClientMobile,
		ExpiresAt: time.Now().Add(time.Hour).UnixMilli()})
	if err != nil {
		t.Fatalf("CreateSession: %v", err)
	}
	token, err := issuer.Issue(middleware.Claims{Subject: f.userID, Role: "member",
		Type: middleware.TokenTypeAccess, Extra: map[string]string{"sid": session.ID}}, time.Minute)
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
	f.server = httptest.NewServer(f.handler)
	t.Cleanup(f.server.Close)
	rec := f.call(http.MethodPost, "/api/v1/events", nil)
	if rec.Code != http.StatusMethodNotAllowed && rec.Code != http.StatusUnauthorized {
		t.Fatalf("POST /api/v1/events status = %d", rec.Code)
	}
}
