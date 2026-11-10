package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

// AgentTokenPatch is a partial update of one agent token. A nil field keeps the
// stored value untouched, so a PATCH that only changes the daily send limit can
// never reset the permission level or the mailbox whitelist.
type AgentTokenPatch struct {
	Name                *string
	PermissionLevel     *string
	AllowedAccountIDs   *[]string
	RequireSendApproval *bool
	DailySendLimit      *int
	ExpiresAt           *int64
}

// ListAgentTokens returns the caller's tokens newest first. The result never
// carries a plaintext token, and TokenHash stays json:"-" (AGENTS.md 铁律 6).
func (r *Repository) ListAgentTokens(ctx context.Context, userID string) ([]AgentToken, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	rows, err := r.db.QueryContext(ctx,
		`SELECT `+agentTokenColumns+` FROM agent_tokens WHERE user_id = ?
		 ORDER BY created_at DESC, id DESC`, userID)
	if err != nil {
		return nil, fmt.Errorf("repository: list agent tokens: %w", err)
	}
	defer rows.Close()

	tokens := make([]AgentToken, 0, 8)
	for rows.Next() {
		token, err := scanAgentToken(rows)
		if err != nil {
			return nil, fmt.Errorf("repository: scan agent token: %w", err)
		}
		tokens = append(tokens, *token)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list agent tokens: %w", err)
	}
	return tokens, nil
}

// UpdateAgentToken applies a partial update to one token of userID and returns
// the stored row. An unknown id, or one of another user, is ErrNotFound.
func (r *Repository) UpdateAgentToken(ctx context.Context, userID, id string, patch AgentTokenPatch) (*AgentToken, error) {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(id) == "" {
		return nil, fmt.Errorf("%w: user id and token id are required", ErrInvalidArgument)
	}
	sets := make([]string, 0, 6)
	args := make([]any, 0, 8)
	if patch.Name != nil {
		name := strings.TrimSpace(*patch.Name)
		if name == "" {
			return nil, fmt.Errorf("%w: token name is required", ErrInvalidArgument)
		}
		sets, args = append(sets, "name = ?"), append(args, name)
	}
	if patch.PermissionLevel != nil {
		level := strings.TrimSpace(*patch.PermissionLevel)
		if !ValidAgentPermission(level) {
			return nil, fmt.Errorf("%w: unknown permission level %q", ErrInvalidArgument, level)
		}
		sets, args = append(sets, "permission_level = ?"), append(args, level)
	}
	if patch.AllowedAccountIDs != nil {
		allowed, err := normalizeAllowedAccountIDs(*patch.AllowedAccountIDs)
		if err != nil {
			return nil, err
		}
		sets, args = append(sets, "allowed_account_ids = ?"), append(args, mustJSON(allowed))
	}
	if patch.RequireSendApproval != nil {
		sets, args = append(sets, "require_send_approval = ?"), append(args, boolToInt(*patch.RequireSendApproval))
	}
	if patch.DailySendLimit != nil {
		if *patch.DailySendLimit < 0 {
			return nil, fmt.Errorf("%w: daily send limit must not be negative", ErrInvalidArgument)
		}
		sets, args = append(sets, "daily_send_limit = ?"), append(args, *patch.DailySendLimit)
	}
	if patch.ExpiresAt != nil {
		expiresAt := *patch.ExpiresAt
		if expiresAt < 0 || (expiresAt > 0 && expiresAt <= nowMillis()) {
			return nil, fmt.Errorf("%w: token expiry must be in the future", ErrInvalidArgument)
		}
		sets, args = append(sets, "expires_at = ?"), append(args, nullInt64(expiresAt))
	}
	if len(sets) == 0 {
		return nil, fmt.Errorf("%w: no agent token field to update", ErrInvalidArgument)
	}

	args = append(args, userID, id)
	res, err := r.db.ExecContext(ctx,
		`UPDATE agent_tokens SET `+strings.Join(sets, ", ")+` WHERE user_id = ? AND id = ?`, args...)
	if err != nil {
		return nil, fmt.Errorf("repository: update agent token: %w", err)
	}
	if err := requireAffected(res, "update agent token"); err != nil {
		return nil, err
	}
	return r.agentTokenByID(ctx, userID, id)
}

// RevokeAgentToken stamps revoked_at once. Revoking an already revoked token is
// idempotent: it succeeds and keeps the first revocation time.
func (r *Repository) RevokeAgentToken(ctx context.Context, userID, id string) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(id) == "" {
		return fmt.Errorf("%w: user id and token id are required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx,
		`UPDATE agent_tokens SET revoked_at = ?
		 WHERE user_id = ? AND id = ? AND revoked_at IS NULL`,
		nowMillis(), userID, id)
	if err != nil {
		return fmt.Errorf("repository: revoke agent token: %w", err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("repository: revoke agent token: %w", err)
	}
	if affected > 0 {
		return nil
	}
	// Nothing changed: either the token is already revoked (idempotent success)
	// or it does not belong to this user (ErrNotFound).
	if _, err := r.agentTokenByID(ctx, userID, id); err != nil {
		return err
	}
	return nil
}

// agentTokenByID loads one token of userID; a foreign or unknown id is
// ErrNotFound so tenants cannot probe each other's tokens.
func (r *Repository) agentTokenByID(ctx context.Context, userID, id string) (*AgentToken, error) {
	row := r.db.QueryRowContext(ctx,
		`SELECT `+agentTokenColumns+` FROM agent_tokens WHERE user_id = ? AND id = ?`,
		userID, id)
	token, err := scanAgentToken(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("agent token: %w", ErrNotFound)
	}
	if err != nil {
		return nil, fmt.Errorf("repository: load agent token: %w", err)
	}
	return token, nil
}
