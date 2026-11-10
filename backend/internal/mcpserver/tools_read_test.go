package mcpserver

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// seedAccount creates one mailbox with folders for the test user.
func (e *mcpTestEnv) seedAccount(email, displayName string, receiveOnly bool, folders []repository.NewFolder) *repository.Account {
	e.t.Helper()
	ctx := context.Background()
	account, err := e.repo.CreateAccount(ctx, e.userID, repository.NewAccount{
		EmailAddress:        email,
		DisplayName:         displayName,
		IMAPHost:            "imap.example.com",
		IMAPUsername:        email,
		SMTPHost:            "smtp.example.com",
		SMTPUsername:        email,
		EncryptedCredential: "sealed-credential-blob",
		EncryptedDEK:        "sealed-dek-blob",
		ReceiveOnly:         receiveOnly,
	})
	if err != nil {
		e.t.Fatalf("CreateAccount: %v", err)
	}
	if len(folders) > 0 {
		if _, err := e.repo.UpsertFolders(ctx, e.userID, account.ID, folders); err != nil {
			e.t.Fatalf("UpsertFolders: %v", err)
		}
	}
	return account
}

// callTool runs one tools/call on /mcp and returns the decoded result.
func (e *mcpTestEnv) callTool(bearer, session, name, arguments string) map[string]any {
	e.t.Helper()
	body := `{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"` + name + `","arguments":` + arguments + `}}`
	_, out := e.rpc(bearer, session, body)
	result, ok := out["result"].(map[string]any)
	if !ok {
		e.t.Fatalf("tools/call %s returned no result: %v", name, out)
	}
	return result
}

// toolPayload decodes the JSON text content of a tool result.
func toolPayload(t *testing.T, result map[string]any) map[string]any {
	t.Helper()
	content, _ := result["content"].([]any)
	if len(content) == 0 {
		t.Fatalf("tool result has no content: %v", result)
	}
	first, _ := content[0].(map[string]any)
	text, _ := first["text"].(string)
	var payload map[string]any
	if err := json.Unmarshal([]byte(text), &payload); err != nil {
		t.Fatalf("decode tool payload %q: %v", text, err)
	}
	return payload
}

// accountEmails returns the email addresses of a list_accounts payload.
func accountEmails(t *testing.T, payload map[string]any) []string {
	t.Helper()
	accounts, _ := payload["accounts"].([]any)
	emails := make([]string, 0, len(accounts))
	for _, item := range accounts {
		account, _ := item.(map[string]any)
		email, _ := account["email_address"].(string)
		emails = append(emails, email)
	}
	return emails
}

// assertNoCredentialKeys walks every key of the payload and fails on any
// credential-looking field name.
func assertNoCredentialKeys(t *testing.T, value any, path string) {
	t.Helper()
	switch v := value.(type) {
	case map[string]any:
		for key, item := range v {
			lower := strings.ToLower(key)
			for _, banned := range []string{"credential", "password", "passwd", "token", "secret",
				"dek", "master_key", "masterkey", "totp", "oauth", "imap_username", "smtp_username",
				"imap_host", "smtp_host", "encrypted"} {
				if strings.Contains(lower, banned) {
					t.Fatalf("payload key %q at %s looks like a credential field", key, path)
				}
			}
			assertNoCredentialKeys(t, item, path+"."+key)
		}
	case []any:
		for i, item := range v {
			assertNoCredentialKeys(t, item, path+"[]")
			_ = i
		}
	}
}

func TestMCPReadListAccountsFields(t *testing.T) {
	env := newMCPTestEnv(t)
	account := env.seedAccount("inbox@example.com", "主邮箱", true, []repository.NewFolder{
		{RemoteName: "INBOX", DisplayName: "收件箱", Role: "inbox", SyncEnabled: true},
		{RemoteName: "Archive", DisplayName: "归档", Role: "archive", SyncEnabled: false},
		{RemoteName: "Trash", DisplayName: "垃圾箱", Role: "trash", SyncEnabled: true},
	})
	tok := env.token(repository.NewAgentToken{})
	session, _ := env.initialize(tok.Plaintext)

	payload := toolPayload(t, env.callTool(tok.Plaintext, session, ToolListAccounts, `{}`))
	if payload["count"] != float64(1) {
		t.Fatalf("count = %v, want 1", payload["count"])
	}
	accounts, _ := payload["accounts"].([]any)
	first, _ := accounts[0].(map[string]any)
	if first["id"] != account.ID || first["email_address"] != "inbox@example.com" ||
		first["display_name"] != "主邮箱" || first["receive_only"] != true {
		t.Fatalf("account fields = %v", first)
	}
	summary, _ := first["folder_summary"].(map[string]any)
	// Trash is hidden from Agent callers, so only INBOX and Archive count.
	if summary["total_folders"] != float64(2) || summary["synced_folders"] != float64(1) {
		t.Fatalf("folder_summary = %v", summary)
	}
	assertNoCredentialKeys(t, payload, "payload")
	raw, _ := json.Marshal(payload)
	for _, leak := range []string{"sealed-credential-blob", "sealed-dek-blob", "imap.example.com", "smtp.example.com"} {
		if strings.Contains(string(raw), leak) {
			t.Fatalf("payload leaks %q: %s", leak, raw)
		}
	}
}

