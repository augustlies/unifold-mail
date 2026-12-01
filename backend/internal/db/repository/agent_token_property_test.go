package repository

import (
	"context"
	"encoding/json"
	"errors"
	"math/rand"
	"strings"
	"testing"
	"unicode"
)

// P-TOKEN-REPO-1: for random valid and invalid inputs, CreateAgentToken
//   - issues gy_pat_ + 32 Base62 characters, stores only the 12-character
//     prefix and the SHA-256 of the full token (the plaintext is nowhere in
//     the row or in the JSON form of the token);
//   - normalises the whitelist (trimmed, de-duplicated, empty means "*") and
//     refuses blank ids, unknown levels, negative limits and past expiry;
//   - round-trips through AgentTokenByHash, and a different token's hash,
//     or a user id of another tenant, never resolves it for management calls.
func TestPropertyCreateAgentTokenInvariants(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	owner, other := mustUser(t, repo, "pbt-owner"), mustUser(t, repo, "pbt-other")
	const base62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

	pbtCheck(t, "create token", 80, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		in := NewAgentToken{
			Name:                pick(r, []string{"bot", "  padded  ", "中文名", "bot2", "bot3", "bot4", " "}),
			PermissionLevel:     pick(r, []string{AgentPermissionRead, AgentPermissionOrganize, AgentPermissionSend, AgentPermissionRead, AgentPermissionSend, AgentPermissionOrganize, "admin", "SEND"}),
			RequireSendApproval: r.Intn(2) == 0,
			DailySendLimit:      r.Intn(8) - 1, // -1..6
		}
		var wantIDs []string
		blank := false
		seen := map[string]bool{}
		for i, n := 0, r.Intn(5); i < n; i++ {
			id := pick(r, []string{"acc-1", " acc-1 ", "acc-2", "*", "alice@163.com", "acc-3", "acc-4", "acc-5", " "})
			in.AllowedAccountIDs = append(in.AllowedAccountIDs, id)
			switch trimmed := strings.TrimSpace(id); {
			case trimmed == "":
				blank = true
			case !seen[trimmed]:
				seen[trimmed] = true
				wantIDs = append(wantIDs, trimmed)
			}
		}
		if len(in.AllowedAccountIDs) == 0 {
			wantIDs = []string{"*"}
		}
		valid := strings.TrimSpace(in.Name) != "" && ValidAgentPermission(in.PermissionLevel) && !blank && in.DailySendLimit >= 0

		created, err := repo.CreateAgentToken(ctx, owner.ID, in)
		if !valid {
			return errors.Is(err, ErrInvalidArgument) && created == nil
		}
		if err != nil {
			t.Logf("unexpected error for %+v: %v", in, err)
			return false
		}
		plain, tok := created.Plaintext, created.Token
		if !strings.HasPrefix(plain, AgentTokenPrefix) || len(plain) != len(AgentTokenPrefix)+32 ||
			strings.Trim(plain[len(AgentTokenPrefix):], base62) != "" {
			t.Logf("bad plaintext shape %q", plain)
			return false
		}
		if tok.TokenPrefix != plain[:AgentTokenPrefixLength] || tok.TokenHash != HashAgentToken(plain) ||
			strings.Contains(tok.TokenHash, plain) || tok.UserID != owner.ID {
			return false
		}
		if strings.Join(tok.AllowedAccountIDs, "|") != strings.Join(wantIDs, "|") {
			t.Logf("allowed ids %v, want %v", tok.AllowedAccountIDs, wantIDs)
			return false
		}
		if want := defaultInt(in.DailySendLimit, DefaultAgentDailySendLimit); tok.DailySendLimit != want {
			return false
		}

		// The credential fingerprint and the plaintext never serialise.
		raw, err := json.Marshal(tok)
		if err != nil || strings.Contains(string(raw), plain) || strings.Contains(string(raw), tok.TokenHash) ||
			strings.Contains(string(raw), "token_hash") {
			t.Logf("token JSON leaks credential data: %s", raw)
			return false
		}
		var hits int
		if err := repo.db.QueryRowContext(ctx,
			`SELECT COUNT(*) FROM agent_tokens WHERE token_prefix = ? OR token_hash = ? OR name = ?`,
			plain, plain, plain).Scan(&hits); err != nil || hits != 0 {
			return false
		}

		loaded, err := repo.AgentTokenByHash(ctx, HashAgentToken(plain))
		if err != nil || loaded.ID != tok.ID || loaded.UserID != owner.ID {
			return false
		}
		// A token one character away from the issued one resolves to nothing.
		forged := plain[:len(plain)-1] + string(pick(r, []rune(strings.ReplaceAll(base62, plain[len(plain)-1:], ""))))
		if _, err := repo.AgentTokenByHash(ctx, HashAgentToken(forged)); !errors.Is(err, ErrNotFound) {
			return false
		}
		// Management calls are tenant-scoped: another user cannot revoke it.
		if err := repo.RevokeAgentToken(ctx, other.ID, tok.ID); err == nil {
			return false
		}
		again, err := repo.AgentTokenByHash(ctx, tok.TokenHash)
		return err == nil && again.RevokedAt == 0 && !strings.ContainsFunc(plain, unicode.IsSpace)
	})
}

func TestPropertyAgentTokenPlaintextsAreUnique(t *testing.T) {
	seen := map[string]bool{}
	pbtCheck(t, "unique tokens", 300, func(int64) bool {
		plain, err := newAgentTokenPlaintext()
		if err != nil || seen[plain] {
			return false
		}
		seen[plain] = true
		return true
	})
}
