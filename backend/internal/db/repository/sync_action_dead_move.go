package repository

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
)

// deadMove is the part of a dead ARCHIVE/TRASH/MOVE row the rollback needs.
type deadMove struct {
	id                            int64
	status, actionType            string
	messageID, accountID, srcName string
	srcUID                        int64
}

// rollbackDeadMove undoes the local side of a move whose sync action just
// turned dead. 'dead' only means the Worker gave up: SELECT, COPY or MOVE may
// have failed every time, so the server may still hold the message in the
// source folder. The message is therefore treated as never moved: it goes back
// to the source folder under its source UID, and the actions queued on its
// placeholder are re-addressed to that UID (stuck 'processing' ones become
// 'pending' again, since a negative UID is never sent to the server). The next
// sync of each folder then mirrors whatever the server really holds; nothing is
// deleted and no arrival of the target folder is adopted.
//
// A later move of the same message, queued while this one was in flight, now
// starts from the source UID and keeps the row where the user put it.
//
// It runs right after MarkActionFailed and only opens a transaction when the
// action is a dead move, so the common failure path stays one statement.
func (r *Repository) rollbackDeadMove(ctx context.Context, userID string, actionID int64) error {
	var a deadMove
	err := r.db.QueryRowContext(ctx, `
		SELECT id, status, action_type, message_id, account_id, remote_folder, remote_uid
		FROM sync_actions WHERE user_id = ? AND id = ?`, userID, actionID).Scan(
		&a.id, &a.status, &a.actionType, &a.messageID, &a.accountID, &a.srcName, &a.srcUID)
	if err != nil {
		return fmt.Errorf("repository: read dead sync action: %w", err)
	}
	if a.status != SyncActionDead || a.srcUID <= 0 || !isMoveAction(a.actionType) {
		return nil
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("repository: roll back dead move: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	// Write first: the transaction takes the write lock before reading, so a
	// concurrent commit can never leave it with a stale snapshot.
	res, err := tx.ExecContext(ctx, `
		UPDATE sync_actions SET updated_at = ?
		WHERE user_id = ? AND id = ? AND status = ? AND remote_uid = ?`,
		nowMillis(), userID, a.id, SyncActionDead, a.srcUID)
	if err != nil {
		return fmt.Errorf("repository: roll back dead move: %w", err)
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return err // already resolved
	}
	if err := undoDeadMove(ctx, tx, userID, a); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("repository: roll back dead move: %w", err)
	}
	return nil
}

// undoDeadMove is the transactional body of rollbackDeadMove.
func undoDeadMove(ctx context.Context, tx *sql.Tx, userID string, a deadMove) error {
	var sourceID string
	err := tx.QueryRowContext(ctx, `
		SELECT id FROM folders WHERE user_id = ? AND account_id = ? AND remote_name = ?`,
		userID, a.accountID, a.srcName).Scan(&sourceID)
	if err == sql.ErrNoRows {
		// No local folder to return to; the placeholder stays as it is and,
		// with this move unresolved, is never settled away.
		slog.Warn("repository: dead move kept in target folder, source folder is gone",
			"sync_action_id", a.id, "message_id", a.messageID)
		return nil
	}
	if err != nil {
		return fmt.Errorf("repository: lookup move source folder: %w", err)
	}
	var rowid, placeholder int64
	var folderID string
	err = tx.QueryRowContext(ctx, `
		SELECT rowid, folder_id, remote_uid FROM messages WHERE user_id = ? AND id = ?`,
		userID, a.messageID).Scan(&rowid, &folderID, &placeholder)
	found := err == nil
	if err != nil && err != sql.ErrNoRows {
		return fmt.Errorf("repository: read moved message: %w", err)
	}
	if found && placeholder >= 0 {
		return nil // the row already carries a real UID: nothing to undo
	}
	if err := readdressPlaceholderActions(ctx, tx, userID, a, found, placeholder); err != nil {
		return err
	}
	if err := resolveDeadMove(ctx, tx, userID, a.id); err != nil {
		return err
	}
	if !found {
		return nil // deleted locally: its queued delete now targets the source UID
	}
	if keep, err := laterMoveQueued(ctx, tx, userID, a); err != nil || keep {
		return err
	}
	if err := restoreMovedRow(ctx, tx, userID, a, sourceID, rowid, placeholder); err != nil {
		return err
	}
	slog.Warn("repository: move could not be delivered, message restored to its source folder",
		"sync_action_id", a.id, "message_id", a.messageID)
	return refreshFolderCountsOf(ctx, tx, userID, uniqueTrimmed([]string{folderID, sourceID}))
}

// resolveDeadMove clears the source UID of a dead move once its message was
// handed back to the source (or to a later move). The row stays visible as
// 'dead' with its last_error, but no longer holds any placeholder of the
// message unsettled (SettleMovedPlaceholders only waits on moves with a real
// source UID). A dead move that could not be undone keeps its UID, so its
// placeholder is never settled away.
func resolveDeadMove(ctx context.Context, tx *sql.Tx, userID string, actionID int64) error {
	if _, err := tx.ExecContext(ctx, `
		UPDATE sync_actions SET remote_uid = 0 WHERE user_id = ? AND id = ?`,
		userID, actionID); err != nil {
		return fmt.Errorf("repository: resolve dead move: %w", err)
	}
	return nil
}

// readdressPlaceholderActions points every live action queued on the
// placeholder at the source folder and UID.
func readdressPlaceholderActions(ctx context.Context, tx *sql.Tx, userID string, a deadMove, found bool, placeholder int64) error {
	uidClause, args := "remote_uid < 0", []any{}
	if found {
		uidClause, args = "remote_uid = ?", []any{placeholder}
	}
	_, err := tx.ExecContext(ctx, `
		UPDATE sync_actions SET remote_folder = ?, remote_uid = ?, updated_at = ?,
			status = CASE WHEN status = ? THEN ? ELSE status END
		WHERE user_id = ? AND message_id = ? AND status != ? AND `+uidClause,
		append([]any{a.srcName, a.srcUID, nowMillis(), SyncActionProcessing, SyncActionPending,
			userID, a.messageID, SyncActionDead}, args...)...)
	if err != nil {
		return fmt.Errorf("repository: readdress moved message actions: %w", err)
	}
	return nil
}

// laterMoveQueued reports whether a later move of the message is still queued
// from the source; such a move keeps the row in its current folder. A later
// move back into the source folder itself is a no-op and is dropped.
func laterMoveQueued(ctx context.Context, tx *sql.Tx, userID string, a deadMove) (bool, error) {
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM sync_actions
		WHERE user_id = ? AND message_id = ? AND id != ? AND status != ?
		  AND remote_uid = ? AND remote_folder = ? AND target_remote_folder = ?
		  AND action_type IN (?, ?, ?)`,
		userID, a.messageID, a.id, SyncActionDead, a.srcUID, a.srcName, a.srcName,
		ActionArchive, ActionTrash, ActionMove); err != nil {
		return false, fmt.Errorf("repository: drop no-op move: %w", err)
	}
	var n int
	if err := tx.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM sync_actions
		WHERE user_id = ? AND message_id = ? AND id != ? AND status != ?
		  AND remote_uid = ? AND remote_folder = ? AND action_type IN (?, ?, ?)`,
		userID, a.messageID, a.id, SyncActionDead, a.srcUID, a.srcName,
		ActionArchive, ActionTrash, ActionMove).Scan(&n); err != nil {
		return false, fmt.Errorf("repository: find later move: %w", err)
	}
	return n > 0, nil
}

