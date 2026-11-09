package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

// Draft is one row of drafts: a compose buffer that lives only in the local
// database until the user sends it (docs/BLUEPRINT.md §2.6). The recipients
// are JSON arrays of address strings, the same shape messages.to_json uses,
// so the composer can hand a draft straight to the send engine.
type Draft struct {
	ID                    string   `json:"id"`
	UserID                string   `json:"user_id"`
	AccountID             string   `json:"account_id"`
	InReplyToMessageID    string   `json:"in_reply_to_message_id"`
	To                    []string `json:"to"`
	CC                    []string `json:"cc"`
	BCC                   []string `json:"bcc"`
	Subject               string   `json:"subject"`
	BodyText              string   `json:"body_text"`
	BodyHTML              string   `json:"body_html"`
	CreatedAt             int64    `json:"created_at"`
	UpdatedAt             int64    `json:"updated_at"`
}

// draftColumns is the column order of every drafts query below.
const draftColumns = `id, user_id, account_id, in_reply_to_message_id,
	to_json, cc_json, bcc_json, subject, body_text, body_html,
	created_at, updated_at`

// CreateOrUpdateDraft is the autosave entry point: an empty draft.ID creates a
// new row, a set one updates the row of the same id. The update is idempotent,
// so a composer that saves on every keystroke can call it as often as it
// likes and always ends up with exactly one draft. The mailbox and, when set,
// the message the draft replies to must belong to userID; a foreign id is
// reported as ErrNotFound, never as a permission error, so an id never reveals
// whether it exists for another tenant (AGENTS.md 铁律 3).
func (r *Repository) CreateOrUpdateDraft(ctx context.Context, userID string, draft Draft) (*Draft, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	draft.UserID = userID
	draft.AccountID = strings.TrimSpace(draft.AccountID)
	draft.InReplyToMessageID = strings.TrimSpace(draft.InReplyToMessageID)
	if draft.AccountID == "" {
		return nil, fmt.Errorf("%w: account id is required", ErrInvalidArgument)
	}
	if _, err := r.GetAccount(ctx, userID, draft.AccountID); err != nil {
		return nil, err
	}
	if draft.InReplyToMessageID != "" {
		if _, err := r.GetMessage(ctx, userID, draft.InReplyToMessageID); err != nil {
			return nil, err
		}
	}
	draft.To = cleanAddresses(draft.To)
	draft.CC = cleanAddresses(draft.CC)
	draft.BCC = cleanAddresses(draft.BCC)

	if strings.TrimSpace(draft.ID) == "" {
		return r.insertDraft(ctx, draft)
	}
	return r.updateDraft(ctx, draft)
}

