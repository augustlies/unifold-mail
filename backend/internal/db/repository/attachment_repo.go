package repository

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

// AttachmentRecord is one row of attachments: the metadata of a MIME part of a
// message. The bytes are never stored here; they are streamed from the IMAP
// server on demand (docs/BLUEPRINT.md §5.1, AGENTS.md 铁律 2).
//
// PartID is the IMAP part path ("2", "1.2") used later by
// UID FETCH BODY.PEEK[<PartID>]. ContentID is the cid: identifier of an inline
// image, without the angle brackets.
type AttachmentRecord struct {
	ID             string `json:"id"`
	UserID         string `json:"user_id"`
	MessageID      string `json:"message_id"`
	PartID         string `json:"imap_part_id"`
	Filename       string `json:"filename"`
	ContentType    string `json:"content_type"`
	Encoding       string `json:"encoding"`
	SizeBytes      int64  `json:"size_bytes"`
	ContentID      string `json:"content_id"`
	IsInline       bool   `json:"is_inline"`
	LocalCachePath string `json:"local_cache_path"`
	LastAccessedAt int64  `json:"last_accessed_at"`
	CreatedAt      int64  `json:"created_at"`
}

const attachmentColumns = `id, user_id, message_id, imap_part_id, filename,
	content_type, encoding, size_bytes, content_id, is_inline,
	local_cache_path, last_accessed_at, created_at`

// ReplaceMessageAttachments replaces the attachment metadata of one message in
// a single transaction: the previous rows are deleted and the freshly parsed
// ones inserted, so a re-sync never leaves a stale part behind. The message must
// belong to userID; a message of another tenant is reported as ErrNotFound and
// nothing is written.
func (r *Repository) ReplaceMessageAttachments(ctx context.Context, userID, messageID string, items []AttachmentRecord) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(messageID) == "" {
		return fmt.Errorf("%w: user id and message id are required", ErrInvalidArgument)
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("repository: replace attachments: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var owner string
	err = tx.QueryRowContext(ctx,
		`SELECT user_id FROM messages WHERE user_id = ? AND id = ?`,
		userID, messageID).Scan(&owner)
	if err != nil {
		if err == sql.ErrNoRows {
			return fmt.Errorf("message %s: %w", messageID, ErrNotFound)
		}
		return fmt.Errorf("repository: lookup message: %w", err)
	}
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM attachments WHERE user_id = ? AND message_id = ?`,
		userID, messageID); err != nil {
		return fmt.Errorf("repository: clear attachments: %w", err)
	}
	now := nowMillis()
	for _, item := range items {
		partID := strings.TrimSpace(item.PartID)
		if partID == "" {
			return fmt.Errorf("%w: attachment part id is required", ErrInvalidArgument)
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO attachments (`+attachmentColumns+`)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			defaultString(strings.TrimSpace(item.ID), newID()), userID, messageID,
			partID, item.Filename, item.ContentType, item.Encoding,
			item.SizeBytes, strings.Trim(strings.TrimSpace(item.ContentID), "<>"),
			boolToInt(item.IsInline), item.LocalCachePath, item.LastAccessedAt, now); err != nil {
			return fmt.Errorf("repository: insert attachment %s: %w", partID, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("repository: replace attachments: %w", err)
	}
	return nil
}

// ListAttachmentsByMessage returns the attachments of one message in IMAP part
// order, which is the order the reader shows them in.
func (r *Repository) ListAttachmentsByMessage(ctx context.Context, userID, messageID string) ([]AttachmentRecord, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(messageID) == "" {
		return nil, fmt.Errorf("%w: user id and message id are required", ErrInvalidArgument)
	}
	rows, err := r.db.QueryContext(ctx,
		`SELECT `+attachmentColumns+` FROM attachments
		 WHERE user_id = ? AND message_id = ?
		 ORDER BY imap_part_id ASC`, userID, messageID)
	if err != nil {
		return nil, fmt.Errorf("repository: list attachments: %w", err)
	}
	defer rows.Close()

	items := make([]AttachmentRecord, 0, 4)
	for rows.Next() {
		item, err := scanAttachment(rows)
		if err != nil {
			return nil, fmt.Errorf("repository: scan attachment: %w", err)
		}
		items = append(items, *item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list attachments: %w", err)
	}
	return items, nil
}

// GetAttachment returns one attachment of userID.
func (r *Repository) GetAttachment(ctx context.Context, userID, attachmentID string) (*AttachmentRecord, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(attachmentID) == "" {
		return nil, fmt.Errorf("%w: user id and attachment id are required", ErrInvalidArgument)
	}
	row := r.db.QueryRowContext(ctx,
		`SELECT `+attachmentColumns+` FROM attachments
		 WHERE user_id = ? AND id = ?`, userID, attachmentID)
	item, err := scanAttachment(row)
	if err != nil {
		if err == ErrNotFound {
			return nil, fmt.Errorf("attachment %s: %w", attachmentID, ErrNotFound)
		}
		return nil, fmt.Errorf("repository: get attachment: %w", err)
	}
	return item, nil
}

// GetInlineAttachmentByCID resolves a cid: reference of one message to the
// inline attachment that carries the bytes. The Content-ID is compared without
// its angle brackets, because both spellings appear in real mail.
func (r *Repository) GetInlineAttachmentByCID(ctx context.Context, userID, messageID, contentID string) (*AttachmentRecord, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(messageID) == "" ||
		strings.TrimSpace(contentID) == "" {
		return nil, fmt.Errorf("%w: user id, message id and content id are required", ErrInvalidArgument)
	}
	row := r.db.QueryRowContext(ctx,
		`SELECT `+attachmentColumns+` FROM attachments
		 WHERE user_id = ? AND message_id = ? AND content_id = ?
		 ORDER BY is_inline DESC, imap_part_id ASC LIMIT 1`,
		userID, messageID, strings.Trim(strings.TrimSpace(contentID), "<>"))
	item, err := scanAttachment(row)
	if err != nil {
		if err == ErrNotFound {
			return nil, fmt.Errorf("content id %s: %w", contentID, ErrNotFound)
		}
		return nil, fmt.Errorf("repository: get inline attachment: %w", err)
	}
	return item, nil
}

// CachedAttachmentEntry is one attachment whose bytes sit on disk. The cache
// pool orders these by last_accessed_at to decide what to evict first
// (docs/BLUEPRINT.md §5.1).
type CachedAttachmentEntry struct {
	ID             string `json:"id"`
	UserID         string `json:"user_id"`
	LocalCachePath string `json:"local_cache_path"`
	SizeBytes      int64  `json:"size_bytes"`
	LastAccessedAt int64  `json:"last_accessed_at"`
}

// UpdateAttachmentCache records the local cache file of one attachment and the
// moment it was last used. The attachment must belong to userID, so a cache
// write can never reach another tenant's row (AGENTS.md 铁律 3).
func (r *Repository) UpdateAttachmentCache(ctx context.Context, userID, attachmentID, localCachePath string, accessedAt int64) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(attachmentID) == "" {
		return fmt.Errorf("%w: user id and attachment id are required", ErrInvalidArgument)
	}
	if accessedAt <= 0 {
		accessedAt = nowMillis()
	}
	result, err := r.db.ExecContext(ctx,
		`UPDATE attachments SET local_cache_path = ?, last_accessed_at = ?
		 WHERE user_id = ? AND id = ?`,
		strings.TrimSpace(localCachePath), accessedAt, userID, attachmentID)
	if err != nil {
		return fmt.Errorf("repository: update attachment cache: %w", err)
	}
	return attachmentRowTouched(result, attachmentID)
}

// TouchAttachmentAccess refreshes the LRU stamp of a cache hit without moving
// the file.
func (r *Repository) TouchAttachmentAccess(ctx context.Context, userID, attachmentID string, accessedAt int64) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(attachmentID) == "" {
		return fmt.Errorf("%w: user id and attachment id are required", ErrInvalidArgument)
	}
	if accessedAt <= 0 {
		accessedAt = nowMillis()
	}
	result, err := r.db.ExecContext(ctx,
		`UPDATE attachments SET last_accessed_at = ?
		 WHERE user_id = ? AND id = ?`, accessedAt, userID, attachmentID)
	if err != nil {
		return fmt.Errorf("repository: touch attachment access: %w", err)
	}
	return attachmentRowTouched(result, attachmentID)
}

// attachmentRowTouched turns an update that matched no row into ErrNotFound, so
// a caller learns that the attachment is gone or belongs to another user.
func attachmentRowTouched(result sql.Result, attachmentID string) error {
	affected, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("repository: attachment rows affected: %w", err)
	}
	if affected == 0 {
		return fmt.Errorf("attachment %s: %w", attachmentID, ErrNotFound)
	}
	return nil
}

// ListCachedAttachmentsByLRU returns every attachment that has a cached file,
// least recently used first. This is the system-level view the cache pool evicts
// from, so it is deliberately not scoped to one user; the rows it returns carry
// their own user_id.
func (r *Repository) ListCachedAttachmentsByLRU(ctx context.Context) ([]CachedAttachmentEntry, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, user_id, local_cache_path, size_bytes, last_accessed_at
		FROM attachments
		WHERE local_cache_path <> ''
		ORDER BY last_accessed_at ASC, id ASC`)
	if err != nil {
		return nil, fmt.Errorf("repository: list cached attachments: %w", err)
	}
	defer rows.Close()

	entries := make([]CachedAttachmentEntry, 0, 16)
	for rows.Next() {
		var entry CachedAttachmentEntry
		var lastAccessed sql.NullInt64
		if err := rows.Scan(&entry.ID, &entry.UserID, &entry.LocalCachePath,
			&entry.SizeBytes, &lastAccessed); err != nil {
			return nil, fmt.Errorf("repository: scan cached attachment: %w", err)
		}
		entry.LastAccessedAt = lastAccessed.Int64
		entries = append(entries, entry)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list cached attachments: %w", err)
	}
	return entries, nil
}

