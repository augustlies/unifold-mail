package handlers

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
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

// AccountLookup resolves the sending mailbox, so the sent copy can be stored
// against it.
type AccountLookup interface {
	GetAccount(ctx context.Context, userID, accountID string) (*repository.Account, error)
}

// ApprovalInterceptor is the M4 hook: when an AI Agent Token sends, the
// outbound approval queue (outbound_approvals) must confirm the mail first.
// Human users skip it, so in M3 it is always nil.
type ApprovalInterceptor interface {
	InterceptSend(ctx context.Context, userID string, req SendRequest) error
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
}

// SendHandler serves the send endpoint for human users. M4 will route Agent
// Token calls through ApprovalInterceptor before the same path.
type SendHandler struct {
	Repo     *repository.Repository
	Auth     *middleware.Authenticator
	Limiter  *middleware.Limiter
	Sender   EmailSender
	SentCopy SentCopyHandler
	Drafts   DraftCleaner
	Accounts AccountLookup
	Approval ApprovalInterceptor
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
		Sender: sender, SentCopy: sentCopy, Drafts: drafts, Accounts: accounts}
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

// RegisterProtected mounts the send route behind session/JWT auth and the
// general rate limiter.
func (h *SendHandler) RegisterProtected(mux *http.ServeMux) {
	protect := func(fn func(http.ResponseWriter, *http.Request) *apiError) http.Handler {
		return h.Auth.Middleware(h.Limiter.Middleware(handle(fn)))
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
	userID := middleware.UserID(r)
	if h.Approval != nil {
		if err := h.Approval.InterceptSend(r.Context(), userID, input); err != nil {
			return sendError(err, "the send was not approved")
		}
	}
	result, err := h.Sender.SendEmail(r.Context(), userID, smtpengine.SendRequest{
		AccountID:          strings.TrimSpace(input.AccountID),
		Subject:            input.Subject,
		BodyText:           input.BodyText,
		BodyHTML:           input.BodyHTML,
		InReplyToMessageID: strings.TrimSpace(input.InReplyToMessageID),
		To:                 input.To, CC: input.CC, BCC: input.BCC,
	})
	if err != nil {
		return sendError(err, "could not send the message")
	}
	h.storeSentCopy(r.Context(), userID, strings.TrimSpace(input.AccountID), result)
	if draftID := strings.TrimSpace(input.DraftID); draftID != "" && h.Drafts != nil {
		// The mail is already sent; a draft that cannot be removed only costs
		// a stale compose buffer, so the failure is not reported.
		_ = h.Drafts.DeleteDraft(r.Context(), userID, draftID)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"sent": true, "message_id": result.MessageID,
		"answered_message_id": result.AnsweredMessageID,
		"skipped_append":      result.SkippedAppend})
	return nil
}

// storeSentCopy keeps the sent copy. A failure here never fails the send: the
// mail is already with the provider, and the next sync reconciles the folder.
func (h *SendHandler) storeSentCopy(ctx context.Context, userID, accountID string, result *smtpengine.SendResult) {
	if h.SentCopy == nil || h.Accounts == nil || result == nil || len(result.Raw) == 0 {
		return
	}
	account, err := h.Accounts.GetAccount(ctx, userID, accountID)
	if err != nil {
		return
	}
	_ = h.SentCopy.HandleSentCopy(ctx, userID, account, result.Raw)
}

// sendError maps a send failure onto the JSON envelope. A receive-only
// mailbox is a client error with its own code, so the composer can explain
// why the send button is disabled.
func sendError(err error, message string) *apiError {
	switch {
	case errors.Is(err, smtpengine.ErrAccountReceiveOnly):
		return fail(http.StatusBadRequest, "ERR_ACCOUNT_RECEIVE_ONLY", "this mailbox is receive only")
	case errors.Is(err, smtpengine.ErrAccountNotFound), errors.Is(err, repository.ErrNotFound):
		return fail(http.StatusNotFound, "NOT_FOUND", "not found")
	case errors.Is(err, smtpengine.ErrInvalidRequest), errors.Is(err, repository.ErrInvalidArgument):
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "the request is not usable")
	case errors.Is(err, smtpengine.ErrRateLimited):
		return fail(http.StatusTooManyRequests, "RATE_LIMITED", "too many messages in a short time")
	default:
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", message)
	}
}
