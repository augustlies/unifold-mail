package repository

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/base64"
	"fmt"
	"slices"
	"strconv"
	"strings"
)

const (
	MessageListDefaultLimit = 50
	MessageListMaxLimit     = 100
	AccountFilterAll        = "all"
	RoleStarred             = "starred"
)

type MessageFilter struct {
	AccountID  string
	FolderID   string
	FolderRole string
	UnreadOnly bool
	Dedup      *bool
	Cursor     string
	Limit      int
}

func (f MessageFilter) dedupEnabled() bool { return f.Dedup == nil || *f.Dedup }

type MessageLocation struct {
	AccountID  string `json:"account_id"`
	FolderID   string `json:"folder_id"`
	FolderRole string `json:"folder_role"`
}

type MessageSummary struct {
	MessageHeader
	Locations   []MessageLocation `json:"locations"`
	ThreadCount int               `json:"thread_count"`
}

type MessageListResult struct {
	Messages   []MessageSummary `json:"messages"`
	NextCursor string           `json:"next_cursor"`
}

const messageQueryColumns = `m.id, m.user_id, m.account_id, m.folder_id,
	m.remote_uid, m.modseq, m.message_id, m.x_gm_msgid, m.x_gm_thrid,
	m.thread_id, m.in_reply_to, m.references_header, m.subject, m.from_name,
	m.from_address, m.to_json, m.cc_json, m.bcc_json, m.reply_to_json,
	m.snippet, m.body_fetched, m.is_read, m.is_starred, m.is_answered,
	m.is_draft, m.has_attachments, m.attachment_names, m.size_bytes,
	m.sent_at, m.received_at, m.created_at, m.updated_at,
	f.role, ` + dedupKeySQL

const dedupKeySQL = `COALESCE(NULLIF(m.x_gm_msgid, ''), NULLIF(m.message_id, ''), m.id)`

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

func encodeMessageCursor(receivedAt int64, id string) string {
	return base64.RawURLEncoding.EncodeToString([]byte(strconv.FormatInt(receivedAt, 10) + ":" + id))
}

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

// ListMessages returns one page of the unified inbox of userID. Every SQL
// statement is scoped to userID (AGENTS.md 铁律 3).
func (r *Repository) ListMessages(ctx context.Context, userID string, filter MessageFilter) (*MessageListResult, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	limit := filter.Limit
	if limit <= 0 {
		limit = MessageListDefaultLimit
	}
	if limit > MessageListMaxLimit {
		limit = MessageListMaxLimit
	}
	where, args, err := messageFilterClause(userID, filter)
	if err != nil {
		return nil, err
	}
	if !filter.dedupEnabled() {
		return r.listRawMessages(ctx, where, args, filter.Cursor, limit)
	}
	return r.listDedupedMessages(ctx, where, args, filter.Cursor, limit)
}

// messageFilterClause builds the WHERE clause and its arguments; the user id is
// always the first argument, so no query can escape the tenant.
func messageFilterClause(userID string, filter MessageFilter) (string, []any, error) {
	clauses := []string{"m.user_id = ?"}
	args := []any{userID}
	accountID := strings.TrimSpace(filter.AccountID)
	if accountID != "" && !strings.EqualFold(accountID, AccountFilterAll) {
		clauses = append(clauses, "m.account_id = ?")
		args = append(args, accountID)
	}
	if folderID := strings.TrimSpace(filter.FolderID); folderID != "" {
		clauses = append(clauses, "m.folder_id = ?")
		args = append(args, folderID)
	}
	role := strings.ToLower(strings.TrimSpace(filter.FolderRole))
	switch role {
	case "":
		// No role asked: the unified inbox hides the folders a user does not
		// want in a list, unless a concrete folder was requested.
		if strings.TrimSpace(filter.FolderID) == "" {
			clauses = append(clauses, "f.role NOT IN ('trash', 'junk', 'drafts')")
		}
	case RoleStarred:
		clauses = append(clauses, "m.is_starred = 1", "f.role NOT IN ('trash', 'junk')")
	case "inbox", "sent", "drafts", "trash", "junk", "archive", "all", "important", "custom":
		clauses = append(clauses, "f.role = ?")
		args = append(args, role)
	default:
		return "", nil, fmt.Errorf("%w: unknown folder role %q", ErrInvalidArgument, filter.FolderRole)
	}
	if filter.UnreadOnly {
		clauses = append(clauses, "m.is_read = 0")
	}
	return strings.Join(clauses, " AND "), args, nil
}

