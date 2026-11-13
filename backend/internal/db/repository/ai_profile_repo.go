package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/crypto"
)

// AI profile groups and limits.
const (
	AIGroupClassify       = "classify"
	AIGroupTranslate      = "translate"
	MaxAIProfilesPerGroup = 20
)

// AIProfile is one saved AI configuration; the active one of a group is copied
// into ai_settings, which the classifier and translate endpoint keep reading.
type AIProfile struct {
	ID              string `json:"id"`
	UserID          string `json:"user_id"`
	Group           string `json:"group"`
	Name            string `json:"name"`
	Provider        string `json:"provider"`
	Preset          string `json:"preset"`
	BaseURL         string `json:"base_url"`
	Model           string `json:"model"`
	EncryptedKey    string `json:"-"`
	EncryptedDEK    string `json:"-"`
	KeyVersion      int    `json:"key_version"`
	KeyLast4        string `json:"key_last4"`
	LastTestOK      *bool  `json:"last_test_ok"`
	LastTestAt      *int64 `json:"last_test_at"`
	LastTestMessage string `json:"last_test_message"`
	CreatedAt       int64  `json:"created_at"`
	UpdatedAt       int64  `json:"updated_at"`
}

const aiProfileColumns = `id, user_id, grp, name, provider, preset, base_url, model,
	encrypted_key, encrypted_dek, key_version, key_last4,
	last_test_ok, last_test_at, last_test_message, created_at, updated_at`

func validAIGroup(grp string) bool { return grp == AIGroupClassify || grp == AIGroupTranslate }

func scanAIProfile(row rowScanner) (*AIProfile, error) {
	var p AIProfile
	var ok, at sql.NullInt64
	if err := row.Scan(&p.ID, &p.UserID, &p.Group, &p.Name, &p.Provider, &p.Preset,
		&p.BaseURL, &p.Model, &p.EncryptedKey, &p.EncryptedDEK, &p.KeyVersion, &p.KeyLast4,
		&ok, &at, &p.LastTestMessage, &p.CreatedAt, &p.UpdatedAt); err != nil {
		return nil, err
	}
	if okV, atV := ok.Int64 != 0, at.Int64; ok.Valid && at.Valid {
		p.LastTestOK, p.LastTestAt = &okV, &atV
	}
	return &p, nil
}

// ListAIProfiles returns the saved profiles of one group, oldest first.
func (r *Repository) ListAIProfiles(ctx context.Context, userID, grp string) ([]AIProfile, error) {
	if userID == "" || !validAIGroup(grp) {
		return nil, fmt.Errorf("%w: userID and a valid group are required", ErrInvalidArgument)
	}
	rows, err := r.db.QueryContext(ctx, `SELECT `+aiProfileColumns+` FROM ai_profiles
		WHERE user_id = ? AND grp = ? ORDER BY created_at ASC, id ASC`, userID, grp)
	if err != nil {
		return nil, fmt.Errorf("repository: list ai profiles: %w", err)
	}
	defer rows.Close()
	out := []AIProfile{}
	for rows.Next() {
		p, err := scanAIProfile(rows)
		if err != nil {
			return nil, fmt.Errorf("repository: scan ai profile: %w", err)
		}
		out = append(out, *p)
	}
	return out, rows.Err()
}

// GetAIProfile returns one profile of userID, or ErrNotFound.
func (r *Repository) GetAIProfile(ctx context.Context, userID, id string) (*AIProfile, error) {
	return getAIProfile(ctx, r.db, userID, id)
}

