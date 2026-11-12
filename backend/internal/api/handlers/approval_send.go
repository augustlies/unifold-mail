package handlers

import (
	"context"
	"encoding/json"
	"fmt"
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
const (
	approvalErrorRunes = 500
	approvalSendWindow = 2 * time.Minute
)

// Approve is POST /api/v1/approvals/{id}/approve: a human releases one queued
// Agent mail. The pending -> approved_sent compare-and-swap runs first, then
// 202 is returned immediately while SMTP delivery runs in the background and
// reports its outcome over SSE (approval.approved / approval.failed).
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
	if updated, err := h.Repo.GetApproval(r.Context(), userID, approval.ID); err == nil {
		approval = updated
	}
	h.audit(r, userID, "approval.approve", approval)
	views, err := h.views(r, userID, []repository.Approval{*approval})
	if err != nil || len(views) != 1 {
		return approvalError(err, "could not load the approval")
	}

	clientIP := middleware.ClientIP(r)
	bgCtx := context.WithoutCancel(r.Context())
	go h.deliverApprovedAsync(bgCtx, userID, clientIP, approval)

	middleware.WriteJSON(w, http.StatusAccepted, views[0])
	return nil
}

func (h *ApprovalHandler) deliverApprovedAsync(parentCtx context.Context, userID, clientIP string,
	approval *repository.Approval) {
	ctx, cancel := context.WithTimeout(parentCtx, approvalSendWindow)
	defer cancel()
	defer func() {
		if rec := recover(); rec != nil {
			h.approveFailed(context.WithoutCancel(parentCtx), userID, clientIP, approval, fmt.Errorf("panic: %v", rec))
		}
	}()

	result, sendErr := h.sendApproved(ctx, userID, approval)
	if sendErr != nil {
		h.approveFailed(context.WithoutCancel(parentCtx), userID, clientIP, approval, sendErr)
		return
	}
	_ = h.Repo.MarkApprovalSent(context.WithoutCancel(parentCtx), userID, approval.ID, time.Now().UTC().UnixMilli())
	h.Hub.Publish(events.Event{
		Type: TypeApprovalApproved, UserID: userID, AccountID: approval.FromAccountID,
		Data: map[string]any{"approval_id": approval.ID, "status": repository.ApprovalStatusApprovedSent,
			"token_id": approval.TokenID, "message_id": result.MessageID},
		At: time.Now().UTC(),
	})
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
// error_message set, sent_at cleared), audits and broadcasts it.
func (h *ApprovalHandler) approveFailed(ctx context.Context, userID, clientIP string, a *repository.Approval, sendErr error) {
	reason := approvalFailureReason(sendErr)
	if _, err := h.Repo.UpdateApprovalStatus(ctx, userID, a.ID,
		repository.ApprovalStatusApprovedSent, repository.ApprovalStatusFailed, reason); err != nil {
		return
	}
	if updated, err := h.Repo.GetApproval(ctx, userID, a.ID); err == nil {
		a = updated
	}
	detail, err := json.Marshal(map[string]any{
		"approval_id": a.ID, "token_id": a.TokenID,
		"from_account_id": a.FromAccountID, "to": a.To, "cc": a.CC, "bcc": a.BCC})
	if err != nil {
		detail = []byte("{}")
	}
	_, _ = h.Repo.InsertAuditLog(ctx, userID, repository.NewAuditLog{
		ActorType: repository.ActorUser, Action: "approval.approve_failed",
		TargetType: "approval", TargetID: a.ID,
		IPAddress: clientIP, DetailJSON: string(detail)})
	h.Hub.Publish(events.Event{
		Type: TypeApprovalFailed, UserID: userID, AccountID: a.FromAccountID,
		Data: map[string]any{"approval_id": a.ID, "status": a.Status,
			"token_id": a.TokenID, "error_message": reason},
		At: time.Now().UTC(),
	})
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