// insertDraft stores a new draft and stamps both timestamps.
func (r *Repository) insertDraft(ctx context.Context, draft Draft) (*Draft, error) {
	now := nowMillis()
	draft.ID = newID()
	draft.CreatedAt = now
	draft.UpdatedAt = now
	if _, err := r.db.ExecContext(ctx, `
		INSERT INTO drafts (`+draftColumns+`)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		draft.ID, draft.UserID, draft.AccountID, nullString(draft.InReplyToMessageID),
		addressJSON(draft.To), addressJSON(draft.CC), addressJSON(draft.BCC),
		draft.Subject, draft.BodyText, draft.BodyHTML, draft.CreatedAt, draft.UpdatedAt); err != nil {
		return nil, fmt.Errorf("repository: create draft: %w", err)
	}
	return &draft, nil
}

// updateDraft rewrites one draft of the caller. The account of a draft never
// changes once it exists, so an autosave cannot silently move a draft onto a
// mailbox the user does not own.
func (r *Repository) updateDraft(ctx context.Context, draft Draft) (*Draft, error) {
	now := nowMillis()
	result, err := r.db.ExecContext(ctx, `
		UPDATE drafts SET account_id = ?, in_reply_to_message_id = ?,
			to_json = ?, cc_json = ?, bcc_json = ?, subject = ?,
			body_text = ?, body_html = ?, updated_at = ?
		WHERE user_id = ? AND id = ?`,
		draft.AccountID, nullString(draft.InReplyToMessageID),
		addressJSON(draft.To), addressJSON(draft.CC), addressJSON(draft.BCC),
		draft.Subject, draft.BodyText, draft.BodyHTML, now, draft.UserID, draft.ID)
	if err != nil {
		return nil, fmt.Errorf("repository: update draft: %w", err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return nil, fmt.Errorf("repository: draft rows affected: %w", err)
	}
	if affected == 0 {
		return nil, fmt.Errorf("draft %s: %w", draft.ID, ErrNotFound)
	}
	draft.UpdatedAt = now
	return r.GetDraft(ctx, draft.UserID, draft.ID)
}

// GetDraft returns one draft of the caller, or ErrNotFound when the id is
// unknown or belongs to another user.
func (r *Repository) GetDraft(ctx context.Context, userID, id string) (*Draft, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(id) == "" {
		return nil, fmt.Errorf("%w: user id and draft id are required", ErrInvalidArgument)
	}
	row := r.db.QueryRowContext(ctx,
		`SELECT `+draftColumns+` FROM drafts WHERE user_id = ? AND id = ?`, userID, id)
	draft, err := scanDraft(row)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return nil, fmt.Errorf("draft %s: %w", id, ErrNotFound)
		}
		return nil, fmt.Errorf("repository: get draft: %w", err)
	}
	return draft, nil
}

// ListDrafts returns every draft of the caller, most recently edited first,
// which is the order the draft list shows.
func (r *Repository) ListDrafts(ctx context.Context, userID string) ([]Draft, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	rows, err := r.db.QueryContext(ctx,
		`SELECT `+draftColumns+` FROM drafts WHERE user_id = ?
		ORDER BY updated_at DESC, id ASC`, userID)
	if err != nil {
		return nil, fmt.Errorf("repository: list drafts: %w", err)
	}
	defer rows.Close()

	drafts := make([]Draft, 0, 8)
	for rows.Next() {
		draft, err := scanDraft(rows)
		if err != nil {
			return nil, fmt.Errorf("repository: scan draft: %w", err)
		}
		drafts = append(drafts, *draft)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list drafts: %w", err)
	}
	return drafts, nil
}

// DeleteDraft removes one draft of the caller. Deleting an unknown id, or one
// of another user, is ErrNotFound.
func (r *Repository) DeleteDraft(ctx context.Context, userID, id string) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(id) == "" {
		return fmt.Errorf("%w: user id and draft id are required", ErrInvalidArgument)
	}
	result, err := r.db.ExecContext(ctx,
		`DELETE FROM drafts WHERE user_id = ? AND id = ?`, userID, id)
	if err != nil {
		return fmt.Errorf("repository: delete draft: %w", err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("repository: draft rows affected: %w", err)
	}
	if affected == 0 {
		return fmt.Errorf("draft %s: %w", id, ErrNotFound)
	}
	return nil
}

// scanDraft reads one drafts row. The recipient columns are JSON arrays; a
// corrupt value degrades to an empty list rather than failing the whole read.
func scanDraft(row rowScanner) (*Draft, error) {
	var draft Draft
	var inReplyTo sql.NullString
	var toJSON, ccJSON, bccJSON string
	if err := row.Scan(&draft.ID, &draft.UserID, &draft.AccountID, &inReplyTo,
		&toJSON, &ccJSON, &bccJSON, &draft.Subject, &draft.BodyText, &draft.BodyHTML,
		&draft.CreatedAt, &draft.UpdatedAt); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	draft.InReplyToMessageID = strings.TrimSpace(inReplyTo.String)
	draft.To = parseAddresses(toJSON)
	draft.CC = parseAddresses(ccJSON)
	draft.BCC = parseAddresses(bccJSON)
	return &draft, nil
}

// cleanAddresses trims and drops empty recipients, so a composer that sends
// ["a@x", ""] does not store a blank address.
func cleanAddresses(addresses []string) []string {
	out := make([]string, 0, len(addresses))
	for _, address := range addresses {
		if value := strings.TrimSpace(address); value != "" {
			out = append(out, value)
		}
	}
	return out
}

// addressJSON marshals recipients; an empty list becomes "[]", never "null".
func addressJSON(addresses []string) string {
	if len(addresses) == 0 {
		return "[]"
	}
	raw, err := json.Marshal(addresses)
	if err != nil {
		return "[]"
	}
	return string(raw)
}

// parseAddresses reads a stored recipient list, tolerating a corrupt value.
func parseAddresses(raw string) []string {
	var addresses []string
	if err := json.Unmarshal([]byte(raw), &addresses); err != nil {
		return []string{}
	}
	return cleanAddresses(addresses)
}

// nullString writes an empty optional column as NULL.
func nullString(value string) any {
	if value == "" {
		return nil
	}
	return value
}
