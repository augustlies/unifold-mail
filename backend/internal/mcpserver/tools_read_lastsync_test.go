package mcpserver

import (
	"context"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func TestListAccountsLastSynced(t *testing.T) {
	env := newMCPTestEnv(t)
	ctx := context.Background()

	acc := env.seedAccount("sync@example.com", "Synced", false, []repository.NewFolder{
		{RemoteName: "INBOX", DisplayName: "Inbox", Role: "inbox", SyncEnabled: true},
	})
	const syncedAt = int64(1794558600000)
	if err := env.repo.MarkAccountSynced(ctx, env.userID, acc.ID, syncedAt); err != nil {
		t.Fatalf("MarkAccountSynced: %v", err)
	}

	tok := env.token(repository.NewAgentToken{AllowedAccountIDs: []string{acc.ID}})
	session, _ := env.initialize(tok.Plaintext)
	payload := toolPayload(t, env.callTool(tok.Plaintext, session, ToolListAccounts, `{}`))

	accounts, _ := payload["accounts"].([]any)
	if len(accounts) != 1 {
		t.Fatalf("accounts count = %d, want 1", len(accounts))
	}
	first, _ := accounts[0].(map[string]any)
	if first["last_synced_at"] != float64(syncedAt) {
		t.Fatalf("last_synced_at = %v, want %d", first["last_synced_at"], syncedAt)
	}
}
