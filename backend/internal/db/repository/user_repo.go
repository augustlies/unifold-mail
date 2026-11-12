// Package repository is Unifold's SQLite data-access layer.
//
// Every per-user query is scoped by user_id: methods that read or mutate
// user-owned rows take userID first and repeat `WHERE user_id = ?` in their
// SQL (AGENTS.md 铁律 3). The exceptions are authentication entry points, where
// the username or session token hash is itself the identity being resolved,
// and the system-wide master key rotation in account_repo.go.
package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

var (
	// ErrNotFound means the row does not exist, or belongs to another user.
	ErrNotFound = errors.New("repository: not found")
	// ErrInvalidArgument means the caller passed an unusable value.
	ErrInvalidArgument = errors.New("repository: invalid argument")
	// ErrConflict means a compare-and-set update lost to a concurrent or
	// earlier write (e.g. a recovery code or TOTP step already used).
	ErrConflict = errors.New("repository: conflict")
)

// Roles and session client types accepted by this layer.
const (
	RoleAdmin  = "admin"
	RoleMember = "member"

	ClientWeb    = "web"
	ClientMobile = "mobile"
	ClientCLI    = "cli"
)

// Repository executes user-scoped SQL against the migrated database.
type Repository struct {
	db *sql.DB
}

// New wraps a pool opened by internal/db.
func New(sqlDB *sql.DB) *Repository { return &Repository{db: sqlDB} }

// User is a row of users. Hashes and TOTP secrets never reach an API response.
type User struct {
	ID                 string `json:"id"`
	Username           string `json:"username"`
	PasswordHash       string `json:"-"`
	Role               string `json:"role"`
	Locale             string `json:"locale"`
	TOTPEnabled        bool   `json:"totp_enabled"`
	TOTPSecretEnc      string `json:"-"`
	TOTPRecoveryHashes string `json:"-"`
	CreatedAt          int64  `json:"created_at"`
	UpdatedAt          int64  `json:"updated_at"`
}

type rowScanner interface {
	Scan(dest ...any) error
}

const userColumns = `id, username, password_hash, role, locale, totp_enabled,
	totp_secret_enc, totp_recovery_hashes, created_at, updated_at`

// HasUsers backs the one-time admin bootstrap, which cannot be user-scoped.
func (r *Repository) HasUsers(ctx context.Context) (bool, error) {
	var n int
	if err := r.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&n); err != nil {
		return false, fmt.Errorf("repository: count users: %w", err)
	}
	return n > 0, nil
}

// EnsureAdmin creates the first administrator when users is empty; the caller
// supplies an Argon2id hash, so no plaintext password reaches this layer. If
// accounts exist it returns the matching admin with created=false, else nil.
func (r *Repository) EnsureAdmin(ctx context.Context, username, passwordHash string) (*User, bool, error) {
	username = strings.TrimSpace(username)
	if username == "" || passwordHash == "" {
		return nil, false, fmt.Errorf("%w: admin username and password hash are required", ErrInvalidArgument)
	}
	exists, err := r.HasUsers(ctx)
	if err != nil {
		return nil, false, err
	}
	if exists {
		user, err := r.GetUserByUsername(ctx, username)
		if errors.Is(err, ErrNotFound) {
			return nil, false, nil
		}
		return user, false, err
	}
	user, err := r.CreateUser(ctx, username, passwordHash, RoleAdmin)
	if err != nil {
		return nil, false, err
	}
	return user, true, nil
}

