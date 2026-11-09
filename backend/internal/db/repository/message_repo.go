package repository

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
)

// MessageHeader is the envelope of one message as the IMAP engine sees it. It
// maps onto the messages table, which never stores a body: the text lives in
// message_bodies (docs/BLUEPRINT.md §5.1, AGENTS.md 铁律 2).
//
// MessageID, InReplyTo and ReferencesHeader are the RFC 5322 threading
// identifiers. XGMThrid is Gmail's X-GM-THRID and takes priority when it is
// present. ThreadID is filled by the caller from imapengine.ResolveThreadID.
type MessageHeader struct {
	ID               string `json:"id"`
	UserID           string `json:"user_id"`
	AccountID        string `json:"account_id"`
	FolderID         string `json:"folder_id"`
	RemoteUID        int64  `json:"remote_uid"`
	ModSeq           int64  `json:"modseq"`
	MessageID        string `json:"message_id"`
	XGMMsgID         string `json:"x_gm_msgid"`
	XGMThrid         string `json:"x_gm_thrid"`
	ThreadID         string `json:"thread_id"`
	InReplyTo        string `json:"in_reply_to"`
	ReferencesHeader string `json:"references_header"`
	Subject          string `json:"subject"`
	FromName         string `json:"from_name"`
	FromAddress      string `json:"from_address"`
	ToJSON           string `json:"to_json"`
	CcJSON           string `json:"cc_json"`
	BccJSON          string `json:"bcc_json"`
	ReplyToJSON      string `json:"reply_to_json"`
	Snippet          string `json:"snippet"`
	BodyFetched      bool   `json:"body_fetched"`
	IsRead           bool   `json:"is_read"`
	IsStarred        bool   `json:"is_starred"`
	IsAnswered       bool   `json:"is_answered"`
	IsDraft          bool   `json:"is_draft"`
	HasAttachments   bool   `json:"has_attachments"`
	AttachmentNames  string `json:"attachment_names"`
	SizeBytes        int64  `json:"size_bytes"`
	SentAt           int64  `json:"sent_at"`
	ReceivedAt       int64  `json:"received_at"`
	CreatedAt        int64  `json:"created_at"`
	UpdatedAt        int64  `json:"updated_at"`
}

// ThreadCandidate is one message already stored for a user, reduced to the
// fields the threading algorithm needs. ReceivedAt is the server receive time
// in milliseconds, used by the seven-day subject fallback.
type ThreadCandidate struct {
	MessageID        string
	XGMThrid         string
	ThreadID         string
	InReplyTo        string
	ReferencesHeader string
	Subject          string
	ReceivedAt       int64
}

const messageColumns = `id, user_id, account_id, folder_id, remote_uid, modseq,
	message_id, x_gm_msgid, x_gm_thrid, thread_id, in_reply_to,
	references_header, subject, from_name, from_address, to_json, cc_json,
	bcc_json, reply_to_json, snippet, body_fetched, is_read, is_starred,
	is_answered, is_draft, has_attachments, attachment_names, size_bytes,
	sent_at, received_at, created_at, updated_at`

