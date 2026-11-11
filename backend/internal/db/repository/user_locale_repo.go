package repository

import (
	"context"
	"fmt"
)

// Interface language preferences stored in users.locale.
const (
	LocaleSystem = "system"
	LocaleZhCN   = "zh-CN"
	LocaleEnUS   = "en-US"
)

// IsValidLocale reports whether locale is one of system, zh-CN or en-US.
func IsValidLocale(locale string) bool {
	switch locale {
	case LocaleSystem, LocaleZhCN, LocaleEnUS:
		return true
	}
	return false
}

// UpdateUserLocale stores the caller's interface language preference. The
// users primary key is the user id, so `WHERE id = ?` is the user scope.
func (r *Repository) UpdateUserLocale(ctx context.Context, userID, locale string) error {
	if userID == "" {
		return fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	if !IsValidLocale(locale) {
		return fmt.Errorf("%w: locale must be system, zh-CN or en-US", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx,
		`UPDATE users SET locale = ?, updated_at = ? WHERE id = ?`,
		locale, nowMillis(), userID)
	if err != nil {
		return fmt.Errorf("repository: update locale: %w", err)
	}
	return requireAffected(res, "update locale")
}
