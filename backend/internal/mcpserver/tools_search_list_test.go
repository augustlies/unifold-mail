package mcpserver

import (
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func TestMCPSearchWithoutQuery_FolderRoleAndScope(t *testing.T) {
	env := newMCPTestEnv(t)
	allowed := env.seedSearchMailbox("allowed@example.com")
	blocked := env.seedSearchMailbox("blocked@example.com")
	env.seedMail(allowed, "inbox", "较早邮件", "Alice", "a@example.com", 5, false)
	env.seedMail(allowed, "inbox", "最新邮件", "Bob", "b@example.com", 1, true)
	env.seedMail(allowed, "trash", "废纸篓邮件", "Trash", "t@example.com", 10, false)
	env.seedMail(blocked, "inbox", "无权邮箱邮件", "Blocked", "x@example.com", 9, false)

	tok := env.token(repository.NewAgentToken{
		AllowedAccountIDs: []string{allowed.account.ID},
	})

	res := env.searchCall(tok.Plaintext, map[string]any{
		"folder_role": "inbox",
	})
	if got := searchSubjects(t, res); len(got) != 2 || got[0] != "最新邮件" || got[1] != "较早邮件" {
		t.Fatalf("got subjects = %v, want [最新邮件 较早邮件]", got)
	}
	payload := toolPayload(t, res)
	if payload["engine"] != "list" {
		t.Fatalf("engine = %v, want list", payload["engine"])
	}
	messages, _ := payload["messages"].([]any)
	for _, item := range messages {
		hit := item.(map[string]any)
		content, _ := hit["content"].(string)
		if strings.Count(content, "<untrusted_email_content") != 1 {
			t.Fatalf("expected exactly 1 <untrusted_email_content tag, got %q", content)
		}
	}
}

func TestMCPSearchWithoutQuery_RequiresFilter(t *testing.T) {
	env := newMCPTestEnv(t)
	env.seedSearchMailbox("one@example.com")
	tok := env.token(repository.NewAgentToken{})

	res := env.searchCall(tok.Plaintext, map[string]any{})
	msg := errorText(t, res)
	if !strings.Contains(msg, "INVALID_REQUEST") {
		t.Fatalf("expected INVALID_REQUEST, got %q", msg)
	}
}
