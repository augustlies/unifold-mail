package repository

import (
	"context"
	"fmt"
)

// Account status values of email_accounts.status (docs/BLUEPRINT.md 3.1).
const (
	AccountStatusActive       = "active"
	AccountStatusSyncing      = "syncing"
	AccountStatusAuthError    = "auth_error"
	AccountStatusNetworkError = "network_error"
)

// UpdateAccountStatus records the sync state of one mailbox together with the
// last error text. The error text is a protocol message, never a credential.
func (r *Repository) UpdateAccountStatus(ctx context.Context, userID, accountID, status, lastError string) error {
	if userID == "" || accountID == "" || status == "" {
		return fmt.Errorf("%w: user id, account id and status are required", ErrInvalidArgument)
	}
	switch status {
	case AccountStatusActive, AccountStatusSyncing, AccountStatusAuthError, AccountStatusNetworkError:
	default:
		return fmt.Errorf("%w: unknown account status %q", ErrInvalidArgument, status)
	}
	res, err := r.db.ExecContext(ctx, `
		UPDATE email_accounts SET status = ?, last_error = ?, updated_at = ?
		WHERE user_id = ? AND id = ?`,
		status, lastError, nowMillis(), userID, accountID)
	if err != nil {
		return fmt.Errorf("repository: update account status: %w", err)
	}
	return requireAffected(res, "update account status")
}
