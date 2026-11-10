package repository

import (
	"context"
	"fmt"
	"strings"
)

// CountTodaySentByToken counts the messages one agent token actually sent since
// dayStartMs (the caller's local midnight in epoch milliseconds). Only
// auto_sent and approved_sent count against the daily send limit; pending,
// rejected and failed rows never do.
func (r *Repository) CountTodaySentByToken(ctx context.Context, userID, tokenID string, dayStartMs int64) (int, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(tokenID) == "" {
		return 0, fmt.Errorf("%w: user id and token id are required", ErrInvalidArgument)
	}
	if dayStartMs < 0 {
		return 0, fmt.Errorf("%w: day start must not be negative", ErrInvalidArgument)
	}
	var count int
	err := r.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM outbound_approvals
		WHERE user_id = ? AND agent_token_id = ? AND created_at >= ?
			AND status IN (?, ?)`,
		userID, tokenID, dayStartMs,
		ApprovalStatusAutoSent, ApprovalStatusApprovedSent).Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("repository: count sent by agent token: %w", err)
	}
	return count, nil
}
