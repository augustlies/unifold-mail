package repository

import (
	"context"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db"
)

// openRepoBeforeAIProfiles applies migrations 001–006 only, so a test can
// seed ai_settings the way an existing install has it before 007 runs.
func openRepoBeforeAIProfiles(t *testing.T) (*db.DB, *Repository) {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "unifold.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	sqlDB := database.SQLDB()
	if _, err := sqlDB.ExecContext(ctx, `CREATE TABLE schema_migrations (
		version TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)`); err != nil {
		t.Fatalf("create schema_migrations: %v", err)
	}
	entries, err := os.ReadDir("../migrations")
	if err != nil {
		t.Fatalf("read migrations: %v", err)
	}
	var names []string
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".sql") && e.Name() < "007" {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	if len(names) != 6 {
		t.Fatalf("expected 6 migrations before 007, got %v", names)
	}
	for _, name := range names {
		body, err := os.ReadFile(filepath.Join("../migrations", name))
		if err != nil {
			t.Fatalf("read %s: %v", name, err)
		}
		if _, err := sqlDB.ExecContext(ctx, string(body)); err != nil {
			t.Fatalf("apply %s: %v", name, err)
		}
		if _, err := sqlDB.ExecContext(ctx,
			`INSERT INTO schema_migrations (version, applied_at) VALUES (?, 1)`, name); err != nil {
			t.Fatalf("record %s: %v", name, err)
		}
	}
	return database, New(sqlDB)
}

func TestAIProfileMigrationCarriesConfiguredGroups(t *testing.T) {
	ctx := context.Background()
	database, repo := openRepoBeforeAIProfiles(t)
	alice := mustUser(t, repo, "alice") // both groups configured
	bob := mustUser(t, repo, "bob")     // only translate configured
	carol := mustUser(t, repo, "carol") // row exists, nothing configured
	mustUser(t, repo, "dave")           // no ai_settings row at all

	seed := map[string]*AISettings{
		alice.ID: {
			Classify: AIGroupSettings{Provider: "bivia", Preset: "bivia", EncryptedKey: "ck",
				EncryptedDEK: "cd", Configured: true},
			Translate: AIGroupSettings{Provider: "openai", Preset: "mistral", BaseURL: "https://api.mistral.ai/v1",
				Model: "mistral-small", EncryptedKey: "tk", EncryptedDEK: "td", Configured: true},
			ClassifyEnabled: true, KeyVersion: 3,
		},
		bob.ID: {Translate: AIGroupSettings{Provider: "anthropic", Model: "claude", EncryptedKey: "bk",
			EncryptedDEK: "bd", Configured: true}},
		carol.ID: {},
	}
	for id, s := range seed {
		if err := repo.UpsertAISettings(ctx, id, s); err != nil {
			t.Fatalf("seed ai_settings: %v", err)
		}
	}
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate 007: %v", err)
	}

	assertMigratedProfile(t, repo, alice.ID, AIGroupClassify,
		AIProfile{Name: "bivia", Provider: "bivia", Preset: "bivia", EncryptedKey: "ck", EncryptedDEK: "cd", KeyVersion: 3})
	assertMigratedProfile(t, repo, alice.ID, AIGroupTranslate,
		AIProfile{Name: "mistral", Provider: "openai", Preset: "mistral", BaseURL: "https://api.mistral.ai/v1",
			Model: "mistral-small", EncryptedKey: "tk", EncryptedDEK: "td", KeyVersion: 3})
	assertMigratedProfile(t, repo, bob.ID, AIGroupTranslate,
		AIProfile{Name: "anthropic", Provider: "anthropic", Model: "claude", EncryptedKey: "bk", EncryptedDEK: "bd", KeyVersion: 1})
	for _, c := range []struct{ user, grp string }{
		{bob.ID, AIGroupClassify}, {carol.ID, AIGroupClassify}, {carol.ID, AIGroupTranslate},
	} {
		if list, err := repo.ListAIProfiles(ctx, c.user, c.grp); err != nil || len(list) != 0 {
			t.Fatalf("unconfigured group %s must not migrate: %d %v", c.grp, len(list), err)
		}
		if id := activeProfileID(t, repo, c.user, c.grp); id != "" {
			t.Fatalf("unconfigured group %s must have no active profile, got %q", c.grp, id)
		}
	}
	// Existing readers are untouched by the migration.
	after, err := repo.GetAISettings(ctx, alice.ID)
	if err != nil || !after.ClassifyEnabled || after.Classify.EncryptedKey != "ck" || after.Translate.Model != "mistral-small" {
		t.Fatalf("ai_settings changed by migration: %+v %v", after, err)
	}
}

func assertMigratedProfile(t *testing.T, repo *Repository, userID, grp string, want AIProfile) {
	t.Helper()
	list, err := repo.ListAIProfiles(context.Background(), userID, grp)
	if err != nil || len(list) != 1 {
		t.Fatalf("%s: want exactly one migrated profile, got %d %v", grp, len(list), err)
	}
	got := list[0]
	if got.Name != want.Name || got.Provider != want.Provider || got.Preset != want.Preset ||
		got.BaseURL != want.BaseURL || got.Model != want.Model || got.EncryptedKey != want.EncryptedKey ||
		got.EncryptedDEK != want.EncryptedDEK || got.KeyVersion != want.KeyVersion || got.KeyLast4 != "" ||
		got.LastTestOK != nil || len(got.ID) != 32 || got.Group != grp {
		t.Fatalf("%s: migrated profile mismatch: name=%q provider=%q model=%q version=%d", grp,
			got.Name, got.Provider, got.Model, got.KeyVersion)
	}
	if id := activeProfileID(t, repo, userID, grp); id != got.ID {
		t.Fatalf("%s: migrated profile must be active, active=%q", grp, id)
	}
}

// activeProfileID reads ai_settings.<grp>_profile_id ("" when no row).
func activeProfileID(t *testing.T, repo *Repository, userID, grp string) string {
	t.Helper()
	var id string
	err := repo.db.QueryRowContext(context.Background(),
		`SELECT COALESCE((SELECT `+grp+`_profile_id FROM ai_settings WHERE user_id = ?), '')`, userID).Scan(&id)
	if err != nil {
		t.Fatalf("read %s_profile_id: %v", grp, err)
	}
	return id
}
