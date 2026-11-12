package repository

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
	"strings"
)

// movedPlaceholder is one locally moved message still waiting for its UID in
// the target folder (remote_uid is the negative placeholder -rowid).
type movedPlaceholder struct {
	id, messageID string
	rowid, uid    int64
	settled       bool
}

// SettleMovedPlaceholders runs after a sync pass of folderID has stored every
// new arrival (UID >= minArrivalUID). It resolves the messages that were moved
// into the folder locally but got no COPYUID (server without UIDPLUS):
//
//   - A placeholder whose move is still queued with its source UID (pending,
//     failed or dead) stays: the server may not have moved it.
//   - Otherwise, when exactly one placeholder and exactly one arrival share a
//     non-empty Message-ID, the placeholder takes the arrival's UID (keeping
//     its local id and body) and the duplicate arrival row is removed. Queued
//     actions addressing the placeholder are rewritten to the real UID.
//   - Any other settled placeholder (no Message-ID, or an ambiguous one) is
//     dropped. The server copy is already stored under its real UID, so
//     nothing is shown twice and no action ever guesses a UID that may belong
//     to another message; actions queued on it are kept as 'dead' and logged
//     (dropPlaceholder).
func (r *Repository) SettleMovedPlaceholders(ctx context.Context, userID, folderID string, minArrivalUID int64) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(folderID) == "" {
		return fmt.Errorf("%w: user id and folder id are required", ErrInvalidArgument)
	}
	if minArrivalUID < 1 {
		minArrivalUID = 1
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("repository: settle moved messages: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	pending, err := loadMovedPlaceholders(ctx, tx, userID, folderID)
	if err != nil || len(pending) == 0 {
		return err
	}
	perMessageID := make(map[string]int, len(pending))
	for _, p := range pending {
		if p.messageID != "" {
			perMessageID[p.messageID]++
		}
	}
	for _, p := range pending {
		if !p.settled {
			continue
		}
		if p.messageID != "" && perMessageID[p.messageID] == 1 {
			adopted, err := adoptUniqueArrival(ctx, tx, userID, folderID, p, minArrivalUID)
			if err != nil {
				return err
			}
			if adopted {
				continue
			}
		}
		if err := dropPlaceholder(ctx, tx, userID, p); err != nil {
			return err
		}
	}
	if err := refreshFolderCountsOf(ctx, tx, userID, []string{folderID}); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("repository: settle moved messages: %w", err)
	}
	return nil
}

