package handlers

import (
	"net/http"
	"strings"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// updateAgentTokenRequest is the PATCH body. Every field is a pointer so an
// omitted field keeps its stored value (partial update semantics).
type updateAgentTokenRequest struct {
	Name                *string   `json:"name"`
	PermissionLevel     *string   `json:"permission_level"`
	AllowedAccountIDs   *[]string `json:"allowed_account_ids"`
	RequireSendApproval *bool     `json:"require_send_approval"`
	DailySendLimit      *int      `json:"daily_send_limit"`
	ExpiresAt           *int64    `json:"expires_at"`
}

// Update applies a partial change to one of the caller's tokens.
func (h *AgentTokenHandler) Update(w http.ResponseWriter, r *http.Request) *apiError {
	if err := guardHumanTokenAdmin(r); err != nil {
		return err
	}
	id := strings.TrimSpace(r.PathValue("id"))
	var req updateAgentTokenRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	userID := middleware.CurrentUserID(r)
	patch, apiErr := h.agentTokenPatch(r, userID, req)
	if apiErr != nil {
		return apiErr
	}
	updated, err := h.Repo.UpdateAgentToken(r.Context(), userID, id, patch)
	if err != nil {
		return agentTokenError(err, "could not update the agent token")
	}
	h.audit(r, userID, "agent_token.updated", updated)
	middleware.WriteJSON(w, http.StatusOK, updated)
	return nil
}

// Revoke stamps revoked_at so the next call with the token gets 401. Revoking
// an already revoked token succeeds again without a second audit entry.
func (h *AgentTokenHandler) Revoke(w http.ResponseWriter, r *http.Request) *apiError {
	if err := guardHumanTokenAdmin(r); err != nil {
		return err
	}
	id := strings.TrimSpace(r.PathValue("id"))
	userID := middleware.CurrentUserID(r)
	before, apiErr := h.ownedAgentToken(r, userID, id)
	if apiErr != nil {
		return apiErr
	}
	if before.RevokedAt > 0 {
		middleware.WriteJSON(w, http.StatusOK, before)
		return nil
	}
	if err := h.Repo.RevokeAgentToken(r.Context(), userID, id); err != nil {
		return agentTokenError(err, "could not revoke the agent token")
	}
	revoked, apiErr := h.ownedAgentToken(r, userID, id)
	if apiErr != nil {
		return apiErr
	}
	h.audit(r, userID, "agent_token.revoked", revoked)
	middleware.WriteJSON(w, http.StatusOK, revoked)
	return nil
}

// ownedAgentToken finds one token of userID; a foreign or unknown id is 404.
func (h *AgentTokenHandler) ownedAgentToken(r *http.Request, userID, id string) (*repository.AgentToken, *apiError) {
	tokens, err := h.Repo.ListAgentTokens(r.Context(), userID)
	if err != nil {
		return nil, agentTokenError(err, "could not load agent tokens")
	}
	for i := range tokens {
		if tokens[i].ID == id {
			return &tokens[i], nil
		}
	}
	return nil, fail(http.StatusNotFound, "NOT_FOUND", "not found")
}

// agentTokenPatch validates the PATCH body with the same rules as Create.
func (h *AgentTokenHandler) agentTokenPatch(r *http.Request, userID string, req updateAgentTokenRequest) (repository.AgentTokenPatch, *apiError) {
	patch := repository.AgentTokenPatch{
		RequireSendApproval: req.RequireSendApproval,
		ExpiresAt:           req.ExpiresAt,
	}
	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" {
			return patch, fail(http.StatusBadRequest, "INVALID_REQUEST", "name must not be empty")
		}
		patch.Name = &name
	}
	if req.PermissionLevel != nil {
		level := strings.TrimSpace(*req.PermissionLevel)
		if !repository.ValidAgentPermission(level) {
			return patch, fail(http.StatusBadRequest, "INVALID_REQUEST",
				"permission_level must be read, organize or send")
		}
		patch.PermissionLevel = &level
	}
	if req.DailySendLimit != nil && *req.DailySendLimit < 0 {
		return patch, fail(http.StatusBadRequest, "INVALID_REQUEST", "daily_send_limit must not be negative")
	}
	patch.DailySendLimit = req.DailySendLimit
	if req.ExpiresAt != nil {
		expiresAt := *req.ExpiresAt
		if expiresAt < 0 || (expiresAt > 0 && expiresAt <= time.Now().UnixMilli()) {
			return patch, fail(http.StatusBadRequest, "INVALID_REQUEST",
				"expires_at must be a future Unix millisecond timestamp, or 0 for no expiry")
		}
	}
	if req.AllowedAccountIDs != nil {
		// An explicit empty list would silently widen the token to every
		// mailbox, so a PATCH must name ["*"] to mean "all".
		if len(*req.AllowedAccountIDs) == 0 {
			return patch, fail(http.StatusBadRequest, "INVALID_REQUEST",
				`allowed_account_ids must be ["*"] or mailboxes you own`)
		}
		allowed, apiErr := h.ownedAccountIDs(r, userID, *req.AllowedAccountIDs)
		if apiErr != nil {
			return patch, apiErr
		}
		patch.AllowedAccountIDs = &allowed
	}
	if patch == (repository.AgentTokenPatch{}) {
		return patch, fail(http.StatusBadRequest, "INVALID_REQUEST", "no agent token field to update")
	}
	return patch, nil
}
