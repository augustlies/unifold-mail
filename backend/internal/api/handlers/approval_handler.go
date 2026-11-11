package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
	"github.com/unifold-project/unifold/backend/internal/sanitizer"
)

// Approval decision events. events/hub.go only defines approval.pending; the
// decision events live next to the handler that publishes them.
const (
	TypeApprovalRejected = "approval.rejected"
	TypeApprovalApproved = "approval.approved"
	TypeApprovalFailed   = "approval.failed"
)

// ErrCodeAgentForbiddenApproval is returned whenever an Agent token reaches an
// approval endpoint: an Agent must never review its own outbound mail.
const ErrCodeAgentForbiddenApproval = "ERR_AGENT_FORBIDDEN_APPROVAL"

// approvalPreviewRunes bounds the body summary shown on an approval card.
const approvalPreviewRunes = 200

// ApprovalHandler serves the human review queue of AI-composed mail
// (outbound_approvals). Every route accepts both callers at the auth layer so
// that an Agent gets a clear 403 from guardHumanReviewer instead of a 401.
// Approve (approval_send.go) sends through Sender, the Agent send core.
type ApprovalHandler struct {
	Repo    *repository.Repository
	Auth    *middleware.EitherAuthenticator
	Limiter *middleware.Limiter
	Hub     *events.Hub
	Sender  *AgentSendService        // nil answers /approve with 503
	Auditor *middleware.AgentAuditor // records refused Agent calls; nil skips the row
}

// NewApprovalHandler wires the handler; a nil hub builds its own.
func NewApprovalHandler(repo *repository.Repository, auth *middleware.EitherAuthenticator,
	hub *events.Hub, auditor *middleware.AgentAuditor) *ApprovalHandler {
	if hub == nil {
		hub = events.NewHub()
	}
	return &ApprovalHandler{Repo: repo, Auth: auth, Limiter: middleware.NewGeneralLimiter(),
		Hub: hub, Auditor: auditor}
}

// RegisterProtected mounts the list, approve and reject routes behind
// AuthenticateUserOrAgent and the general rate limiter. Each route first runs
// guardHumanReviewer and audits a refused Agent call under its action name.
func (h *ApprovalHandler) RegisterProtected(mux *http.ServeMux) {
	protect := func(action string, fn func(http.ResponseWriter, *http.Request) *apiError) http.Handler {
		return h.Auth.Middleware(h.Limiter.Middleware(handle(h.reviewerOnly(action, fn))))
	}
	mux.Handle("GET /api/v1/approvals", protect("approval.list", h.List))
	mux.Handle("GET /api/v1/approvals/{id}", protect("approval.get", h.Get))
	mux.Handle("POST /api/v1/approvals/{id}/approve", protect("approval.approve", h.Approve))
	mux.Handle("POST /api/v1/approvals/{id}/reject", protect("approval.reject", h.Reject))
}

// guardHumanReviewer is the first step of every approval handler: only a human
// session may list or decide approvals.
func guardHumanReviewer(r *http.Request) *apiError {
	if middleware.IsAgentCall(r) {
		return fail(http.StatusForbidden, ErrCodeAgentForbiddenApproval,
			"an agent token cannot review outbound approvals")
	}
	return nil
}

// reviewerOnly runs guardHumanReviewer before fn. When it stops an Agent, one
// actor_type=agent_token row (detail denied:true plus the reason) records the
// attempt, so a token trying to approve its own mail leaves a trail.
func (h *ApprovalHandler) reviewerOnly(action string,
	fn func(http.ResponseWriter, *http.Request) *apiError) func(http.ResponseWriter, *http.Request) *apiError {
	return func(w http.ResponseWriter, r *http.Request) *apiError {
		denied := guardHumanReviewer(r)
		if denied == nil {
			return fn(w, r)
		}
		if h.Auditor != nil {
			id := strings.TrimSpace(r.PathValue("id"))
			// The 403 stands whether or not the row could be written.
			_, _ = h.Auditor.AuditAgentCall(r, action, "approval", id, map[string]any{
				"denied": true, "error_code": denied.code, "reason": denied.message, "approval_id": id})
		}
		return denied
	}
}

// approvalAccount is the sending mailbox as shown on an approval card.
type approvalAccount struct {
	ID           string `json:"id"`
	EmailAddress string `json:"email_address"`
	DisplayName  string `json:"display_name"`
}

// approvalView is one approval as returned to the reviewer. It carries the
// token's display name and 12-character prefix only, never the token itself.
type approvalView struct {
	ID            string          `json:"id"`
	Status        string          `json:"status"`
	FromAccountID string          `json:"from_account_id"`
	FromAccount   approvalAccount `json:"from_account"`
	To            []string        `json:"to"`
	CC            []string        `json:"cc"`
	BCC           []string        `json:"bcc"`
	Subject       string          `json:"subject"`
	BodyPreview   string          `json:"body_preview"`
	TokenID       string          `json:"token_id"`
	TokenName     string          `json:"token_name"`
	TokenPrefix   string          `json:"token_prefix"`
	CreatedAt     int64           `json:"created_at"`
	ReviewedAt    int64           `json:"reviewed_at"`
	SentAt        int64           `json:"sent_at"`
	ErrorMessage  string          `json:"error_message"`
}

// List returns the caller's approvals newest first, optionally filtered by
// ?status= and paged with ?limit= / ?offset=.
func (h *ApprovalHandler) List(w http.ResponseWriter, r *http.Request) *apiError {
	if err := guardHumanReviewer(r); err != nil {
		return err
	}
	query := r.URL.Query()
	limit, okLimit := queryInt(query.Get("limit"))
	offset, okOffset := queryInt(query.Get("offset"))
	if !okLimit || !okOffset {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "limit and offset must be integers")
	}
	userID := middleware.CurrentUserID(r)
	approvals, err := h.Repo.ListApprovals(r.Context(), userID, query.Get("status"), limit, offset)
	if err != nil {
		return approvalError(err, "could not list approvals")
	}
	views, err := h.views(r, userID, approvals)
	if err != nil {
		return approvalError(err, "could not list approvals")
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"approvals": views})
	return nil
}