// restoreMovedRow puts the row back at (source folder, source UID). When a
// sync already stored that server message as a row of its own, the placeholder
// is the duplicate: its queued actions move over to that row and it is removed.
func restoreMovedRow(ctx context.Context, tx *sql.Tx, userID string, a deadMove, sourceID string, rowid, placeholder int64) error {
	res, err := tx.ExecContext(ctx, `
		UPDATE OR IGNORE messages SET folder_id = ?, remote_uid = ?, updated_at = ?
		WHERE user_id = ? AND id = ? AND remote_uid = ?`,
		sourceID, a.srcUID, nowMillis(), userID, a.messageID, placeholder)
	if err != nil {
		return fmt.Errorf("repository: restore moved message: %w", err)
	}
	if n, err := res.RowsAffected(); err != nil {
		return fmt.Errorf("repository: restore moved message: %w", err)
	} else if n > 0 {
		return nil
	}
	var other string
	if err := tx.QueryRowContext(ctx, `
		SELECT id FROM messages WHERE user_id = ? AND folder_id = ? AND remote_uid = ?`,
		userID, sourceID, a.srcUID).Scan(&other); err != nil {
		return fmt.Errorf("repository: restore moved message: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE sync_actions SET message_id = ?
		WHERE user_id = ? AND message_id = ? AND id != ? AND status != ?`,
		other, userID, a.messageID, a.id, SyncActionDead); err != nil {
		return fmt.Errorf("repository: restore moved message: %w", err)
	}
	return deleteMessageRow(ctx, tx, userID, a.messageID, rowid)
}

// isMoveAction reports whether actionType files a message into another folder.
func isMoveAction(actionType string) bool {
	switch actionType {
	case ActionArchive, ActionTrash, ActionMove:
		return true
	}
	return false
}
