package repository

import (
	"context"
	"database/sql"
	"fmt"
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
	Category   string
	UnreadOnly bool
	Dedup      *bool
	Threaded   bool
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
	where, args, err := r.messageFilterClause(ctx, userID, filter)
	if err != nil {
		return nil, err
	}
	if filter.Threaded {
		return r.listThreadRows(ctx, where, args, filter.Cursor, limit, filter.dedupEnabled())
	}
	if !filter.dedupEnabled() {
		return r.listRawMessages(ctx, where, args, filter.Cursor, limit)
	}
	return r.listDedupedMessages(ctx, where, args, filter.Cursor, limit)
}

// messageFilterClause builds the WHERE clause and its arguments; the user id is
// always the first argument, so no query can escape the tenant.
func (r *Repository) messageFilterClause(ctx context.Context, userID string, filter MessageFilter) (string, []any, error) {
	clauses := []string{"m.user_id = ?"}
	args := []any{userID}
	accountID := strings.TrimSpace(filter.AccountID)
	if accountID != "" && !strings.EqualFold(accountID, AccountFilterAll) {
		clauses = append(clauses, "m.account_id = ?")
		args = append(args, accountID)
	}
	virtual := false
	if folderID := strings.TrimSpace(filter.FolderID); folderID != "" {
		var virtAccountID, virtRole string
		var syncEnabled bool
		err := r.db.QueryRowContext(ctx,
			`SELECT account_id, role, sync_enabled FROM folders WHERE id = ? AND user_id = ?`,
			folderID, userID,
		).Scan(&virtAccountID, &virtRole, &syncEnabled)
		if err != nil && err != sql.ErrNoRows {
			return "", nil, fmt.Errorf("lookup folder %q: %w", folderID, err)
		}
		if err == nil && !syncEnabled && (virtRole == "all" || virtRole == "important") {
			virtual = true
			clauses = append(clauses, "m.account_id = ?", "f.role NOT IN ('trash', 'junk')")
			args = append(args, virtAccountID)
			if virtRole == "important" {
				clauses = append(clauses, "(m.is_starred = 1 OR m.ai_category = 'important')")
			}
		} else {
			clauses = append(clauses, "m.folder_id = ?")
			args = append(args, folderID)
		}
	}
	if !virtual {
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
	}
	if cat := strings.ToLower(strings.TrimSpace(filter.Category)); cat != "" {
		if !isValidAICategory(cat) || cat == AICategoryOther {
			return "", nil, fmt.Errorf("%w: invalid category %q", ErrInvalidArgument, filter.Category)
		}
		clauses = append(clauses, "m.ai_category = ?")
		args = append(args, cat)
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
// The grouping, the cursor and the page size are applied in SQL, so only one
// page (plus one look-ahead row) ever reaches Go memory (AGENTS.md 铁律 2). The
// window order matches preferRepresentative: the INBOX copy wins, then the
// newest copy.
func (r *Repository) listDedupedMessages(ctx context.Context, where string, args []any, cursor string, limit int) (*MessageListResult, error) {
	after, err := decodeMessageCursor(cursor)
	if err != nil {
		return nil, err
	}
	userID := args[0].(string)
	cursorSQL, cursorArgs := messageCursorClause(after, "r.received_at", "r.id")
	queryArgs := append(append(append(append([]any{}, args...), userID), cursorArgs...), limit+1)
	rows, err := r.db.QueryContext(ctx,
		`WITH ranked AS (
		   SELECT m.id AS id, m.received_at AS received_at,
		          ROW_NUMBER() OVER (PARTITION BY `+dedupKeySQL+`
		            ORDER BY CASE WHEN f.role = 'inbox' THEN 0 ELSE 1 END,
		                     m.received_at DESC, m.id DESC) AS rn
		   FROM messages m
		   JOIN folders f ON f.user_id = m.user_id AND f.id = m.folder_id
		   WHERE `+where+`)
		 SELECT `+messageQueryColumns+` FROM ranked r
		 JOIN messages m ON m.user_id = ? AND m.id = r.id
		 JOIN folders f ON f.user_id = m.user_id AND f.id = m.folder_id
		 WHERE r.rn = 1`+cursorSQL+`
		 ORDER BY r.received_at DESC, r.id DESC
		 LIMIT ?`, queryArgs...)
	if err != nil {
		return nil, fmt.Errorf("repository: list messages: %w", err)
	}
	result, keys, err := collectMessagePage(rows, limit)
	if err != nil {
		return nil, err
	}
	if err := r.fillLocations(ctx, userID, keys, result.Messages); err != nil {
		return nil, err
	}
	return result, r.fillThreadCounts(ctx, result.Messages)
}

// listRawMessages returns the stored rows without grouping, for a single folder
// view where the caller wants every copy. The cursor and the page size are
// applied in SQL.
func (r *Repository) listRawMessages(ctx context.Context, where string, args []any, cursor string, limit int) (*MessageListResult, error) {
	after, err := decodeMessageCursor(cursor)
	if err != nil {
		return nil, err
	}
	cursorSQL, cursorArgs := messageCursorClause(after, "m.received_at", "m.id")
	queryArgs := append(append(append([]any{}, args...), cursorArgs...), limit+1)
	rows, err := r.db.QueryContext(ctx,
		`SELECT `+messageQueryColumns+` FROM messages m
		 JOIN folders f ON f.user_id = m.user_id AND f.id = m.folder_id
		 WHERE `+where+cursorSQL+`
		 ORDER BY m.received_at DESC, m.id DESC
		 LIMIT ?`, queryArgs...)
	if err != nil {
		return nil, fmt.Errorf("repository: list messages: %w", err)
	}
	result, _, err := collectMessagePage(rows, limit)
	if err != nil {
		return nil, err
	}
	return result, r.fillThreadCounts(ctx, result.Messages)
}

// messageCursorClause renders the keyset condition "strictly after the cursor"
// in the received_at DESC, id DESC order; an empty cursor adds nothing.
func messageCursorClause(after messageCursor, receivedCol, idCol string) (string, []any) {
	if after.id == "" {
		return "", nil
	}
	return " AND (" + receivedCol + " < ? OR (" + receivedCol + " = ? AND " + idCol + " < ?))",
		[]any{after.receivedAt, after.receivedAt, after.id}
}

// collectMessagePage scans at most limit+1 rows: limit rows form the page, the
// extra one only tells that a next page exists. It also returns the dedup key
// of every page row, and closes rows.
func collectMessagePage(rows *sql.Rows, limit int) (*MessageListResult, []string, error) {
	defer rows.Close()
	result := &MessageListResult{Messages: make([]MessageSummary, 0, limit)}
	keys := make([]string, 0, limit)
	for rows.Next() {
		if len(result.Messages) == limit {
			last := result.Messages[limit-1]
			result.NextCursor = encodeMessageCursor(last.ReceivedAt, last.ID)
			break
		}
		row, err := scanMessageRow(rows)
		if err != nil {
			return nil, nil, fmt.Errorf("repository: scan message: %w", err)
		}
		result.Messages = append(result.Messages, MessageSummary{
			MessageHeader: row.header,
			Locations:     []MessageLocation{row.location},
		})
		keys = append(keys, row.key)
	}
	if err := rows.Err(); err != nil {
		return nil, nil, fmt.Errorf("repository: list messages: %w", err)
	}
	return result, keys, nil
}
