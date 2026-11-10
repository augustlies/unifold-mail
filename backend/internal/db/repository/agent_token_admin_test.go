package repository

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// mustAgentTokenAccount creates one mailbox for userID and returns its id, so
// outbound_approvals rows can satisfy the from_account_id foreign key.
func mustAgentTokenAccount(t *testing.T, repo *Repository, userID, email string) string {
	t.Helper()
	return mustApprovalAccount(t, repo, userID, email)
}

// insertApprovalRow writes one outbound_approvals row directly: this card must
// not depend on the approval repository's own creation path.
func insertApprovalRow(t *testing.T, repo *Repository, userID, tokenID, accountID, status string, createdAt int64) {
	t.Helper()
	_, err := repo.db.ExecContext(context.Background(), `
		INSERT INTO outbound_approvals (id, user_id, agent_token_id, from_account_id,
			to_json, cc_json, bcc_json, subject, body_text, body_html,
			in_reply_to_message_id, status, error_message, created_at, reviewed_at)
		VALUES (?, ?, ?, ?, '["to@example.com"]', '[]', '[]', 's', 'b', '',
			NULL, ?, '', ?, NULL)`,
		newID(), userID, nullString(tokenID), accountID, status, createdAt)
	if err != nil {
		t.Fatalf("insert approval row (%s): %v", status, err)
	}
}

func TestAgentTokenListNewestFirstWithoutPlaintext(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	user := mustUser(t, repo, "agent-list")
	other := mustUser(t, repo, "agent-list-other")

	first := mustAgentToken(t, repo, user.ID, "First")
	second := mustAgentToken(t, repo, user.ID, "Second")
	third := mustAgentToken(t, repo, user.ID, "Third")
	foreign := mustAgentToken(t, repo, other.ID, "Foreign")

	tokens, err := repo.ListAgentTokens(ctx, user.ID)
	if err != nil {
		t.Fatalf("ListAgentTokens: %v", err)
	}
	if len(tokens) != 3 {
		t.Fatalf("listed %d tokens, want 3", len(tokens))
	}
	wantOrder := []string{third.Token.ID, second.Token.ID, first.Token.ID}
	for i, want := range wantOrder {
		if tokens[i].ID != want {
			t.Fatalf("token %d = %s, want %s (created_at desc)", i, tokens[i].ID, want)
		}
		if tokens[i].UserID != user.ID {
			t.Fatalf("token %d belongs to %s, want %s", i, tokens[i].UserID, user.ID)
		}
	}
	for _, token := range tokens {
		if token.ID == foreign.Token.ID {
			t.Fatal("list leaked another user's token")
		}
		if token.TokenHash == "" {
			t.Fatal("stored hash should still be loaded for internal use")
		}
	}

	raw, err := json.Marshal(tokens)
	if err != nil {
		t.Fatalf("marshal tokens: %v", err)
	}
	body := string(raw)
	for _, created := range []*CreatedAgentToken{first, second, third} {
		if strings.Contains(body, created.Plaintext) {
			t.Fatalf("list leaks plaintext token: %s", body)
		}
		if strings.Contains(body, created.Token.TokenHash) || strings.Contains(body, "token_hash") {
			t.Fatalf("list leaks token hash: %s", body)
		}
	}
	if !strings.Contains(body, third.Token.TokenPrefix) {
		t.Fatalf("list should expose the display prefix: %s", body)
	}

	if _, err := repo.ListAgentTokens(ctx, "  "); err == nil {
		t.Fatal("expected invalid argument for empty user id")
	} else {
		wantErr(t, err, ErrInvalidArgument)
	}
}

