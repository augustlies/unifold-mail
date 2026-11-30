package repository

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

// UIDFlagUpdate is one flag change of a stored message, addressed by its IMAP
// UID inside one folder. The three booleans are the flags Unifold mirrors
// locally; ModSeq is the CONDSTORE modification sequence the server reported,
// or 0 when the server does not support CONDSTORE.
type UIDFlagUpdate struct {
	UID        int64
	IsRead     bool
	IsStarred  bool
	IsAnswered bool
	ModSeq     int64
}

// DeleteMessagesByFolder drops every locally cached message of one folder and
// zeroes the folder counters in the same transaction. It is the recovery path
// for a changed UIDVALIDITY: the cached UIDs no longer address the same
// messages, so the folder is re-synced from scratch. The bodies and
// attachments go with the messages through ON DELETE CASCADE.
func (r *Repository) DeleteMessagesByFolder(ctx context.Context, userID, folderID string) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(folderID) == "" {
		return fmt.Errorf("%w: user id and folder id are required", ErrInvalidArgument)
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("repository: delete folder messages: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM messages WHERE user_id = ? AND folder_id = ?`,
		userID, folderID); err != nil {
		return fmt.Errorf("repository: delete folder messages: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE folders SET total_count = 0, unread_count = 0, updated_at = ?
		WHERE user_id = ? AND id = ?`, nowMillis(), userID, folderID); err != nil {
		return fmt.Errorf("repository: reset folder counts: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("repository: delete folder messages: %w", err)
	}
	return nil
}

// UpdateMessageFlagsBatch applies a batch of flag changes to one folder and
// recomputes the folder counters in the same transaction, so the sidebar never
// shows a stale unread count. UIDs that are not stored locally are ignored: the
// server may report a message the initial sync skipped.
func (r *Repository) UpdateMessageFlagsBatch(ctx context.Context, userID, folderID string, changes []UIDFlagUpdate) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(folderID) == "" {
		return fmt.Errorf("%w: user id and folder id are required", ErrInvalidArgument)
	}
	if len(changes) == 0 {
		return nil
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("repository: update message flags: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	now := nowMillis()
	for _, change := range changes {
		if change.UID <= 0 {
			return fmt.Errorf("%w: uid must be positive", ErrInvalidArgument)
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE messages SET is_read = ?, is_starred = ?, is_answered = ?,
				modseq = ?, updated_at = ?
			WHERE user_id = ? AND folder_id = ? AND remote_uid = ?
			  AND NOT EXISTS (
				SELECT 1 FROM sync_actions
				WHERE sync_actions.user_id = messages.user_id
				  AND sync_actions.message_id = messages.id
				  AND sync_actions.status IN (?, ?, ?)
			  )`,
			boolToInt(change.IsRead), boolToInt(change.IsStarred),
			boolToInt(change.IsAnswered), change.ModSeq, now,
			userID, folderID, change.UID,
			SyncActionPending, SyncActionProcessing, SyncActionFailed); err != nil {
			return fmt.Errorf("repository: update flags of uid %d: %w", change.UID, err)
		}
	}
	if err := refreshFolderCounts(ctx, tx, userID, folderID); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("repository: update message flags: %w", err)
	}
	return nil
}

// refreshFolderCounts recomputes folders.total_count and folders.unread_count
// from the stored messages of one folder.
func refreshFolderCounts(ctx context.Context, tx *sql.Tx, userID, folderID string) error {
	if _, err := tx.ExecContext(ctx, `
		UPDATE folders SET
			total_count = (SELECT COUNT(*) FROM messages
				WHERE messages.user_id = folders.user_id
				  AND messages.folder_id = folders.id),
			unread_count = (SELECT COUNT(*) FROM messages
				WHERE messages.user_id = folders.user_id
				  AND messages.folder_id = folders.id
				  AND messages.is_read = 0),
			updated_at = ?
		WHERE user_id = ? AND id = ?`, nowMillis(), userID, folderID); err != nil {
		return fmt.Errorf("repository: refresh folder counts: %w", err)
	}
	return nil
}

// RefreshFolderCounts persists the live message totals for one folder. Sync
// batches use this after their individual message writes so partial progress
// remains reflected if a later IMAP operation fails.
func (r *Repository) RefreshFolderCounts(ctx context.Context, userID, folderID string) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(folderID) == "" {
		return fmt.Errorf("%w: user id and folder id are required", ErrInvalidArgument)
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("repository: refresh folder counts: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	if err := refreshFolderCounts(ctx, tx, userID, folderID); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("repository: refresh folder counts: %w", err)
	}
	return nil
}

// ListRecentUnfetchedMessages returns the messages of one account received since
// sinceMillis whose body is still missing (body_fetched = 0), newest first. It is
// the work list of the background body backfill. A limit <= 0 means "no limit".
func (r *Repository) ListRecentUnfetchedMessages(ctx context.Context, userID, accountID string, sinceMillis int64, limit int) ([]MessageHeader, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(accountID) == "" {
		return nil, fmt.Errorf("%w: user id and account id are required", ErrInvalidArgument)
	}
	query := `SELECT ` + messageColumns + ` FROM messages
		WHERE user_id = ? AND account_id = ? AND body_fetched = 0
		  AND received_at >= ?
		ORDER BY received_at DESC`
	args := []any{userID, accountID, sinceMillis}
	if limit > 0 {
		query += ` LIMIT ?`
		args = append(args, limit)
	}
	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("repository: list unfetched messages: %w", err)
	}
	defer rows.Close()

	messages := make([]MessageHeader, 0, 16)
	for rows.Next() {
		msg, err := scanMessage(rows)
		if err != nil {
			return nil, fmt.Errorf("repository: scan unfetched message: %w", err)
		}
		messages = append(messages, *msg)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list unfetched messages: %w", err)
	}
	return messages, nil
}
