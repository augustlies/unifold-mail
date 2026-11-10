package repository

import (
	"context"
	"fmt"
	"strings"
)

// fillLocations reads back every place the messages of one page were found.
//
// The locations are deliberately not filtered by the view: a Gmail message that
// sits in INBOX and in two label folders is one mail, and the reader must be
// able to show all three places even when the list was asked for the inbox role
// only. The tenant filter is the one thing that always applies, so a location
// can never point at another user's folder (AGENTS.md 铁律 3).
func (r *Repository) fillLocations(ctx context.Context, userID string, keys []string, messages []MessageSummary) error {
	if len(keys) == 0 {
		return nil
	}
	args := append([]any{userID}, toAny(keys)...)
	rows, err := r.db.QueryContext(ctx,
		`SELECT `+dedupKeySQL+`, m.account_id, m.folder_id, f.role
		 FROM messages m
		 JOIN folders f ON f.user_id = m.user_id AND f.id = m.folder_id
		 WHERE m.user_id = ? AND `+dedupKeySQL+` IN (`+placeholders(len(keys))+`)
		 ORDER BY m.received_at DESC, m.id DESC`, args...)
	if err != nil {
		return fmt.Errorf("repository: list message locations: %w", err)
	}
	defer rows.Close()

	locations := make(map[string][]MessageLocation, len(keys))
	for rows.Next() {
		var key string
		var location MessageLocation
		if err := rows.Scan(&key, &location.AccountID, &location.FolderID, &location.FolderRole); err != nil {
			return fmt.Errorf("repository: scan message location: %w", err)
		}
		locations[key] = append(locations[key], location)
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("repository: list message locations: %w", err)
	}
	for i := range messages {
		if found := locations[keys[i]]; len(found) > 0 {
			messages[i].Locations = found
		}
	}
	return nil
}

// placeholders renders n comma-separated bind markers.
func placeholders(n int) string { return strings.TrimSuffix(strings.Repeat("?,", n), ",") }

// toAny widens a string slice into query arguments.
func toAny(values []string) []any {
	out := make([]any, len(values))
	for i, value := range values {
		out[i] = value
	}
	return out
}