func TestAgentTokenUpdateIsPartial(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	user := mustUser(t, repo, "agent-patch")
	created := mustAgentToken(t, repo, user.ID, "Claude Desktop")

	limit := 7
	updated, err := repo.UpdateAgentToken(ctx, user.ID, created.Token.ID, AgentTokenPatch{DailySendLimit: &limit})
	if err != nil {
		t.Fatalf("UpdateAgentToken(daily limit): %v", err)
	}
	if updated.DailySendLimit != 7 {
		t.Fatalf("daily_send_limit = %d, want 7", updated.DailySendLimit)
	}
	if updated.Name != "Claude Desktop" || updated.PermissionLevel != AgentPermissionOrganize ||
		!updated.RequireSendApproval || len(updated.AllowedAccountIDs) != 2 ||
		updated.AllowedAccountIDs[0] != "acc-1" || updated.TokenPrefix != created.Token.TokenPrefix ||
		updated.TokenHash != created.Token.TokenHash || updated.CreatedAt != created.Token.CreatedAt {
		t.Fatalf("partial update reset other fields: %+v", updated)
	}

	name := "  Cursor  "
	level := AgentPermissionSend
	allowed := []string{"acc-9", "acc-9", " acc-8 "}
	approval := false
	expires := nowMillis() + 3_600_000
	updated, err = repo.UpdateAgentToken(ctx, user.ID, created.Token.ID, AgentTokenPatch{
		Name: &name, PermissionLevel: &level, AllowedAccountIDs: &allowed,
		RequireSendApproval: &approval, ExpiresAt: &expires,
	})
	if err != nil {
		t.Fatalf("UpdateAgentToken(full patch): %v", err)
	}
	if updated.Name != "Cursor" || updated.PermissionLevel != AgentPermissionSend ||
		updated.RequireSendApproval || updated.ExpiresAt != expires || updated.DailySendLimit != 7 {
		t.Fatalf("unexpected patched token: %+v", updated)
	}
	if len(updated.AllowedAccountIDs) != 2 || updated.AllowedAccountIDs[0] != "acc-9" ||
		updated.AllowedAccountIDs[1] != "acc-8" {
		t.Fatalf("allowed account ids = %v, want deduplicated [acc-9 acc-8]", updated.AllowedAccountIDs)
	}

	// Clearing the expiry is allowed and keeps every other field.
	clear := int64(0)
	updated, err = repo.UpdateAgentToken(ctx, user.ID, created.Token.ID, AgentTokenPatch{ExpiresAt: &clear})
	if err != nil {
		t.Fatalf("UpdateAgentToken(clear expiry): %v", err)
	}
	if updated.ExpiresAt != 0 || updated.Name != "Cursor" || updated.DailySendLimit != 7 {
		t.Fatalf("clearing expiry changed other fields: %+v", updated)
	}

	// The persisted row matches what the update returned.
	loaded, err := repo.AgentTokenByHash(ctx, created.Token.TokenHash)
	if err != nil {
		t.Fatalf("AgentTokenByHash: %v", err)
	}
	if loaded.Name != "Cursor" || loaded.PermissionLevel != AgentPermissionSend || loaded.DailySendLimit != 7 {
		t.Fatalf("stored token = %+v, want patched values", loaded)
	}
}

func TestAgentTokenUpdateValidationAndIsolation(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "agent-patch-alice")
	bob := mustUser(t, repo, "agent-patch-bob")
	token := mustAgentToken(t, repo, alice.ID, "Alice Agent")

	blank, badLevel, negative, past := "  ", "admin", -1, int64(1)
	badPatches := []AgentTokenPatch{
		{},
		{Name: &blank},
		{PermissionLevel: &badLevel},
		{DailySendLimit: &negative},
		{ExpiresAt: &past},
		{AllowedAccountIDs: &[]string{" "}},
	}
	for i, patch := range badPatches {
		if _, err := repo.UpdateAgentToken(ctx, alice.ID, token.Token.ID, patch); err == nil {
			t.Fatalf("case %d: expected validation error", i)
		} else {
			wantErr(t, err, ErrInvalidArgument)
		}
	}

	// Bob cannot patch or read Alice's token, and Alice's row is untouched.
	name := "Hijacked"
	if _, err := repo.UpdateAgentToken(ctx, bob.ID, token.Token.ID, AgentTokenPatch{Name: &name}); err == nil {
		t.Fatal("expected not-found when another user patches the token")
	} else {
		wantErr(t, err, ErrNotFound)
	}
	loaded, err := repo.AgentTokenByHash(ctx, token.Token.TokenHash)
	if err != nil {
		t.Fatalf("AgentTokenByHash: %v", err)
	}
	if loaded.Name != "Alice Agent" {
		t.Fatalf("token name = %q, want unchanged", loaded.Name)
	}
	if _, err := repo.UpdateAgentToken(ctx, "", token.Token.ID, AgentTokenPatch{Name: &name}); err == nil {
		t.Fatal("expected invalid argument for empty user id")
	}
}

