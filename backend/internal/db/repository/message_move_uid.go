package repository

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

// RecordMovedUID stores the UID a moved message received in its target folder,
// as reported by the server's COPYUID response (RFC 4315). Until then the row
// carries the negative placeholder ApplyBatchAction gave it. The update only
// applies while the message still sits in targetRemoteFolder with a
// placeholder, so a later local move or a sync that already adopted the real
// UID is never overwritten. Queued actions of the message that still address
// the placeholder are rewritten to the real UID as well.
func (r *Repository) RecordMovedUID(ctx context.Context, userID, messageID, targetRemoteFolder string, destUID int64) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(messageID) == "" ||
		strings.TrimSpace(targetRemoteFolder) == "" {
		return fmt.Errorf("%w: user id, message id and target folder are required", ErrInvalidArgument)
	}
	if destUID <= 0 {
		return fmt.Errorf("%w: destination uid must be positive", ErrInvalidArgument)
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("repository: record moved uid: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var placeholder int64
	err = tx.QueryRowContext(ctx, `
		SELECT m.remote_uid FROM messages m JOIN folders f
			ON f.user_id = m.user_id AND f.id = m.folder_id
		WHERE m.user_id = ? AND m.id = ? AND m.remote_uid < 0 AND f.remote_name = ?`,
		userID, messageID, targetRemoteFolder).Scan(&placeholder)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil {
		return fmt.Errorf("repository: record moved uid: %w", err)
	}
	// OR IGNORE: if a sync already stored the real UID as its own row, the
	// placeholder stays rather than failing the whole executor pass.
	res, err := tx.ExecContext(ctx, `
		UPDATE OR IGNORE messages SET remote_uid = ?, updated_at = ?
		WHERE user_id = ? AND id = ? AND remote_uid = ?`,
		destUID, nowMillis(), userID, messageID, placeholder)
	if err != nil {
		return fmt.Errorf("repository: record moved uid: %w", err)
	}
	if n, err := res.RowsAffected(); err != nil {
		return fmt.Errorf("repository: record moved uid: %w", err)
	} else if n == 0 {
		return nil
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE sync_actions SET remote_uid = ?
		WHERE user_id = ? AND message_id = ? AND remote_uid = ? AND remote_folder = ?`,
		destUID, userID, messageID, placeholder, targetRemoteFolder); err != nil {
		return fmt.Errorf("repository: record moved uid: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("repository: record moved uid: %w", err)
	}
	return nil
}

// adoptMovedPlaceholder gives a locally moved message (negative placeholder
// UID) the real UID the sync just found in its folder, matched by Message-ID.
// This covers servers without UIDPLUS, which send no COPYUID, so the message
// is not stored a second time. Nothing happens without a Message-ID, without a
// matching placeholder, or when the real UID is already stored.
func (r *Repository) adoptMovedPlaceholder(ctx context.Context, userID string, msg MessageHeader) error {
	messageID := strings.TrimSpace(msg.MessageID)
	if messageID == "" {
		return nil
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("repository: adopt moved message: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	var id, remoteFolder string
	var placeholder int64
	err = tx.QueryRowContext(ctx, `
		SELECT m.id, m.remote_uid, f.remote_name FROM messages m JOIN folders f
			ON f.user_id = m.user_id AND f.id = m.folder_id
		WHERE m.user_id = ? AND m.folder_id = ? AND m.remote_uid < 0 AND m.message_id = ?
		ORDER BY m.updated_at ASC LIMIT 1`,
		userID, msg.FolderID, messageID).Scan(&id, &placeholder, &remoteFolder)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil {
		return fmt.Errorf("repository: adopt moved message: %w", err)
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE OR IGNORE messages SET remote_uid = ?
		WHERE user_id = ? AND id = ? AND remote_uid = ?`,
		msg.RemoteUID, userID, id, placeholder)
	if err != nil {
		return fmt.Errorf("repository: adopt moved message: %w", err)
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE sync_actions SET remote_uid = ?
		WHERE user_id = ? AND message_id = ? AND remote_uid = ? AND remote_folder = ?`,
		msg.RemoteUID, userID, id, placeholder, remoteFolder); err != nil {
		return fmt.Errorf("repository: adopt moved message: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("repository: adopt moved message: %w", err)
	}
	return nil
}
