package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
)

type stagedFolderMessage struct {
	message     MessageHeader
	attachments []AttachmentRecord
}

// BeginFolderMessageRebuild creates the private staging run for one folder.
// An abandoned run for that folder is discarded before the new run starts.
func (r *Repository) BeginFolderMessageRebuild(ctx context.Context, userID, folderID string) (string, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(folderID) == "" {
		return "", fmt.Errorf("%w: user id and folder id are required", ErrInvalidArgument)
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return "", fmt.Errorf("repository: begin folder rebuild: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	var accountID string
	if err := tx.QueryRowContext(ctx,
		`SELECT account_id FROM folders WHERE user_id = ? AND id = ?`, userID, folderID).
		Scan(&accountID); err != nil {
		if err == sql.ErrNoRows {
			return "", fmt.Errorf("folder %s: %w", folderID, ErrNotFound)
		}
		return "", fmt.Errorf("repository: lookup rebuild folder: %w", err)
	}
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM folder_message_rebuilds WHERE user_id = ? AND folder_id = ?`, userID, folderID); err != nil {
		return "", fmt.Errorf("repository: discard old folder rebuild: %w", err)
	}
	runID := newID()
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO folder_message_rebuilds
			(id, user_id, account_id, folder_id, created_at)
		VALUES (?, ?, ?, ?, ?)`, runID, userID, accountID, folderID, nowMillis()); err != nil {
		return "", fmt.Errorf("repository: create folder rebuild: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return "", fmt.Errorf("repository: create folder rebuild: %w", err)
	}
	return runID, nil
}

// InsertFolderMessageRebuildMessage writes one envelope and its attachment
// metadata into the private staging run, leaving the live folder untouched.
func (r *Repository) InsertFolderMessageRebuildMessage(ctx context.Context, userID, rebuildID string,
	message MessageHeader, attachments []AttachmentRecord) (*MessageHeader, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(rebuildID) == "" {
		return nil, fmt.Errorf("%w: user id and rebuild id are required", ErrInvalidArgument)
	}
	if message.RemoteUID <= 0 || strings.TrimSpace(message.FolderID) == "" || strings.TrimSpace(message.ThreadID) == "" {
		return nil, fmt.Errorf("%w: folder, positive remote uid and thread id are required", ErrInvalidArgument)
	}
	var accountID, folderID string
	err := r.db.QueryRowContext(ctx, `
		SELECT account_id, folder_id FROM folder_message_rebuilds
		WHERE user_id = ? AND id = ?`, userID, rebuildID).Scan(&accountID, &folderID)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, fmt.Errorf("folder rebuild %s: %w", rebuildID, ErrNotFound)
		}
		return nil, fmt.Errorf("repository: lookup folder rebuild: %w", err)
	}
	if message.FolderID != folderID || message.AccountID != accountID {
		return nil, fmt.Errorf("%w: staged message does not belong to folder rebuild", ErrInvalidArgument)
	}
	message.UserID = userID
	message.ID = defaultString(strings.TrimSpace(message.ID), newID())
	now := nowMillis()
	if message.ReceivedAt <= 0 {
		message.ReceivedAt = now
	}
	if message.CreatedAt <= 0 {
		message.CreatedAt = now
	}
	if message.UpdatedAt <= 0 {
		message.UpdatedAt = now
	}
	message.ToJSON = defaultString(message.ToJSON, "[]")
	message.CcJSON = defaultString(message.CcJSON, "[]")
	message.BccJSON = defaultString(message.BccJSON, "[]")
	message.ReplyToJSON = defaultString(message.ReplyToJSON, "[]")
	messageJSON, err := json.Marshal(message)
	if err != nil {
		return nil, fmt.Errorf("repository: encode staged message: %w", err)
	}
	for i := range attachments {
		attachments[i].UserID = userID
		attachments[i].MessageID = message.ID
	}
	attachmentsJSON, err := json.Marshal(attachments)
	if err != nil {
		return nil, fmt.Errorf("repository: encode staged attachments: %w", err)
	}
	_, err = r.db.ExecContext(ctx, `
		INSERT INTO folder_message_rebuild_messages
			(rebuild_id, user_id, remote_uid, message_json, attachments_json)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(rebuild_id, remote_uid) DO UPDATE SET
			message_json = excluded.message_json,
			attachments_json = excluded.attachments_json
		WHERE folder_message_rebuild_messages.user_id = excluded.user_id`,
		rebuildID, userID, message.RemoteUID, string(messageJSON), string(attachmentsJSON))
	if err != nil {
		return nil, fmt.Errorf("repository: stage message uid %d: %w", message.RemoteUID, err)
	}
	return &message, nil
}

