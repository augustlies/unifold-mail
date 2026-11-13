package repository

import (
	"context"
	"fmt"
	"strings"
)

const threadKeySQL = `COALESCE(NULLIF(thread_id, ''), id)`

var threadQueryColumns = strings.Replace(
	messageQueryColumns,
	"m.is_read, m.is_starred",
	"t.thread_read, t.thread_starred",
	1,
)

// listThreadRows groups messages by conversation after optional dedup, keeping
// the newest message in the current view as the representative row while
// aggregating unread (any unread => unread) and starred (any starred => starred).
func (r *Repository) listThreadRows(ctx context.Context, where string, args []any, cursor string, limit int, dedup bool) (*MessageListResult, error) {
	after, err := decodeMessageCursor(cursor)
	if err != nil {
		return nil, err
	}
	userID := args[0].(string)
	cursorSQL, cursorArgs := messageCursorClause(after, "t.received_at", "t.id")
	queryArgs := append(append(append(append([]any{}, args...), userID), cursorArgs...), limit+1)

	cte := `WITH threaded AS (
		  SELECT m.id AS id, m.received_at AS received_at,
		         ROW_NUMBER() OVER (PARTITION BY COALESCE(NULLIF(m.thread_id, ''), m.id)
		           ORDER BY m.received_at DESC, m.id DESC) AS trn,
		         MIN(m.is_read) OVER (PARTITION BY COALESCE(NULLIF(m.thread_id, ''), m.id)) AS thread_read,
		         MAX(m.is_starred) OVER (PARTITION BY COALESCE(NULLIF(m.thread_id, ''), m.id)) AS thread_starred
		  FROM messages m
		  JOIN folders f ON f.user_id = m.user_id AND f.id = m.folder_id
		  WHERE ` + where + `)`
	if dedup {
		cte = `WITH deduped AS (
		  SELECT m.id AS id, m.received_at AS received_at,
		         m.thread_id AS thread_id, m.is_read AS is_read, m.is_starred AS is_starred,
		         ROW_NUMBER() OVER (PARTITION BY ` + dedupKeySQL + `
		           ORDER BY CASE WHEN f.role = 'inbox' THEN 0 ELSE 1 END,
		                    m.received_at DESC, m.id DESC) AS rn
		  FROM messages m
		  JOIN folders f ON f.user_id = m.user_id AND f.id = m.folder_id
		  WHERE ` + where + `),
		threaded AS (
		  SELECT d.id AS id, d.received_at AS received_at,
		         ROW_NUMBER() OVER (PARTITION BY COALESCE(NULLIF(d.thread_id, ''), d.id)
		           ORDER BY d.received_at DESC, d.id DESC) AS trn,
		         MIN(d.is_read) OVER (PARTITION BY COALESCE(NULLIF(d.thread_id, ''), d.id)) AS thread_read,
		         MAX(d.is_starred) OVER (PARTITION BY COALESCE(NULLIF(d.thread_id, ''), d.id)) AS thread_starred
		  FROM deduped d
		  WHERE d.rn = 1)`
	}

	rows, err := r.db.QueryContext(ctx,
		cte+`
		SELECT `+threadQueryColumns+` FROM threaded t
		JOIN messages m ON m.user_id = ? AND m.id = t.id
		JOIN folders f ON f.user_id = m.user_id AND f.id = m.folder_id
		WHERE t.trn = 1`+cursorSQL+`
		ORDER BY t.received_at DESC, t.id DESC
		LIMIT ?`, queryArgs...)
	if err != nil {
		return nil, fmt.Errorf("repository: list threaded messages: %w", err)
	}
	result, keys, err := collectMessagePage(rows, limit)
	if err != nil {
		return nil, err
	}
	if dedup {
		if err := r.fillLocations(ctx, userID, keys, result.Messages); err != nil {
			return nil, err
		}
	}
	return result, r.fillThreadCounts(ctx, result.Messages)
}
