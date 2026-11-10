package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// ErrCodeAgentForbiddenTokenAdmin is returned whenever an Agent token reaches a
// token management endpoint: an Agent must never manage its own credentials.
const ErrCodeAgentForbiddenTokenAdmin = "ERR_AGENT_FORBIDDEN_TOKEN_ADMIN"

// AgentTokenHandler serves the human-only management of gy_pat_ Agent tokens.
// Routes accept both callers at the auth layer so that an Agent gets a clear
// 403 from guardHumanTokenAdmin instead of a 401.
type AgentTokenHandler struct {
	Repo    *repository.Repository
	Auth    *middleware.EitherAuthenticator
	Limiter *middleware.Limiter
}

// NewAgentTokenHandler wires the handler with the general rate limiter.
func NewAgentTokenHandler(repo *repository.Repository, auth *middleware.EitherAuthenticator) *AgentTokenHandler {
	return &AgentTokenHandler{Repo: repo, Auth: auth, Limiter: middleware.NewGeneralLimiter()}
}

// RegisterProtected mounts the list, create, update and revoke routes behind
// AuthenticateUserOrAgent and the general rate limiter.
func (h *AgentTokenHandler) RegisterProtected(mux *http.ServeMux) {
	protect := func(fn func(http.ResponseWriter, *http.Request) *apiError) http.Handler {
		return h.Auth.Middleware(h.Limiter.Middleware(handle(fn)))
	}
	mux.Handle("GET /api/v1/agent-tokens", protect(h.List))
	mux.Handle("POST /api/v1/agent-tokens", protect(h.Create))
	mux.Handle("PATCH /api/v1/agent-tokens/{id}", protect(h.Update))
	mux.Handle("DELETE /api/v1/agent-tokens/{id}", protect(h.Revoke))
}

// guardHumanTokenAdmin is the first step of every token handler.
func guardHumanTokenAdmin(r *http.Request) *apiError {
	if middleware.IsAgentCall(r) {
		return fail(http.StatusForbidden, ErrCodeAgentForbiddenTokenAdmin,
			"an agent token cannot manage agent tokens")
	}
	return nil
}

// createAgentTokenRequest is the POST body. Pointers tell "omitted" apart from
// an explicit zero value.
type createAgentTokenRequest struct {
	Name                string   `json:"name"`
	PermissionLevel     string   `json:"permission_level"`
	AllowedAccountIDs   []string `json:"allowed_account_ids"`
	RequireSendApproval *bool    `json:"require_send_approval"`
	DailySendLimit      *int     `json:"daily_send_limit"`
	ExpiresAt           *int64   `json:"expires_at"`
}

// createdAgentTokenView is the one response that carries the full plaintext.
// The embedded AgentToken keeps token_hash out via json:"-".
type createdAgentTokenView struct {
	*repository.AgentToken
	Token string `json:"token"`
}

// List returns the caller's tokens newest first, without hashes or plaintext.
func (h *AgentTokenHandler) List(w http.ResponseWriter, r *http.Request) *apiError {
	if err := guardHumanTokenAdmin(r); err != nil {
		return err
	}
	tokens, err := h.Repo.ListAgentTokens(r.Context(), middleware.CurrentUserID(r))
	if err != nil {
		return agentTokenError(err, "could not list agent tokens")
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"tokens": tokens})
	return nil
}

// Create validates the request, issues a token and returns its plaintext once.
func (h *AgentTokenHandler) Create(w http.ResponseWriter, r *http.Request) *apiError {
	if err := guardHumanTokenAdmin(r); err != nil {
		return err
	}
	var req createAgentTokenRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	userID := middleware.CurrentUserID(r)
	in, apiErr := h.newAgentTokenInput(r, userID, req)
	if apiErr != nil {
		return apiErr
	}
	created, err := h.Repo.CreateAgentToken(r.Context(), userID, in)
	if err != nil {
		return agentTokenError(err, "could not create the agent token")
	}
	h.audit(r, userID, "agent_token.created", created.Token)
	middleware.WriteJSON(w, http.StatusCreated,
		createdAgentTokenView{AgentToken: created.Token, Token: created.Plaintext})
	return nil
}

