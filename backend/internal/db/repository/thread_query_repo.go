package repository

import (
	"context"
	"fmt"
	"strings"
)

// GetThreadMessages returns the messages of one conversation of userID, oldest
// first, so a reader can stack them like a chat log (docs/BLUEPRINT.md §2.5).
//
// A message that was stored twice — the same mail in two folders of one mailbox,
// or forwarded from one mailbox into another — is returned once: the copies are
// grouped by the same dedup key the unified inbox uses, and the representative
// row prefers the INBOX copy, then the newest one. Every SQL statement is scoped
// to userID (AGENTS.md 铁律 3).
func (r *Repository) GetThreadMessages(ctx context.Context, userID, threadID string) ([]MessageHeader, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(threadID) == "" {
		return nil, fmt.Errorf("%w: user id and thread id are required", ErrInvalidArgument)
	}
	rows, err := r.db.QueryContext(ctx,
		`SELECT `+messageQueryColumns+` FROM messages m
		 JOIN folders f ON f.user_id = m.user_id AND f.id = m.folder_id
		 WHERE m.user_id = ? AND m.thread_id = ?
		 ORDER BY m.received_at ASC, m.id ASC`, userID, threadID)
	if err != nil {
		return nil, fmt.Errorf("repository: get thread messages: %w", err)
	}
	defer rows.Close()

	groups := make(map[string]MessageHeader, 8)
	roles := make(map[string]string, 8)
	order := make([]string, 0, 8)
	for rows.Next() {
		row, err := scanMessageRow(rows)
		if err != nil {
			return nil, fmt.Errorf("repository: scan thread message: %w", err)
		}
		current, ok := groups[row.key]
		if !ok {
			groups[row.key] = row.header
			roles[row.key] = row.location.FolderRole
			order = append(order, row.key)
			continue
		}
		if preferRepresentative(row, current, roles[row.key]) {
			groups[row.key] = row.header
			roles[row.key] = row.location.FolderRole
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: get thread messages: %w", err)
	}

	messages := make([]MessageHeader, 0, len(order))
	for _, key := range order {
		messages = append(messages, groups[key])
	}
	sortMessagesByReceivedAt(messages)
	return messages, nil
}

// sortMessagesByReceivedAt orders a conversation oldest first, keeping the
// insertion order of messages received in the same millisecond.
func sortMessagesByReceivedAt(messages []MessageHeader) {
	for i := 1; i < len(messages); i++ {
		for j := i; j > 0 && messages[j].ReceivedAt < messages[j-1].ReceivedAt; j-- {
			messages[j], messages[j-1] = messages[j-1], messages[j]
		}
	}
}
