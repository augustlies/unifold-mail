package handlers

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func (h *AuthHandler) Refresh(w http.ResponseWriter, r *http.Request) *apiError {
	var req struct {
		RefreshToken string `json:"refresh_token"`
	}
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	tokens, err := h.Auth.Refresh(r.Context(), req.RefreshToken)
	if err != nil {
		return fail(http.StatusUnauthorized, "INVALID_REFRESH_TOKEN",
			"the refresh token is invalid, expired or revoked")
	}
	middleware.WriteJSON(w, http.StatusOK, tokenPayload(tokens))
	return nil
}

func (h *AuthHandler) Logout(w http.ResponseWriter, r *http.Request) *apiError {
	userID := middleware.UserID(r)
	if sessionID := middleware.SessionID(r); sessionID != "" {
		err := h.Repo.RevokeSession(r.Context(), userID, sessionID)
		if err != nil && !errors.Is(err, repository.ErrNotFound) {
			return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not revoke session")
		}
	}
	h.Auth.ClearCookies(w)
	h.audit(r, userID, "auth.logout", nil)
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"logged_out": true})
	return nil
}

// Session returns the current authenticated human user's identity and session expiry.
func (h *AuthHandler) Session(w http.ResponseWriter, r *http.Request) *apiError {
	userID := middleware.UserID(r)
	user, err := h.Repo.GetUserByID(r.Context(), userID)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return fail(http.StatusUnauthorized, "UNAUTHORIZED", "unauthorized")
		}
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not load user")
	}
	sid := middleware.SessionID(r)
	sess, err := h.Repo.SessionByID(r.Context(), userID, sid)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return fail(http.StatusUnauthorized, "UNAUTHORIZED", "session not found")
		}
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not load session")
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"username":   user.Username,
		"role":       user.Role,
		"expires_at": sess.ExpiresAt,
	})
	return nil
}

// audit records an authentication event; details carry no credentials.
func (h *AuthHandler) audit(r *http.Request, userID, action string, detail map[string]any) {
	raw := "{}"
	if len(detail) > 0 {
		if encoded, err := json.Marshal(detail); err == nil {
			raw = string(encoded)
		}
	}
	_, _ = h.Repo.InsertAuditLog(r.Context(), userID, repository.NewAuditLog{
		ActorType: repository.ActorUser, Action: action,
		IPAddress: middleware.ClientIP(r), DetailJSON: raw})
}
