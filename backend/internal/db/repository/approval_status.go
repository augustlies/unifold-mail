package repository

import (
	"context"
	"fmt"
	"strings"
)

// approvalTransitions is the closed set of legal status changes of one
// outbound approval. Anything else (approved_sent -> pending, rejected ->
// approved_sent, ...) is refused so a decided approval can never be replayed
// into a second send.
var approvalTransitions = map[string][]string{
	ApprovalStatusPending: {
		ApprovalStatusApprovedSent,
		ApprovalStatusAutoSent,
		ApprovalStatusRejected,
		ApprovalStatusFailed,
	},
	ApprovalStatusApprovedSent: {ApprovalStatusFailed}, // the approved send failed at SMTP
}

// CanTransitionApproval reports whether from -> to is a legal approval
// transition.
func CanTransitionApproval(from, to string) bool {
	for _, allowed := range approvalTransitions[from] {
		if allowed == to {
			return true
		}
	}
	return false
}

// UpdateApprovalStatus moves one approval of userID from fromStatus to
// toStatus and reports whether the row actually changed.
//
// The UPDATE carries the expected status in its WHERE clause, so it is an
// optimistic compare-and-swap: when two callers race to send the same approval
// exactly one gets true and the other gets false, which is how the caller
// avoids a duplicate send. A false result is not an error — it only means the
// approval was already decided (or never existed for this user).
//
// A human decision (approved_sent / rejected) stamps reviewed_at; an auto_sent
// stamps sent_at immediately, while approved_sent waits for MarkApprovalSent
// after SMTP succeeds. failed requires errMsg, which is stored in error_message.
// Illegal transitions are ErrInvalidArgument.
func (r *Repository) UpdateApprovalStatus(ctx context.Context, userID, id, fromStatus, toStatus, errMsg string) (bool, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(id) == "" {
		return false, fmt.Errorf("%w: user id and approval id are required", ErrInvalidArgument)
	}
	from, to := strings.TrimSpace(fromStatus), strings.TrimSpace(toStatus)
	if !ValidApprovalStatus(from) || !ValidApprovalStatus(to) {
		return false, fmt.Errorf("%w: unknown approval status %q -> %q", ErrInvalidArgument, from, to)
	}
	if !CanTransitionApproval(from, to) {
		return false, fmt.Errorf("%w: illegal approval transition %q -> %q", ErrInvalidArgument, from, to)
	}
	message := strings.TrimSpace(errMsg)
	if to == ApprovalStatusFailed && message == "" {
		return false, fmt.Errorf("%w: a failed approval needs an error message", ErrInvalidArgument)
	}

	now := nowMillis()
	query := `UPDATE outbound_approvals SET status = ?, error_message = ?`
	args := []any{to, message}
	if to == ApprovalStatusApprovedSent || to == ApprovalStatusRejected {
		query += `, reviewed_at = ?`
		args = append(args, now)
	}
	if to == ApprovalStatusAutoSent {
		query += `, sent_at = ?`
		args = append(args, now)
	}
	if to == ApprovalStatusFailed {
		query += `, sent_at = NULL`
	}
	query += ` WHERE id = ? AND user_id = ? AND status = ?`
	args = append(args, id, userID, from)

	result, err := r.db.ExecContext(ctx, query, args...)
	if err != nil {
		return false, fmt.Errorf("repository: update approval status: %w", err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("repository: update approval status: %w", err)
	}
	return affected > 0, nil
}

// MarkApprovalSent stamps sent_at on an approved_sent approval after SMTP
// delivery actually succeeded.
func (r *Repository) MarkApprovalSent(ctx context.Context, userID, id string, sentAt int64) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(id) == "" || sentAt <= 0 {
		return fmt.Errorf("%w: user id, approval id, and positive sent_at are required", ErrInvalidArgument)
	}
	result, err := r.db.ExecContext(ctx,
		`UPDATE outbound_approvals SET sent_at = ? WHERE id = ? AND user_id = ? AND status = ?`,
		sentAt, id, userID, ApprovalStatusApprovedSent)
	if err != nil {
		return fmt.Errorf("repository: mark approval sent: %w", err)
	}
	return requireAffected(result, "approval")
}