// UpdateFolderMessageRebuildState records cursors in staging until the live
// messages and folder state can be switched atomically.
func (r *Repository) UpdateFolderMessageRebuildState(ctx context.Context, userID, rebuildID string,
	uidValidity, uidNext, highestModSeq int64) error {
	result, err := r.db.ExecContext(ctx, `
		UPDATE folder_message_rebuilds SET uid_validity = ?, uid_next = ?, highest_modseq = ?
		WHERE user_id = ? AND id = ?`, uidValidity, uidNext, highestModSeq, userID, rebuildID)
	if err != nil {
		return fmt.Errorf("repository: update folder rebuild state: %w", err)
	}
	return requireAffected(result, "folder rebuild")
}

// ResetFolderMessageRebuildMessages clears only the staged snapshot so a
// rebuild can repeat its remote scan if the mailbox changed during the pass.
func (r *Repository) ResetFolderMessageRebuildMessages(ctx context.Context, userID, rebuildID string) error {
	_, err := r.db.ExecContext(ctx, `
		DELETE FROM folder_message_rebuild_messages
		WHERE user_id = ? AND rebuild_id = ?`, userID, rebuildID)
	if err != nil {
		return fmt.Errorf("repository: reset staged folder messages: %w", err)
	}
	return nil
}

// CommitFolderMessageRebuild replaces one live folder in one transaction. Until
// commit, the previous messages, bodies, attachments, flags and FTS rows remain
// queryable. The return value is the number of staged messages made visible.
func (r *Repository) CommitFolderMessageRebuild(ctx context.Context, userID, rebuildID string) (int, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(rebuildID) == "" {
		return 0, fmt.Errorf("%w: user id and rebuild id are required", ErrInvalidArgument)
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("repository: commit folder rebuild: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	var folderID, accountID, remoteName string
	var uidValidity, uidNext, highestModSeq int64
	if err := tx.QueryRowContext(ctx, `
		SELECT r.folder_id, r.account_id, f.remote_name,
			r.uid_validity, r.uid_next, r.highest_modseq
		FROM folder_message_rebuilds r
		JOIN folders f ON f.user_id = r.user_id AND f.id = r.folder_id
		WHERE r.user_id = ? AND r.id = ?`, userID, rebuildID).Scan(
		&folderID, &accountID, &remoteName, &uidValidity, &uidNext, &highestModSeq); err != nil {
		if err == sql.ErrNoRows {
			return 0, fmt.Errorf("folder rebuild %s: %w", rebuildID, ErrNotFound)
		}
		return 0, fmt.Errorf("repository: load folder rebuild: %w", err)
	}
	if uidValidity <= 0 || uidNext <= 0 {
		return 0, fmt.Errorf("%w: folder rebuild cursors are incomplete", ErrInvalidArgument)
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE sync_actions SET status = ?, last_error = ?, updated_at = ?
		WHERE user_id = ? AND account_id = ? AND remote_folder = ?
		  AND status IN (?, ?, ?)`,
		SyncActionDead, "Cancelled because folder UIDVALIDITY changed", nowMillis(),
		userID, accountID, remoteName,
		SyncActionPending, SyncActionProcessing, SyncActionFailed); err != nil {
		return 0, fmt.Errorf("repository: retire old folder actions: %w", err)
	}
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM messages WHERE user_id = ? AND folder_id = ?`, userID, folderID); err != nil {
		return 0, fmt.Errorf("repository: clear old folder messages: %w", err)
	}
	count, err := r.copyRebuildMessages(ctx, tx, userID, rebuildID)
	if err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE folders SET uid_validity = ?, uid_next = ?, highest_modseq = ?, updated_at = ?
		WHERE user_id = ? AND id = ?`, uidValidity, uidNext, highestModSeq,
		nowMillis(), userID, folderID); err != nil {
		return 0, fmt.Errorf("repository: install folder rebuild cursors: %w", err)
	}
	if err := refreshFolderCounts(ctx, tx, userID, folderID); err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM folder_message_rebuilds WHERE user_id = ? AND id = ?`, userID, rebuildID); err != nil {
		return 0, fmt.Errorf("repository: remove committed folder rebuild: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("repository: commit folder rebuild: %w", err)
	}
	return count, nil
}

func (r *Repository) copyRebuildMessages(ctx context.Context, tx *sql.Tx, userID, rebuildID string) (int, error) {
	const pageSize = 100
	var afterUID int64
	count := 0
	for {
		rows, err := tx.QueryContext(ctx, `
			SELECT remote_uid, message_json, attachments_json
			FROM folder_message_rebuild_messages
			WHERE user_id = ? AND rebuild_id = ? AND remote_uid > ?
			ORDER BY remote_uid LIMIT ?`, userID, rebuildID, afterUID, pageSize)
		if err != nil {
			return count, fmt.Errorf("repository: read staged folder messages: %w", err)
		}
		batch := make([]stagedFolderMessage, 0, pageSize)
		batchUIDs := make([]int64, 0, pageSize)
		for rows.Next() {
			var uid int64
			var messageJSON, attachmentsJSON string
			if err := rows.Scan(&uid, &messageJSON, &attachmentsJSON); err != nil {
				rows.Close()
				return count, fmt.Errorf("repository: scan staged folder message: %w", err)
			}
			var item stagedFolderMessage
			if err := json.Unmarshal([]byte(messageJSON), &item.message); err != nil {
				rows.Close()
				return count, fmt.Errorf("repository: decode staged folder message: %w", err)
			}
			if err := json.Unmarshal([]byte(attachmentsJSON), &item.attachments); err != nil {
				rows.Close()
				return count, fmt.Errorf("repository: decode staged attachments: %w", err)
			}
			batch = append(batch, item)
			batchUIDs = append(batchUIDs, uid)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return count, fmt.Errorf("repository: iterate staged folder messages: %w", err)
		}
		if err := rows.Close(); err != nil {
			return count, fmt.Errorf("repository: close staged folder messages: %w", err)
		}
		if len(batch) == 0 {
			return count, nil
		}
		for i := range batch {
			if err := insertRebuiltMessage(ctx, tx, batch[i].message); err != nil {
				return count, err
			}
			if err := insertRebuiltAttachments(ctx, tx, batch[i].message, batch[i].attachments); err != nil {
				return count, err
			}
			if err := indexRebuiltEnvelope(ctx, tx, batch[i].message); err != nil {
				return count, err
			}
			count++
		}
		afterUID = batchUIDs[len(batchUIDs)-1]
	}
}

func insertRebuiltMessage(ctx context.Context, tx *sql.Tx, msg MessageHeader) error {
	_, err := tx.ExecContext(ctx, `
		INSERT INTO messages (
			id, user_id, account_id, folder_id, remote_uid, modseq,
			message_id, x_gm_msgid, x_gm_thrid, thread_id, in_reply_to, references_header,
			subject, from_name, from_address, to_json, cc_json, bcc_json, reply_to_json,
			snippet, ai_category, body_fetched, is_read, is_starred, is_answered, is_draft,
			has_attachments, attachment_names, size_bytes, sent_at, received_at, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		msg.ID, msg.UserID, msg.AccountID, msg.FolderID, msg.RemoteUID, msg.ModSeq,
		msg.MessageID, msg.XGMMsgID, msg.XGMThrid, msg.ThreadID, msg.InReplyTo, msg.ReferencesHeader,
		msg.Subject, msg.FromName, msg.FromAddress, defaultString(msg.ToJSON, "[]"),
		defaultString(msg.CcJSON, "[]"), defaultString(msg.BccJSON, "[]"), defaultString(msg.ReplyToJSON, "[]"),
		msg.Snippet, msg.AICategory, boolToInt(msg.BodyFetched), boolToInt(msg.IsRead),
		boolToInt(msg.IsStarred), boolToInt(msg.IsAnswered), boolToInt(msg.IsDraft),
		boolToInt(msg.HasAttachments), msg.AttachmentNames, msg.SizeBytes,
		msg.SentAt, msg.ReceivedAt, msg.CreatedAt, msg.UpdatedAt)
	if err != nil {
		return fmt.Errorf("repository: install rebuilt message uid %d: %w", msg.RemoteUID, err)
	}
	return nil
}

func insertRebuiltAttachments(ctx context.Context, tx *sql.Tx, msg MessageHeader, items []AttachmentRecord) error {
	for _, item := range items {
		partID := strings.TrimSpace(item.PartID)
		if partID == "" {
			return fmt.Errorf("%w: attachment part id is required", ErrInvalidArgument)
		}
		_, err := tx.ExecContext(ctx, `
			INSERT INTO attachments (
				id, user_id, message_id, imap_part_id, filename, content_type, encoding,
				size_bytes, content_id, is_inline, local_cache_path, last_accessed_at, created_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			defaultString(strings.TrimSpace(item.ID), newID()), msg.UserID, msg.ID,
			partID, item.Filename, item.ContentType, item.Encoding, item.SizeBytes,
			strings.Trim(strings.TrimSpace(item.ContentID), "<>"), boolToInt(item.IsInline),
			"", nil, nowMillis())
		if err != nil {
			return fmt.Errorf("repository: install rebuilt attachment %s: %w", partID, err)
		}
	}
	return nil
}

func indexRebuiltEnvelope(ctx context.Context, tx *sql.Tx, msg MessageHeader) error {
	if msg.BodyFetched {
		return nil
	}
	var rowid int64
	if err := tx.QueryRowContext(ctx,
		`SELECT rowid FROM messages WHERE user_id = ? AND id = ?`, msg.UserID, msg.ID).Scan(&rowid); err != nil {
		return fmt.Errorf("repository: lookup rebuilt message for fts: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO messages_fts (rowid, message_id, user_id, subject, from_text,
			to_text, body_plain, attachment_names)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, rowid, msg.ID, msg.UserID, msg.Subject,
		msg.FromName+" "+msg.FromAddress, recipientText(msg.ToJSON), msg.Snippet, msg.AttachmentNames); err != nil {
		return fmt.Errorf("repository: index rebuilt message: %w", err)
	}
	return nil
}

// AbortFolderMessageRebuild removes only the private staging data.
func (r *Repository) AbortFolderMessageRebuild(ctx context.Context, userID, rebuildID string) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(rebuildID) == "" {
		return fmt.Errorf("%w: user id and rebuild id are required", ErrInvalidArgument)
	}
	_, err := r.db.ExecContext(ctx,
		`DELETE FROM folder_message_rebuilds WHERE user_id = ? AND id = ?`, userID, rebuildID)
	if err != nil {
		return fmt.Errorf("repository: abort folder rebuild: %w", err)
	}
	return nil
}

// DeleteStaleFolderMessageRebuilds is a system-level janitor operation. Runs
// older than cutoffMillis can only be left by an interrupted process.
func (r *Repository) DeleteStaleFolderMessageRebuilds(ctx context.Context, cutoffMillis int64) (int64, error) {
	result, err := r.db.ExecContext(ctx,
		`DELETE FROM folder_message_rebuilds WHERE created_at < ?`, cutoffMillis)
	if err != nil {
		return 0, fmt.Errorf("repository: delete stale folder rebuilds: %w", err)
	}
	deleted, err := result.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("repository: count stale folder rebuilds: %w", err)
	}
	return deleted, nil
}

// GetMessageByFolderUID returns one live message after a rebuild commits.
func (r *Repository) GetMessageByFolderUID(ctx context.Context, userID, folderID string, uid int64) (*MessageHeader, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(folderID) == "" || uid <= 0 {
		return nil, fmt.Errorf("%w: user id, folder id and positive uid are required", ErrInvalidArgument)
	}
	return r.getMessageByFolderUID(ctx, userID, folderID, uid)
}