func TestAgentTokenRevokeIsIdempotent(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "agent-revoke-alice")
	bob := mustUser(t, repo, "agent-revoke-bob")
	token := mustAgentToken(t, repo, alice.ID, "Revocable")

	if err := repo.RevokeAgentToken(ctx, alice.ID, token.Token.ID); err != nil {
		t.Fatalf("RevokeAgentToken: %v", err)
	}
	first, err := repo.AgentTokenByHash(ctx, token.Token.TokenHash)
	if err != nil {
		t.Fatalf("AgentTokenByHash: %v", err)
	}
	if first.RevokedAt <= 0 {
		t.Fatalf("revoked_at = %d, want > 0", first.RevokedAt)
	}

	// Revoking twice succeeds and keeps the first timestamp.
	if err := repo.RevokeAgentToken(ctx, alice.ID, token.Token.ID); err != nil {
		t.Fatalf("second RevokeAgentToken: %v", err)
	}
	second, err := repo.AgentTokenByHash(ctx, token.Token.TokenHash)
	if err != nil {
		t.Fatalf("AgentTokenByHash: %v", err)
	}
	if second.RevokedAt != first.RevokedAt {
		t.Fatalf("revoked_at = %d, want first revocation %d", second.RevokedAt, first.RevokedAt)
	}

	// Another user cannot revoke it, and an unknown id is not found.
	wantErr(t, repo.RevokeAgentToken(ctx, bob.ID, token.Token.ID), ErrNotFound)
	wantErr(t, repo.RevokeAgentToken(ctx, alice.ID, "missing-token"), ErrNotFound)
	if err := repo.RevokeAgentToken(ctx, "", token.Token.ID); err == nil {
		t.Fatal("expected invalid argument for empty user id")
	} else {
		wantErr(t, err, ErrInvalidArgument)
	}
}

func TestAgentTokenCountTodaySentByToken(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "agent-count-alice")
	bob := mustUser(t, repo, "agent-count-bob")
	accountID := mustAgentTokenAccount(t, repo, alice.ID, "alice@163.com")
	token := mustAgentToken(t, repo, alice.ID, "Sender")
	otherToken := mustAgentToken(t, repo, alice.ID, "Other Sender")

	dayStart := int64(1_700_000_000_000)
	insertApprovalRow(t, repo, alice.ID, token.Token.ID, accountID, ApprovalStatusAutoSent, dayStart)
	insertApprovalRow(t, repo, alice.ID, token.Token.ID, accountID, ApprovalStatusApprovedSent, dayStart+1)
	insertApprovalRow(t, repo, alice.ID, token.Token.ID, accountID, ApprovalStatusPending, dayStart+2)
	insertApprovalRow(t, repo, alice.ID, token.Token.ID, accountID, ApprovalStatusRejected, dayStart+3)
	insertApprovalRow(t, repo, alice.ID, token.Token.ID, accountID, ApprovalStatusFailed, dayStart+4)
	// Previous day: outside the window.
	insertApprovalRow(t, repo, alice.ID, token.Token.ID, accountID, ApprovalStatusAutoSent, dayStart-1)
	// Another token of the same user must not be counted.
	insertApprovalRow(t, repo, alice.ID, otherToken.Token.ID, accountID, ApprovalStatusAutoSent, dayStart+5)

	count, err := repo.CountTodaySentByToken(ctx, alice.ID, token.Token.ID, dayStart)
	if err != nil {
		t.Fatalf("CountTodaySentByToken: %v", err)
	}
	if count != 2 {
		t.Fatalf("count = %d, want 2 (auto_sent + approved_sent only)", count)
	}

	// The boundary is inclusive: a row created exactly at dayStart counts, one
	// millisecond earlier does not.
	count, err = repo.CountTodaySentByToken(ctx, alice.ID, token.Token.ID, dayStart-1)
	if err != nil {
		t.Fatalf("CountTodaySentByToken(boundary): %v", err)
	}
	if count != 3 {
		t.Fatalf("count = %d, want 3 when the window starts one ms earlier", count)
	}
	count, err = repo.CountTodaySentByToken(ctx, alice.ID, token.Token.ID, dayStart+1)
	if err != nil {
		t.Fatalf("CountTodaySentByToken(later start): %v", err)
	}
	if count != 1 {
		t.Fatalf("count = %d, want 1 when the window starts after the first send", count)
	}

	// Cross-user isolation: Bob sees nothing for Alice's token.
	count, err = repo.CountTodaySentByToken(ctx, bob.ID, token.Token.ID, dayStart)
	if err != nil {
		t.Fatalf("CountTodaySentByToken(bob): %v", err)
	}
	if count != 0 {
		t.Fatalf("bob count = %d, want 0", count)
	}

	if _, err := repo.CountTodaySentByToken(ctx, "", token.Token.ID, dayStart); err == nil {
		t.Fatal("expected invalid argument for empty user id")
	} else {
		wantErr(t, err, ErrInvalidArgument)
	}
	if _, err := repo.CountTodaySentByToken(ctx, alice.ID, " ", dayStart); err == nil {
		t.Fatal("expected invalid argument for empty token id")
	} else {
		wantErr(t, err, ErrInvalidArgument)
	}
	if _, err := repo.CountTodaySentByToken(ctx, alice.ID, token.Token.ID, -1); err == nil {
		t.Fatal("expected invalid argument for negative day start")
	} else {
		wantErr(t, err, ErrInvalidArgument)
	}
}
