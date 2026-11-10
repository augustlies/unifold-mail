package middleware

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Agent permission levels, ordered read < organize < send. They mirror the
// agent_tokens.permission_level values of docs/BLUEPRINT.md 3.11.
const (
	AgentPermissionRead     = repository.AgentPermissionRead
	AgentPermissionOrganize = repository.AgentPermissionOrganize
	AgentPermissionSend     = repository.AgentPermissionSend
)

// Agent scope error codes returned to HTTP and MCP callers.
const (
	ErrCodeAgentForbiddenPermission = "ERR_AGENT_FORBIDDEN_PERMISSION"
	ErrCodeAgentForbiddenAccount    = "ERR_AGENT_FORBIDDEN_ACCOUNT"
)

// Agent scope errors. They are wrapped by the HTTP helpers below and returned
// as-is by the context helpers, so the MCP server can map them to its own
// error payloads without re-implementing the rules.
var (
	ErrAgentForbiddenPermission = errors.New("agent token permission level is too low")
	ErrAgentForbiddenAccount    = errors.New("account is outside the agent token whitelist")
)

// agentPermissionRank orders the three levels; unknown levels rank below read
// so a corrupted row can never grant access.
func agentPermissionRank(level string) int {
	switch strings.ToLower(strings.TrimSpace(level)) {
	case AgentPermissionRead:
		return 1
	case AgentPermissionOrganize:
		return 2
	case AgentPermissionSend:
		return 3
	}
	return 0
}

// AgentPermissionAllows reports whether a token holding have may perform an
// action that requires want (read < organize < send).
func AgentPermissionAllows(have, want string) bool {
	required := agentPermissionRank(want)
	return required > 0 && agentPermissionRank(have) >= required
}

// RequireAgentPermission guards an HTTP route with a minimum permission level.
// Human sessions pass through untouched; Agent calls must hold at least level.
func RequireAgentPermission(level string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if err := CheckAgentPermission(r.Context(), level); err != nil {
				WriteError(w, http.StatusForbidden, ErrCodeAgentForbiddenPermission,
					"agent token permission level is too low for this operation")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// CheckAgentPermission is the context-only form of RequireAgentPermission, for
// MCP tools that never see an *http.Request.
func CheckAgentPermission(ctx context.Context, level string) error {
	agent, ok := AgentFromCtx(ctx)
	if !ok {
		return nil
	}
	if !AgentPermissionAllows(agent.PermissionLevel, level) {
		return ErrAgentForbiddenPermission
	}
	return nil
}

// CheckAccountAllowed guards a single mailbox. Human sessions are only bound by
// the existing ownership checks, so they always pass here.
func CheckAccountAllowed(r *http.Request, accountID string) error {
	if r == nil {
		return nil
	}
	return CheckAccountAllowedCtx(r.Context(), accountID)
}

// CheckAccountAllowedCtx is the context-only form of CheckAccountAllowed.
func CheckAccountAllowedCtx(ctx context.Context, accountID string) error {
	agent, ok := AgentFromCtx(ctx)
	if !ok {
		return nil
	}
	if agent.AllowsAllAccounts() {
		return nil
	}
	want := normalizeAccountRef(accountID)
	if want == "" {
		return ErrAgentForbiddenAccount
	}
	for _, allowed := range agent.AllowedAccountIDs {
		if normalizeAccountRef(allowed) == want {
			return nil
		}
	}
	return ErrAgentForbiddenAccount
}

// FilterAllowedAccountIDs keeps only the ids the caller may reach, preserving
// the input order. Human sessions get the list back unchanged.
func FilterAllowedAccountIDs(r *http.Request, ids []string) []string {
	if r == nil {
		return ids
	}
	return FilterAllowedAccountIDsCtx(r.Context(), ids)
}

// FilterAllowedAccountIDsCtx is the context-only form of
// FilterAllowedAccountIDs, used by batch operations such as organize_emails.
func FilterAllowedAccountIDsCtx(ctx context.Context, ids []string) []string {
	agent, ok := AgentFromCtx(ctx)
	if !ok || agent.AllowsAllAccounts() {
		return ids
	}
	allowed := make(map[string]struct{}, len(agent.AllowedAccountIDs))
	for _, id := range agent.AllowedAccountIDs {
		if key := normalizeAccountRef(id); key != "" {
			allowed[key] = struct{}{}
		}
	}
	kept := make([]string, 0, len(ids))
	for _, id := range ids {
		if _, ok := allowed[normalizeAccountRef(id)]; ok {
			kept = append(kept, id)
		}
	}
	return kept
}

// normalizeAccountRef makes id and email-address comparisons case- and
// whitespace-insensitive.
func normalizeAccountRef(value string) string {
	return strings.ToLower(strings.TrimSpace(value))
}