// loadMovedPlaceholders lists the placeholder rows of one folder. A row is
// settled only once its move was delivered: no ARCHIVE/TRASH/MOVE of it is left
// in the queue with a real source UID (MarkActionDone deletes the row). A move
// that turned 'dead' never counts as delivered: MarkActionFailed puts such a
// message back into its source folder and clears the dead row's UID
// (rollbackDeadMove); a dead move it could not undo keeps its UID and so keeps
// the placeholder waiting.
func loadMovedPlaceholders(ctx context.Context, tx *sql.Tx, userID, folderID string) ([]movedPlaceholder, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT m.id, m.rowid, m.remote_uid, m.message_id, NOT EXISTS (
			SELECT 1 FROM sync_actions a
			WHERE a.user_id = m.user_id AND a.message_id = m.id AND a.remote_uid > 0
			  AND a.action_type IN (?, ?, ?))
		FROM messages m
		WHERE m.user_id = ? AND m.folder_id = ? AND m.remote_uid < 0`,
		ActionArchive, ActionTrash, ActionMove, userID, folderID)
	if err != nil {
		return nil, fmt.Errorf("repository: list moved messages: %w", err)
	}
	defer rows.Close()
	var out []movedPlaceholder
	for rows.Next() {
		var p movedPlaceholder
		if err := rows.Scan(&p.id, &p.rowid, &p.uid, &p.messageID, &p.settled); err != nil {
			return nil, fmt.Errorf("repository: list moved messages: %w", err)
		}
		p.messageID = strings.TrimSpace(p.messageID)
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list moved messages: %w", err)
	}
	return out, nil
}

// adoptUniqueArrival gives p the UID of the single arrival carrying the same
// Message-ID. It reports false, changing nothing, unless exactly one exists.
func adoptUniqueArrival(ctx context.Context, tx *sql.Tx, userID, folderID string, p movedPlaceholder, minArrivalUID int64) (bool, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT id, rowid, remote_uid, modseq FROM messages
		WHERE user_id = ? AND folder_id = ? AND remote_uid >= ? AND message_id = ?
		LIMIT 2`, userID, folderID, minArrivalUID, p.messageID)
	if err != nil {
		return false, fmt.Errorf("repository: find moved arrival: %w", err)
	}
	type arrival struct {
		id                 string
		rowid, uid, modseq int64
	}
	var found []arrival
	for rows.Next() {
		var a arrival
		if err := rows.Scan(&a.id, &a.rowid, &a.uid, &a.modseq); err != nil {
			_ = rows.Close()
			return false, fmt.Errorf("repository: find moved arrival: %w", err)
		}
		found = append(found, a)
	}
	_ = rows.Close()
	if err := rows.Err(); err != nil {
		return false, fmt.Errorf("repository: find moved arrival: %w", err)
	}
	if len(found) != 1 {
		return false, nil
	}
	a := found[0]
	if err := deleteMessageRow(ctx, tx, userID, a.id, a.rowid); err != nil {
		return false, err
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE messages SET remote_uid = ?, modseq = ?, updated_at = ?
		WHERE user_id = ? AND id = ? AND remote_uid = ?`,
		a.uid, a.modseq, nowMillis(), userID, p.id, p.uid); err != nil {
		return false, fmt.Errorf("repository: adopt moved arrival: %w", err)
	}
	// An action on a placeholder is claimed but never sent; release the
	// 'processing' ones so the next Worker pass replays them.
	if _, err := tx.ExecContext(ctx, `
		UPDATE sync_actions SET remote_uid = ?,
			status = CASE WHEN status = ? THEN ? ELSE status END
		WHERE user_id = ? AND message_id = ? AND remote_uid = ?`,
		a.uid, SyncActionProcessing, SyncActionPending, userID, p.id, p.uid); err != nil {
		return false, fmt.Errorf("repository: adopt moved arrival: %w", err)
	}
	return true, nil
}

// dropPlaceholder removes a delivered placeholder that no arrival matches; the
// server copy is stored under its real UID as a row of its own. Moves queued on
// the placeholder are deleted (the message already left it). Any other action
// queued on it (flags, permanent delete) can no longer be addressed: it is
// turned 'dead' with the reason and logged, never dropped as if delivered.
// Actions addressing the source UID are left alone.
func dropPlaceholder(ctx context.Context, tx *sql.Tx, userID string, p movedPlaceholder) error {
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM sync_actions
		WHERE user_id = ? AND message_id = ? AND remote_uid = ? AND action_type IN (?, ?, ?)`,
		userID, p.id, p.uid, ActionArchive, ActionTrash, ActionMove); err != nil {
		return fmt.Errorf("repository: drop moved message actions: %w", err)
	}
	res, err := tx.ExecContext(ctx, `
		UPDATE sync_actions SET status = ?, last_error = ?, updated_at = ?
		WHERE user_id = ? AND message_id = ? AND remote_uid = ? AND status != ?`,
		SyncActionDead, errUnmatchedMove, nowMillis(), userID, p.id, p.uid, SyncActionDead)
	if err != nil {
		return fmt.Errorf("repository: abandon moved message actions: %w", err)
	}
	if n, err := res.RowsAffected(); err != nil {
		return fmt.Errorf("repository: abandon moved message actions: %w", err)
	} else if n > 0 {
		slog.Warn("repository: moved message not matched in target folder, queued actions abandoned",
			"message_id", p.id, "actions", n)
	}
	return deleteMessageRow(ctx, tx, userID, p.id, p.rowid)
}

// errUnmatchedMove is the last_error of an action abandoned by dropPlaceholder.
const errUnmatchedMove = "moved message could not be matched in the target folder; action not delivered"

// deleteMessageRow deletes one message (body and attachments follow through
// ON DELETE CASCADE) and its contentless FTS row, so a reused rowid can never
// match the old text.
func deleteMessageRow(ctx context.Context, tx *sql.Tx, userID, id string, rowid int64) error {
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM messages WHERE user_id = ? AND id = ?`, userID, id); err != nil {
		return fmt.Errorf("repository: delete message: %w", err)
	}
	// The rowid was read under userID; a contentless FTS5 table only supports
	// deleting by rowid (its columns read back as NULL).
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM messages_fts WHERE rowid = ?`, rowid); err != nil {
		return fmt.Errorf("repository: delete message index: %w", err)
	}
	return nil
}
