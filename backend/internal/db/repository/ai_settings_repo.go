package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

// AI message category constants stored in messages.ai_category.
const (
	AICategoryImportant = "important"
	AICategoryPromo     = "promo"
	AICategoryBilling   = "billing"
	AICategoryOTP       = "otp"
	AICategoryOther     = "other"
)

// ValidAICategories lists all accepted values for SetMessageAICategory.
var ValidAICategories = []string{
	AICategoryImportant,
	AICategoryPromo,
	AICategoryBilling,
	AICategoryOTP,
	AICategoryOther,
}

func isValidAICategory(cat string) bool {
	for _, v := range ValidAICategories {
		if cat == v {
			return true
		}
	}
	return false
}

// AIGroupSettings holds configuration for one AI capability group (classify or translate).
type AIGroupSettings struct {
	Provider     string `json:"provider"`
	Preset       string `json:"preset"`
	BaseURL      string `json:"base_url"`
	Model        string `json:"model"`
	EncryptedKey string `json:"-"`
	EncryptedDEK string `json:"-"`
	Configured   bool   `json:"configured"`
}

// AISettings stores per-user AI provider configuration and daily quota.
type AISettings struct {
	UserID          string          `json:"user_id"`
	Classify        AIGroupSettings `json:"classify"`
	Translate       AIGroupSettings `json:"translate"`
	KeyVersion      int             `json:"key_version"`
	ClassifyEnabled bool            `json:"classify_enabled"`
	DailyLimit      int             `json:"daily_limit"`
	CreatedAt       int64           `json:"created_at"`
	UpdatedAt       int64           `json:"updated_at"`
}

// AIClassifyCandidate is a message eligible for background AI classification.
type AIClassifyCandidate struct {
	ID          string
	Subject     string
	FromName    string
	FromAddress string
	Snippet     string
	BodyFetched bool
}

// GetAISettings returns the AI settings for userID, or ErrNotFound if not yet created.
func (r *Repository) GetAISettings(ctx context.Context, userID string) (*AISettings, error) {
	if userID == "" {
		return nil, fmt.Errorf("%w: userID is required", ErrInvalidArgument)
	}
	row := r.db.QueryRowContext(ctx, `
		SELECT user_id,
		       classify_provider, classify_preset, classify_base_url, classify_model,
		       classify_encrypted_key, classify_encrypted_dek, classify_configured,
		       translate_provider, translate_preset, translate_base_url, translate_model,
		       translate_encrypted_key, translate_encrypted_dek, translate_configured,
		       key_version, classify_enabled, daily_limit, created_at, updated_at
		FROM ai_settings
		WHERE user_id = ?`, userID)

	var s AISettings
	var classifyConf, translateConf, classifyEnabled int
	err := row.Scan(
		&s.UserID,
		&s.Classify.Provider, &s.Classify.Preset, &s.Classify.BaseURL, &s.Classify.Model,
		&s.Classify.EncryptedKey, &s.Classify.EncryptedDEK, &classifyConf,
		&s.Translate.Provider, &s.Translate.Preset, &s.Translate.BaseURL, &s.Translate.Model,
		&s.Translate.EncryptedKey, &s.Translate.EncryptedDEK, &translateConf,
		&s.KeyVersion, &classifyEnabled, &s.DailyLimit, &s.CreatedAt, &s.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, fmt.Errorf("repository: ai_settings for %s: %w", userID, ErrNotFound)
	}
	if err != nil {
		return nil, fmt.Errorf("repository: get ai_settings: %w", err)
	}
	s.Classify.Configured = classifyConf != 0
	s.Translate.Configured = translateConf != 0
	s.ClassifyEnabled = classifyEnabled != 0
	return &s, nil
}

// UpsertAISettings creates or replaces the AI settings row for userID.
func (r *Repository) UpsertAISettings(ctx context.Context, userID string, s *AISettings) error {
	if userID == "" || s == nil {
		return fmt.Errorf("%w: userID and settings are required", ErrInvalidArgument)
	}
	now := nowMillis()
	classifyProv := s.Classify.Provider
	if classifyProv == "" {
		classifyProv = "jev"
	}
	translateProv := s.Translate.Provider
	if translateProv == "" {
		translateProv = "openai"
	}
	keyVersion := s.KeyVersion
	if keyVersion <= 0 {
		keyVersion = 1
	}
	dailyLimit := s.DailyLimit
	if dailyLimit <= 0 {
		dailyLimit = 500
	}

	_, err := r.db.ExecContext(ctx, `
		INSERT INTO ai_settings (
			user_id,
			classify_provider, classify_preset, classify_base_url, classify_model,
			classify_encrypted_key, classify_encrypted_dek, classify_configured,
			translate_provider, translate_preset, translate_base_url, translate_model,
			translate_encrypted_key, translate_encrypted_dek, translate_configured,
			key_version, classify_enabled, daily_limit, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(user_id) DO UPDATE SET
			classify_provider = excluded.classify_provider,
			classify_preset = excluded.classify_preset,
			classify_base_url = excluded.classify_base_url,
			classify_model = excluded.classify_model,
			classify_encrypted_key = excluded.classify_encrypted_key,
			classify_encrypted_dek = excluded.classify_encrypted_dek,
			classify_configured = excluded.classify_configured,
			translate_provider = excluded.translate_provider,
			translate_preset = excluded.translate_preset,
			translate_base_url = excluded.translate_base_url,
			translate_model = excluded.translate_model,
			translate_encrypted_key = excluded.translate_encrypted_key,
			translate_encrypted_dek = excluded.translate_encrypted_dek,
			translate_configured = excluded.translate_configured,
			key_version = excluded.key_version,
			classify_enabled = excluded.classify_enabled,
			daily_limit = excluded.daily_limit,
			updated_at = excluded.updated_at`,
		userID,
		classifyProv, s.Classify.Preset, s.Classify.BaseURL, s.Classify.Model,
		s.Classify.EncryptedKey, s.Classify.EncryptedDEK, b2i(s.Classify.Configured),
		translateProv, s.Translate.Preset, s.Translate.BaseURL, s.Translate.Model,
		s.Translate.EncryptedKey, s.Translate.EncryptedDEK, b2i(s.Translate.Configured),
		keyVersion, b2i(s.ClassifyEnabled), dailyLimit, now, now,
	)
	if err != nil {
		return fmt.Errorf("repository: upsert ai_settings: %w", err)
	}
	return nil
}

