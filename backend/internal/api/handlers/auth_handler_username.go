package handlers

import (
	"errors"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const (
	// MinUsernameLen is the minimum length in runes for a login username.
	MinUsernameLen = 3
	// MaxUsernameLen is the maximum length in runes for a login username.
	MaxUsernameLen = 64
)

type changeUsernameRequest struct {
	CurrentPassword string `json:"current_password"`
	NewUsername     string `json:"new_username"`
}

func isValidUsername(s string) bool {
	n := utf8.RuneCountInString(s)
	if n < MinUsernameLen || n > MaxUsernameLen {
		return false
	}
	for _, r := range s {
		if unicode.IsControl(r) {
			return false
		}
	}
	return true
}

// ChangeUsername verifies the current password and updates the login username
// while keeping all active sessions valid.
func (h *AuthHandler) ChangeUsername(w http.ResponseWriter, r *http.Request) *apiError {
	var req changeUsernameRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	userID := middleware.UserID(r)
	user, err := h.Repo.GetUserByID(r.Context(), userID)
	if err != nil {
		return fail(http.StatusUnauthorized, "UNAUTHORIZED", "unknown user")
	}
	ip := middleware.ClientIP(r)
	ok, err := crypto.VerifyPassword(req.CurrentPassword, user.PasswordHash)
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "stored password hash is unreadable")
	}
	if !ok {
		h.LoginLimiter.Failure(ip)
		return fail(http.StatusForbidden, "INVALID_CREDENTIALS", "invalid current password")
	}
	h.LoginLimiter.Success(ip)

	trimmed := strings.TrimSpace(req.NewUsername)
	if !isValidUsername(trimmed) {
		return fail(http.StatusBadRequest, "INVALID_USERNAME",
			"new username must be 3-64 characters and contain no control characters")
	}
	if trimmed == user.Username {
		return fail(http.StatusBadRequest, "USERNAME_UNCHANGED",
			"new username must be different from the current username")
	}
	if err := h.Repo.UpdateUsername(r.Context(), userID, trimmed); err != nil {
		if errors.Is(err, repository.ErrConflict) {
			return fail(http.StatusConflict, "USERNAME_TAKEN", "username is already taken")
		}
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not update username")
	}
	h.audit(r, userID, "auth.username_changed", map[string]any{
		"old_username": user.Username,
		"new_username": trimmed,
	})
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"username": trimmed,
	})
	return nil
}