// CreateUser inserts an identity; every later access to it uses userID.
func (r *Repository) CreateUser(ctx context.Context, username, passwordHash, role string) (*User, error) {
	username = strings.TrimSpace(username)
	if username == "" || passwordHash == "" {
		return nil, fmt.Errorf("%w: username and password hash are required", ErrInvalidArgument)
	}
	if role == "" {
		role = RoleMember
	}
	if role != RoleAdmin && role != RoleMember {
		return nil, fmt.Errorf("%w: unknown role %q", ErrInvalidArgument, role)
	}

	now := nowMillis()
	user := &User{
		ID: newID(), Username: username, PasswordHash: passwordHash,
		Role: role, Locale: "system", TOTPRecoveryHashes: "[]",
		CreatedAt: now, UpdatedAt: now,
	}
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO users (id, username, password_hash, role, locale,
			totp_enabled, totp_secret_enc, totp_recovery_hashes, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, 0, '', ?, ?, ?)`,
		user.ID, user.Username, user.PasswordHash, user.Role, user.Locale,
		user.TOTPRecoveryHashes, user.CreatedAt, user.UpdatedAt)
	if err != nil {
		return nil, fmt.Errorf("repository: create user %q: %w", username, err)
	}
	return user, nil
}

// GetUserByID loads one account by its primary key.
func (r *Repository) GetUserByID(ctx context.Context, userID string) (*User, error) {
	return r.getUser(ctx, "id", userID)
}

// GetUserByUsername resolves the login name; no user id exists before login.
func (r *Repository) GetUserByUsername(ctx context.Context, username string) (*User, error) {
	return r.getUser(ctx, "username", strings.TrimSpace(username))
}

func (r *Repository) getUser(ctx context.Context, column, value string) (*User, error) {
	if value == "" {
		return nil, fmt.Errorf("%w: %s is empty", ErrInvalidArgument, column)
	}
	row := r.db.QueryRowContext(ctx,
		`SELECT `+userColumns+` FROM users WHERE `+column+` = ?`, value)
	user, err := scanUser(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("user %s: %w", value, ErrNotFound)
	}
	if err != nil {
		return nil, fmt.Errorf("repository: load user: %w", err)
	}
	return user, nil
}

func scanUser(row rowScanner) (*User, error) {
	var user User
	var enabled int
	err := row.Scan(&user.ID, &user.Username, &user.PasswordHash, &user.Role,
		&user.Locale, &enabled, &user.TOTPSecretEnc, &user.TOTPRecoveryHashes,
		&user.CreatedAt, &user.UpdatedAt)
	if err != nil {
		return nil, err
	}
	user.TOTPEnabled = enabled != 0
	return &user, nil
}

// UpdatePassword replaces the Argon2id hash of one user.
func (r *Repository) UpdatePassword(ctx context.Context, userID, passwordHash string) error {
	if userID == "" || passwordHash == "" {
		return fmt.Errorf("%w: user id and password hash are required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx,
		`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`,
		passwordHash, nowMillis(), userID)
	if err != nil {
		return fmt.Errorf("repository: update password: %w", err)
	}
	return requireAffected(res, "update password")
}

// UpdateUsername replaces the login username of one user.
func (r *Repository) UpdateUsername(ctx context.Context, userID, username string) error {
	trimmed := strings.TrimSpace(username)
	if userID == "" || trimmed == "" {
		return fmt.Errorf("%w: user id and username are required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx,
		`UPDATE users SET username = ?, updated_at = ? WHERE id = ?`,
		trimmed, nowMillis(), userID)
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint failed") {
			return fmt.Errorf("%w: username already exists", ErrConflict)
		}
		return fmt.Errorf("repository: update username: %w", err)
	}
	return requireAffected(res, "update username")
}

// EnableTOTP stores the encrypted secret, the recovery hashes and turns 2FA on.
func (r *Repository) EnableTOTP(ctx context.Context, userID, secretEnc, recoveryHashesJSON string) error {
	if userID == "" || secretEnc == "" {
		return fmt.Errorf("%w: user id and encrypted TOTP secret are required", ErrInvalidArgument)
	}
	if err := validateJSON(recoveryHashesJSON, "totp_recovery_hashes"); err != nil {
		return err
	}
	res, err := r.db.ExecContext(ctx, `
		UPDATE users SET totp_enabled = 1, totp_secret_enc = ?,
			totp_recovery_hashes = ?, updated_at = ? WHERE id = ?`,
		secretEnc, recoveryHashesJSON, nowMillis(), userID)
	if err != nil {
		return fmt.Errorf("repository: enable TOTP: %w", err)
	}
	return requireAffected(res, "enable TOTP")
}

// UpdateTOTPRecoveryHashes rewrites the list after a recovery code is used.
// The write only lands while the stored list still equals previousJSON, so
// two concurrent redemptions of one code cannot both succeed; a lost race
// returns ErrConflict.
func (r *Repository) UpdateTOTPRecoveryHashes(ctx context.Context, userID,
	previousJSON, recoveryHashesJSON string) error {
	if userID == "" {
		return fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	if err := validateJSON(recoveryHashesJSON, "totp_recovery_hashes"); err != nil {
		return err
	}
	res, err := r.db.ExecContext(ctx,
		`UPDATE users SET totp_recovery_hashes = ?, updated_at = ?
			WHERE id = ? AND totp_recovery_hashes = ?`,
		recoveryHashesJSON, nowMillis(), userID, previousJSON)
	if err != nil {
		return fmt.Errorf("repository: update recovery hashes: %w", err)
	}
	return requireChanged(res, "update recovery hashes")
}

// ConsumeTOTPStep records step as the latest accepted TOTP time step. It
// returns ErrConflict when step is not newer than the stored one, i.e. the
// code (or an older one) was already used.
func (r *Repository) ConsumeTOTPStep(ctx context.Context, userID string, step int64) error {
	if userID == "" {
		return fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx,
		`UPDATE users SET totp_last_step = ?, updated_at = ?
			WHERE id = ? AND totp_last_step < ?`,
		step, nowMillis(), userID, step)
	if err != nil {
		return fmt.Errorf("repository: consume TOTP step: %w", err)
	}
	return requireChanged(res, "consume TOTP step")
}

func requireChanged(res sql.Result, what string) error {
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("repository: %s: %w", what, err)
	}
	if n == 0 {
		return fmt.Errorf("%s: %w", what, ErrConflict)
	}
	return nil
}

// DisableTOTP clears the secret and every recovery code.
func (r *Repository) DisableTOTP(ctx context.Context, userID string) error {
	if userID == "" {
		return fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx, `
		UPDATE users SET totp_enabled = 0, totp_secret_enc = '',
			totp_recovery_hashes = '[]', updated_at = ? WHERE id = ?`,
		nowMillis(), userID)
	if err != nil {
		return fmt.Errorf("repository: disable TOTP: %w", err)
	}
	return requireAffected(res, "disable TOTP")
}
