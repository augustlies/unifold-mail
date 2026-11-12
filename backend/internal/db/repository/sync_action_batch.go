package repository

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

// batchTarget is one stored message that a batch action touches, reduced to the
// fields the optimistic update and the queue insert need.
type batchTarget struct {
	ID           string
	AccountID    string
	FolderID     string
	RemoteUID    int64
	RemoteFolder string
}

// ApplyBatchAction applies one organise action to a set of messages of userID
// and queues the matching remote IMAP write, all in a single transaction: the
// UI sees the new state immediately while the Worker replays it later
// (docs/BLUEPRINT.md §2.6). actionType is normalised to its upper-case enum, so
// both the REST spelling (`mark_read`) and the stored one (`MARK_READ`) work.
//
// targetFolderID is required by MOVE and ignored by every other action. A
// message that does not belong to userID is reported as ErrNotFound and the
// whole batch is rolled back, so a caller can never touch another tenant's mail
// (AGENTS.md 铁律 3).
func (r *Repository) ApplyBatchAction(ctx context.Context, userID string, messageIDs []string, actionType string, targetFolderID string) error {
	if strings.TrimSpace(userID) == "" {
		return fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	action, err := normalizeActionType(actionType)
	if err != nil {
		return err
	}
	ids := uniqueTrimmed(messageIDs)
	if len(ids) == 0 {
		return fmt.Errorf("%w: at least one message id is required", ErrInvalidArgument)
	}
	targetFolderID = strings.TrimSpace(targetFolderID)
	if action == ActionMove && targetFolderID == "" {
		return fmt.Errorf("%w: target folder id is required for MOVE", ErrInvalidArgument)
	}

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("repository: apply batch action: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	targets, err := loadBatchTargets(ctx, tx, userID, ids)
	if err != nil {
		return err
	}
	now := nowMillis()
	switch action {
	case ActionMarkRead, ActionMarkUnread, ActionStar, ActionUnstar:
		if err := updateMessageFlags(ctx, tx, userID, ids, action, now); err != nil {
			return err
		}
	case ActionDeletePermanently:
		if err := deleteMessages(ctx, tx, userID, ids); err != nil {
			return err
		}
	default: // ARCHIVE, TRASH, MOVE
		if err := moveMessages(ctx, tx, userID, ids, targetFolderID, now); err != nil {
			return err
		}
	}
	if err := queueSyncActions(ctx, tx, userID, targets, action, targetFolderID, now); err != nil {
		return err
	}
	if err := refreshFolderCountsOf(ctx, tx, userID, touchedFolderIDs(targets, targetFolderID)); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("repository: apply batch action: %w", err)
	}
	return nil
}

// normalizeActionType maps the REST spelling of an action onto the stored enum.
func normalizeActionType(actionType string) (string, error) {
	action := strings.ToUpper(strings.TrimSpace(actionType))
	switch action {
	case ActionMarkRead, ActionMarkUnread, ActionStar, ActionUnstar,
		ActionArchive, ActionTrash, ActionMove, ActionDeletePermanently:
		return action, nil
	}
	return "", fmt.Errorf("%w: unknown action type %q", ErrInvalidArgument, actionType)
}

// loadBatchTargets reads the messages of the batch together with the remote
// name of their folder, which is what the IMAP write addresses.
func loadBatchTargets(ctx context.Context, tx *sql.Tx, userID string, ids []string) ([]batchTarget, error) {
	args := make([]any, 0, len(ids)+1)
	args = append(args, userID)
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := tx.QueryContext(ctx, `
		SELECT m.id, m.account_id, m.folder_id, m.remote_uid, f.remote_name
		FROM messages m JOIN folders f
			ON f.user_id = m.user_id AND f.id = m.folder_id
		WHERE m.user_id = ? AND m.id IN (`+placeholders(len(ids))+`)`, args...)
	if err != nil {
		return nil, fmt.Errorf("repository: load batch messages: %w", err)
	}
	defer rows.Close()

	targets := make([]batchTarget, 0, len(ids))
	for rows.Next() {
		var target batchTarget
		if err := rows.Scan(&target.ID, &target.AccountID, &target.FolderID,
			&target.RemoteUID, &target.RemoteFolder); err != nil {
			return nil, fmt.Errorf("repository: scan batch message: %w", err)
		}
		targets = append(targets, target)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: load batch messages: %w", err)
	}
	if len(targets) != len(ids) {
		return nil, fmt.Errorf("batch of %d messages: %w", len(ids), ErrNotFound)
	}
	return targets, nil
}

// updateMessageFlags applies a flag action to the whole batch in one statement.
func updateMessageFlags(ctx context.Context, tx *sql.Tx, userID string, ids []string, action string, now int64) error {
	column, value := "is_read", 1
	switch action {
	case ActionMarkUnread:
		value = 0
	case ActionStar:
		column = "is_starred"
	case ActionUnstar:
		column, value = "is_starred", 0
	}
	args := []any{now, userID}
	for _, id := range ids {
		args = append(args, id)
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE messages SET `+column+` = ?, updated_at = ?
		WHERE user_id = ? AND id IN (`+placeholders(len(ids))+`)`,
		append([]any{value}, args...)...); err != nil {
		return fmt.Errorf("repository: update message flags: %w", err)
	}
	return nil
}

// deleteMessages removes the batch from the local cache. Bodies and attachments
// follow through ON DELETE CASCADE.
func deleteMessages(ctx context.Context, tx *sql.Tx, userID string, ids []string) error {
	args := make([]any, 0, len(ids)+1)
	args = append(args, userID)
	for _, id := range ids {
		args = append(args, id)
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM messages WHERE user_id = ? AND id IN (`+placeholders(len(ids))+`)`,
		args...); err != nil {
		return fmt.Errorf("repository: delete messages: %w", err)
	}
	return nil
}

// moveMessages files the batch into targetFolderID. The target must be a folder
// of userID, and every message must belong to the same account as the target,
// because an IMAP move cannot cross mailboxes.
func moveMessages(ctx context.Context, tx *sql.Tx, userID string, ids []string, targetFolderID string, now int64) error {
	var targetAccount string
	err := tx.QueryRowContext(ctx,
		`SELECT account_id FROM folders WHERE user_id = ? AND id = ?`,
		userID, targetFolderID).Scan(&targetAccount)
	if err != nil {
		if err == sql.ErrNoRows {
			return fmt.Errorf("folder %s: %w", targetFolderID, ErrNotFound)
		}
		return fmt.Errorf("repository: lookup target folder: %w", err)
	}
	args := []any{targetFolderID, targetFolderID, now, userID, targetAccount}
	for _, id := range ids {
		args = append(args, id)
	}
	// IMAP UIDs are folder-local: the source UID means nothing (or another
	// message) in the target folder. A moved row gets the placeholder -rowid,
	// unique and never a real UID, until RecordMovedUID (COPYUID) stores the
	// real one or the next sync of the target folder settles it
	// (SettleMovedPlaceholders).
	res, err := tx.ExecContext(ctx, `
		UPDATE messages SET folder_id = ?,
			remote_uid = CASE WHEN folder_id = ? THEN remote_uid ELSE -rowid END,
			updated_at = ?
		WHERE user_id = ? AND account_id = ? AND id IN (`+placeholders(len(ids))+`)`,
		args...)
	if err != nil {
		return fmt.Errorf("repository: move messages: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("repository: move messages: %w", err)
	}
	if int(n) != len(ids) {
		return fmt.Errorf("%w: messages do not all belong to the target account", ErrInvalidArgument)
	}
	return nil
}