// listDedupedMessages keeps one representative row per dedup key, newest first.
// The copies of one message are not adjacent in the received_at order, so a
// Gmail message stored in INBOX and in two label folders, or a mail forwarded
// from one mailbox into another, would otherwise be paged as several rows.
func (r *Repository) listDedupedMessages(ctx context.Context, where string, args []any, cursor string, limit int) (*MessageListResult, error) {
	after, err := decodeMessageCursor(cursor)
	if err != nil {
		return nil, err
	}
	rows, err := r.queryCandidates(ctx, where, args)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	groups := make(map[string]*MessageSummary, limit)
	roles := make(map[string]string, limit)
	order := make([]string, 0, limit)
	for rows.Next() {
		row, err := scanMessageRow(rows)
		if err != nil {
			return nil, fmt.Errorf("repository: scan message: %w", err)
		}
		group, ok := groups[row.key]
		if !ok {
			groups[row.key] = &MessageSummary{MessageHeader: row.header}
			roles[row.key] = row.location.FolderRole
			order = append(order, row.key)
			continue
		}
		if preferRepresentative(row, group.MessageHeader, roles[row.key]) {
			group.MessageHeader = row.header
			roles[row.key] = row.location.FolderRole
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list messages: %w", err)
	}
	slices.SortStableFunc(order, func(a, b string) int {
		ga, gb := groups[a], groups[b]
		if c := cmp.Compare(gb.ReceivedAt, ga.ReceivedAt); c != 0 {
			return c
		}
		return cmp.Compare(gb.ID, ga.ID)
	})

	result := &MessageListResult{Messages: make([]MessageSummary, 0, limit)}
	keys := make([]string, 0, limit)
	for _, key := range order {
		group := groups[key]
		if !after.before(group.ReceivedAt, group.ID) {
			continue
		}
		if len(result.Messages) == limit {
			last := result.Messages[limit-1]
			result.NextCursor = encodeMessageCursor(last.ReceivedAt, last.ID)
			break
		}
		result.Messages = append(result.Messages, *group)
		keys = append(keys, key)
	}
	if err := r.fillLocations(ctx, args[0].(string), keys, result.Messages); err != nil {
		return nil, err
	}
	return result, r.fillThreadCounts(ctx, result.Messages)
}

// queryCandidates runs the candidate query of one page: the rows matching the
// filter, newest first, with the role of their folder and their dedup key.
func (r *Repository) queryCandidates(ctx context.Context, where string, args []any) (*sql.Rows, error) {
	rows, err := r.db.QueryContext(ctx,
		`SELECT `+messageQueryColumns+` FROM messages m
		 JOIN folders f ON f.user_id = m.user_id AND f.id = m.folder_id
		 WHERE `+where+`
		 ORDER BY m.received_at DESC, m.id DESC`, args...)
	if err != nil {
		return nil, fmt.Errorf("repository: list messages: %w", err)
	}
	return rows, nil
}

// listRawMessages returns the stored rows without grouping, for a single folder
// view where the caller wants every copy.
func (r *Repository) listRawMessages(ctx context.Context, where string, args []any, cursor string, limit int) (*MessageListResult, error) {
	after, err := decodeMessageCursor(cursor)
	if err != nil {
		return nil, err
	}
	rows, err := r.queryCandidates(ctx, where, args)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := &MessageListResult{Messages: make([]MessageSummary, 0, limit)}
	for rows.Next() {
		row, err := scanMessageRow(rows)
		if err != nil {
			return nil, fmt.Errorf("repository: scan message: %w", err)
		}
		if !after.before(row.header.ReceivedAt, row.header.ID) {
			continue
		}
		if len(result.Messages) == limit {
			last := result.Messages[limit-1]
			result.NextCursor = encodeMessageCursor(last.ReceivedAt, last.ID)
			break
		}
		result.Messages = append(result.Messages, MessageSummary{
			MessageHeader: row.header,
			Locations:     []MessageLocation{row.location},
		})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list messages: %w", err)
	}
	return result, r.fillThreadCounts(ctx, result.Messages)
}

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
