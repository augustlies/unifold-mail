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
	case ActionMarkRead, ActionMarkUnread, ActionStar, ActionUnstar, ActionMarkAnswered:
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
	case ActionMarkRead, ActionMarkUnread, ActionStar, ActionUnstar, ActionMarkAnswered,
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
	case ActionMarkAnswered:
		column = "is_answered"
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
	args := []any{targetFolderID, now, userID, targetAccount}
	for _, id := range ids {
		args = append(args, id)
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE messages SET folder_id = ?, updated_at = ?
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

// queueSyncActions inserts one pending row per message, merging it into an
// existing pending row of the same message when the two actions are mutually
// exclusive: marking a message read and then unread must leave a single
// MARK_UNREAD in the queue, not a read followed by an unread.
func queueSyncActions(ctx context.Context, tx *sql.Tx, userID string, targets []batchTarget, action, targetFolderID string, now int64) error {
	for _, target := range targets {
		targetRemote := ""
		if action == ActionArchive || action == ActionTrash || action == ActionMove {
			remote, err := remoteFolderName(ctx, tx, userID, targetFolderID)
			if err != nil {
				return err
			}
			targetRemote = remote
		}
		// A pending row of the same message whose action is superseded by this
		// one is rewritten in place; the queue keeps one row per message.
		res, err := tx.ExecContext(ctx, `
			UPDATE sync_actions SET action_type = ?, target_remote_folder = ?,
				status = ?, retry_count = 0, last_error = '', updated_at = ?
			WHERE user_id = ? AND message_id = ? AND status = ?
			  AND action_type IN (`+placeholders(len(supersededActions(action)))+`)`,
			append([]any{action, targetRemote, SyncActionPending, now, userID,
				target.ID, SyncActionPending}, toAny(supersededActions(action))...)...)
		if err != nil {
			return fmt.Errorf("repository: merge sync action: %w", err)
		}
		if n, err := res.RowsAffected(); err != nil {
			return fmt.Errorf("repository: merge sync action: %w", err)
		} else if n > 0 {
			continue
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO sync_actions (user_id, account_id, message_id,
				remote_folder, target_remote_folder, remote_uid, action_type,
				status, retry_count, last_error, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, '', ?, ?)`,
			userID, target.AccountID, target.ID, target.RemoteFolder,
			targetRemote, target.RemoteUID, action, SyncActionPending,
			now, now); err != nil {
			return fmt.Errorf("repository: queue sync action: %w", err)
		}
	}
	return nil
}

// supersededActions lists the queued actions that a new action replaces. Flag
// pairs are mutually exclusive; a move replaces a queued move of the same
// message, because the message is no longer in the folder that row addresses.
func supersededActions(action string) []string {
	switch action {
	case ActionMarkRead:
		return []string{ActionMarkUnread}
	case ActionMarkUnread:
		return []string{ActionMarkRead}
	case ActionStar:
		return []string{ActionUnstar}
	case ActionUnstar:
		return []string{ActionStar}
	case ActionMarkAnswered:
		return []string{ActionMarkAnswered}
	case ActionArchive, ActionTrash, ActionMove:
		return []string{ActionArchive, ActionTrash, ActionMove}
	}
	return nil
}

// remoteFolderName resolves the IMAP mailbox name of one folder of userID.
func remoteFolderName(ctx context.Context, tx *sql.Tx, userID, folderID string) (string, error) {
	var remoteName string
	err := tx.QueryRowContext(ctx,
		`SELECT remote_name FROM folders WHERE user_id = ? AND id = ?`,
		userID, folderID).Scan(&remoteName)
	if err != nil {
		if err == sql.ErrNoRows {
			return "", fmt.Errorf("folder %s: %w", folderID, ErrNotFound)
		}
		return "", fmt.Errorf("repository: lookup folder: %w", err)
	}
	return remoteName, nil
}

// touchedFolderIDs collects the folders whose counters the batch changed: the
// source folder of every message plus the move target.
func touchedFolderIDs(targets []batchTarget, targetFolderID string) []string {
	ids := make([]string, 0, len(targets)+1)
	for _, target := range targets {
		ids = append(ids, target.FolderID)
	}
	if targetFolderID != "" {
		ids = append(ids, targetFolderID)
	}
	return uniqueTrimmed(ids)
}

// refreshFolderCountsOf recomputes the counters of every touched folder.
func refreshFolderCountsOf(ctx context.Context, tx *sql.Tx, userID string, folderIDs []string) error {
	for _, folderID := range folderIDs {
		if err := refreshFolderCounts(ctx, tx, userID, folderID); err != nil {
			return err
		}
	}
	return nil
}

// uniqueTrimmed drops blanks and duplicates while keeping the caller's order.
func uniqueTrimmed(values []string) []string {
	unique := make([]string, 0, len(values))
	seen := make(map[string]struct{}, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		unique = append(unique, value)
	}
	return unique
}
