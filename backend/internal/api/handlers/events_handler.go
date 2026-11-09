package handlers

import (
	"fmt"
	"net/http"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/events"
)

// SSE policy (M3-T03): the stream is one long-lived response per device, so it
// must cost almost nothing when idle and must never hold a frame hostage.
const (
	// EventsPingInterval is the keep-alive cadence. It sits below every
	// common proxy idle timeout, so a quiet mailbox never loses its stream.
	EventsPingInterval = 25 * time.Second
	// eventsPingFrame is the comment frame a proxy forwards but a client
	// ignores.
	eventsPingFrame = ": ping\n\n"
)

// EventsHandler serves the server-sent event stream of one user.
type EventsHandler struct {
	Auth *middleware.Authenticator
	Hub  *events.Hub
	// PingInterval is the keep-alive cadence; zero means EventsPingInterval.
	PingInterval time.Duration
}

// NewEventsHandler wires the handler; a nil hub builds its own.
func NewEventsHandler(auth *middleware.Authenticator, hub *events.Hub) *EventsHandler {
	if hub == nil {
		hub = events.NewHub()
	}
	return &EventsHandler{Auth: auth, Hub: hub, PingInterval: EventsPingInterval}
}

// RegisterProtected mounts the stream behind session/JWT auth. The limiter is
// deliberately not applied: one connection per device is the whole point, and
// the hub bounds its cost.
func (h *EventsHandler) RegisterProtected(mux *http.ServeMux) {
	mux.Handle("GET /api/v1/events", h.Auth.Middleware(http.HandlerFunc(h.Stream)))
}

// Stream holds one SSE connection open for the caller and writes every event
// of their user as it arrives. It returns when the client disconnects, when
// the hub closes, or when the response writer cannot take a frame.
func (h *EventsHandler) Stream(w http.ResponseWriter, r *http.Request) {
	userID := middleware.UserID(r)
	if userID == "" {
		middleware.WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "authentication is required")
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		middleware.WriteError(w, http.StatusInternalServerError, "INTERNAL_ERROR",
			"streaming is not supported by this server")
		return
	}

	sub := h.Hub.Subscribe(r.Context(), userID)
	defer sub.Cancel()

	writeHeaders(w)
	// The first flush commits the headers, so a client knows the stream is up
	// even before the first event or ping.
	flusher.Flush()

	interval := h.PingInterval
	if interval <= 0 {
		interval = EventsPingInterval
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ticker.C:
			if _, err := fmt.Fprint(w, eventsPingFrame); err != nil {
				return
			}
			flusher.Flush()
		case frame, ok := <-sub.Frames:
			if !ok {
				return
			}
			if _, err := w.Write(frame); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

// writeHeaders sets the SSE response headers. X-Accel-Buffering stops nginx
// from holding the frames back, which would turn a live stream into a batch.
func writeHeaders(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.Header().Set("X-Content-Type-Options", "nosniff")
}
