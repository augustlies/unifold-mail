package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

// Outbound approval statuses (docs/BLUEPRINT.md §5.1 table 12).
const (
	ApprovalStatusPending      = "pending"
	ApprovalStatusApprovedSent = "approved_sent"
	ApprovalStatusAutoSent     = "auto_sent"
	ApprovalStatusRejected     = "rejected"
	ApprovalStatusFailed       = "failed"
)

// Approval pagination bounds. The server never returns an unbounded queue.
const (
	DefaultApprovalLimit = 50
	MaxApprovalLimit     = 200
)

// Approval is one row of outbound_approvals: an AI-composed message waiting for
// a human decision, or the record of one that was already sent. TokenID is the
// agent token that composed it (empty for a human send) and is the column
// CountTodaySentByToken counts on.
type Approval struct {
	ID                 string   `json:"id"`
	UserID             string   `json:"user_id"`
	TokenID            string   `json:"token_id"`
	FromAccountID      string   `json:"from_account_id"`
	To                 []string `json:"to"`
	CC                 []string `json:"cc"`
	BCC                []string `json:"bcc"`
	Subject            string   `json:"subject"`
	BodyText           string   `json:"body_text"`
	BodyHTML           string   `json:"body_html"`
	InReplyToMessageID string   `json:"in_reply_to_message_id"`
	Status             string   `json:"status"`
	ErrorMessage       string   `json:"error_message"`
	CreatedAt          int64    `json:"created_at"`
	ReviewedAt         int64    `json:"reviewed_at"`
	SentAt             int64    `json:"sent_at"`
}

// NewApproval is the input of CreateApproval. An empty Status becomes
// "pending"; TokenID is empty for a human send.
type NewApproval struct {
	TokenID            string
	FromAccountID      string
	To                 []string
	CC                 []string
	BCC                []string
	Subject            string
	BodyText           string
	BodyHTML           string
	InReplyToMessageID string
	Status             string
}

const approvalColumns = `id, user_id, agent_token_id, from_account_id,
	to_json, cc_json, bcc_json, subject, body_text, body_html,
	in_reply_to_message_id, status, error_message, created_at, reviewed_at, sent_at`

