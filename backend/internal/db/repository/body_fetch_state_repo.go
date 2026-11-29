package repository

import (
	"context"
	"fmt"
	"strings"
)

const (
	// BodyFetchErrorGone indicates the message UID no longer exists on the IMAP server.
	BodyFetchErrorGone = "gone"
	// BodyFetchErrorTransient indicates a temporary fetch/network/select error.
	BodyFetchErrorTransient = "transient"
	// MaxGoneBodyFetchAttempts stops background backfill and startup snippet repair
	// after this many consecutive "gone" failures.
	MaxGoneBodyFetchAttempts = 3
)

// RecordBodyFetchFailure records a failed body fetch attempt for backoff and
// permanent-gone suppression.
func (r *Repository) RecordBodyFetchFailure(ctx context.Context, userID, messageID, errKind string, attemptAtMs int64) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(messageID) == "" {
		return fmt.Errorf("repository: %w: userID and messageID are required", ErrInvalidArgument)
	}
	if strings.TrimSpace(errKind) == "" {
		errKind = BodyFetchErrorTransient
	}
	_, err := r.db.ExecContext(ctx, `
INSERT INTO message_body_fetch_state (message_id, user_id, attempts, last_error_kind, last_attempt_at)
VALUES (?, ?, 1, ?, ?)
ON CONFLICT(message_id) DO UPDATE SET
	attempts = message_body_fetch_state.attempts + 1,
	last_error_kind = excluded.last_error_kind,
	last_attempt_at = excluded.last_attempt_at
WHERE message_body_fetch_state.user_id = excluded.user_id`,
		messageID, userID, errKind, attemptAtMs)
	if err != nil {
		return fmt.Errorf("repository: record body fetch failure: %w", err)
	}
	return nil
}

// ClearBodyFetchState removes any failure record once a message body is stored.
func (r *Repository) ClearBodyFetchState(ctx context.Context, userID, messageID string) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(messageID) == "" {
		return fmt.Errorf("repository: %w: userID and messageID are required", ErrInvalidArgument)
	}
	_, err := r.db.ExecContext(ctx, `
DELETE FROM message_body_fetch_state
WHERE user_id = ? AND message_id = ?`, userID, messageID)
	if err != nil {
		return fmt.Errorf("repository: clear body fetch state: %w", err)
	}
	return nil
}

// GetBodyCacheBytes returns the total compressed size in bytes of stored
// message bodies for the user.
func (r *Repository) GetBodyCacheBytes(ctx context.Context, userID string) (int64, error) {
	if strings.TrimSpace(userID) == "" {
		return 0, fmt.Errorf("repository: %w: userID is required", ErrInvalidArgument)
	}
	var total int64
	err := r.db.QueryRowContext(ctx, `
SELECT COALESCE(SUM(COALESCE(length(body_plain_zstd), 0) + COALESCE(length(body_html_zstd), 0)), 0)
FROM message_bodies
WHERE user_id = ?`, userID).Scan(&total)
	if err != nil {
		return 0, fmt.Errorf("repository: get body cache bytes: %w", err)
	}
	return total, nil
}

// ListBackfillCandidates returns messages with body_fetched = 0 ordered newest
// to oldest across all folders of the account, skipping messages stopped due
// to repeated "gone" errors or still in exponential backoff.
func (r *Repository) ListBackfillCandidates(ctx context.Context, userID, accountID string, nowMs int64, limit int) ([]MessageHeader, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(accountID) == "" {
		return nil, fmt.Errorf("repository: %w: userID and accountID are required", ErrInvalidArgument)
	}
	if limit <= 0 {
		limit = 10
	}
	rows, err := r.db.QueryContext(ctx, `
SELECT m.id, m.user_id, m.account_id, m.folder_id, m.remote_uid, m.message_id,
       m.in_reply_to, m.references_header, m.thread_id, m.subject, m.from_name,
       m.from_address, m.to_json, m.cc_json, m.snippet, m.received_at,
       m.is_read, m.is_starred, m.has_attachments, m.body_fetched, m.ai_category,
       m.created_at, f.uid_validity
FROM messages m
LEFT JOIN message_body_fetch_state s
  ON s.message_id = m.id AND s.user_id = m.user_id
JOIN folders f ON f.user_id = m.user_id AND f.id = m.folder_id
WHERE m.user_id = ? AND m.account_id = ? AND m.body_fetched = 0 AND m.remote_uid > 0
  AND (
    s.message_id IS NULL
    OR s.attempts = 0
    OR (
      (s.last_error_kind != ? OR s.attempts < ?)
      AND (? - s.last_attempt_at) >= MIN(3600000, 60000 * (1 << MIN(s.attempts - 1, 6)))
    )
  )
ORDER BY m.received_at DESC, m.rowid DESC
LIMIT ?`,
		userID, accountID, BodyFetchErrorGone, MaxGoneBodyFetchAttempts, nowMs, limit)
	if err != nil {
		return nil, fmt.Errorf("repository: list backfill candidates: %w", err)
	}
	defer rows.Close()

	var out []MessageHeader
	for rows.Next() {
		var m MessageHeader
		if err := rows.Scan(
			&m.ID, &m.UserID, &m.AccountID, &m.FolderID, &m.RemoteUID, &m.MessageID,
			&m.InReplyTo, &m.ReferencesHeader, &m.ThreadID, &m.Subject, &m.FromName,
			&m.FromAddress, &m.ToJSON, &m.CcJSON, &m.Snippet, &m.ReceivedAt,
			&m.IsRead, &m.IsStarred, &m.HasAttachments, &m.BodyFetched, &m.AICategory,
			&m.CreatedAt, &m.FolderUIDValidity,
		); err != nil {
			return nil, fmt.Errorf("repository: scan backfill candidate: %w", err)
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
