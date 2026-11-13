package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
	"github.com/unifold-project/unifold/backend/internal/smtpengine"
)

// EmailSender is the send surface the handler needs. The production
// implementation is smtpengine.Sender, which validates the account, rate
// limits, builds the RFC 5322 message and submits it.
type EmailSender interface {
	SendEmail(ctx context.Context, userID string, req smtpengine.SendRequest) (*smtpengine.SendResult, error)
}

// SentCopyHandler stores the sent copy: a provider that keeps its own copy
// only triggers a pull, the others get an IMAP APPEND.
type SentCopyHandler interface {
	HandleSentCopy(ctx context.Context, userID string, account *repository.Account, rawRFC822 []byte) error
}

// DraftCleaner removes a draft once its mail has been sent.
type DraftCleaner interface {
	DeleteDraft(ctx context.Context, userID, id string) error
}

// DraftLookup reads one draft, so the Agent send path can check the mailbox it
// belongs to before deleting it.
type DraftLookup interface {
	GetDraft(ctx context.Context, userID, id string) (*repository.Draft, error)
}

// AccountLookup resolves the sending mailbox, so the sent copy can be stored
// against it.
type AccountLookup interface {
	GetAccount(ctx context.Context, userID, accountID string) (*repository.Account, error)
}

// ApprovalInterceptor is the M4 hook for AI Agent Token sends. A nil result
// with a nil error means the caller is a human and the normal path continues;
// a non-nil result means the Agent branch fully handled the send. The
// production implementation is AgentSendService (wired by M4-T03e).
type ApprovalInterceptor interface {
	InterceptSend(ctx context.Context, userID string, req SendRequest) (*AgentSendResult, error)
}

// SendRequest is the body of POST /api/v1/messages/send.
type SendRequest struct {
	AccountID          string   `json:"account_id"`
	DraftID            string   `json:"draft_id"`
	InReplyToMessageID string   `json:"in_reply_to_message_id"`
	To                 []string `json:"to"`
	CC                 []string `json:"cc"`
	BCC                []string `json:"bcc"`
	Subject            string   `json:"subject"`
	BodyText           string   `json:"body_text"`
	BodyHTML           string   `json:"body_html"`
	// AttachmentIDs are compose uploads and ForwardAttachmentIDs parts of an
	// original mail, both of the caller (human sessions only).
	AttachmentIDs        []string `json:"attachment_ids"`
	ForwardAttachmentIDs []string `json:"forward_attachment_ids"`
	ForwardOfMessageID   string   `json:"forward_of_message_id"` // audit flag only
}

// SendHandler serves the send endpoint. Human sessions send directly; Agent
// Token calls are handed to ApprovalInterceptor (see agent_send.go).
type SendHandler struct {
	Repo      *repository.Repository
	Auth      *middleware.Authenticator
	Limiter   *middleware.Limiter
	Sender    EmailSender
	SentCopy  SentCopyHandler
	Drafts    DraftCleaner
	DraftGet  DraftLookup
	Accounts  AccountLookup
	Approval  ApprovalInterceptor
	Events    *events.Hub                     // optional: nil skips the message.new / message.updated frames
	Either    *middleware.EitherAuthenticator // optional: lets send-level Agent tokens in
	Streamer  AttachmentStreamer              // forwards original attachments; nil refuses them
	UploadDir string                          // compose uploads root; forwarded parts spool here
}

// NewSendHandler wires the handler; tests may replace the services with fakes.
func NewSendHandler(repo *repository.Repository, auth *middleware.Authenticator,
	sender EmailSender, sentCopy SentCopyHandler, drafts DraftCleaner, accounts AccountLookup) *SendHandler {
	if drafts == nil && repo != nil {
		drafts = repo
	}
	if accounts == nil && repo != nil {
		accounts = repo
	}
	return &SendHandler{Repo: repo, Auth: auth, Limiter: middleware.NewGeneralLimiter(),
		Sender: sender, SentCopy: sentCopy, Drafts: drafts, DraftGet: repo, Accounts: accounts}
}

// NewSendHandlerWithDefaults wires the handler and constructs default SMTP
// sender and sent-copy handlers when nil.
func NewSendHandlerWithDefaults(repo *repository.Repository, kek []byte, auth *middleware.Authenticator,
	sender EmailSender, sentCopy SentCopyHandler, drafts DraftCleaner,
	appender smtpengine.SentAppender, puller smtpengine.SentFolderPuller) *SendHandler {
	if sender == nil && repo != nil {
		sender = smtpengine.NewSender(repo, repo, kek)
	}
	if sentCopy == nil && repo != nil {
		sentCopy = smtpengine.NewSentCopyHandler(smtpengine.SentCopyOptions{
			Store: repo, Appender: appender, Puller: puller,
		})
	}
	return NewSendHandler(repo, auth, sender, sentCopy, drafts, repo)
}