// InsertMessage stores one message envelope and returns the stored row. The
// folder must belong to userID and to the same account, so a message can never
// be filed into another tenant's mailbox. A message that is already stored for
// the same (folder_id, remote_uid) keeps its row: the envelope is refreshed and
// the existing id, thread_id and body_fetched flag are preserved, because the
// body may already be compressed in message_bodies.
func (r *Repository) InsertMessage(ctx context.Context, userID string, msg MessageHeader) (*MessageHeader, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(msg.AccountID) == "" ||
		strings.TrimSpace(msg.FolderID) == "" {
		return nil, fmt.Errorf("%w: user id, account id and folder id are required", ErrInvalidArgument)
	}
	if msg.RemoteUID <= 0 {
		return nil, fmt.Errorf("%w: remote uid must be positive", ErrInvalidArgument)
	}
	if strings.TrimSpace(msg.ThreadID) == "" {
		return nil, fmt.Errorf("%w: thread id is required", ErrInvalidArgument)
	}
	for _, field := range []struct{ name, raw string }{
		{"to_json", msg.ToJSON}, {"cc_json", msg.CcJSON},
		{"bcc_json", msg.BccJSON}, {"reply_to_json", msg.ReplyToJSON},
	} {
		if field.raw == "" {
			continue
		}
		if err := validateJSON(field.raw, field.name); err != nil {
			return nil, err
		}
	}
	var folderAccount string
	err := r.db.QueryRowContext(ctx,
		`SELECT account_id FROM folders WHERE user_id = ? AND id = ?`,
		userID, msg.FolderID).Scan(&folderAccount)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, fmt.Errorf("folder %s: %w", msg.FolderID, ErrNotFound)
		}
		return nil, fmt.Errorf("repository: lookup folder: %w", err)
	}
	if folderAccount != msg.AccountID {
		return nil, fmt.Errorf("%w: folder does not belong to account", ErrInvalidArgument)
	}

	now := nowMillis()
	id := defaultString(strings.TrimSpace(msg.ID), newID())
	receivedAt := msg.ReceivedAt
	if receivedAt <= 0 {
		receivedAt = now
	}
	sentAt := msg.SentAt
	if sentAt <= 0 {
		sentAt = receivedAt
	}
	_, err = r.db.ExecContext(ctx, `
		INSERT INTO messages (`+messageColumns+`)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(folder_id, remote_uid) DO UPDATE SET
			modseq = excluded.modseq,
			message_id = excluded.message_id,
			x_gm_msgid = excluded.x_gm_msgid,
			x_gm_thrid = excluded.x_gm_thrid,
			in_reply_to = excluded.in_reply_to,
			references_header = excluded.references_header,
			subject = excluded.subject,
			from_name = excluded.from_name,
			from_address = excluded.from_address,
			to_json = excluded.to_json,
			cc_json = excluded.cc_json,
			bcc_json = excluded.bcc_json,
			reply_to_json = excluded.reply_to_json,
			snippet = excluded.snippet,
			is_read = excluded.is_read,
			is_starred = excluded.is_starred,
			is_answered = excluded.is_answered,
			is_draft = excluded.is_draft,
			has_attachments = excluded.has_attachments,
			attachment_names = excluded.attachment_names,
			size_bytes = excluded.size_bytes,
			sent_at = excluded.sent_at,
			received_at = excluded.received_at,
			updated_at = excluded.updated_at
		WHERE messages.user_id = excluded.user_id`,
		id, userID, msg.AccountID, msg.FolderID, msg.RemoteUID, msg.ModSeq,
		strings.TrimSpace(msg.MessageID), strings.TrimSpace(msg.XGMMsgID),
		strings.TrimSpace(msg.XGMThrid), msg.ThreadID,
		strings.TrimSpace(msg.InReplyTo), strings.TrimSpace(msg.ReferencesHeader),
		msg.Subject, msg.FromName, msg.FromAddress,
		defaultString(msg.ToJSON, "[]"), defaultString(msg.CcJSON, "[]"),
		defaultString(msg.BccJSON, "[]"), defaultString(msg.ReplyToJSON, "[]"),
		msg.Snippet, boolToInt(msg.BodyFetched), boolToInt(msg.IsRead),
		boolToInt(msg.IsStarred), boolToInt(msg.IsAnswered), boolToInt(msg.IsDraft),
		boolToInt(msg.HasAttachments), msg.AttachmentNames, msg.SizeBytes,
		sentAt, receivedAt, now, now)
	if err != nil {
		return nil, fmt.Errorf("repository: insert message: %w", err)
	}
	stored, err := r.getMessageByFolderUID(ctx, userID, msg.FolderID, msg.RemoteUID)
	if err != nil {
		return nil, err
	}
	if !stored.BodyFetched {
		if err := r.indexMessageEnvelopeFTS(ctx, userID, stored.ID); err != nil {
			return nil, err
		}
	}
	return stored, nil
}

// GetMessage returns one message of userID.
func (r *Repository) GetMessage(ctx context.Context, userID, messageID string) (*MessageHeader, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(messageID) == "" {
		return nil, fmt.Errorf("%w: user id and message id are required", ErrInvalidArgument)
	}
	row := r.db.QueryRowContext(ctx,
		`SELECT `+messageColumns+` FROM messages WHERE user_id = ? AND id = ?`,
		userID, messageID)
	msg, err := scanMessage(row)
	if err != nil {
		if err == ErrNotFound {
			return nil, fmt.Errorf("message %s: %w", messageID, ErrNotFound)
		}
		return nil, fmt.Errorf("repository: get message: %w", err)
	}
	return msg, nil
}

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

// getMessageByFolderUID reads back the row stored for one IMAP UID.
func (r *Repository) getMessageByFolderUID(ctx context.Context, userID, folderID string, uid int64) (*MessageHeader, error) {
	row := r.db.QueryRowContext(ctx,
		`SELECT `+messageColumns+` FROM messages
		 WHERE user_id = ? AND folder_id = ? AND remote_uid = ?`,
		userID, folderID, uid)
	msg, err := scanMessage(row)
	if err != nil {
		if err == ErrNotFound {
			return nil, fmt.Errorf("message uid %d: %w", uid, ErrNotFound)
		}
		return nil, fmt.Errorf("repository: get message: %w", err)
	}
	return msg, nil
}

func scanMessage(row rowScanner) (*MessageHeader, error) {
	var msg MessageHeader
	var bodyFetched, isRead, isStarred, isAnswered, isDraft, hasAttachments int
	err := row.Scan(&msg.ID, &msg.UserID, &msg.AccountID, &msg.FolderID,
		&msg.RemoteUID, &msg.ModSeq, &msg.MessageID, &msg.XGMMsgID, &msg.XGMThrid,
		&msg.ThreadID, &msg.InReplyTo, &msg.ReferencesHeader, &msg.Subject,
		&msg.FromName, &msg.FromAddress, &msg.ToJSON, &msg.CcJSON, &msg.BccJSON,
		&msg.ReplyToJSON, &msg.Snippet, &bodyFetched, &isRead, &isStarred,
		&isAnswered, &isDraft, &hasAttachments, &msg.AttachmentNames,
		&msg.SizeBytes, &msg.SentAt, &msg.ReceivedAt, &msg.CreatedAt, &msg.UpdatedAt)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, ErrNotFound
		}
		return nil, err
	}
	msg.BodyFetched = bodyFetched != 0
	msg.IsRead = isRead != 0
	msg.IsStarred = isStarred != 0
	msg.IsAnswered = isAnswered != 0
	msg.IsDraft = isDraft != 0
	msg.HasAttachments = hasAttachments != 0
	return &msg, nil
}