func TestMCPReadListAccountsWhitelist(t *testing.T) {
	env := newMCPTestEnv(t)
	allowed := env.seedAccount("allowed@example.com", "允许", false, nil)
	env.seedAccount("other@example.com", "其他", false, nil)

	scoped := env.token(repository.NewAgentToken{AllowedAccountIDs: []string{allowed.ID}})
	session, _ := env.initialize(scoped.Plaintext)
	payload := toolPayload(t, env.callTool(scoped.Plaintext, session, ToolListAccounts, `{}`))
	if emails := accountEmails(t, payload); len(emails) != 1 || emails[0] != "allowed@example.com" {
		t.Fatalf("whitelisted emails = %v", emails)
	}

	all := env.token(repository.NewAgentToken{Name: "all", AllowedAccountIDs: []string{"*"}})
	session, _ = env.initialize(all.Plaintext)
	payload = toolPayload(t, env.callTool(all.Plaintext, session, ToolListAccounts, `{}`))
	if emails := accountEmails(t, payload); len(emails) != 2 {
		t.Fatalf("wildcard emails = %v, want both mailboxes", emails)
	}
}

func TestMCPReadListAccountsAudited(t *testing.T) {
	env := newMCPTestEnv(t)
	env.seedAccount("audit@example.com", "审计", false, nil)
	tok := env.token(repository.NewAgentToken{})
	session, _ := env.initialize(tok.Plaintext)
	env.callTool(tok.Plaintext, session, ToolListAccounts, `{}`)

	var found *repository.AuditEntry
	for _, entry := range env.audits() {
		if entry.Action == ToolListAccounts {
			copied := entry
			found = &copied
		}
	}
	if found == nil {
		t.Fatalf("no audit row for %s", ToolListAccounts)
	}
	if found.ActorType != repository.ActorAgentToken || found.ActorID != tok.Token.ID {
		t.Fatalf("audit actor = %s/%s", found.ActorType, found.ActorID)
	}
	if strings.Contains(found.DetailJSON, tok.Plaintext) {
		t.Fatalf("audit detail leaks the token: %s", found.DetailJSON)
	}
}

func TestMCPReadListAccountsPermission(t *testing.T) {
	env := newMCPTestEnv(t)
	env.seedAccount("perm@example.com", "权限", false, nil)
	for _, level := range []string{repository.AgentPermissionRead, repository.AgentPermissionOrganize, repository.AgentPermissionSend} {
		tok := env.token(repository.NewAgentToken{Name: "level-" + level, PermissionLevel: level})
		session, _ := env.initialize(tok.Plaintext)
		result := env.callTool(tok.Plaintext, session, ToolListAccounts, `{}`)
		if result["isError"] == true {
			t.Fatalf("%s token could not call %s: %v", level, ToolListAccounts, result)
		}
		if emails := accountEmails(t, toolPayload(t, result)); len(emails) != 1 {
			t.Fatalf("%s token emails = %v", level, emails)
		}
	}
}

func TestMCPReadToolsListed(t *testing.T) {
	env := newMCPTestEnv(t)
	tok := env.token(repository.NewAgentToken{})
	session, _ := env.initialize(tok.Plaintext)
	_, out := env.rpc(tok.Plaintext, session, `{"jsonrpc":"2.0","id":4,"method":"tools/list"}`)
	result, _ := out["result"].(map[string]any)
	tools, _ := result["tools"].([]any)
	names := map[string]bool{}
	for _, item := range tools {
		tool, _ := item.(map[string]any)
		name, _ := tool["name"].(string)
		names[name] = true
	}
	for _, want := range []string{ToolListAccounts, ToolSearchEmails} {
		if !names[want] {
			t.Fatalf("tools/list = %v, missing %s", tools, want)
		}
	}
}