// ClearAttachmentCachePath forgets the cached file of one attachment after the
// pool deleted it from disk. It addresses the row by primary key, which is the
// one system-level write the LRU eviction needs; the row keeps its user_id.
func (r *Repository) ClearAttachmentCachePath(ctx context.Context, attachmentID string) error {
	if strings.TrimSpace(attachmentID) == "" {
		return fmt.Errorf("%w: attachment id is required", ErrInvalidArgument)
	}
	result, err := r.db.ExecContext(ctx,
		`UPDATE attachments SET local_cache_path = '', last_accessed_at = NULL
		 WHERE id = ?`, attachmentID)
	if err != nil {
		return fmt.Errorf("repository: clear attachment cache path: %w", err)
	}
	return attachmentRowTouched(result, attachmentID)
}

func scanAttachment(row rowScanner) (*AttachmentRecord, error) {
	var item AttachmentRecord
	var isInline int
	var lastAccessed sql.NullInt64
	err := row.Scan(&item.ID, &item.UserID, &item.MessageID, &item.PartID,
		&item.Filename, &item.ContentType, &item.Encoding, &item.SizeBytes,
		&item.ContentID, &isInline, &item.LocalCachePath, &lastAccessed,
		&item.CreatedAt)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, ErrNotFound
		}
		return nil, err
	}
	item.IsInline = isInline != 0
	item.LastAccessedAt = lastAccessed.Int64
	return &item, nil
}
