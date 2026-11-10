package repository

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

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