// DeleteAISettings removes the AI settings row for userID.
func (r *Repository) DeleteAISettings(ctx context.Context, userID string) error {
	if userID == "" {
		return fmt.Errorf("%w: userID is required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx, `DELETE FROM ai_settings WHERE user_id = ?`, userID)
	if err != nil {
		return fmt.Errorf("repository: delete ai_settings: %w", err)
	}
	return requireAffected(res, "ai_settings")
}

// AIUsageToday returns the number of AI calls recorded for userID on day (YYYY-MM-DD).
func (r *Repository) AIUsageToday(ctx context.Context, userID, day string) (int, error) {
	if userID == "" || day == "" {
		return 0, fmt.Errorf("%w: userID and day are required", ErrInvalidArgument)
	}
	var calls int
	err := r.db.QueryRowContext(ctx,
		`SELECT calls FROM ai_usage WHERE user_id = ? AND day = ?`,
		userID, day,
	).Scan(&calls)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	if err != nil {
		return 0, fmt.Errorf("repository: get ai_usage: %w", err)
	}
	return calls, nil
}

// IncrementAIUsage atomically increments and returns today's AI call count for userID.
func (r *Repository) IncrementAIUsage(ctx context.Context, userID, day string) (int, error) {
	if userID == "" || day == "" {
		return 0, fmt.Errorf("%w: userID and day are required", ErrInvalidArgument)
	}
	var calls int
	err := r.db.QueryRowContext(ctx, `
		INSERT INTO ai_usage (user_id, day, calls) VALUES (?, ?, 1)
		ON CONFLICT(user_id, day) DO UPDATE SET calls = calls + 1
		RETURNING calls`,
		userID, day,
	).Scan(&calls)
	if err != nil {
		return 0, fmt.Errorf("repository: increment ai_usage: %w", err)
	}
	return calls, nil
}

// ListAIClassifyUsers returns user IDs that have background AI classification enabled
// and configured. This is a system-level scan for the background worker and only returns IDs.
func (r *Repository) ListAIClassifyUsers(ctx context.Context) ([]string, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT user_id FROM ai_settings
		WHERE classify_enabled = 1 AND classify_configured = 1
		ORDER BY user_id ASC`)
	if err != nil {
		return nil, fmt.Errorf("repository: list ai classify users: %w", err)
	}
	defer rows.Close()

	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("repository: scan ai classify user: %w", err)
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list ai classify users: %w", err)
	}
	return ids, nil
}

// ListUnclassifiedMessages returns up to limit recent messages for userID with empty ai_category,
// excluding sent, drafts, trash, and junk folders.
func (r *Repository) ListUnclassifiedMessages(ctx context.Context, userID string, sinceMs int64, limit int) ([]AIClassifyCandidate, error) {
	if userID == "" {
		return nil, fmt.Errorf("%w: userID is required", ErrInvalidArgument)
	}
	if limit <= 0 {
		limit = 50
	}
	rows, err := r.db.QueryContext(ctx, `
		SELECT m.id, m.subject, m.from_name, m.from_address, m.snippet, m.body_fetched
		FROM messages m
		JOIN folders f ON f.id = m.folder_id AND f.user_id = m.user_id
		WHERE m.user_id = ? AND m.ai_category = '' AND m.received_at >= ?
		  AND f.role NOT IN ('sent', 'drafts', 'trash', 'junk')
		ORDER BY m.received_at DESC
		LIMIT ?`,
		userID, sinceMs, limit,
	)
	if err != nil {
		return nil, fmt.Errorf("repository: list unclassified messages: %w", err)
	}
	defer rows.Close()

	var out []AIClassifyCandidate
	for rows.Next() {
		var c AIClassifyCandidate
		var bodyFetched int
		if err := rows.Scan(&c.ID, &c.Subject, &c.FromName, &c.FromAddress, &c.Snippet, &bodyFetched); err != nil {
			return nil, fmt.Errorf("repository: scan unclassified message: %w", err)
		}
		c.BodyFetched = bodyFetched != 0
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: list unclassified messages: %w", err)
	}
	return out, nil
}

// SetMessageAICategory updates ai_category for a single message belonging to userID.
func (r *Repository) SetMessageAICategory(ctx context.Context, userID, messageID, category string) error {
	if userID == "" || messageID == "" || !isValidAICategory(category) {
		return fmt.Errorf("%w: invalid ai category or identifier", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx,
		`UPDATE messages SET ai_category = ? WHERE user_id = ? AND id = ?`,
		category, userID, messageID,
	)
	if err != nil {
		return fmt.Errorf("repository: set message ai_category: %w", err)
	}
	return requireAffected(res, "message")
}

func b2i(v bool) int {
	if v {
		return 1
	}
	return 0
}
