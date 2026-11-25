package handlers

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
)

// BatchActionStore is the queue surface the handler needs. ApplyBatchAction
// does the optimistic update and the sync_actions insert in one transaction.
type BatchActionStore interface {
	ApplyBatchAction(ctx context.Context, userID string, messageIDs []string, actionType string, targetFolderID string) error
}

// ActionRequest is the body of POST /api/v1/messages/batch-action. The action
// is the lower-case REST spelling; the repository normalises it to its enum.
type ActionRequest struct {
	MessageIDs     []string `json:"message_ids"`
	Action         string   `json:"action"`
	TargetFolderID string   `json:"target_folder_id"`
}

// ActionHandler serves the batch organise endpoint. The local state changes
// first, the IMAP write is queued, and every other device learns about it
// through the event hub.
type ActionHandler struct {
	Repo    *repository.Repository
	Auth    *middleware.Authenticator
	Limiter *middleware.Limiter
	Store   BatchActionStore
	Hub     *events.Hub
	// Wake nudges the account's IMAP Worker to consume the queue. It is nil
	// when no Worker is wired, in which case the next sync picks the rows up.
	Wake func(userID, accountID string)
}

// NewActionHandler wires the handler; a nil hub builds its own and a nil store
// falls back to repo.
func NewActionHandler(repo *repository.Repository, auth *middleware.Authenticator,
	store BatchActionStore, hub *events.Hub) *ActionHandler {
	if store == nil && repo != nil {
		store = repo
	}
	if hub == nil {
		hub = events.NewHub()
	}
	return &ActionHandler{Repo: repo, Auth: auth, Limiter: middleware.NewGeneralLimiter(),
		Store: store, Hub: hub}
}

// RegisterProtected mounts the batch action route behind session/JWT auth and
// the general rate limiter.
func (h *ActionHandler) RegisterProtected(mux *http.ServeMux) {
	protect := func(fn func(http.ResponseWriter, *http.Request) *apiError) http.Handler {
		return h.Auth.Middleware(h.Limiter.Middleware(handle(fn)))
	}
	mux.Handle("POST /api/v1/messages/batch-action", protect(h.BatchAction))
	mux.Handle("POST /api/v1/messages/{id}/recategorize", protect(h.Recategorize))
	mux.Handle("POST /api/v1/messages/{id}/not-junk", protect(h.NotJunk))
	mux.Handle("GET /api/v1/sender-rules", protect(h.ListSenderRules))
	mux.Handle("DELETE /api/v1/sender-rules/{id}", protect(h.DeleteSenderRule))
}

// batchActions is the REST spelling of every action ApplyBatchAction accepts.
var batchActions = map[string]bool{
	"mark_read": true, "mark_unread": true, "star": true, "unstar": true,
	"archive": true, "trash": true, "move": true, "delete_permanently": true,
}

// BatchAction applies one organise action to a set of messages, queues the
// remote write, wakes the Worker and broadcasts message.updated to the user's
// other devices.
func (h *ActionHandler) BatchAction(w http.ResponseWriter, r *http.Request) *apiError {
	if h.Store == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "batch actions are not configured")
	}
	var input ActionRequest
	if !middleware.DecodeJSON(w, r, &input) {
		return nil
	}
	action := strings.ToLower(strings.TrimSpace(input.Action))
	if !batchActions[action] {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "unknown action")
	}
	target := strings.TrimSpace(input.TargetFolderID)
	if action == "move" && target == "" {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "target_folder_id is required for move")
	}
	ids := cleanIDs(input.MessageIDs)
	if len(ids) == 0 {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "at least one message id is required")
	}
	userID := middleware.UserID(r)
	var accounts []string
	if h.Wake != nil && h.Repo != nil {
		accounts = h.affectedAccounts(r.Context(), userID, ids)
	}
	if err := h.Store.ApplyBatchAction(r.Context(), userID, ids, action, target); err != nil {
		return actionError(err, "could not apply the action")
	}
	for _, accountID := range accounts {
		h.Wake(userID, accountID)
	}
	h.Hub.Publish(events.Event{
		Type: events.TypeMessageUpdated, UserID: userID,
		Data: map[string]any{"message_ids": ids, "action": action, "target_folder_id": target},
	})
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"applied": true, "action": action, "count": len(ids)})
	return nil
}

// affectedAccounts resolves the accounts the batch touches before
// ApplyBatchAction runs (so DELETE_PERMANENTLY rows are still readable).
func (h *ActionHandler) affectedAccounts(ctx context.Context, userID string, ids []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, id := range ids {
		msg, err := h.Repo.GetMessage(ctx, userID, id)
		if err != nil || msg == nil || seen[msg.AccountID] {
			continue
		}
		seen[msg.AccountID] = true
		out = append(out, msg.AccountID)
	}
	return out
}

// cleanIDs trims and drops empty ids, so a client that sends ["a", ""] does
// not make the batch fail on a blank entry.
func cleanIDs(ids []string) []string {
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		if value := strings.TrimSpace(id); value != "" {
			out = append(out, value)
		}
	}
	return out
}

// actionError maps a repository failure onto the JSON envelope. A message of
// another tenant is a 404, so an id never reveals whether it exists elsewhere
// (AGENTS.md 铁律 3).
func actionError(err error, message string) *apiError {
	switch {
	case errors.Is(err, repository.ErrNotFound):
		return fail(http.StatusNotFound, "NOT_FOUND", "not found")
	case errors.Is(err, repository.ErrInvalidArgument):
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "the request is not usable")
	default:
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", message)
	}
}
