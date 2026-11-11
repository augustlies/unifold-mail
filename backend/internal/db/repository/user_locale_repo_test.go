package repository

import (
	"context"
	"testing"
)

func TestUserLocaleDefaultsToSystem(t *testing.T) {
	repo := newTestRepo(t)
	user := mustUser(t, repo, "alice")
	got, err := repo.GetUserByID(context.Background(), user.ID)
	if err != nil {
		t.Fatalf("GetUserByID: %v", err)
	}
	if got.Locale != LocaleSystem {
		t.Fatalf("default locale = %q, want %q", got.Locale, LocaleSystem)
	}
}

func TestUserLocaleUpdateRoundTripAndIsolation(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")
	for _, locale := range []string{LocaleEnUS, LocaleZhCN, LocaleSystem, LocaleEnUS} {
		if err := repo.UpdateUserLocale(ctx, alice.ID, locale); err != nil {
			t.Fatalf("UpdateUserLocale(%s): %v", locale, err)
		}
		got, err := repo.GetUserByID(ctx, alice.ID)
		if err != nil {
			t.Fatalf("GetUserByID: %v", err)
		}
		if got.Locale != locale {
			t.Fatalf("locale = %q, want %q", got.Locale, locale)
		}
	}
	other, err := repo.GetUserByID(ctx, bob.ID)
	if err != nil {
		t.Fatalf("GetUserByID(bob): %v", err)
	}
	if other.Locale != LocaleSystem {
		t.Fatalf("bob locale = %q, want untouched %q", other.Locale, LocaleSystem)
	}
}

func TestUserLocaleRejectsInvalidValues(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	user := mustUser(t, repo, "alice")
	for _, locale := range []string{"", "zh", "en", "fr-FR", "ZH-CN", " en-US", "system "} {
		wantErr(t, repo.UpdateUserLocale(ctx, user.ID, locale), ErrInvalidArgument)
	}
	wantErr(t, repo.UpdateUserLocale(ctx, "", LocaleEnUS), ErrInvalidArgument)
	got, err := repo.GetUserByID(ctx, user.ID)
	if err != nil {
		t.Fatalf("GetUserByID: %v", err)
	}
	if got.Locale != LocaleSystem {
		t.Fatalf("locale changed to %q after rejected updates", got.Locale)
	}
}

func TestUserLocaleUnknownUserIsNotFound(t *testing.T) {
	repo := newTestRepo(t)
	wantErr(t, repo.UpdateUserLocale(context.Background(), "no-such-user", LocaleEnUS), ErrNotFound)
}

func TestUserLocaleIsValidLocale(t *testing.T) {
	for locale, want := range map[string]bool{
		LocaleSystem: true, LocaleZhCN: true, LocaleEnUS: true, "en-GB": false, "": false,
	} {
		if got := IsValidLocale(locale); got != want {
			t.Fatalf("IsValidLocale(%q) = %v, want %v", locale, got, want)
		}
	}
}
