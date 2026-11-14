package repository

import (
	"context"
	"fmt"
	"strings"
)

// CountMessages returns the total number of messages matching filter for
// userID, using the same dedup and filter semantics as ListMessages without
// cursor or limit pagination.
func (r *Repository) CountMessages(ctx context.Context, userID string, filter MessageFilter) (int, error) {
	if strings.TrimSpace(userID) == "" {
		return 0, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	where, args, err := r.messageFilterClause(ctx, userID, filter)
	if err != nil {
		return 0, err
	}
	var query string
	if filter.dedupEnabled() {
		query = `SELECT COUNT(*) FROM (
			SELECT 1
			FROM messages m
			JOIN folders f ON f.id = m.folder_id AND f.user_id = m.user_id
			WHERE ` + where + `
			GROUP BY ` + dedupKeySQL + `
		)`
	} else {
		query = `SELECT COUNT(*)
		FROM messages m
		JOIN folders f ON f.id = m.folder_id AND f.user_id = m.user_id
		WHERE ` + where
	}
	var total int
	if err := r.db.QueryRowContext(ctx, query, args...).Scan(&total); err != nil {
		return 0, fmt.Errorf("count messages: %w", err)
	}
	return total, nil
}