// Reject discards one pending approval. The pending -> rejected transition is
// a compare-and-swap, so an approval that was already decided answers 409 and
// nothing else happens.
func (h *ApprovalHandler) Reject(w http.ResponseWriter, r *http.Request) *apiError {
	if err := guardHumanReviewer(r); err != nil {
		return err
	}
	userID := middleware.CurrentUserID(r)
	id := strings.TrimSpace(r.PathValue("id"))
	approval, err := h.Repo.GetApproval(r.Context(), userID, id)
	if err != nil {
		return approvalError(err, "could not load the approval")
	}
	changed, err := h.Repo.UpdateApprovalStatus(r.Context(), userID, approval.ID,
		repository.ApprovalStatusPending, repository.ApprovalStatusRejected, "")
	if err != nil {
		return approvalError(err, "could not reject the approval")
	}
	if !changed {
		return fail(http.StatusConflict, "ERR_APPROVAL_ALREADY_DECIDED", "the approval was already decided")
	}
	if updated, err := h.Repo.GetApproval(r.Context(), userID, approval.ID); err == nil {
		approval = updated
	}
	h.audit(r, userID, "approval.reject", approval)
	h.Hub.Publish(events.Event{
		Type: TypeApprovalRejected, UserID: userID, AccountID: approval.FromAccountID,
		Data: map[string]any{"approval_id": approval.ID, "status": approval.Status,
			"token_id": approval.TokenID},
		At: time.Now().UTC(),
	})
	views, err := h.views(r, userID, []repository.Approval{*approval})
	if err != nil || len(views) != 1 {
		return approvalError(err, "could not load the approval")
	}
	middleware.WriteJSON(w, http.StatusOK, views[0])
	return nil
}

// views joins approvals with their mailbox and token labels. Both lookups are
// one query per page and scoped to userID.
func (h *ApprovalHandler) views(r *http.Request, userID string, approvals []repository.Approval) ([]approvalView, error) {
	accounts, err := h.Repo.ListAccounts(r.Context(), userID)
	if err != nil {
		return nil, err
	}
	tokens, err := h.Repo.ListAgentTokens(r.Context(), userID)
	if err != nil {
		return nil, err
	}
	accountByID := make(map[string]repository.Account, len(accounts))
	for _, account := range accounts {
		accountByID[account.ID] = account
	}
	tokenByID := make(map[string]repository.AgentToken, len(tokens))
	for _, token := range tokens {
		tokenByID[token.ID] = token
	}
	views := make([]approvalView, 0, len(approvals))
	for _, a := range approvals {
		account := accountByID[a.FromAccountID]
		token := tokenByID[a.TokenID]
		views = append(views, approvalView{
			ID: a.ID, Status: a.Status, FromAccountID: a.FromAccountID,
			FromAccount: approvalAccount{ID: a.FromAccountID,
				EmailAddress: account.EmailAddress, DisplayName: account.DisplayName},
			To: a.To, CC: a.CC, BCC: a.BCC, Subject: a.Subject,
			BodyPreview: approvalPreview(a.BodyText, a.BodyHTML),
			TokenID:     a.TokenID, TokenName: token.Name, TokenPrefix: token.TokenPrefix,
			CreatedAt: a.CreatedAt, ReviewedAt: a.ReviewedAt, SentAt: a.SentAt,
			ErrorMessage: a.ErrorMessage,
		})
	}
	return views, nil
}

// audit records a human decision. The detail names the approval, token,
// mailbox and recipients only, never the body (AGENTS.md 铁律 6).
func (h *ApprovalHandler) audit(r *http.Request, userID, action string, a *repository.Approval) {
	detail, err := json.Marshal(map[string]any{
		"approval_id": a.ID, "token_id": a.TokenID,
		"from_account_id": a.FromAccountID, "to": a.To, "cc": a.CC, "bcc": a.BCC})
	if err != nil {
		detail = []byte("{}")
	}
	_, _ = h.Repo.InsertAuditLog(r.Context(), userID, repository.NewAuditLog{
		ActorType: repository.ActorUser, Action: action,
		TargetType: "approval", TargetID: a.ID,
		IPAddress: middleware.ClientIP(r), DetailJSON: string(detail)})
}

// approvalPreview is a short plain-text summary of the body. HTML-only mail
// goes through the sanitizer so hidden text never reaches the card.
func approvalPreview(bodyText, bodyHTML string) string {
	text := bodyText
	if strings.TrimSpace(text) == "" && bodyHTML != "" {
		text, _ = sanitizer.SanitizeHTMLToText(bodyHTML)
	}
	text = strings.Join(strings.Fields(text), " ")
	if utf8.RuneCountInString(text) <= approvalPreviewRunes {
		return text
	}
	return string([]rune(text)[:approvalPreviewRunes]) + "…"
}

// queryInt parses an optional integer query parameter; empty means 0, which
// the repository treats as its default.
func queryInt(raw string) (int, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, true
	}
	value, err := strconv.Atoi(raw)
	return value, err == nil
}

// approvalError maps a repository failure onto the JSON envelope.
func approvalError(err error, message string) *apiError {
	switch {
	case errors.Is(err, repository.ErrNotFound):
		return fail(http.StatusNotFound, "NOT_FOUND", "not found")
	case errors.Is(err, repository.ErrInvalidArgument):
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "the request is not usable")
	default:
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", message)
	}
}