// CreateApproval queues one outbound message for userID. The mailbox must
// belong to the caller, so a foreign account id is reported as ErrNotFound and
// never reveals whether it exists for another tenant (AGENTS.md 铁律 3).
func (r *Repository) CreateApproval(ctx context.Context, userID string, in NewApproval) (*Approval, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	accountID := strings.TrimSpace(in.FromAccountID)
	if accountID == "" {
		return nil, fmt.Errorf("%w: from account id is required", ErrInvalidArgument)
	}
	status := strings.TrimSpace(in.Status)
	if status == "" {
		status = ApprovalStatusPending
	}
	if !ValidApprovalStatus(status) {
		return nil, fmt.Errorf("%w: unknown approval status %q", ErrInvalidArgument, status)
	}
	to := cleanAddresses(in.To)
	if len(to) == 0 {
		return nil, fmt.Errorf("%w: at least one recipient is required", ErrInvalidArgument)
	}
	if _, err := r.GetAccount(ctx, userID, accountID); err != nil {
		return nil, err
	}

	approval := &Approval{
		ID:                 newID(),
		UserID:             userID,
		TokenID:            strings.TrimSpace(in.TokenID),
		FromAccountID:      accountID,
		To:                 to,
		CC:                 cleanAddresses(in.CC),
		BCC:                cleanAddresses(in.BCC),
		Subject:            in.Subject,
		BodyText:           in.BodyText,
		BodyHTML:           in.BodyHTML,
		InReplyToMessageID: strings.TrimSpace(in.InReplyToMessageID),
		Status:             status,
		CreatedAt:          nowMillis(),
	}
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO outbound_approvals (id, user_id, agent_token_id, from_account_id,
			to_json, cc_json, bcc_json, subject, body_text, body_html,
			in_reply_to_message_id, status, error_message, created_at, reviewed_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, NULL)`,
		approval.ID, approval.UserID, nullString(approval.TokenID), approval.FromAccountID,
		addressJSON(approval.To), addressJSON(approval.CC), addressJSON(approval.BCC),
		approval.Subject, approval.BodyText, approval.BodyHTML,
		nullString(approval.InReplyToMessageID), approval.Status, approval.CreatedAt)
	if err != nil {
		return nil, fmt.Errorf("repository: create approval: %w", err)
	}
	return approval, nil
}

// GetApproval loads one approval of the caller. An unknown id, or one of
// another user, is ErrNotFound.
func (r *Repository) GetApproval(ctx context.Context, userID, id string) (*Approval, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(id) == "" {
		return nil, fmt.Errorf("%w: user id and approval id are required", ErrInvalidArgument)
	}
	row := r.db.QueryRowContext(ctx,
		`SELECT `+approvalColumns+` FROM outbound_approvals WHERE user_id = ? AND id = ?`,
		userID, id)
	approval, err := scanApproval(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("approval: %w", ErrNotFound)
	}
	if err != nil {
		return nil, fmt.Errorf("repository: load approval: %w", err)
	}
	return approval, nil
}

// ListApprovals returns the caller's approvals newest first. An empty
// statusFilter returns every status; limit <= 0 falls back to
// DefaultApprovalLimit and is capped at MaxApprovalLimit; a negative offset is
// treated as 0.
func (r *Repository) ListApprovals(ctx context.Context, userID, statusFilter string, limit, offset int) ([]Approval, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	status := strings.TrimSpace(statusFilter)
	if status != "" && !ValidApprovalStatus(status) {
		return nil, fmt.Errorf("%w: unknown approval status %q", ErrInvalidArgument, status)
	}
	if limit <= 0 {
		limit = DefaultApprovalLimit
	}
	if limit > MaxApprovalLimit {
		limit = MaxApprovalLimit
	}
	if offset < 0 {
		offset = 0
	}

	query := `SELECT ` + approvalColumns + ` FROM outbound_approvals WHERE user_id = ?`
	args := []any{userID}
	if status != "" {
		query += ` AND status = ?`
		args = append(args, status)
	}
	query += ` ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
	args = append(args, limit, offset)

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("repository: list approvals: %w", err)
	}
	defer rows.Close()

	approvals := make([]Approval, 0, limit)
	for rows.Next() {
		approval, err := scanApproval(rows)
		if err != nil {
			return nil, fmt.Errorf("repository: scan approval: %w", err)
		}
		approvals = append(approvals, *approval)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list approvals: %w", err)
	}
	return approvals, nil
}

// ValidApprovalStatus reports whether status is one of the five states.
func ValidApprovalStatus(status string) bool {
	switch status {
	case ApprovalStatusPending, ApprovalStatusApprovedSent, ApprovalStatusAutoSent,
		ApprovalStatusRejected, ApprovalStatusFailed:
		return true
	}
	return false
}

func scanApproval(row rowScanner) (*Approval, error) {
	var (
		approval  Approval
		tokenID   sql.NullString
		inReplyTo sql.NullString
		to, cc    string
		bcc       string
		reviewed  sql.NullInt64
		sentAt    sql.NullInt64
	)
	err := row.Scan(&approval.ID, &approval.UserID, &tokenID, &approval.FromAccountID,
		&to, &cc, &bcc, &approval.Subject, &approval.BodyText, &approval.BodyHTML,
		&inReplyTo, &approval.Status, &approval.ErrorMessage, &approval.CreatedAt, &reviewed,
		&sentAt)
	if err != nil {
		return nil, err
	}
	approval.TokenID = tokenID.String
	approval.InReplyToMessageID = inReplyTo.String
	approval.ReviewedAt = reviewed.Int64
	approval.SentAt = sentAt.Int64
	for _, field := range []struct {
		raw  string
		dest *[]string
	}{{to, &approval.To}, {cc, &approval.CC}, {bcc, &approval.BCC}} {
		if err := json.Unmarshal([]byte(field.raw), field.dest); err != nil {
			return nil, fmt.Errorf("repository: decode approval recipients: %w", err)
		}
	}
	return &approval, nil
}
