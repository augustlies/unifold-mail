package repository

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"
)

// Action types accepted by ApplyBatchAction and stored in sync_actions. The
// values are the upper-case form of the REST `action` field, so the API layer
// only has to upper-case what the client sent.
const (
	ActionMarkRead          = "MARK_READ"
	ActionMarkUnread        = "MARK_UNREAD"
	ActionStar              = "STAR"
	ActionUnstar            = "UNSTAR"
	ActionArchive           = "ARCHIVE"
	ActionTrash             = "TRASH"
	ActionMove              = "MOVE"
	ActionDeletePermanently = "DELETE_PERMANENTLY"
)

// Statuses of one sync_actions row. A row is 'pending' until a Worker claims it,
// 'processing' while the IMAP write is in flight, and 'failed' once the write
// failed; a failed row stays in the queue so the next Worker pass retries it.
// After SyncActionMaxRetries failures the row turns 'dead': it stays in the
// table (ListSyncActions still shows it) but is never claimed again, so one
// poisoned write cannot block the queue. A 'processing' row whose updated_at is
// older than SyncActionStaleAfter (its Worker crashed or was cancelled) goes
// back to 'pending' on the next claim.
const (
	SyncActionPending    = "pending"
	SyncActionProcessing = "processing"
	SyncActionFailed     = "failed"
	SyncActionDead       = "dead"
)

const (
	// SyncActionMaxRetries is how many failed deliveries turn a row 'dead'.
	SyncActionMaxRetries = 8
	// SyncActionStaleAfter must exceed handlers.ManualSyncTimeout (2 minutes) so
	// a row still in flight is never handed to a second Worker.
	SyncActionStaleAfter = 10 * time.Minute
)

// SyncAction is one row of sync_actions: a remote IMAP write that the local
// optimistic update already applied and that a Worker connection still has to
// replay against the mail server (docs/BLUEPRINT.md §2.6).
type SyncAction struct {
	ID                 int64  `json:"id"`
	UserID             string `json:"user_id"`
	AccountID          string `json:"account_id"`
	MessageID          string `json:"message_id"`
	RemoteFolder       string `json:"remote_folder"`
	TargetRemoteFolder string `json:"target_remote_folder"`
	RemoteUID          int64  `json:"remote_uid"`
	FolderUIDValidity  int64  `json:"-"`
	ActionType         string `json:"action_type"`
	Status             string `json:"status"`
	RetryCount         int    `json:"retry_count"`
	LastError          string `json:"last_error"`
	CreatedAt          int64  `json:"created_at"`
	UpdatedAt          int64  `json:"updated_at"`
}

const syncActionColumns = `id, user_id, account_id, message_id, remote_folder,
	target_remote_folder, remote_uid, action_type, status, retry_count,
	last_error, created_at, updated_at`

const syncActionClaimColumns = `a.id, a.user_id, a.account_id, a.message_id,
	a.remote_folder, a.target_remote_folder, a.remote_uid, a.action_type,
	a.status, a.retry_count, a.last_error, a.created_at, a.updated_at,
	COALESCE(f.uid_validity, 0)`

