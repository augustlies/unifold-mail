package repository

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

// SenderRuleJunk is the target value that routes matching messages to junk.
const SenderRuleJunk = "junk"

// SenderRule represents a user-defined per-sender classification or junk rule.
type SenderRule struct {
	ID          string `json:"id"`
	FromAddress string `json:"from_address"`
	Target      string `json:"target"`
	CreatedAt   int64  `json:"created_at"`
	UpdatedAt   int64  `json:"updated_at"`
}

// ValidSenderRuleTarget reports whether target is a valid AI category or "junk".
func ValidSenderRuleTarget(target string) bool {
	if target == SenderRuleJunk {
		return true
	}
	return isValidAICategory(target)
}

// NormalizeSenderAddress normalizes a sender email address for exact matching.
func NormalizeSenderAddress(addr string) string {
	return strings.ToLower(strings.TrimSpace(addr))
}

// UpsertSenderRule inserts or updates a sender rule for (userID, from_address).
func (r *Repository) UpsertSenderRule(ctx context.Context, userID, fromAddress, target string) (*SenderRule, error) {
	norm := NormalizeSenderAddress(fromAddress)
	if userID == "" || norm == "" || !ValidSenderRuleTarget(target) {
		return nil, ErrInvalidArgument
	}
	now := time.Now().UnixMilli()
	id := newID()
	var rule SenderRule
	err := r.db.QueryRowContext(ctx, `
		INSERT INTO sender_rules (id, user_id, from_address, target, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT (user_id, from_address) DO UPDATE SET
			target = excluded.target,
			updated_at = excluded.updated_at
		RETURNING id, from_address, target, created_at, updated_at`,
		id, userID, norm, target, now, now,
	).Scan(&rule.ID, &rule.FromAddress, &rule.Target, &rule.CreatedAt, &rule.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return &rule, nil
}

// ListSenderRules returns all sender rules for userID ordered by updated_at desc.
func (r *Repository) ListSenderRules(ctx context.Context, userID string) ([]SenderRule, error) {
	if userID == "" {
		return nil, ErrInvalidArgument
	}
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, from_address, target, created_at, updated_at
		FROM sender_rules
		WHERE user_id = ?
		ORDER BY updated_at DESC, id ASC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []SenderRule{}
	for rows.Next() {
		var rule SenderRule
		if err := rows.Scan(&rule.ID, &rule.FromAddress, &rule.Target, &rule.CreatedAt, &rule.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, rule)
	}
	return out, rows.Err()
}

// DeleteSenderRule deletes a sender rule owned by userID and returns its target.
func (r *Repository) DeleteSenderRule(ctx context.Context, userID, id string) (string, error) {
	if userID == "" || id == "" {
		return "", ErrInvalidArgument
	}
	var target string
	err := r.db.QueryRowContext(ctx, `
		DELETE FROM sender_rules
		WHERE user_id = ? AND id = ?
		RETURNING target`, userID, id,
	).Scan(&target)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	return target, nil
}

// DeleteJunkSenderRule removes only the junk rule for the normalized sender.
func (r *Repository) DeleteJunkSenderRule(ctx context.Context, userID, fromAddress string) (bool, error) {
	norm := NormalizeSenderAddress(fromAddress)
	if norm == "" {
		return false, nil
	}
	result, err := r.db.ExecContext(ctx, `DELETE FROM sender_rules
		WHERE user_id = ? AND from_address = ? AND target = ?`, userID, norm, SenderRuleJunk)
	if err != nil {
		return false, err
	}
	count, err := result.RowsAffected()
	return count > 0, err
}

// MatchSenderRule looks up a rule for the normalized fromAddress. Returns nil, nil if none.
func (r *Repository) MatchSenderRule(ctx context.Context, userID, fromAddress string) (*SenderRule, error) {
	norm := NormalizeSenderAddress(fromAddress)
	if userID == "" || norm == "" {
		return nil, nil
	}
	var rule SenderRule
	err := r.db.QueryRowContext(ctx, `
		SELECT id, from_address, target, created_at, updated_at
		FROM sender_rules
		WHERE user_id = ? AND from_address = ?`, userID, norm,
	).Scan(&rule.ID, &rule.FromAddress, &rule.Target, &rule.CreatedAt, &rule.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &rule, nil
}

// FolderByRole returns the preferred folder with the given role for an account.
// When multiple folders share the role, sync_enabled=1 and earliest created_at win.
func (r *Repository) FolderByRole(ctx context.Context, userID, accountID, role string) (*Folder, error) {
	if userID == "" || accountID == "" || role == "" {
		return nil, ErrInvalidArgument
	}
	var f Folder
	var syncInt int
	err := r.db.QueryRowContext(ctx, `
		SELECT id, user_id, account_id, remote_name, display_name, role, sync_enabled,
			uid_validity, uid_next, highest_modseq, unread_count, total_count, created_at, updated_at
		FROM folders
		WHERE user_id = ? AND account_id = ? AND role = ?
		ORDER BY sync_enabled DESC, created_at ASC, id ASC
		LIMIT 1`, userID, accountID, role,
	).Scan(&f.ID, &f.UserID, &f.AccountID, &f.RemoteName, &f.DisplayName, &f.Role, &syncInt,
		&f.UIDValidity, &f.UIDNext, &f.HighestModSeq, &f.UnreadCount, &f.TotalCount, &f.CreatedAt, &f.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	f.SyncEnabled = syncInt != 0
	return &f, nil
}
