package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"unicode/utf8"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const (
	// ErrCodeInvalidLocale answers a PATCH whose locale is not system, zh-CN or en-US.
	ErrCodeInvalidLocale = "ERR_INVALID_LOCALE"
	// ErrCodeInvalidPreferences answers a PATCH whose sidebar_order fails validation.
	ErrCodeInvalidPreferences = "ERR_INVALID_PREFERENCES"
)

// SidebarOrder stores the user's preferred order for aggregate views and accounts.
type SidebarOrder struct {
	Aggregate []string `json:"aggregate"`
	Accounts  []string `json:"accounts"`
}

// PreferencesHandler serves the caller's own interface preferences. Both
// routes are human sessions only; gy_pat_ Agent tokens get 401.
type PreferencesHandler struct {
	Repo    *repository.Repository
	Auth    *middleware.Authenticator
	Limiter *middleware.Limiter
}

// NewPreferencesHandler wires the handler with the general rate limiter.
func NewPreferencesHandler(repo *repository.Repository, auth *middleware.Authenticator) *PreferencesHandler {
	return &PreferencesHandler{Repo: repo, Auth: auth, Limiter: middleware.NewGeneralLimiter()}
}

// RegisterProtected mounts GET and PATCH /api/v1/preferences behind the
// session middleware and the general rate limiter.
func (h *PreferencesHandler) RegisterProtected(mux *http.ServeMux) {
	protect := func(fn func(http.ResponseWriter, *http.Request) *apiError) http.Handler {
		return h.Auth.Middleware(h.Limiter.Middleware(handle(fn)))
	}
	mux.Handle("GET /api/v1/preferences", protect(h.Get))
	mux.Handle("PATCH /api/v1/preferences", protect(h.Update))
}

type preferencesResponse struct {
	Locale       string       `json:"locale"`
	SidebarOrder SidebarOrder `json:"sidebar_order"`
}

type updatePreferencesRequest struct {
	Locale       *string       `json:"locale"`
	SidebarOrder *SidebarOrder `json:"sidebar_order"`
}

// Get returns {locale, sidebar_order} for the signed-in user.
func (h *PreferencesHandler) Get(w http.ResponseWriter, r *http.Request) *apiError {
	uid := middleware.UserID(r)
	user, err := h.Repo.GetUserByID(r.Context(), uid)
	if err != nil {
		return preferencesError(err)
	}
	raw, err := h.Repo.GetUserSidebarOrder(r.Context(), uid)
	if err != nil {
		return preferencesError(err)
	}
	middleware.WriteJSON(w, http.StatusOK, preferencesResponse{
		Locale:       user.Locale,
		SidebarOrder: parseSidebarOrder(raw),
	})
	return nil
}

// Update stores optional locale and/or sidebar_order and returns the updated preferences.
func (h *PreferencesHandler) Update(w http.ResponseWriter, r *http.Request) *apiError {
	var req updatePreferencesRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	if req.Locale == nil && req.SidebarOrder == nil {
		return fail(http.StatusBadRequest, ErrCodeInvalidLocale, "at least one preference field is required")
	}
	if req.Locale != nil && !repository.IsValidLocale(*req.Locale) {
		return fail(http.StatusBadRequest, ErrCodeInvalidLocale,
			"locale must be one of system, zh-CN, en-US")
	}
	if req.SidebarOrder != nil {
		if err := validateSidebarOrder(req.SidebarOrder); err != nil {
			return err
		}
	}

	uid := middleware.UserID(r)
	if req.Locale != nil {
		if err := h.Repo.UpdateUserLocale(r.Context(), uid, *req.Locale); err != nil {
			return preferencesError(err)
		}
	}
	if req.SidebarOrder != nil {
		norm := normalizeSidebarOrder(*req.SidebarOrder)
		raw, err := json.Marshal(norm)
		if err != nil {
			return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not encode preferences")
		}
		if err := h.Repo.UpdateUserSidebarOrder(r.Context(), uid, string(raw)); err != nil {
			return preferencesError(err)
		}
	}
	return h.Get(w, r)
}

func parseSidebarOrder(raw string) SidebarOrder {
	var out SidebarOrder
	if raw != "" && raw != "{}" {
		_ = json.Unmarshal([]byte(raw), &out)
	}
	return normalizeSidebarOrder(out)
}

func normalizeSidebarOrder(in SidebarOrder) SidebarOrder {
	if in.Aggregate == nil {
		in.Aggregate = []string{}
	}
	if in.Accounts == nil {
		in.Accounts = []string{}
	}
	return in
}

var allowedAggregateRoles = map[string]bool{
	"inbox": true, "starred": true, "sent": true, "drafts": true,
	"archive": true, "junk": true, "trash": true, "codes": true,
}

func validateSidebarOrder(order *SidebarOrder) *apiError {
	if len(order.Aggregate) > 20 {
		return fail(http.StatusBadRequest, ErrCodeInvalidPreferences, "aggregate order exceeds 20 items")
	}
	seenAgg := make(map[string]bool, len(order.Aggregate))
	for _, role := range order.Aggregate {
		if !allowedAggregateRoles[role] || seenAgg[role] {
			return fail(http.StatusBadRequest, ErrCodeInvalidPreferences, "invalid or duplicate aggregate role")
		}
		seenAgg[role] = true
	}
	if len(order.Accounts) > 100 {
		return fail(http.StatusBadRequest, ErrCodeInvalidPreferences, "accounts order exceeds 100 items")
	}
	seenAcc := make(map[string]bool, len(order.Accounts))
	for _, id := range order.Accounts {
		n := utf8.RuneCountInString(id)
		if n < 1 || n > 64 || seenAcc[id] {
			return fail(http.StatusBadRequest, ErrCodeInvalidPreferences, "invalid or duplicate account id")
		}
		seenAcc[id] = true
	}
	return nil
}

// preferencesError maps a repository failure onto the JSON envelope.
func preferencesError(err error) *apiError {
	switch {
	case errors.Is(err, repository.ErrNotFound):
		return fail(http.StatusUnauthorized, "UNAUTHORIZED", "unknown user")
	case errors.Is(err, repository.ErrInvalidArgument):
		return fail(http.StatusBadRequest, ErrCodeInvalidLocale, "the preference is not usable")
	}
	return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not access preferences")
}
