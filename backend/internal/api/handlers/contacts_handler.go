package handlers

import (
	"net/http"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// ContactsHandler serves recipient autocomplete suggestions for human sessions.
// gy_pat_ Agent tokens are rejected with 401 by Auth.Middleware.
type ContactsHandler struct {
	Repo    *repository.Repository
	Auth    *middleware.Authenticator
	Limiter *middleware.Limiter
}

// NewContactsHandler constructs a ContactsHandler with the general rate limiter.
func NewContactsHandler(repo *repository.Repository, auth *middleware.Authenticator) *ContactsHandler {
	return &ContactsHandler{Repo: repo, Auth: auth, Limiter: middleware.NewGeneralLimiter()}
}

// RegisterProtected mounts GET /api/v1/contacts/suggest behind the human session middleware.
func (h *ContactsHandler) RegisterProtected(mux *http.ServeMux) {
	mux.Handle("GET /api/v1/contacts/suggest", h.Auth.Middleware(h.Limiter.Middleware(handle(h.Suggest))))
}

type contactsSuggestResponse struct {
	Contacts []repository.ContactSuggestion `json:"contacts"`
}

// Suggest handles GET /api/v1/contacts/suggest?q=&limit=.
func (h *ContactsHandler) Suggest(w http.ResponseWriter, r *http.Request) *apiError {
	q := r.URL.Query().Get("q")
	limit := 0
	if rawLimit := r.URL.Query().Get("limit"); rawLimit != "" {
		parsed, ok := queryInt(rawLimit)
		if !ok {
			return fail(http.StatusBadRequest, "INVALID_QUERY", "limit must be an integer")
		}
		limit = parsed
	}
	contacts, err := h.Repo.SuggestContacts(r.Context(), middleware.UserID(r), q, limit)
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not suggest contacts")
	}
	middleware.WriteJSON(w, http.StatusOK, contactsSuggestResponse{Contacts: contacts})
	return nil
}