// ClaimPendingActions takes up to limit queued actions of one account and marks
// them 'processing' in the same transaction, so two Worker passes of the same
// account never replay the same remote write. Failed rows are retried as well:
// they are the ones a previous pass could not deliver. A limit <= 0 means "no
// limit". The rows come back ordered by id, which is the order the user acted.
func (r *Repository) ClaimPendingActions(ctx context.Context, userID, accountID string, limit int) ([]SyncAction, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(accountID) == "" {
		return nil, fmt.Errorf("%w: user id and account id are required", ErrInvalidArgument)
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("repository: claim sync actions: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	now := nowMillis()
	staleBefore := now - SyncActionStaleAfter.Milliseconds()
	if _, err := tx.ExecContext(ctx, `
		UPDATE sync_actions SET status = ?, updated_at = ?
		WHERE user_id = ? AND account_id = ? AND status = ? AND updated_at < ?`,
		SyncActionPending, now, userID, accountID, SyncActionProcessing, staleBefore); err != nil {
		return nil, fmt.Errorf("repository: recover stale sync actions: %w", err)
	}

	query := `SELECT ` + syncActionClaimColumns + ` FROM sync_actions a
		LEFT JOIN folders f ON f.user_id = a.user_id
			AND f.account_id = a.account_id AND f.remote_name = a.remote_folder
		WHERE a.user_id = ? AND a.account_id = ? AND a.status IN (?, ?)
		ORDER BY a.id ASC`
	args := []any{userID, accountID, SyncActionPending, SyncActionFailed}
	if limit > 0 {
		query += ` LIMIT ?`
		args = append(args, limit)
	}
	rows, err := tx.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("repository: query sync actions: %w", err)
	}
	claimed := make([]SyncAction, 0, 16)
	for rows.Next() {
		action, err := scanClaimedSyncAction(rows)
		if err != nil {
			rows.Close()
			return nil, fmt.Errorf("repository: scan sync action: %w", err)
		}
		claimed = append(claimed, *action)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("repository: query sync actions: %w", err)
	}
	rows.Close()
	if len(claimed) == 0 {
		if err := tx.Commit(); err != nil {
			return nil, fmt.Errorf("repository: claim sync actions: %w", err)
		}
		return claimed, nil
	}

	for _, action := range claimed {
		if _, err := tx.ExecContext(ctx, `
			UPDATE sync_actions SET status = ?, updated_at = ?
			WHERE user_id = ? AND id = ?`,
			SyncActionProcessing, now, userID, action.ID); err != nil {
			return nil, fmt.Errorf("repository: claim sync action %d: %w", action.ID, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("repository: claim sync actions: %w", err)
	}
	for i := range claimed {
		claimed[i].Status = SyncActionProcessing
		claimed[i].UpdatedAt = now
	}
	return claimed, nil
}

// MarkActionDone drops one delivered action from the queue: the remote mailbox
// now matches the local state, so the row has no further use.
func (r *Repository) MarkActionDone(ctx context.Context, userID string, id int64) error {
	if strings.TrimSpace(userID) == "" || id <= 0 {
		return fmt.Errorf("%w: user id and action id are required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx,
		`DELETE FROM sync_actions WHERE user_id = ? AND id = ?`, userID, id)
	if err != nil {
		return fmt.Errorf("repository: mark sync action done: %w", err)
	}
	return requireAffected(res, fmt.Sprintf("sync action %d", id))
}

// MarkActionFailed records why one action could not be delivered and puts it
// back in the queue as 'failed' with an incremented retry_count, so the next
// Worker pass picks it up again; the SyncActionMaxRetries-th failure marks it
// 'dead' instead. A move that turns dead is undone locally in the same
// transaction (rollbackDeadMove). errMsg is stored for the user-facing sync
// status; callers must not put credentials in it (AGENTS.md 铁律 6).
func (r *Repository) MarkActionFailed(ctx context.Context, userID string, id int64, errMsg string) error {
	if strings.TrimSpace(userID) == "" || id <= 0 {
		return fmt.Errorf("%w: user id and action id are required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx, `
		UPDATE sync_actions SET
			status = CASE WHEN retry_count + 1 >= ? THEN ? ELSE ? END,
			retry_count = retry_count + 1, last_error = ?, updated_at = ?
		WHERE user_id = ? AND id = ? AND status = ?`,
		SyncActionMaxRetries, SyncActionDead, SyncActionFailed,
		errMsg, nowMillis(), userID, id, SyncActionProcessing)
	if err != nil {
		return fmt.Errorf("repository: mark sync action failed: %w", err)
	}
	if err := requireAffected(res, fmt.Sprintf("sync action %d", id)); err != nil {
		return err
	}
	// A move that turned dead never landed for sure: put the message back
	// where the server still has it (sync_action_dead_move.go).
	return r.rollbackDeadMove(ctx, userID, id)
}

// ListSyncActions returns the queued actions of one account, newest first, for
// the sync status view and for tests. A limit <= 0 means "no limit".
func (r *Repository) ListSyncActions(ctx context.Context, userID, accountID string, limit int) ([]SyncAction, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(accountID) == "" {
		return nil, fmt.Errorf("%w: user id and account id are required", ErrInvalidArgument)
	}
	query := `SELECT ` + syncActionColumns + ` FROM sync_actions
		WHERE user_id = ? AND account_id = ? ORDER BY id DESC`
	args := []any{userID, accountID}
	if limit > 0 {
		query += ` LIMIT ?`
		args = append(args, limit)
	}
	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("repository: list sync actions: %w", err)
	}
	defer rows.Close()

	actions := make([]SyncAction, 0, 16)
	for rows.Next() {
		action, err := scanSyncAction(rows)
		if err != nil {
			return nil, fmt.Errorf("repository: scan sync action: %w", err)
		}
		actions = append(actions, *action)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list sync actions: %w", err)
	}
	return actions, nil
}

func scanSyncAction(row rowScanner) (*SyncAction, error) {
	var action SyncAction
	err := row.Scan(&action.ID, &action.UserID, &action.AccountID,
		&action.MessageID, &action.RemoteFolder, &action.TargetRemoteFolder,
		&action.RemoteUID, &action.ActionType, &action.Status,
		&action.RetryCount, &action.LastError, &action.CreatedAt,
		&action.UpdatedAt)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &action, nil
}

func scanClaimedSyncAction(row rowScanner) (*SyncAction, error) {
	var action SyncAction
	err := row.Scan(&action.ID, &action.UserID, &action.AccountID,
		&action.MessageID, &action.RemoteFolder, &action.TargetRemoteFolder,
		&action.RemoteUID, &action.ActionType, &action.Status,
		&action.RetryCount, &action.LastError, &action.CreatedAt,
		&action.UpdatedAt, &action.FolderUIDValidity)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &action, nil
}
