package handlers

import (
	"context"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
	"github.com/unifold-project/unifold/backend/internal/smtpengine"
)

// ErrCodeApprovalSendFailed is returned when an approved mail could not be
// handed to SMTP; the approval is then marked failed with the reason.
const (
	ErrCodeApprovalSendFailed   = "ERR_APPROVAL_SEND_FAILED"
	ErrCodeApprovalBodyMismatch = "ERR_APPROVAL_BODY_MISMATCH"
)

// approvalErrorRunes bounds the failure text stored in error_message.
const approvalErrorRunes = 500

// Approve is POST /api/v1/approvals/{id}/approve: a human releases one queued
// Agent mail. The pending -> approved_sent compare-and-swap runs before SMTP,
// so of two concurrent approvals exactly one sends and the other gets 409. A
// failed send moves the approval on to failed with the reason recorded.
func (h *ApprovalHandler) Approve(w http.ResponseWriter, r *http.Request) *apiError {
	if err := guardHumanReviewer(r); err != nil {
		return err
	}
	if h.Sender == nil || h.Sender.Sender == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "sending is not configured")
	}
	userID := middleware.CurrentUserID(r)
	id := strings.TrimSpace(r.PathValue("id"))
	approval, err := h.Repo.GetApproval(r.Context(), userID, id)
	if err != nil {
		return approvalError(err, "could not load the approval")
	}
	if bodiesDiffer(approval.BodyText, approval.BodyHTML) {
		h.audit(r, userID, "approval.approve_mismatch", approval)
		return fail(http.StatusConflict, ErrCodeApprovalBodyMismatch,
			"body_text and body_html visible text do not match")
	}
	changed, err := h.Repo.UpdateApprovalStatus(r.Context(), userID, approval.ID,
		repository.ApprovalStatusPending, repository.ApprovalStatusApprovedSent, "")
	if err != nil {
		return approvalError(err, "could not approve the approval")
	}
	if !changed {
		return fail(http.StatusConflict, "ERR_APPROVAL_ALREADY_DECIDED", "the approval was already decided")
	}

	result, sendErr := h.sendApproved(r.Context(), userID, approval)
	// The approval is claimed: its outcome is recorded even if the client
	// has gone away in the meantime.
	r = r.WithContext(context.WithoutCancel(r.Context()))
	if sendErr != nil {
		return h.approveFailed(r, userID, approval, sendErr)
	}
	if updated, err := h.Repo.GetApproval(r.Context(), userID, approval.ID); err == nil {
		approval = updated
	}
	h.audit(r, userID, "approval.approve", approval)
	h.Hub.Publish(events.Event{
		Type: TypeApprovalApproved, UserID: userID, AccountID: approval.FromAccountID,
		Data: map[string]any{"approval_id": approval.ID, "status": approval.Status,
			"token_id": approval.TokenID, "message_id": result.MessageID},
		At: time.Now().UTC(),
	})
	views, err := h.views(r, userID, []repository.Approval{*approval})
	if err != nil || len(views) != 1 {
		return approvalError(err, "could not load the approval")
	}
	middleware.WriteJSON(w, http.StatusOK, views[0])
	return nil
}

// sendApproved sends the stored mail with the Agent send core's SMTP sender
// and sent-copy handler, the same path an auto-sent Agent mail takes.
func (h *ApprovalHandler) sendApproved(ctx context.Context, userID string,
	a *repository.Approval) (*smtpengine.SendResult, error) {
	req := SendRequest{AccountID: a.FromAccountID, InReplyToMessageID: a.InReplyToMessageID,
		To: a.To, CC: a.CC, BCC: a.BCC, Subject: a.Subject, BodyText: a.BodyText, BodyHTML: a.BodyHTML}
	result, err := h.Sender.Sender.SendEmail(ctx, userID, toEngineRequest(req))
	if err != nil {
		return nil, err
	}
	sendCtx := context.WithoutCancel(ctx)
	if storeSentCopy(sendCtx, h.Sender.SentCopy, h.Sender.Accounts, userID, a.FromAccountID, result) {
		h.Hub.Publish(events.Event{Type: events.TypeMessageNew, UserID: userID, AccountID: a.FromAccountID,
			Data: map[string]any{"rfc_message_id": result.MessageID, "folder_role": "sent"}})
	}
	return result, nil
}

// approveFailed records a failed approved send (approved_sent -> failed,
// error_message set, sent_at cleared), audits and broadcasts it, and answers
// with a readable reason.
func (h *ApprovalHandler) approveFailed(r *http.Request, userID string, a *repository.Approval, sendErr error) *apiError {
	reason := approvalFailureReason(sendErr)
	if _, err := h.Repo.UpdateApprovalStatus(r.Context(), userID, a.ID,
		repository.ApprovalStatusApprovedSent, repository.ApprovalStatusFailed, reason); err != nil {
		return approvalError(err, "could not record the failed send")
	}
	if updated, err := h.Repo.GetApproval(r.Context(), userID, a.ID); err == nil {
		a = updated
	}
	h.audit(r, userID, "approval.approve_failed", a)
	h.Hub.Publish(events.Event{
		Type: TypeApprovalFailed, UserID: userID, AccountID: a.FromAccountID,
		Data: map[string]any{"approval_id": a.ID, "status": a.Status,
			"token_id": a.TokenID, "error_message": reason},
		At: time.Now().UTC(),
	})
	return fail(http.StatusBadGateway, ErrCodeApprovalSendFailed, "the approved mail could not be sent: "+reason)
}

// approvalFailureReason is the stored and returned failure text. Send errors
// name the mailbox, host and SMTP reply only, never the credential.
func approvalFailureReason(err error) string {
	reason := strings.Join(strings.Fields(err.Error()), " ")
	if reason == "" {
		reason = "send failed"
	}
	if utf8.RuneCountInString(reason) > approvalErrorRunes {
		reason = string([]rune(reason)[:approvalErrorRunes]) + "…"
	}
	return reason
}