func getAIProfile(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, userID, id string) (*AIProfile, error) {
	if userID == "" || id == "" {
		return nil, fmt.Errorf("%w: userID and id are required", ErrInvalidArgument)
	}
	p, err := scanAIProfile(q.QueryRowContext(ctx, `SELECT `+aiProfileColumns+`
		FROM ai_profiles WHERE user_id = ? AND id = ?`, userID, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("ai profile: %w", ErrNotFound)
	}
	if err != nil {
		return nil, fmt.Errorf("repository: get ai profile: %w", err)
	}
	return p, nil
}

func validateAIProfile(p *AIProfile) error {
	if p == nil || !validAIGroup(p.Group) || strings.TrimSpace(p.Name) == "" ||
		strings.TrimSpace(p.Provider) == "" || len([]rune(p.KeyLast4)) > 4 {
		return fmt.Errorf("%w: ai profile needs a valid group, name and provider", ErrInvalidArgument)
	}
	return nil
}

// CreateAIProfile always inserts a new profile (never overwrites another);
// each group holds at most MaxAIProfilesPerGroup profiles.
func (r *Repository) CreateAIProfile(ctx context.Context, userID string, p *AIProfile) (*AIProfile, error) {
	if userID == "" {
		return nil, fmt.Errorf("%w: userID is required", ErrInvalidArgument)
	}
	if err := validateAIProfile(p); err != nil {
		return nil, err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("repository: begin create ai profile: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	var n int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM ai_profiles WHERE user_id = ? AND grp = ?`,
		userID, p.Group).Scan(&n); err != nil {
		return nil, fmt.Errorf("repository: count ai profiles: %w", err)
	}
	if n >= MaxAIProfilesPerGroup {
		return nil, fmt.Errorf("%w: at most %d ai profiles per group", ErrInvalidArgument, MaxAIProfilesPerGroup)
	}
	out := *p
	out.ID, out.UserID, out.CreatedAt, out.UpdatedAt = newID(), userID, nowMillis(), nowMillis()
	out.LastTestOK, out.LastTestAt, out.LastTestMessage = nil, nil, ""
	if out.KeyVersion <= 0 {
		out.KeyVersion = crypto.DefaultKeyVersion
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO ai_profiles (id, user_id, grp, name, provider,
		preset, base_url, model, encrypted_key, encrypted_dek, key_version, key_last4, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		out.ID, userID, out.Group, out.Name, out.Provider, out.Preset, out.BaseURL, out.Model,
		out.EncryptedKey, out.EncryptedDEK, out.KeyVersion, out.KeyLast4, out.CreatedAt, out.UpdatedAt); err != nil {
		return nil, fmt.Errorf("repository: insert ai profile: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("repository: commit ai profile: %w", err)
	}
	return &out, nil
}

// UpdateAIProfile stores the editable fields of p (name, provider, preset,
// base_url, model, key ciphertext, key_last4); the group never changes. Pass
// a profile loaded with GetAIProfile and modified. When p is the active
// profile of its group, ai_settings is updated in the same transaction.
func (r *Repository) UpdateAIProfile(ctx context.Context, userID string, p *AIProfile) error {
	if userID == "" || p == nil || p.ID == "" {
		return fmt.Errorf("%w: userID and profile id are required", ErrInvalidArgument)
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("repository: begin update ai profile: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	cur, err := getAIProfile(ctx, tx, userID, p.ID)
	if err != nil {
		return err
	}
	next := *p
	next.Group = cur.Group
	if err := validateAIProfile(&next); err != nil {
		return err
	}
	if next.KeyVersion <= 0 {
		next.KeyVersion = cur.KeyVersion
	}
	if _, err := tx.ExecContext(ctx, `UPDATE ai_profiles SET name = ?, provider = ?, preset = ?,
		base_url = ?, model = ?, encrypted_key = ?, encrypted_dek = ?, key_version = ?, key_last4 = ?,
		updated_at = ? WHERE user_id = ? AND id = ?`,
		next.Name, next.Provider, next.Preset, next.BaseURL, next.Model, next.EncryptedKey,
		next.EncryptedDEK, next.KeyVersion, next.KeyLast4, nowMillis(), userID, next.ID); err != nil {
		return fmt.Errorf("repository: update ai profile: %w", err)
	}
	if err := copyAIProfileToSettingsTx(ctx, tx, userID, &next, true); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("repository: commit ai profile update: %w", err)
	}
	return nil
}

// copyAIProfileToSettingsTx writes p into its ai_settings group and marks it
// active (onlyIfActive: only when the group already points at p). The group
// is validated, so the column prefix is fixed text.
func copyAIProfileToSettingsTx(ctx context.Context, tx *sql.Tx, userID string, p *AIProfile, onlyIfActive bool) error {
	if !validAIGroup(p.Group) {
		return fmt.Errorf("%w: invalid ai group", ErrInvalidArgument)
	}
	query := fmt.Sprintf(`UPDATE ai_settings SET %[1]s_provider = ?, %[1]s_preset = ?,
		%[1]s_base_url = ?, %[1]s_model = ?, %[1]s_encrypted_key = ?, %[1]s_encrypted_dek = ?,
		%[1]s_configured = 1, %[1]s_profile_id = ?, updated_at = ? WHERE user_id = ?`, p.Group)
	args := []any{p.Provider, p.Preset, p.BaseURL, p.Model, p.EncryptedKey, p.EncryptedDEK,
		p.ID, nowMillis(), userID}
	if onlyIfActive {
		query += fmt.Sprintf(` AND %s_profile_id = ?`, p.Group)
		args = append(args, p.ID)
	}
	if _, err := tx.ExecContext(ctx, query, args...); err != nil {
		return fmt.Errorf("repository: sync ai profile to settings: %w", err)
	}
	return nil
}

// ActivateAIProfile makes id the active profile of its group: its fields and
// ciphertext are copied into ai_settings (created with defaults if missing).
func (r *Repository) ActivateAIProfile(ctx context.Context, userID, id string) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("repository: begin activate ai profile: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	p, err := getAIProfile(ctx, tx, userID, id)
	if err != nil {
		return err
	}
	now := nowMillis()
	if _, err := tx.ExecContext(ctx, `INSERT INTO ai_settings (user_id, created_at, updated_at)
		VALUES (?, ?, ?) ON CONFLICT(user_id) DO NOTHING`, userID, now, now); err != nil {
		return fmt.Errorf("repository: ensure ai_settings: %w", err)
	}
	if err := copyAIProfileToSettingsTx(ctx, tx, userID, p, false); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("repository: commit activate ai profile: %w", err)
	}
	return nil
}

// DeleteAIProfile removes a profile. Deleting the active one clears its
// ai_settings group in the same transaction (classify also turns off).
func (r *Repository) DeleteAIProfile(ctx context.Context, userID, id string) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("repository: begin delete ai profile: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	p, err := getAIProfile(ctx, tx, userID, id)
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM ai_profiles WHERE user_id = ? AND id = ?`, userID, id); err != nil {
		return fmt.Errorf("repository: delete ai profile: %w", err)
	}
	defaultProvider, extra := "openai", ""
	if p.Group == AIGroupClassify {
		defaultProvider, extra = "jev", ", classify_enabled = 0"
	}
	if _, err := tx.ExecContext(ctx, fmt.Sprintf(`UPDATE ai_settings SET %[1]s_provider = ?,
		%[1]s_preset = '', %[1]s_base_url = '', %[1]s_model = '', %[1]s_encrypted_key = '',
		%[1]s_encrypted_dek = '', %[1]s_configured = 0, %[1]s_profile_id = ''%[2]s, updated_at = ?
		WHERE user_id = ? AND %[1]s_profile_id = ?`, p.Group, extra),
		defaultProvider, nowMillis(), userID, id); err != nil {
		return fmt.Errorf("repository: clear active ai group: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("repository: commit delete ai profile: %w", err)
	}
	return nil
}

// SetAIProfileTestResult records the readable test outcome (never upstream text).
func (r *Repository) SetAIProfileTestResult(ctx context.Context, userID, id string, ok bool, message string, atMs int64) error {
	if userID == "" || id == "" {
		return fmt.Errorf("%w: userID and id are required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx, `UPDATE ai_profiles SET last_test_ok = ?, last_test_at = ?,
		last_test_message = ? WHERE user_id = ? AND id = ?`, b2i(ok), atMs, message, userID, id)
	if err != nil {
		return fmt.Errorf("repository: set ai profile test result: %w", err)
	}
	return requireAffected(res, "ai profile")
}

// SetAIProfileKeyLast4 back-fills key_last4 (at most 4 characters).
func (r *Repository) SetAIProfileKeyLast4(ctx context.Context, userID, id, last4 string) error {
	if userID == "" || id == "" || len([]rune(last4)) > 4 {
		return fmt.Errorf("%w: userID, id and a short key hint are required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx, `UPDATE ai_profiles SET key_last4 = ? WHERE user_id = ? AND id = ?`,
		last4, userID, id)
	if err != nil {
		return fmt.Errorf("repository: set ai profile key hint: %w", err)
	}
	return requireAffected(res, "ai profile")
}
