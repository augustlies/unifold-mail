package repository

import (
	"context"
	"fmt"
	"strings"
)

// CodeCandidate 表示可能包含验证码的邮件候选。
type CodeCandidate struct {
	ID          string
	ThreadID    string
	AccountID   string
	Subject     string
	FromName    string
	FromAddress string
	Snippet     string
	AICategory  string
	BodyFetched bool
	ReceivedAt  int64
}

// ListCodeCandidates 查询最近一段时间内的非发件/草稿/废纸篓邮件候选，按去重键去重后按时间倒序返回。
func (r *Repository) ListCodeCandidates(ctx context.Context, userID string, sinceMs int64, limit int) ([]CodeCandidate, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, ErrInvalidArgument
	}
	if limit <= 0 || limit > 200 {
		limit = 200
	}

	query := `
		WITH ranked AS (
			SELECT
				m.id, m.thread_id, m.account_id, m.subject,
				m.from_name, m.from_address, m.snippet, m.ai_category,
				m.body_fetched, m.received_at,
				ROW_NUMBER() OVER (
					PARTITION BY ` + dedupKeySQL + `
					ORDER BY m.received_at DESC, m.id DESC
				) AS rn
			FROM messages m
			JOIN folders f ON f.id = m.folder_id AND f.user_id = m.user_id
			WHERE m.user_id = ?
			  AND m.received_at >= ?
			  AND f.role NOT IN ('sent', 'drafts', 'trash')
		)
		SELECT
			id, thread_id, account_id, subject,
			from_name, from_address, snippet, ai_category,
			body_fetched, received_at
		FROM ranked
		WHERE rn = 1
		ORDER BY received_at DESC, id DESC
		LIMIT ?`

	rows, err := r.db.QueryContext(ctx, query, userID, sinceMs, limit)
	if err != nil {
		return nil, fmt.Errorf("list code candidates: %w", err)
	}
	defer rows.Close()

	var out []CodeCandidate
	for rows.Next() {
		var c CodeCandidate
		var fetched int
		if err := rows.Scan(
			&c.ID, &c.ThreadID, &c.AccountID, &c.Subject,
			&c.FromName, &c.FromAddress, &c.Snippet, &c.AICategory,
			&fetched, &c.ReceivedAt,
		); err != nil {
			return nil, fmt.Errorf("scan code candidate: %w", err)
		}
		c.BodyFetched = fetched != 0
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate code candidates: %w", err)
	}
	return out, nil
}
