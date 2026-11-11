package handlers

import (
	"errors"
	"net/http"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// ErrCodeInvalidLocale answers a PATCH whose locale is not system, zh-CN or en-US.
const ErrCodeInvalidLocale = "ERR_INVALID_LOCALE"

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

type preferencesBody struct {
	Locale string `json:"locale"`
}

// Get returns {locale} for the signed-in user.
func (h *PreferencesHandler) Get(w http.ResponseWriter, r *http.Request) *apiError {
	user, err := h.Repo.GetUserByID(r.Context(), middleware.UserID(r))
	if err != nil {
		return preferencesError(err)
	}
	middleware.WriteJSON(w, http.StatusOK, preferencesBody{Locale: user.Locale})
	return nil
}

// Update stores the new locale and returns the updated {locale}.
func (h *PreferencesHandler) Update(w http.ResponseWriter, r *http.Request) *apiError {
	var req preferencesBody
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	if !repository.IsValidLocale(req.Locale) {
		return fail(http.StatusBadRequest, ErrCodeInvalidLocale,
			"locale must be one of system, zh-CN, en-US")
	}
	if err := h.Repo.UpdateUserLocale(r.Context(), middleware.UserID(r), req.Locale); err != nil {
		return preferencesError(err)
	}
	middleware.WriteJSON(w, http.StatusOK, preferencesBody{Locale: req.Locale})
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