// RegisterProtected mounts the send route behind human session/JWT auth, or
// human-or-agent auth plus the send permission level when Either is set, and
// the general rate limiter.
func (h *SendHandler) RegisterProtected(mux *http.ServeMux) {
	authenticate := h.Auth.Middleware
	if h.Either != nil {
		authenticate = h.Either.Middleware
	}
	protect := func(fn func(http.ResponseWriter, *http.Request) *apiError) http.Handler {
		return authenticate(middleware.RequireAgentPermission(middleware.AgentPermissionSend)(
			h.Limiter.Middleware(handle(fn))))
	}
	mux.Handle("POST /api/v1/messages/send", protect(h.Send))
}

// Send sends one mail through the chosen mailbox, stores its sent copy and
// deletes the draft it was composed from. A receive-only mailbox is refused
// with 400 ERR_ACCOUNT_RECEIVE_ONLY before anything is sent.
func (h *SendHandler) Send(w http.ResponseWriter, r *http.Request) *apiError {
	if h.Sender == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "sending is not configured")
	}
	var input SendRequest
	if !middleware.DecodeJSON(w, r, &input) {
		return nil
	}
	if agent, ok := middleware.AgentFromContext(r); ok {
		return h.sendAsAgent(w, r, agent.UserID, input)
	}
	userID := middleware.UserID(r)
	atts, cleanup, err := h.resolveAttachments(r.Context(), userID, input.AttachmentIDs, input.ForwardAttachmentIDs)
	defer cleanup()
	if err != nil {
		return sendError(err, "could not attach the files")
	}
	req := toEngineRequest(input)
	req.Attachments = atts
	result, err := h.Sender.SendEmail(r.Context(), userID, req)
	if err != nil {
		return sendError(err, "could not send the message")
	}
	h.removeUsedUploads(r.Context(), userID, input.AttachmentIDs)
	h.auditUserSend(r, userID, input, atts)
	accountID := strings.TrimSpace(input.AccountID)
	if storeSentCopy(r.Context(), h.SentCopy, h.Accounts, userID, accountID, result) {
		h.publish(events.Event{Type: events.TypeMessageNew, UserID: userID, AccountID: accountID,
			Data: map[string]any{"rfc_message_id": result.MessageID, "folder_role": "sent"}})
	}
	h.deleteDraft(r.Context(), userID, input.DraftID)
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"sent": true, "message_id": result.MessageID,
		"answered_message_id": result.AnsweredMessageID,
		"skipped_append":      result.SkippedAppend})
	return nil
}

// sendAsAgent hands an Agent Token send to the approval interceptor: 202 when
// queued for a human, 200 when sent under the daily limit. Without an
// interceptor the Agent is refused rather than sent unchecked.
func (h *SendHandler) sendAsAgent(w http.ResponseWriter, r *http.Request, userID string, input SendRequest) *apiError {
	if input.hasAttachments() {
		return errAgentAttachments
	}
	if h.Approval == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "agent sending is not configured")
	}
	result, err := h.Approval.InterceptSend(r.Context(), userID, input)
	var limitErr *DailySendLimitError
	if errors.As(err, &limitErr) {
		writeDailyLimitError(w, limitErr)
		return nil
	}
	if errors.Is(err, ErrBodyMismatch) {
		return fail(http.StatusUnprocessableEntity, ErrCodeBodyMismatch,
			"body_text 与 body_html 显示的文字不一致；请只提供其中一种，或让两者一致")
	}
	if err != nil {
		return sendError(err, "could not send the message")
	}
	if result == nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "the agent send was not handled")
	}
	if result.Status == AgentSendStatusPending {
		middleware.WriteJSON(w, http.StatusAccepted, map[string]any{
			"status": AgentSendStatusPending, "approval_id": result.ApprovalID})
		return nil
	}
	h.deleteDraft(r.Context(), userID, input.DraftID)
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"sent": true, "status": result.Status, "approval_id": result.ApprovalID,
		"message_id": result.MessageID, "answered_message_id": result.AnsweredMessageID,
		"skipped_append": result.SkippedAppend})
	return nil
}

// writeDailyLimitError is the standard error envelope plus the limit and the
// count already used, which middleware.WriteError cannot carry.
func writeDailyLimitError(w http.ResponseWriter, limitErr *DailySendLimitError) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusTooManyRequests)
	_ = json.NewEncoder(w).Encode(map[string]any{"data": nil, "error": map[string]any{
		"code": "ERR_DAILY_SEND_LIMIT_EXCEEDED", "message": "the agent token daily send limit is reached",
		"limit": limitErr.Limit, "used": limitErr.Used}})
}

