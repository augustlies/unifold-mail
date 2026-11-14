package handlers

import (
	"net/http"
	"unicode/utf8"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// MinLoginPasswordLen is the minimum length in runes for a new login password.
const MinLoginPasswordLen = 12

type changePasswordRequest struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password"`
}

// ChangePassword verifies the current password, replaces the stored Argon2id
// hash, revokes every session of the user and clears the browser cookies.
func (h *AuthHandler) ChangePassword(w http.ResponseWriter, r *http.Request) *apiError {
	var req changePasswordRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	userID := middleware.UserID(r)
	if _, apiErr := h.verifyCurrentPassword(r, userID, req.CurrentPassword); apiErr != nil {
		return apiErr
	}

	if utf8.RuneCountInString(req.NewPassword) < MinLoginPasswordLen || req.NewPassword == req.CurrentPassword {
		return fail(http.StatusBadRequest, "PASSWORD_TOO_WEAK",
			"new password must be at least 12 characters and different from the current password")
	}
	hash, err := crypto.HashPassword(req.NewPassword)
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not hash new password")
	}
	if err := h.Repo.UpdatePassword(r.Context(), userID, hash); err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not update password")
	}
	revoked, err := h.Repo.RevokeAllSessions(r.Context(), userID)
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not revoke sessions")
	}
	h.Auth.ClearCookies(w)
	h.audit(r, userID, "auth.password_changed", map[string]any{"sessions_revoked": revoked})
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"password_changed": true,
		"sessions_revoked": revoked,
	})
	return nil
}

// verifyCurrentPassword loads the signed-in user and checks the supplied
// current password, counting a mismatch against the caller's IP in the login
// limiter and clearing that count on success. Shared by the password and
// username changes; errors never carry the password or its hash.
func (h *AuthHandler) verifyCurrentPassword(r *http.Request, userID, current string) (*repository.User, *apiError) {
	user, err := h.Repo.GetUserByID(r.Context(), userID)
	if err != nil {
		return nil, fail(http.StatusUnauthorized, "UNAUTHORIZED", "unknown user")
	}
	ip := middleware.ClientIP(r)
	ok, err := crypto.VerifyPassword(current, user.PasswordHash)
	if err != nil {
		return nil, fail(http.StatusInternalServerError, "INTERNAL_ERROR", "stored password hash is unreadable")
	}
	if !ok {
		h.LoginLimiter.Failure(ip)
		return nil, fail(http.StatusForbidden, "INVALID_CREDENTIALS", "invalid current password")
	}
	h.LoginLimiter.Success(ip)
	return user, nil
}

// RevokeAllSessions deletes every Web cookie and mobile refresh session of the
// caller and clears the browser cookies.
func (h *AuthHandler) RevokeAllSessions(w http.ResponseWriter, r *http.Request) *apiError {
	userID := middleware.UserID(r)
	revoked, err := h.Repo.RevokeAllSessions(r.Context(), userID)
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not revoke sessions")
	}
	h.Auth.ClearCookies(w)
	h.audit(r, userID, "auth.sessions_revoked_all", map[string]any{"sessions_revoked": revoked})
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"sessions_revoked": revoked,
	})
	return nil
}
