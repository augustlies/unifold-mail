package repository

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

// messageQueryRow is one scanned candidate: the message, the role of its folder
// and its dedup key.
type messageQueryRow struct {
	key      string
	header   MessageHeader
	location MessageLocation
}

// scanMessageRow reads one candidate row of messageQueryColumns.
func scanMessageRow(row rowScanner) (messageQueryRow, error) {
	var out messageQueryRow
	var bodyFetched, isRead, isStarred, isAnswered, isDraft, hasAttachments int
	err := row.Scan(&out.header.ID, &out.header.UserID, &out.header.AccountID,
		&out.header.FolderID, &out.header.RemoteUID, &out.header.ModSeq,
		&out.header.MessageID, &out.header.XGMMsgID, &out.header.XGMThrid,
		&out.header.ThreadID, &out.header.InReplyTo, &out.header.ReferencesHeader,
		&out.header.Subject, &out.header.FromName, &out.header.FromAddress,
		&out.header.ToJSON, &out.header.CcJSON, &out.header.BccJSON,
		&out.header.ReplyToJSON, &out.header.Snippet, &out.header.AICategory, &bodyFetched,
		&isRead, &isStarred, &isAnswered, &isDraft, &hasAttachments,
		&out.header.AttachmentNames, &out.header.SizeBytes, &out.header.SentAt,
		&out.header.ReceivedAt, &out.header.CreatedAt, &out.header.UpdatedAt,
		&out.location.FolderRole, &out.key)
	if err != nil {
		if err == sql.ErrNoRows {
			return out, ErrNotFound
		}
		return out, err
	}
	out.header.BodyFetched, out.header.IsRead = bodyFetched != 0, isRead != 0
	out.header.IsStarred, out.header.IsAnswered = isStarred != 0, isAnswered != 0
	out.header.IsDraft, out.header.HasAttachments = isDraft != 0, hasAttachments != 0
	out.location.AccountID, out.location.FolderID = out.header.AccountID, out.header.FolderID
	return out, nil
}

// preferRepresentative reports whether candidate should replace current as the
// representative row of a deduplicated message: the INBOX copy wins, then the
// newest copy. currentRole is the folder role of the current representative.
func preferRepresentative(candidate messageQueryRow, current MessageHeader, currentRole string) bool {
	if candidateInbox, currentInbox := candidate.location.FolderRole == "inbox", currentRole == "inbox"; candidateInbox != currentInbox {
		return candidateInbox
	}
	if candidate.header.ReceivedAt != current.ReceivedAt {
		return candidate.header.ReceivedAt > current.ReceivedAt
	}
	return candidate.header.ID > current.ID
}

// fillThreadCounts sets ThreadCount of every summary to the number of stored
// messages of the same conversation, so the list can show "[3]".
func (r *Repository) fillThreadCounts(ctx context.Context, messages []MessageSummary) error {
	if len(messages) == 0 {
		return nil
	}
	threadIDs := make([]string, 0, len(messages))
	seen := make(map[string]struct{}, len(messages))
	for _, msg := range messages {
		if _, ok := seen[msg.ThreadID]; msg.ThreadID == "" || ok {
			continue
		}
		seen[msg.ThreadID] = struct{}{}
		threadIDs = append(threadIDs, msg.ThreadID)
	}
	if len(threadIDs) == 0 {
		return nil
	}
	args := append([]any{messages[0].UserID}, toAny(threadIDs)...)
	rows, err := r.db.QueryContext(ctx,
		`SELECT thread_id, COUNT(*) FROM messages
		 WHERE user_id = ? AND thread_id IN (`+placeholders(len(threadIDs))+`)
		 GROUP BY thread_id`, args...)
	if err != nil {
		return fmt.Errorf("repository: count thread messages: %w", err)
	}
	defer rows.Close()
	counts := make(map[string]int, len(threadIDs))
	for rows.Next() {
		var threadID string
		var count int
		if err := rows.Scan(&threadID, &count); err != nil {
			return fmt.Errorf("repository: scan thread count: %w", err)
		}
		counts[threadID] = count
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("repository: count thread messages: %w", err)
	}
	for i := range messages {
		messages[i].ThreadCount = counts[messages[i].ThreadID]
	}
	return nil
}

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