// deleteDraft removes the draft a sent mail was composed from. The mail is
// already sent; a draft that cannot be removed only costs a stale compose
// buffer, so the failure is not reported. An Agent caller only removes a draft
// of a mailbox its token may send from, so a foreign draft_id cannot be used to
// delete another mailbox's compose buffer.
func (h *SendHandler) deleteDraft(ctx context.Context, userID, draftID string) {
	if draftID = strings.TrimSpace(draftID); draftID != "" && h.Drafts != nil &&
		h.draftInScope(ctx, userID, draftID) && h.Drafts.DeleteDraft(ctx, userID, draftID) == nil {
		h.publish(events.Event{Type: events.TypeMessageUpdated, UserID: userID,
			Data: map[string]any{"draft_id": draftID, "action": "draft_deleted"}})
	}
}

// draftInScope reports whether the caller may delete this draft. Human sessions
// are bound by the ownership check of DeleteDraft alone; an Agent token must
// also hold the draft's mailbox in its whitelist.
func (h *SendHandler) draftInScope(ctx context.Context, userID, draftID string) bool {
	if _, ok := middleware.AgentFromCtx(ctx); !ok || h.DraftGet == nil {
		return true
	}
	draft, err := h.DraftGet.GetDraft(ctx, userID, draftID)
	if err != nil {
		return false
	}
	return middleware.CheckAccountAllowedCtx(ctx, draft.AccountID) == nil
}

// publish fans one frame out to the user's open streams; no hub, no frame.
func (h *SendHandler) publish(event events.Event) {
	if h.Events != nil {
		h.Events.Publish(event)
	}
}

func toEngineRequest(input SendRequest) smtpengine.SendRequest {
	return smtpengine.SendRequest{
		AccountID:          strings.TrimSpace(input.AccountID),
		Subject:            input.Subject,
		BodyText:           input.BodyText,
		BodyHTML:           input.BodyHTML,
		InReplyToMessageID: strings.TrimSpace(input.InReplyToMessageID),
		To:                 input.To, CC: input.CC, BCC: input.BCC,
	}
}

// storeSentCopy keeps the sent copy and reports whether it was stored. A
// failure here never fails the send: the mail is already with the provider,
// and the next sync reconciles the folder.
func storeSentCopy(ctx context.Context, sentCopy SentCopyHandler, accounts AccountLookup,
	userID, accountID string, result *smtpengine.SendResult) bool {
	if sentCopy == nil || accounts == nil || result == nil || len(result.Raw) == 0 {
		return false
	}
	account, err := accounts.GetAccount(ctx, userID, accountID)
	if err != nil {
		return false
	}
	return sentCopy.HandleSentCopy(ctx, userID, account, result.Raw) == nil
}

// sendError maps a send failure onto the JSON envelope. A receive-only
// mailbox is a client error with its own code, so the composer can explain
// why the send button is disabled.
func sendError(err error, message string) *apiError {
	switch {
	case errors.Is(err, middleware.ErrAgentForbiddenPermission):
		return fail(http.StatusForbidden, middleware.ErrCodeAgentForbiddenPermission,
			"agent token permission level is too low for this operation")
	case errors.Is(err, middleware.ErrAgentForbiddenAccount):
		return fail(http.StatusForbidden, middleware.ErrCodeAgentForbiddenAccount,
			"this mailbox is outside the agent token whitelist")
	case errors.Is(err, middleware.ErrAgentForbiddenFolder):
		return fail(http.StatusForbidden, middleware.ErrCodeAgentForbiddenFolder,
			"agent tokens may not use mail in trash or junk")
	case errors.Is(err, smtpengine.ErrAccountReceiveOnly):
		return fail(http.StatusBadRequest, "ERR_ACCOUNT_RECEIVE_ONLY", "this mailbox is receive only")
	case errors.Is(err, smtpengine.ErrAccountNotFound), errors.Is(err, repository.ErrNotFound):
		return fail(http.StatusNotFound, "NOT_FOUND", "not found")
	case errors.Is(err, smtpengine.ErrInvalidRequest), errors.Is(err, repository.ErrInvalidArgument):
		return fail(http.StatusBadRequest, "INVALID_REQUEST", invalidReason(err))
	case errors.Is(err, smtpengine.ErrRateLimited):
		return fail(http.StatusTooManyRequests, "RATE_LIMITED", "too many messages in a short time")
	default:
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", message)
	}
}

// invalidReason returns the readable Chinese reason of an H08a validation
// error ("smtpengine: invalid send request: 收件人超过 50 个" → "收件人超过 50 个");
// English internal details (account ids, parser output) stay generic.
func invalidReason(err error) string {
	prefix := smtpengine.ErrInvalidRequest.Error() + ": "
	msg := err.Error()
	if i := strings.Index(msg, prefix); i >= 0 {
		if reason := msg[i+len(prefix):]; strings.IndexFunc(reason, func(r rune) bool { return unicode.Is(unicode.Han, r) }) >= 0 {
			return reason
		}
	}
	return "the request is not usable"
}
