package repository

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

// Agent token permission levels, ordered read < organize < send.
const (
	AgentPermissionRead     = "read"
	AgentPermissionOrganize = "organize"
	AgentPermissionSend     = "send"
)

// AgentTokenPrefix is the fixed prefix of every AI Agent access token.
const AgentTokenPrefix = "gy_pat_"

// AgentTokenPrefixLength is how many leading plaintext characters are kept for
// display; the rest of the token is never stored (docs/BLUEPRINT.md 3.11).
const AgentTokenPrefixLength = 12

// DefaultAgentDailySendLimit is the daily cap used when the caller omits one.
const DefaultAgentDailySendLimit = 50

// AgentToken is a row of agent_tokens. TokenHash is tagged json:"-" so no API,
// SSE event or MCP response can serialise the stored credential fingerprint
// (AGENTS.md 铁律 6).
type AgentToken struct {
	ID                  string   `json:"id"`
	UserID              string   `json:"user_id"`
	Name                string   `json:"name"`
	TokenPrefix         string   `json:"token_prefix"`
	TokenHash           string   `json:"-"`
	PermissionLevel     string   `json:"permission_level"`
	AllowedAccountIDs   []string `json:"allowed_account_ids"`
	RequireSendApproval bool     `json:"require_send_approval"`
	DailySendLimit      int      `json:"daily_send_limit"`
	ExpiresAt           int64    `json:"expires_at"`
	LastUsedAt          int64    `json:"last_used_at"`
	RevokedAt           int64    `json:"revoked_at"`
	CreatedAt           int64    `json:"created_at"`
}

// NewAgentToken is the input of CreateAgentToken. Zero values mean "use the
// default": an empty AllowedAccountIDs becomes ["*"], DailySendLimit 0 becomes
// DefaultAgentDailySendLimit and ExpiresAt 0 means the token never expires.
type NewAgentToken struct {
	Name                string
	PermissionLevel     string
	AllowedAccountIDs   []string
	RequireSendApproval bool
	DailySendLimit      int
	ExpiresAt           int64
}

// CreatedAgentToken is returned once by CreateAgentToken. Plaintext is the only
// copy of the full token that ever leaves this package.
type CreatedAgentToken struct {
	Token     *AgentToken
	Plaintext string
}

const agentTokenColumns = `id, user_id, name, token_prefix, token_hash,
	permission_level, allowed_account_ids, require_send_approval,
	daily_send_limit, expires_at, last_used_at, revoked_at, created_at`

