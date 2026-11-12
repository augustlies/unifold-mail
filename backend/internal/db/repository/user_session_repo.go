package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

// Session is a row of user_sessions; only a token hash is stored.
type Session struct {
	ID         string `json:"id"`
	UserID     string `json:"user_id"`
	TokenHash  string `json:"-"`
	ClientType string `json:"client_type"`
	UserAgent  string `json:"user_agent"`
	IPAddress  string `json:"ip_address"`
	ExpiresAt  int64  `json:"expires_at"`
	CreatedAt  int64  `json:"created_at"`
	LastUsedAt int64  `json:"last_used_at"`
}

// NewSession describes a session to create.
type NewSession struct {
	TokenHash  string
	ClientType string
	UserAgent  string
	IPAddress  string
	ExpiresAt  int64
}

const sessionColumns = `id, user_id, token_hash, client_type, user_agent,
	ip_address, expires_at, created_at, last_used_at`

// CreateSession records the hash of a freshly issued cookie or refresh token.
func (r *Repository) CreateSession(ctx context.Context, userID string, in NewSession) (*Session, error) {
	if userID == "" || strings.TrimSpace(in.TokenHash) == "" {
		return nil, fmt.Errorf("%w: user id and token hash are required", ErrInvalidArgument)
	}
	clientType := in.ClientType
	if clientType == "" {
		clientType = ClientWeb
	}
	switch clientType {
	case ClientWeb, ClientMobile, ClientCLI:
	default:
		return nil, fmt.Errorf("%w: unknown client type %q", ErrInvalidArgument, clientType)
	}
	now := nowMillis()
	if in.ExpiresAt <= now {
		return nil, fmt.Errorf("%w: session expiry must be in the future", ErrInvalidArgument)
	}

	session := &Session{
		ID: newID(), UserID: userID, TokenHash: in.TokenHash,
		ClientType: clientType, UserAgent: in.UserAgent,
		IPAddress: in.IPAddress, ExpiresAt: in.ExpiresAt,
		CreatedAt: now, LastUsedAt: now,
	}
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO user_sessions (id, user_id, token_hash, client_type, user_agent,
			ip_address, expires_at, created_at, last_used_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		session.ID, session.UserID, session.TokenHash, session.ClientType,
		session.UserAgent, session.IPAddress, session.ExpiresAt,
		session.CreatedAt, session.LastUsedAt)
	if err != nil {
		return nil, fmt.Errorf("repository: create session: %w", err)
	}
	return session, nil
}

// SessionByTokenHash resolves a token hash, which is itself the credential.
func (r *Repository) SessionByTokenHash(ctx context.Context, tokenHash string) (*Session, error) {
	if strings.TrimSpace(tokenHash) == "" {
		return nil, fmt.Errorf("%w: token hash is empty", ErrInvalidArgument)
	}
	row := r.db.QueryRowContext(ctx,
		`SELECT `+sessionColumns+` FROM user_sessions WHERE token_hash = ?`, tokenHash)
	session, err := scanSession(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("session: %w", ErrNotFound)
	}
	if err != nil {
		return nil, fmt.Errorf("repository: load session: %w", err)
	}
	return session, nil
}

// SessionByID loads one live-or-expired session owned by the user; callers
// check ExpiresAt. A revoked session is deleted, so it yields ErrNotFound.
func (r *Repository) SessionByID(ctx context.Context, userID, sessionID string) (*Session, error) {
	if userID == "" || sessionID == "" {
		return nil, fmt.Errorf("%w: user id and session id are required", ErrInvalidArgument)
	}
	row := r.db.QueryRowContext(ctx,
		`SELECT `+sessionColumns+` FROM user_sessions WHERE user_id = ? AND id = ?`,
		userID, sessionID)
	session, err := scanSession(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("session: %w", ErrNotFound)
	}
	if err != nil {
		return nil, fmt.Errorf("repository: load session: %w", err)
	}
	return session, nil
}

// RevokeSession deletes one session owned by the user.
func (r *Repository) RevokeSession(ctx context.Context, userID, sessionID string) error {
	if userID == "" || sessionID == "" {
		return fmt.Errorf("%w: user id and session id are required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx,
		`DELETE FROM user_sessions WHERE user_id = ? AND id = ?`, userID, sessionID)
	if err != nil {
		return fmt.Errorf("repository: revoke session: %w", err)
	}
	return requireAffected(res, "revoke session")
}

// RevokeAllSessions logs the user out of every device.
func (r *Repository) RevokeAllSessions(ctx context.Context, userID string) (int64, error) {
	if userID == "" {
		return 0, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx, `DELETE FROM user_sessions WHERE user_id = ?`, userID)
	if err != nil {
		return 0, fmt.Errorf("repository: revoke sessions: %w", err)
	}
	return res.RowsAffected()
}

func scanSession(row rowScanner) (*Session, error) {
	var session Session
	err := row.Scan(&session.ID, &session.UserID, &session.TokenHash,
		&session.ClientType, &session.UserAgent, &session.IPAddress,
		&session.ExpiresAt, &session.CreatedAt, &session.LastUsedAt)
	if err != nil {
		return nil, err
	}
	return &session, nil
}
