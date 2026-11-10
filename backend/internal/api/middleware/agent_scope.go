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
	// ErrCodeAgentForbiddenPermanentDelete is returned whenever an Agent batch
	// contains delete_permanently, whatever its permission level.
	ErrCodeAgentForbiddenPermanentDelete = "ERR_AGENT_FORBIDDEN_PERMANENT_DELETE"
	ErrCodeAgentForbiddenFolder          = "ERR_AGENT_FORBIDDEN_FOLDER"
)

// ActionDeletePermanently is the REST and MCP spelling of the permanent delete
// action that Agent tokens may never request.
const ActionDeletePermanently = "delete_permanently"

// AgentHiddenFolderRoles are the folder roles an Agent never sees: deleted and
// spam mail are where hostile prompts most often hide.
var AgentHiddenFolderRoles = []string{"trash", "junk"}

// Agent scope errors. They are wrapped by the HTTP helpers below and returned
// as-is by the context helpers, so the MCP server can map them to its own
// error payloads without re-implementing the rules.
var (
	ErrAgentForbiddenPermission = errors.New("agent token permission level is too low")
	ErrAgentForbiddenAccount    = errors.New("account is outside the agent token whitelist")
	// ErrAgentForbiddenPermanentDelete rejects the whole batch it appears in.
	ErrAgentForbiddenPermanentDelete = errors.New("agent tokens may not delete messages permanently")
	// ErrAgentForbiddenFolder answers an explicit request for trash or junk.
	ErrAgentForbiddenFolder = errors.New("agent tokens may not read trash or junk folders")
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

// RejectAgentPermanentDelete refuses the whole batch when an Agent asks for a
// permanent delete, so no sibling action of the same request runs either.
// Callers must invoke it before executing any action. Human sessions pass.
func RejectAgentPermanentDelete(r *http.Request, actions []string) error {
	if r == nil {
		return nil
	}
	return RejectAgentPermanentDeleteCtx(r.Context(), actions)
}

// RejectAgentPermanentDeleteCtx is the context-only form for MCP tools.
func RejectAgentPermanentDeleteCtx(ctx context.Context, actions []string) error {
	if _, ok := AgentFromCtx(ctx); !ok {
		return nil
	}
	for _, action := range actions {
		if normalizeActionName(action) == ActionDeletePermanently {
			return ErrAgentForbiddenPermanentDelete
		}
	}
	return nil
}

// normalizeActionName folds case, spaces and hyphens so "DELETE_PERMANENTLY"
// or "delete-permanently" cannot slip past the guard.
func normalizeActionName(action string) string {
	action = strings.ToLower(strings.TrimSpace(action))
	return strings.NewReplacer("-", "_", " ", "_").Replace(action)
}

// AgentFolderGuard hides trash and junk mail from Agent callers. The zero value
// (human session) changes nothing.
type AgentFolderGuard struct{ agent bool }

// AgentFolderFilter returns the folder guard of an HTTP request.
func AgentFolderFilter(r *http.Request) AgentFolderGuard {
	if r == nil {
		return AgentFolderGuard{}
	}
	return AgentFolderFilterCtx(r.Context())
}

// AgentFolderFilterCtx returns the folder guard carried by ctx.
func AgentFolderFilterCtx(ctx context.Context) AgentFolderGuard {
	_, ok := AgentFromCtx(ctx)
	return AgentFolderGuard{agent: ok}
}

// Active reports whether the guard restricts anything.
func (g AgentFolderGuard) Active() bool { return g.agent }

// AllowsRole reports whether mail in a folder of this role may be shown.
func (g AgentFolderGuard) AllowsRole(role string) bool {
	if !g.agent {
		return true
	}
	role = strings.ToLower(strings.TrimSpace(role))
	for _, hidden := range AgentHiddenFolderRoles {
		if role == hidden {
			return false
		}
	}
	return true
}

// CheckRole rejects an explicit request for a hidden folder role. Callers
// record the refusal with AuditAgentCall.
func (g AgentFolderGuard) CheckRole(role string) error {
	if !g.AllowsRole(role) {
		return ErrAgentForbiddenFolder
	}
	return nil
}

// Clause returns an SQL condition and its bound arguments excluding hidden
// roles, e.g. "f.role NOT IN (?, ?)". roleColumn must be a constant column
// reference written by the caller; anything else falls back to "f.role". The
// condition is empty for human sessions.
func (g AgentFolderGuard) Clause(roleColumn string) (string, []any) {
	if !g.agent {
		return "", nil
	}
	if !isSQLColumnRef(roleColumn) {
		roleColumn = "f.role"
	}
	marks := make([]string, len(AgentHiddenFolderRoles))
	args := make([]any, len(AgentHiddenFolderRoles))
	for i, role := range AgentHiddenFolderRoles {
		marks[i], args[i] = "?", role
	}
	return roleColumn + " NOT IN (" + strings.Join(marks, ", ") + ")", args
}

// FilterSummaries drops trash and junk locations from a message page and
// removes every message left without a visible location.
func (g AgentFolderGuard) FilterSummaries(list []repository.MessageSummary) []repository.MessageSummary {
	if !g.agent {
		return list
	}
	kept := make([]repository.MessageSummary, 0, len(list))
	for _, summary := range list {
		visible := make([]repository.MessageLocation, 0, len(summary.Locations))
		for _, location := range summary.Locations {
			if g.AllowsRole(location.FolderRole) {
				visible = append(visible, location)
			}
		}
		if len(visible) == 0 {
			continue
		}
		summary.Locations = visible
		kept = append(kept, summary)
	}
	return kept
}

// isSQLColumnRef accepts only [A-Za-z0-9_.] so Clause never interpolates input.
func isSQLColumnRef(value string) bool {
	if value == "" {
		return false
	}
	for _, c := range value {
		if !(c == '_' || c == '.' || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) {
			return false
		}
	}
	return true
}

// WriteAgentScopeError answers 403 for any Agent scope error and reports
// whether it wrote a response.
func WriteAgentScopeError(w http.ResponseWriter, err error) bool {
	code := ""
	switch {
	case err == nil:
		return false
	case errors.Is(err, ErrAgentForbiddenPermanentDelete):
		code = ErrCodeAgentForbiddenPermanentDelete
	case errors.Is(err, ErrAgentForbiddenFolder):
		code = ErrCodeAgentForbiddenFolder
	case errors.Is(err, ErrAgentForbiddenAccount):
		code = ErrCodeAgentForbiddenAccount
	case errors.Is(err, ErrAgentForbiddenPermission):
		code = ErrCodeAgentForbiddenPermission
	default:
		return false
	}
	WriteError(w, http.StatusForbidden, code, err.Error())
	return true
}

// normalizeAccountRef makes id and email-address comparisons case- and
// whitespace-insensitive.
func normalizeAccountRef(value string) string {
	return strings.ToLower(strings.TrimSpace(value))
}