// CreateAgentToken issues a gy_pat_ token. Only its 12-character prefix and the
// SHA-256 of the full string are persisted; the plaintext is returned once.
func (r *Repository) CreateAgentToken(ctx context.Context, userID string, in NewAgentToken) (*CreatedAgentToken, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return nil, fmt.Errorf("%w: token name is required", ErrInvalidArgument)
	}
	if !ValidAgentPermission(in.PermissionLevel) {
		return nil, fmt.Errorf("%w: unknown permission level %q", ErrInvalidArgument, in.PermissionLevel)
	}
	allowed, err := normalizeAllowedAccountIDs(in.AllowedAccountIDs)
	if err != nil {
		return nil, err
	}
	if in.DailySendLimit < 0 {
		return nil, fmt.Errorf("%w: daily send limit must not be negative", ErrInvalidArgument)
	}
	now := nowMillis()
	if in.ExpiresAt < 0 || (in.ExpiresAt > 0 && in.ExpiresAt <= now) {
		return nil, fmt.Errorf("%w: token expiry must be in the future", ErrInvalidArgument)
	}

	plaintext, err := newAgentTokenPlaintext()
	if err != nil {
		return nil, err
	}
	token := &AgentToken{
		ID: newID(), UserID: userID, Name: name,
		TokenPrefix:         plaintext[:AgentTokenPrefixLength],
		TokenHash:           HashAgentToken(plaintext),
		PermissionLevel:     in.PermissionLevel,
		AllowedAccountIDs:   allowed,
		RequireSendApproval: in.RequireSendApproval,
		DailySendLimit:      defaultInt(in.DailySendLimit, DefaultAgentDailySendLimit),
		ExpiresAt:           in.ExpiresAt,
		CreatedAt:           now,
	}
	_, err = r.db.ExecContext(ctx, `
		INSERT INTO agent_tokens (id, user_id, name, token_prefix, token_hash,
			permission_level, allowed_account_ids, require_send_approval,
			daily_send_limit, expires_at, last_used_at, revoked_at, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
		token.ID, token.UserID, token.Name, token.TokenPrefix, token.TokenHash,
		token.PermissionLevel, mustJSON(token.AllowedAccountIDs),
		boolToInt(token.RequireSendApproval), token.DailySendLimit,
		nullInt64(token.ExpiresAt), token.CreatedAt)
	if err != nil {
		return nil, fmt.Errorf("repository: create agent token: %w", err)
	}
	return &CreatedAgentToken{Token: token, Plaintext: plaintext}, nil
}

// AgentTokenByHash resolves a token hash, which is itself the credential, so
// this authentication entry point cannot be user-scoped; the returned row
// carries the owning user_id. Revoked and expired tokens are still returned so
// the caller can answer with one uniform 401.
func (r *Repository) AgentTokenByHash(ctx context.Context, tokenHash string) (*AgentToken, error) {
	if strings.TrimSpace(tokenHash) == "" {
		return nil, fmt.Errorf("%w: token hash is empty", ErrInvalidArgument)
	}
	row := r.db.QueryRowContext(ctx,
		`SELECT `+agentTokenColumns+` FROM agent_tokens WHERE token_hash = ?`, tokenHash)
	token, err := scanAgentToken(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("agent token: %w", ErrNotFound)
	}
	if err != nil {
		return nil, fmt.Errorf("repository: load agent token: %w", err)
	}
	return token, nil
}

// TouchAgentTokenLastUsed records that the token was just used.
func (r *Repository) TouchAgentTokenLastUsed(ctx context.Context, userID, id string) error {
	if strings.TrimSpace(userID) == "" || strings.TrimSpace(id) == "" {
		return fmt.Errorf("%w: user id and token id are required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx,
		`UPDATE agent_tokens SET last_used_at = ? WHERE user_id = ? AND id = ?`,
		nowMillis(), userID, id)
	if err != nil {
		return fmt.Errorf("repository: touch agent token: %w", err)
	}
	return requireAffected(res, "touch agent token")
}

// HashAgentToken returns the hex SHA-256 of a full plaintext token.
func HashAgentToken(plaintext string) string {
	sum := sha256.Sum256([]byte(plaintext))
	return hex.EncodeToString(sum[:])
}

// ValidAgentPermission reports whether level is one of the three tiers.
func ValidAgentPermission(level string) bool {
	switch level {
	case AgentPermissionRead, AgentPermissionOrganize, AgentPermissionSend:
		return true
	}
	return false
}

// newAgentTokenPlaintext builds gy_pat_ + 32 Base62 characters from crypto/rand.
func newAgentTokenPlaintext() (string, error) {
	const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
	const size = 32
	buf := make([]byte, size)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("repository: generate agent token: %w", err)
	}
	out := make([]byte, size)
	for i, b := range buf {
		out[i] = alphabet[int(b)%len(alphabet)]
	}
	return AgentTokenPrefix + string(out), nil
}

// normalizeAllowedAccountIDs trims the whitelist, rejects duplicates and
// defaults to ["*"] (every mailbox).
func normalizeAllowedAccountIDs(ids []string) ([]string, error) {
	if len(ids) == 0 {
		return []string{"*"}, nil
	}
	seen := make(map[string]struct{}, len(ids))
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" {
			return nil, fmt.Errorf("%w: allowed account id must not be empty", ErrInvalidArgument)
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out, nil
}

func scanAgentToken(row rowScanner) (*AgentToken, error) {
	var (
		token     AgentToken
		allowed   string
		approval  int
		expiresAt sql.NullInt64
		lastUsed  sql.NullInt64
		revokedAt sql.NullInt64
	)
	err := row.Scan(&token.ID, &token.UserID, &token.Name, &token.TokenPrefix,
		&token.TokenHash, &token.PermissionLevel, &allowed, &approval,
		&token.DailySendLimit, &expiresAt, &lastUsed, &revokedAt, &token.CreatedAt)
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(allowed), &token.AllowedAccountIDs); err != nil {
		return nil, fmt.Errorf("repository: decode allowed account ids: %w", err)
	}
	token.RequireSendApproval = approval != 0
	token.ExpiresAt = expiresAt.Int64
	token.LastUsedAt = lastUsed.Int64
	token.RevokedAt = revokedAt.Int64
	return &token, nil
}

func mustJSON(ids []string) string {
	raw, err := json.Marshal(ids)
	if err != nil {
		return `["*"]`
	}
	return string(raw)
}

func nullInt64(value int64) any {
	if value <= 0 {
		return nil
	}
	return value
}
