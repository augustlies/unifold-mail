package repository

import (
	"context"
	"fmt"
	"strings"
)

// ListUserIDs returns every user id, oldest first, for periodic maintenance.
//
// It is deliberately system-level (like HasUsers) and takes no userID: the
// background janitor has no session and must enumerate tenants before it can
// run the per-user cleanup methods below, each of which is scoped by user_id.
// Only ids are returned; no credential or profile column leaves this layer.
func (r *Repository) ListUserIDs(ctx context.Context) ([]string, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT id FROM users ORDER BY created_at ASC, id ASC`)
	if err != nil {
		return nil, fmt.Errorf("repository: list user ids: %w", err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("repository: scan user id: %w", err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list user ids: %w", err)
	}
	return ids, nil
}

// DeleteExpiredSessions removes the user's sessions whose expires_at is
// strictly before nowMs and returns how many rows were deleted.
func (r *Repository) DeleteExpiredSessions(ctx context.Context, userID string, nowMs int64) (int64, error) {
	return r.maintenanceDelete(ctx, userID, "delete expired sessions",
		`DELETE FROM user_sessions WHERE user_id = ? AND expires_at < ?`, userID, nowMs)
}

// DeleteAuditLogsBefore removes the user's audit rows created strictly before
// cutoffMs and returns how many rows were deleted.
func (r *Repository) DeleteAuditLogsBefore(ctx context.Context, userID string, cutoffMs int64) (int64, error) {
	return r.maintenanceDelete(ctx, userID, "delete old audit logs",
		`DELETE FROM audit_logs WHERE user_id = ? AND created_at < ?`, userID, cutoffMs)
}

// DeleteOrphanMessageBodies removes the user's message_bodies rows whose
// message_id has no matching row in the same user's messages. With foreign
// keys enabled the ON DELETE CASCADE keeps this at 0; it is a safety net for
// rows left behind while foreign keys were off (e.g. manual repair or restore).
func (r *Repository) DeleteOrphanMessageBodies(ctx context.Context, userID string) (int64, error) {
	return r.maintenanceDelete(ctx, userID, "delete orphan message bodies",
		`DELETE FROM message_bodies WHERE user_id = ?
		   AND message_id NOT IN (SELECT id FROM messages WHERE user_id = ?)`, userID, userID)
}

// defaultSnippetRepairLimit caps one RepairEmptySnippets pass.
const defaultSnippetRepairLimit = 200

// RepairEmptySnippets rebuilds the list preview of the user's messages whose
// snippet is empty although the body is stored (body_fetched = 1), newest
// first, at most limit rows (200 when limit <= 0). The preview is cut from the
// stored body exactly as SaveMessageBody does; a result that is empty or
// LooksLikeCode leaves the row untouched. It returns how many rows changed.
func (r *Repository) RepairEmptySnippets(ctx context.Context, userID string, limit int) (int64, error) {
	if strings.TrimSpace(userID) == "" {
		return 0, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	if limit <= 0 {
		limit = defaultSnippetRepairLimit
	}
	rows, err := r.db.QueryContext(ctx, `SELECT id FROM messages
		WHERE user_id = ? AND snippet = '' AND body_fetched = 1
		ORDER BY received_at DESC LIMIT ?`, userID, limit)
	if err != nil {
		return 0, fmt.Errorf("repository: list empty snippets: %w", err)
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			_ = rows.Close()
			return 0, fmt.Errorf("repository: scan empty snippet: %w", err)
		}
		ids = append(ids, id)
	}
	_ = rows.Close()
	if err := rows.Err(); err != nil {
		return 0, fmt.Errorf("repository: list empty snippets: %w", err)
	}
	var repaired int64
	for _, id := range ids {
		plain, html, found, err := r.GetMessageBody(ctx, userID, id)
		if err != nil {
			return repaired, err
		}
		snippet := snippetFromBody(plain, html)
		if !found || snippet == "" || LooksLikeCode(snippet) {
			continue
		}
		res, err := r.db.ExecContext(ctx, `UPDATE messages SET snippet = ?
			WHERE user_id = ? AND id = ? AND snippet = ''`, snippet, userID, id)
		if err != nil {
			return repaired, fmt.Errorf("repository: repair snippet: %w", err)
		}
		if n, err := res.RowsAffected(); err == nil {
			repaired += n
		}
	}
	return repaired, nil
}

// maintenanceDelete validates userID, runs one scoped DELETE and reports the
// affected row count.
func (r *Repository) maintenanceDelete(ctx context.Context, userID, what, query string, args ...any) (int64, error) {
	if strings.TrimSpace(userID) == "" {
		return 0, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx, query, args...)
	if err != nil {
		return 0, fmt.Errorf("repository: %s: %w", what, err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("repository: %s: %w", what, err)
	}
	return n, nil
}

// defaultCodeSnippetLimit caps one ListCodeSnippetMessages call.
const defaultCodeSnippetLimit = 500

// ListCodeSnippetMessages returns the ids of one account's messages whose list
// preview reads as CSS/HTML source (LooksLikeCode) or opens with a link
// ("(https://…", "[http…", bare URL; cut before StripLinkNoise existed),
// newest first, at most limit (500 when limit <= 0). SQL only pre-filters;
// LooksLikeCode / startsWithLink decide.
func (r *Repository) ListCodeSnippetMessages(ctx context.Context, userID, accountID string, limit int) ([]string, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(accountID) == "" {
		return nil, fmt.Errorf("%w: user id and account id are required", ErrInvalidArgument)
	}
	if limit <= 0 {
		limit = defaultCodeSnippetLimit
	}
	rows, err := r.db.QueryContext(ctx, `SELECT id, snippet FROM messages
		WHERE user_id = ? AND account_id = ? AND snippet <> ''
		  AND (instr(snippet, '{') > 0 OR instr(snippet, ';') > 0
		       OR snippet LIKE '<%' OR snippet LIKE '/*%' OR snippet LIKE '@%'
		       OR snippet LIKE '(%' OR snippet LIKE '[%' OR snippet LIKE 'http%' OR snippet LIKE 'www.%')
		ORDER BY received_at DESC`, userID, accountID)
	if err != nil {
		return nil, fmt.Errorf("repository: list code snippets: %w", err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id, snippet string
		if err := rows.Scan(&id, &snippet); err != nil {
			return nil, fmt.Errorf("repository: scan code snippet: %w", err)
		}
		if LooksLikeCode(snippet) || startsWithLink(snippet) {
			ids = append(ids, id)
			if len(ids) == limit {
				break
			}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list code snippets: %w", err)
	}
	return ids, nil
}

// ListEmptySnippetMessages returns the ids of one account's messages that
// have no list preview and no stored body (body_fetched = 0), newest first, at
// most limit (500 when limit <= 0). Their preview can only be rebuilt once the
// body is fetched; RepairEmptySnippets covers the ones whose body is stored.
// Moved placeholders (negative remote_uid) have nothing to fetch and are
// skipped.
func (r *Repository) ListEmptySnippetMessages(ctx context.Context, userID, accountID string, limit int) ([]string, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(accountID) == "" {
		return nil, fmt.Errorf("%w: user id and account id are required", ErrInvalidArgument)
	}
	if limit <= 0 {
		limit = defaultCodeSnippetLimit
	}
	rows, err := r.db.QueryContext(ctx, `SELECT m.id FROM messages m
		LEFT JOIN message_body_fetch_state s
		  ON s.message_id = m.id AND s.user_id = m.user_id
		WHERE m.user_id = ? AND m.account_id = ? AND m.snippet = '' AND m.body_fetched = 0
		  AND m.remote_uid > 0
		  AND (s.message_id IS NULL OR NOT (s.last_error_kind = ? AND s.attempts >= ?))
		ORDER BY m.received_at DESC LIMIT ?`,
		userID, accountID, BodyFetchErrorGone, MaxGoneBodyFetchAttempts, limit)
	if err != nil {
		return nil, fmt.Errorf("repository: list empty snippets: %w", err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("repository: scan empty snippet: %w", err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list empty snippets: %w", err)
	}
	return ids, nil
}

// RebuildSnippet recomputes one message's list preview. With a stored body it
// writes snippetFromBody (empty when the body is code too); without one it
// clears a preview that LooksLikeCode and strips the links off one that opens
// with a link (startsWithLink). It returns the preview now stored.
func (r *Repository) RebuildSnippet(ctx context.Context, userID, messageID string) (string, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(messageID) == "" {
		return "", fmt.Errorf("%w: user id and message id are required", ErrInvalidArgument)
	}
	plain, html, found, err := r.GetMessageBody(ctx, userID, messageID)
	if err != nil {
		return "", err
	}
	snippet := ""
	if found {
		snippet = snippetFromBody(plain, html)
	} else {
		msg, err := r.GetMessage(ctx, userID, messageID)
		if err != nil {
			return "", err
		}
		switch {
		case LooksLikeCode(msg.Snippet):
		case startsWithLink(msg.Snippet):
			snippet = bodySnippet(msg.Snippet)
		default:
			return msg.Snippet, nil
		}
	}
	if _, err := r.db.ExecContext(ctx, `UPDATE messages SET snippet = ?
		WHERE user_id = ? AND id = ?`, snippet, userID, messageID); err != nil {
		return "", fmt.Errorf("repository: rebuild snippet: %w", err)
	}
	return snippet, nil
}
