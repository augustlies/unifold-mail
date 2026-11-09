package repository

import (
	"context"
	"database/sql"
	"encoding/base64"
	"fmt"
	"strconv"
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
		&out.header.ReplyToJSON, &out.header.Snippet, &bodyFetched,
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

// messageCursor is the keyset position of a page: the (received_at, id) of the
// last row already returned. before reports whether a row sorts after it, i.e.
// whether the row belongs to the next page of a received_at DESC, id DESC order.
type messageCursor struct {
	receivedAt int64
	id         string
}

func (c messageCursor) before(receivedAt int64, id string) bool {
	if c.id == "" {
		return true
	}
	if receivedAt != c.receivedAt {
		return receivedAt < c.receivedAt
	}
	return id < c.id
}

// encodeMessageCursor renders the keyset position as an opaque page token.
func encodeMessageCursor(receivedAt int64, id string) string {
	return base64.RawURLEncoding.EncodeToString([]byte(strconv.FormatInt(receivedAt, 10) + ":" + id))
}

// decodeMessageCursor parses a page token; an empty token means the first page.
func decodeMessageCursor(cursor string) (messageCursor, error) {
	cursor = strings.TrimSpace(cursor)
	if cursor == "" {
		return messageCursor{}, nil
	}
	malformed := fmt.Errorf("%w: malformed cursor", ErrInvalidArgument)
	raw, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return messageCursor{}, malformed
	}
	parts := strings.SplitN(string(raw), ":", 2)
	if len(parts) != 2 {
		return messageCursor{}, malformed
	}
	receivedAt, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || parts[1] == "" {
		return messageCursor{}, malformed
	}
	return messageCursor{receivedAt: receivedAt, id: parts[1]}, nil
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
