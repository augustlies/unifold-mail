package handlers_test

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/events"
)

// sseFrame is one decoded server-sent event: the "event:" name and the JSON
// payload of the "data:" line.
type sseFrame struct {
	Name string
	Data map[string]any
}

// sseStream is one open GET /api/v1/events connection of the test server.
type sseStream struct {
	t      *testing.T
	resp   *http.Response
	cancel context.CancelFunc
	frames chan sseFrame
	lines  chan string
}

// openEvents dials the stream with the fixture's session cookie and returns
// once the response headers are committed.
func (f *mailFixture) openEvents() *sseStream {
	f.t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, f.server.URL+"/api/v1/events", nil)
	if err != nil {
		cancel()
		f.t.Fatalf("new request: %v", err)
	}
	for name, value := range f.cookies {
		req.AddCookie(&http.Cookie{Name: name, Value: value})
	}
	resp, err := f.server.Client().Do(req)
	if err != nil {
		cancel()
		f.t.Fatalf("dial events: %v", err)
	}
	stream := &sseStream{t: f.t, resp: resp, cancel: cancel,
		frames: make(chan sseFrame, 64), lines: make(chan string, 64)}
	go stream.pump()
	f.t.Cleanup(stream.close)
	return stream
}

// pump splits the body into frames and comment lines until the stream ends.
func (s *sseStream) pump() {
	defer close(s.frames)
	defer close(s.lines)
	scanner := bufio.NewScanner(s.resp.Body)
	var name string
	var data strings.Builder
	for scanner.Scan() {
		line := scanner.Text()
		switch {
		case line == "":
			if name != "" || data.Len() > 0 {
				frame := sseFrame{Name: name}
				if data.Len() > 0 {
					_ = json.Unmarshal([]byte(data.String()), &frame.Data)
				}
				s.frames <- frame
			}
			name, data = "", strings.Builder{}
		case strings.HasPrefix(line, ":"):
			s.lines <- line
		case strings.HasPrefix(line, "event: "):
			name = strings.TrimPrefix(line, "event: ")
		case strings.HasPrefix(line, "data: "):
			data.WriteString(strings.TrimPrefix(line, "data: "))
		}
	}
}

// close ends the connection and releases the response body.
func (s *sseStream) close() {
	s.cancel()
	_ = s.resp.Body.Close()
}

// next waits for the next event frame.
func (s *sseStream) next() sseFrame {
	s.t.Helper()
	select {
	case frame, ok := <-s.frames:
		if !ok {
			s.t.Fatal("the event stream closed before a frame arrived")
		}
		return frame
	case <-time.After(3 * time.Second):
		s.t.Fatal("timed out waiting for an event frame")
	}
	return sseFrame{}
}

// expectSilence proves no frame arrives within a short window.
func (s *sseStream) expectSilence() {
	s.t.Helper()
	select {
	case frame, ok := <-s.frames:
		if ok {
			s.t.Fatalf("unexpected frame %+v", frame)
		}
	case <-time.After(150 * time.Millisecond):
	}
}

// waitSubscribers blocks until the hub reports want connections for userID.
func waitSubscribers(t *testing.T, hub *events.Hub, userID string, want int) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for hub.SubscriberCount(userID) != want {
		if time.Now().After(deadline) {
			t.Fatalf("subscribers of %s = %d, want %d", userID, hub.SubscriberCount(userID), want)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// stalledWriter is an SSE response writer whose client stops reading. The
// first frame write blocks until release is called, which is exactly a full
// socket: the handler is stuck and the subscription buffer must absorb the
// rest. A real loopback socket cannot model this, because the kernel buffers
// megabytes of frames before a write ever blocks.
type stalledWriter struct {
	header  http.Header
	stalled chan struct{} // closed once the handler blocks on its first write
	gate    chan struct{} // closed by release; writes pass from then on
	once    sync.Once
	written chan string
}

func newStalledWriter(capacity int) *stalledWriter {
	return &stalledWriter{header: http.Header{}, stalled: make(chan struct{}),
		gate: make(chan struct{}), written: make(chan string, capacity)}
}

func (w *stalledWriter) Header() http.Header { return w.header }
func (w *stalledWriter) WriteHeader(int)     {}
func (w *stalledWriter) Flush()              {}

// Write blocks every frame until release, then hands it to the test.
func (w *stalledWriter) Write(p []byte) (int, error) {
	w.once.Do(func() { close(w.stalled) })
	<-w.gate
	w.written <- string(p)
	return len(p), nil
}

// release lets the stuck client read again.
func (w *stalledWriter) release() { close(w.gate) }

// nextWritten waits for the next frame the handler wrote after release.
func (w *stalledWriter) nextWritten(t *testing.T) string {
	t.Helper()
	select {
	case frame := <-w.written:
		return frame
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for a written frame")
	}
	return ""
}
