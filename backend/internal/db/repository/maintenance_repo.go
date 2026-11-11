package repository

import (
	"context"
	"fmt"
	"strings"
)

// ListUserIDs returns every user id, oldest first, for periodic maintenance.
//
// It is deliberately system-level (like HasUsers) and takes no userID: the
// background janitor has no session and must enumerate tenants before it can
// run the per-user cleanup methods below, each of which is scoped by user_id.
// Only ids are returned; no credential or profile column leaves this layer.
func (r *Repository) ListUserIDs(ctx context.Context) ([]string, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT id FROM users ORDER BY created_at ASC, id ASC`)
	if err != nil {
		return nil, fmt.Errorf("repository: list user ids: %w", err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("repository: scan user id: %w", err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list user ids: %w", err)
	}
	return ids, nil
}

// DeleteExpiredSessions removes the user's sessions whose expires_at is
// strictly before nowMs and returns how many rows were deleted.
func (r *Repository) DeleteExpiredSessions(ctx context.Context, userID string, nowMs int64) (int64, error) {
	return r.maintenanceDelete(ctx, userID, "delete expired sessions",
		`DELETE FROM user_sessions WHERE user_id = ? AND expires_at < ?`, userID, nowMs)
}

// DeleteAuditLogsBefore removes the user's audit rows created strictly before
// cutoffMs and returns how many rows were deleted.
func (r *Repository) DeleteAuditLogsBefore(ctx context.Context, userID string, cutoffMs int64) (int64, error) {
	return r.maintenanceDelete(ctx, userID, "delete old audit logs",
		`DELETE FROM audit_logs WHERE user_id = ? AND created_at < ?`, userID, cutoffMs)
}

// DeleteOrphanMessageBodies removes the user's message_bodies rows whose
// message_id has no matching row in the same user's messages. With foreign
// keys enabled the ON DELETE CASCADE keeps this at 0; it is a safety net for
// rows left behind while foreign keys were off (e.g. manual repair or restore).
func (r *Repository) DeleteOrphanMessageBodies(ctx context.Context, userID string) (int64, error) {
	return r.maintenanceDelete(ctx, userID, "delete orphan message bodies",
		`DELETE FROM message_bodies WHERE user_id = ?
		   AND message_id NOT IN (SELECT id FROM messages WHERE user_id = ?)`, userID, userID)
}

// maintenanceDelete validates userID, runs one scoped DELETE and reports the
// affected row count.
func (r *Repository) maintenanceDelete(ctx context.Context, userID, what, query string, args ...any) (int64, error) {
	if strings.TrimSpace(userID) == "" {
		return 0, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx, query, args...)
	if err != nil {
		return 0, fmt.Errorf("repository: %s: %w", what, err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("repository: %s: %w", what, err)
	}
	return n, nil
}
