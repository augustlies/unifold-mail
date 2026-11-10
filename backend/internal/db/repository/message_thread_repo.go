package repository

import (
	"context"
	"fmt"
	"strings"
)

// ListThreadCandidates returns the messages of one account that the threading
// algorithm may match against, newest first. A limit <= 0 means "no limit".
func (r *Repository) ListThreadCandidates(ctx context.Context, userID, accountID string, limit int) ([]ThreadCandidate, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(accountID) == "" {
		return nil, fmt.Errorf("%w: user id and account id are required", ErrInvalidArgument)
	}
	query := `SELECT message_id, x_gm_thrid, thread_id, in_reply_to,
			references_header, subject, received_at
		FROM messages WHERE user_id = ? AND account_id = ?
		ORDER BY received_at DESC`
	args := []any{userID, accountID}
	if limit > 0 {
		query += ` LIMIT ?`
		args = append(args, limit)
	}
	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("repository: list thread candidates: %w", err)
	}
	defer rows.Close()

	candidates := make([]ThreadCandidate, 0, 64)
	for rows.Next() {
		var c ThreadCandidate
		if err := rows.Scan(&c.MessageID, &c.XGMThrid, &c.ThreadID, &c.InReplyTo,
			&c.ReferencesHeader, &c.Subject, &c.ReceivedAt); err != nil {
			return nil, fmt.Errorf("repository: scan thread candidate: %w", err)
		}
		candidates = append(candidates, c)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list thread candidates: %w", err)
	}
	return candidates, nil
}

// ListThreadCandidatesByMessageIDs returns the stored messages of userID whose
// normalised Message-ID is one of ids, newest first. The lookup spans every
// account of the user, which is what merges a message forwarded from one
// mailbox into another (docs/DECISIONS.md D-09).
func (r *Repository) ListThreadCandidatesByMessageIDs(ctx context.Context, userID string, ids []string) ([]ThreadCandidate, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	unique := make([]string, 0, len(ids))
	seen := make(map[string]struct{}, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		unique = append(unique, id)
	}
	if len(unique) == 0 {
		return nil, nil
	}
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(unique)), ",")
	args := make([]any, 0, len(unique)+1)
	args = append(args, userID)
	for _, id := range unique {
		args = append(args, id)
	}
	rows, err := r.db.QueryContext(ctx,
		`SELECT message_id, x_gm_thrid, thread_id, in_reply_to,
			references_header, subject, received_at
		FROM messages WHERE user_id = ? AND message_id IN (`+placeholders+`)
		ORDER BY received_at DESC`, args...)
	if err != nil {
		return nil, fmt.Errorf("repository: list thread candidates by message id: %w", err)
	}
	defer rows.Close()

	candidates := make([]ThreadCandidate, 0, len(unique))
	for rows.Next() {
		var c ThreadCandidate
		if err := rows.Scan(&c.MessageID, &c.XGMThrid, &c.ThreadID, &c.InReplyTo,
			&c.ReferencesHeader, &c.Subject, &c.ReceivedAt); err != nil {
			return nil, fmt.Errorf("repository: scan thread candidate: %w", err)
		}
		candidates = append(candidates, c)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list thread candidates by message id: %w", err)
	}
	return candidates, nil
}
