package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// DraftStore is the drafts surface the handler needs. Every method takes the
// user id first, so a draft of another tenant is invisible (AGENTS.md 铁律 3).
type DraftStore interface {
	CreateOrUpdateDraft(ctx context.Context, userID string, draft repository.Draft) (*repository.Draft, error)
	GetDraft(ctx context.Context, userID, id string) (*repository.Draft, error)
	ListDrafts(ctx context.Context, userID string) ([]repository.Draft, error)
	DeleteDraft(ctx context.Context, userID, id string) error
}

// DraftRequest is the body of POST /api/v1/drafts. An empty id creates a new
// draft; a set one updates it, which is what the composer's autosave sends.
type DraftRequest struct {
	ID                 string   `json:"id"`
	AccountID          string   `json:"account_id"`
	InReplyToMessageID string   `json:"in_reply_to_message_id"`
	To                 []string `json:"to"`
	CC                 []string `json:"cc"`
	BCC                []string `json:"bcc"`
	Subject            string   `json:"subject"`
	BodyText           string   `json:"body_text"`
	BodyHTML           string   `json:"body_html"`
}

// DraftHandler serves the compose buffers. A draft never leaves the local
// database until the user sends it, so nothing here touches a mailbox.
type DraftHandler struct {
	Repo    *repository.Repository
	Auth    *middleware.Authenticator
	Limiter *middleware.Limiter
	Store   DraftStore
}

// NewDraftHandler wires the production defaults; tests may replace Store.
func NewDraftHandler(repo *repository.Repository, auth *middleware.Authenticator, store DraftStore) *DraftHandler {
	return &DraftHandler{Repo: repo, Auth: auth, Limiter: middleware.NewGeneralLimiter(), Store: store}
}

// RegisterProtected mounts the draft routes behind session/JWT auth and the
// general rate limiter.
func (h *DraftHandler) RegisterProtected(mux *http.ServeMux) {
	protect := func(fn func(http.ResponseWriter, *http.Request) *apiError) http.Handler {
		return h.Auth.Middleware(h.Limiter.Middleware(handle(fn)))
	}
	mux.Handle("GET /api/v1/drafts", protect(h.List))
	mux.Handle("POST /api/v1/drafts", protect(h.Save))
	mux.Handle("DELETE /api/v1/drafts/{id}", protect(h.Delete))
}

// List returns every draft of the caller, most recently edited first.
func (h *DraftHandler) List(w http.ResponseWriter, r *http.Request) *apiError {
	if h.Store == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "drafts are not configured")
	}
	drafts, err := h.Store.ListDrafts(r.Context(), middleware.UserID(r))
	if err != nil {
		return draftError(err, "could not list the drafts")
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"drafts": drafts, "total": len(drafts)})
	return nil
}

// Save creates a draft, or updates it when the request carries its id. The
// response is the stored draft, so the composer can keep the id it now has.
func (h *DraftHandler) Save(w http.ResponseWriter, r *http.Request) *apiError {
	if h.Store == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "drafts are not configured")
	}
	var input DraftRequest
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "the draft body is not valid JSON")
	}
	draft, err := h.Store.CreateOrUpdateDraft(r.Context(), middleware.UserID(r), repository.Draft{
		ID:                 strings.TrimSpace(input.ID),
		AccountID:          strings.TrimSpace(input.AccountID),
		InReplyToMessageID: strings.TrimSpace(input.InReplyToMessageID),
		To:                 input.To, CC: input.CC, BCC: input.BCC,
		Subject: input.Subject, BodyText: input.BodyText, BodyHTML: input.BodyHTML,
	})
	if err != nil {
		return draftError(err, "could not save the draft")
	}
	status := http.StatusCreated
	if strings.TrimSpace(input.ID) != "" {
		status = http.StatusOK
	}
	middleware.WriteJSON(w, status, map[string]any{"draft": draft})
	return nil
}

// Delete removes one draft of the caller.
func (h *DraftHandler) Delete(w http.ResponseWriter, r *http.Request) *apiError {
	if h.Store == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "drafts are not configured")
	}
	id := r.PathValue("id")
	if strings.TrimSpace(id) == "" {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "draft id is required")
	}
	if err := h.Store.DeleteDraft(r.Context(), middleware.UserID(r), id); err != nil {
		return draftError(err, "could not delete the draft")
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true, "id": id})
	return nil
}

// draftError maps a repository failure onto the JSON envelope. A missing row
// and another tenant's row are both 404, so an id never reveals whether it
// exists elsewhere (AGENTS.md 铁律 3).
func draftError(err error, message string) *apiError {
	switch {
	case errors.Is(err, repository.ErrNotFound):
		return fail(http.StatusNotFound, "NOT_FOUND", "not found")
	case errors.Is(err, repository.ErrInvalidArgument):
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "the request is not usable")
	default:
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", message)
	}
}
