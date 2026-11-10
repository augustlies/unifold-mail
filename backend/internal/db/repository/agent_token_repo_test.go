package repository

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func sampleAgentToken(name string) NewAgentToken {
	return NewAgentToken{
		Name:                name,
		PermissionLevel:     AgentPermissionOrganize,
		AllowedAccountIDs:   []string{"acc-1", "acc-2"},
		RequireSendApproval: true,
		DailySendLimit:      20,
	}
}

func mustAgentToken(t *testing.T, repo *Repository, userID, name string) *CreatedAgentToken {
	t.Helper()
	created, err := repo.CreateAgentToken(context.Background(), userID, sampleAgentToken(name))
	if err != nil {
		t.Fatalf("CreateAgentToken(%s): %v", name, err)
	}
	return created
}

func TestCreateAgentTokenStoresOnlyHashAndPrefix(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	user := mustUser(t, repo, "agent-owner")

	created := mustAgentToken(t, repo, user.ID, "Claude Desktop")
	token, plaintext := created.Token, created.Plaintext

	if !strings.HasPrefix(plaintext, AgentTokenPrefix) || len(plaintext) != len(AgentTokenPrefix)+32 {
		t.Fatalf("plaintext = %q, want gy_pat_ + 32 chars", plaintext)
	}
	if token.TokenPrefix != plaintext[:AgentTokenPrefixLength] {
		t.Fatalf("token prefix = %q, want %q", token.TokenPrefix, plaintext[:AgentTokenPrefixLength])
	}
	if token.TokenHash != HashAgentToken(plaintext) || len(token.TokenHash) != 64 {
		t.Fatalf("token hash = %q, want sha256 of plaintext", token.TokenHash)
	}
	if token.UserID != user.ID || token.PermissionLevel != AgentPermissionOrganize ||
		!token.RequireSendApproval || token.DailySendLimit != 20 || token.CreatedAt == 0 {
		t.Fatalf("unexpected token: %+v", token)
	}
	if len(token.AllowedAccountIDs) != 2 || token.AllowedAccountIDs[0] != "acc-1" {
		t.Fatalf("allowed account ids = %v", token.AllowedAccountIDs)
	}

	// The database must not contain the plaintext anywhere.
	var storedPrefix, storedHash string
	if err := repo.db.QueryRowContext(ctx,
		`SELECT token_prefix, token_hash FROM agent_tokens WHERE user_id = ? AND id = ?`,
		user.ID, token.ID).Scan(&storedPrefix, &storedHash); err != nil {
		t.Fatalf("select stored token: %v", err)
	}
	if storedPrefix != token.TokenPrefix || storedHash != token.TokenHash {
		t.Fatalf("stored = %q/%q, want prefix/hash only", storedPrefix, storedHash)
	}
	var hits int
	if err := repo.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM agent_tokens WHERE token_prefix = ? OR token_hash = ?`,
		plaintext, plaintext).Scan(&hits); err != nil {
		t.Fatalf("count plaintext: %v", err)
	}
	if hits != 0 {
		t.Fatalf("plaintext token found in database %d times", hits)
	}
}

func TestCreateAgentTokenDefaultsAndValidation(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	user := mustUser(t, repo, "agent-defaults")

	created, err := repo.CreateAgentToken(ctx, user.ID, NewAgentToken{
		Name: "  Minimal  ", PermissionLevel: AgentPermissionRead,
	})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	token := created.Token
	if token.Name != "Minimal" || token.DailySendLimit != DefaultAgentDailySendLimit {
		t.Fatalf("defaults not applied: %+v", token)
	}
	if len(token.AllowedAccountIDs) != 1 || token.AllowedAccountIDs[0] != "*" {
		t.Fatalf("allowed account ids = %v, want [*]", token.AllowedAccountIDs)
	}
	if token.RequireSendApproval || token.ExpiresAt != 0 || token.RevokedAt != 0 || token.LastUsedAt != 0 {
		t.Fatalf("unexpected zero-value fields: %+v", token)
	}

	bad := []NewAgentToken{
		{Name: " ", PermissionLevel: AgentPermissionRead},
		{Name: "x", PermissionLevel: "admin"},
		{Name: "x", PermissionLevel: AgentPermissionRead, DailySendLimit: -1},
		{Name: "x", PermissionLevel: AgentPermissionRead, ExpiresAt: 1},
		{Name: "x", PermissionLevel: AgentPermissionRead, AllowedAccountIDs: []string{" "}},
	}
	for i, in := range bad {
		if _, err := repo.CreateAgentToken(ctx, user.ID, in); err == nil {
			t.Fatalf("case %d: expected validation error for %+v", i, in)
		}
	}
	if _, err := repo.CreateAgentToken(ctx, "", sampleAgentToken("no-user")); err == nil {
		t.Fatal("expected error for empty user id")
	}
}

func TestAgentTokenJSONHidesHash(t *testing.T) {
	repo := newTestRepo(t)
	user := mustUser(t, repo, "agent-json")
	created := mustAgentToken(t, repo, user.ID, "Cursor")

	raw, err := json.Marshal(created.Token)
	if err != nil {
		t.Fatalf("marshal token: %v", err)
	}
	body := string(raw)
	if strings.Contains(body, created.Token.TokenHash) || strings.Contains(body, "token_hash") {
		t.Fatalf("serialised token leaks hash: %s", body)
	}
	if strings.Contains(body, created.Plaintext) {
		t.Fatalf("serialised token leaks plaintext: %s", body)
	}
	if !strings.Contains(body, created.Token.TokenPrefix) {
		t.Fatalf("serialised token should expose prefix: %s", body)
	}
}

func TestAgentTokenByHashResolvesOwnerAndConfig(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	user := mustUser(t, repo, "agent-hash")
	created := mustAgentToken(t, repo, user.ID, "Hark")

	loaded, err := repo.AgentTokenByHash(ctx, HashAgentToken(created.Plaintext))
	if err != nil {
		t.Fatalf("AgentTokenByHash: %v", err)
	}
	if loaded.ID != created.Token.ID || loaded.UserID != user.ID {
		t.Fatalf("loaded = %+v, want id %s of user %s", loaded, created.Token.ID, user.ID)
	}
	if loaded.PermissionLevel != AgentPermissionOrganize || !loaded.RequireSendApproval ||
		loaded.DailySendLimit != 20 || len(loaded.AllowedAccountIDs) != 2 {
		t.Fatalf("config not restored: %+v", loaded)
	}
	if loaded.TokenHash != created.Token.TokenHash {
		t.Fatalf("hash mismatch: %q", loaded.TokenHash)
	}

	if _, err := repo.AgentTokenByHash(ctx, HashAgentToken("gy_pat_forged")); err == nil {
		t.Fatal("expected not-found for unknown hash")
	} else {
		wantErr(t, err, ErrNotFound)
	}
	if _, err := repo.AgentTokenByHash(ctx, "  "); err == nil {
		t.Fatal("expected invalid argument for empty hash")
	} else {
		wantErr(t, err, ErrInvalidArgument)
	}
}

func TestTouchAgentTokenLastUsed(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	user := mustUser(t, repo, "agent-touch")
	other := mustUser(t, repo, "agent-touch-other")
	created := mustAgentToken(t, repo, user.ID, "OpenClaw")

	if created.Token.LastUsedAt != 0 {
		t.Fatalf("fresh token last_used_at = %d, want 0", created.Token.LastUsedAt)
	}
	if err := repo.TouchAgentTokenLastUsed(ctx, user.ID, created.Token.ID); err != nil {
		t.Fatalf("TouchAgentTokenLastUsed: %v", err)
	}
	loaded, err := repo.AgentTokenByHash(ctx, created.Token.TokenHash)
	if err != nil {
		t.Fatalf("AgentTokenByHash: %v", err)
	}
	if loaded.LastUsedAt <= 0 {
		t.Fatalf("last_used_at = %d, want > 0", loaded.LastUsedAt)
	}

	// Another user cannot touch this token.
	wantErr(t, repo.TouchAgentTokenLastUsed(ctx, other.ID, created.Token.ID), ErrNotFound)
	if err := repo.TouchAgentTokenLastUsed(ctx, "", created.Token.ID); err == nil {
		t.Fatal("expected error for empty user id")
	}
}

func TestAgentTokenUserIsolation(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "agent-alice")
	bob := mustUser(t, repo, "agent-bob")
	aliceToken := mustAgentToken(t, repo, alice.ID, "Alice Agent")
	bobToken := mustAgentToken(t, repo, bob.ID, "Bob Agent")

	// Hash lookup is the authentication entry point: it returns the owner.
	loaded, err := repo.AgentTokenByHash(ctx, aliceToken.Token.TokenHash)
	if err != nil || loaded.UserID != alice.ID {
		t.Fatalf("alice lookup = %+v, %v", loaded, err)
	}
	loaded, err = repo.AgentTokenByHash(ctx, bobToken.Token.TokenHash)
	if err != nil || loaded.UserID != bob.ID {
		t.Fatalf("bob lookup = %+v, %v", loaded, err)
	}

	// Bob's user-scoped writes never reach Alice's row.
	wantErr(t, repo.TouchAgentTokenLastUsed(ctx, bob.ID, aliceToken.Token.ID), ErrNotFound)
	var lastUsed any
	if err := repo.db.QueryRowContext(ctx,
		`SELECT last_used_at FROM agent_tokens WHERE user_id = ? AND id = ?`,
		alice.ID, aliceToken.Token.ID).Scan(&lastUsed); err != nil {
		t.Fatalf("select alice token: %v", err)
	}
	if lastUsed != nil {
		t.Fatalf("alice last_used_at = %v, want NULL", lastUsed)
	}

	// Tokens are unique per hash and each user only sees their own rows.
	var aliceCount, bobCount int
	if err := repo.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM agent_tokens WHERE user_id = ?`, alice.ID).Scan(&aliceCount); err != nil {
		t.Fatalf("count alice: %v", err)
	}
	if err := repo.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM agent_tokens WHERE user_id = ?`, bob.ID).Scan(&bobCount); err != nil {
		t.Fatalf("count bob: %v", err)
	}
	if aliceCount != 1 || bobCount != 1 {
		t.Fatalf("token counts = %d/%d, want 1/1", aliceCount, bobCount)
	}
}

func TestNewAgentTokenPlaintextIsRandom(t *testing.T) {
	seen := make(map[string]struct{}, 64)
	for i := 0; i < 64; i++ {
		plaintext, err := newAgentTokenPlaintext()
		if err != nil {
			t.Fatalf("newAgentTokenPlaintext: %v", err)
		}
		if !strings.HasPrefix(plaintext, AgentTokenPrefix) || len(plaintext) != 39 {
			t.Fatalf("plaintext = %q", plaintext)
		}
		if _, dup := seen[plaintext]; dup {
			t.Fatalf("duplicate plaintext %q", plaintext)
		}
		seen[plaintext] = struct{}{}
	}
}
