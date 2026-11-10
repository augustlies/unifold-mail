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