// newAgentTokenInput checks the request and applies the handler defaults. An
// omitted require_send_approval means true: the repository's bool zero value
// would silently make the token send without human review.
func (h *AgentTokenHandler) newAgentTokenInput(r *http.Request, userID string, req createAgentTokenRequest) (repository.NewAgentToken, *apiError) {
	in := repository.NewAgentToken{
		Name:                strings.TrimSpace(req.Name),
		PermissionLevel:     strings.TrimSpace(req.PermissionLevel),
		RequireSendApproval: true,
	}
	if in.Name == "" {
		return in, fail(http.StatusBadRequest, "INVALID_REQUEST", "name is required")
	}
	if !repository.ValidAgentPermission(in.PermissionLevel) {
		return in, fail(http.StatusBadRequest, "INVALID_REQUEST",
			"permission_level must be read, organize or send")
	}
	if req.RequireSendApproval != nil {
		in.RequireSendApproval = *req.RequireSendApproval
	}
	if req.DailySendLimit != nil {
		if *req.DailySendLimit < 0 {
			return in, fail(http.StatusBadRequest, "INVALID_REQUEST", "daily_send_limit must not be negative")
		}
		in.DailySendLimit = *req.DailySendLimit
	}
	if req.ExpiresAt != nil {
		// expires_at is Unix milliseconds; 0 means "never expires". Anything
		// else must lie strictly in the future, otherwise the caller could
		// create a token that is already expired or bypass the expiry rule.
		expiresAt := *req.ExpiresAt
		if expiresAt < 0 || (expiresAt > 0 && expiresAt <= time.Now().UnixMilli()) {
			return in, fail(http.StatusBadRequest, "INVALID_REQUEST",
				"expires_at must be a future Unix millisecond timestamp, or 0 for no expiry")
		}
		in.ExpiresAt = expiresAt
	}
	allowed, apiErr := h.ownedAccountIDs(r, userID, req.AllowedAccountIDs)
	if apiErr != nil {
		return in, apiErr
	}
	in.AllowedAccountIDs = allowed
	return in, nil
}

// ownedAccountIDs accepts ["*"] (or an omitted list, which the repository turns
// into ["*"]) or a list of mailbox ids that all belong to userID.
func (h *AgentTokenHandler) ownedAccountIDs(r *http.Request, userID string, ids []string) ([]string, *apiError) {
	if len(ids) == 0 {
		return nil, nil
	}
	if len(ids) == 1 && strings.TrimSpace(ids[0]) == "*" {
		return []string{"*"}, nil
	}
	accounts, err := h.Repo.ListAccounts(r.Context(), userID)
	if err != nil {
		return nil, agentTokenError(err, "could not load mailboxes")
	}
	owned := make(map[string]struct{}, len(accounts))
	for _, account := range accounts {
		owned[account.ID] = struct{}{}
	}
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if _, ok := owned[id]; !ok {
			return nil, fail(http.StatusBadRequest, "INVALID_REQUEST",
				`allowed_account_ids must be ["*"] or mailboxes you own`)
		}
		out = append(out, id)
	}
	return out, nil
}

// audit records a token change. The detail holds the 12-character prefix and
// the configuration only, never the plaintext token (AGENTS.md 铁律 6).
func (h *AgentTokenHandler) audit(r *http.Request, userID, action string, t *repository.AgentToken) {
	detail, err := json.Marshal(map[string]any{
		"token_id": t.ID, "token_prefix": t.TokenPrefix, "name": t.Name,
		"permission_level": t.PermissionLevel, "allowed_account_ids": t.AllowedAccountIDs,
		"require_send_approval": t.RequireSendApproval, "daily_send_limit": t.DailySendLimit,
		"expires_at": t.ExpiresAt})
	if err != nil {
		detail = []byte("{}")
	}
	_, _ = h.Repo.InsertAuditLog(r.Context(), userID, repository.NewAuditLog{
		ActorType: repository.ActorUser, ActorID: userID, Action: action,
		TargetType: "agent_token", TargetID: t.ID,
		IPAddress: middleware.ClientIP(r), DetailJSON: string(detail)})
}

// agentTokenError maps a repository failure onto the JSON envelope.
func agentTokenError(err error, message string) *apiError {
	switch {
	case errors.Is(err, repository.ErrNotFound):
		return fail(http.StatusNotFound, "NOT_FOUND", "not found")
	case errors.Is(err, repository.ErrInvalidArgument):
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "the agent token settings are not valid")
	default:
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", message)
	}
}
