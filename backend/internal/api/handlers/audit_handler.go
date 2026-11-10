package handlers

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// ErrCodeAgentForbiddenAuditLog is returned whenever an Agent token reaches the
// audit log endpoint: an Agent must never read the trail of its own calls.
const ErrCodeAgentForbiddenAuditLog = "ERR_AGENT_FORBIDDEN_AUDIT_LOG"

// AuditHandler serves the human-only, paginated view of audit_logs. The route
// accepts both callers at the auth layer so that an Agent gets a clear 403
// instead of a 401.
type AuditHandler struct {
	Repo    *repository.Repository
	Auth    *middleware.EitherAuthenticator
	Limiter *middleware.Limiter
}

// NewAuditHandler wires the handler with the general rate limiter.
func NewAuditHandler(repo *repository.Repository, auth *middleware.EitherAuthenticator) *AuditHandler {
	return &AuditHandler{Repo: repo, Auth: auth, Limiter: middleware.NewGeneralLimiter()}
}

// RegisterProtected mounts GET /api/v1/audit-logs behind
// AuthenticateUserOrAgent and the general rate limiter.
func (h *AuditHandler) RegisterProtected(mux *http.ServeMux) {
	mux.Handle("GET /api/v1/audit-logs", h.Auth.Middleware(h.Limiter.Middleware(handle(h.List))))
}

// List returns one page of the caller's audit history, newest first. limit
// defaults to repository.DefaultAuditLimit and is capped at MaxAuditLimit.
func (h *AuditHandler) List(w http.ResponseWriter, r *http.Request) *apiError {
	if middleware.IsAgentCall(r) {
		return fail(http.StatusForbidden, ErrCodeAgentForbiddenAuditLog,
			"an agent token cannot read audit logs")
	}
	query := r.URL.Query()
	limit, okLimit := queryInt(query.Get("limit"))
	offset, okOffset := queryInt(query.Get("offset"))
	if !okLimit || !okOffset || limit < 0 || offset < 0 {
		return fail(http.StatusBadRequest, "INVALID_REQUEST",
			"limit and offset must be non-negative integers")
	}
	if limit == 0 {
		limit = repository.DefaultAuditLimit
	}
	if limit > repository.MaxAuditLimit {
		limit = repository.MaxAuditLimit
	}
	entries, err := h.Repo.ListAuditLogs(r.Context(), middleware.CurrentUserID(r), limit, offset)
	if err != nil {
		return auditError(err)
	}
	for i := range entries {
		entries[i].DetailJSON = redactStoredDetail(entries[i].DetailJSON)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"audit_logs": entries, "limit": limit, "offset": offset})
	return nil
}

// redactStoredDetail runs the stored detail through SanitizeAuditDetail again,
// so rows written before the redaction rules (or by a careless writer) still
// never expose a credential, token or message body (AGENTS.md 铁律 6).
func redactStoredDetail(raw string) string {
	if !json.Valid([]byte(raw)) {
		return "{}"
	}
	return middleware.SanitizeAuditDetail(json.RawMessage(raw))
}

// auditError maps a repository failure onto the JSON envelope.
func auditError(err error) *apiError {
	if errors.Is(err, repository.ErrInvalidArgument) {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "the request is not usable")
	}
	return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not list audit logs")
}
