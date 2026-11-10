package mcpserver

import (
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// organizeAuditRows returns the organize_emails audit rows keyed by id.
func (e *mcpTestEnv) organizeAuditRows() map[int64]repository.AuditEntry {
	e.t.Helper()
	rows := map[int64]repository.AuditEntry{}
	for _, entry := range e.audits() {
		if entry.Action == ToolOrganizeEmails {
			rows[entry.ID] = entry
		}
	}
	return rows
}

// TestMCPWriteRefusalsAudited checks every refused organize_emails call
// (permission, permanent delete, whitelist, trash/junk, invalid request)
// still writes exactly one sanitized agent_token audit row with the reason.
func TestMCPWriteRefusalsAudited(t *testing.T) {
	env := newMCPTestEnv(t)
	env.withWriter()
	allowed := env.seedSearchMailbox("allowed@example.com")
	other := env.seedSearchMailbox("other@example.com")
	mine := env.seedMail(allowed, "inbox", "白名单内", "张三", "zhang@example.com", 1, false)
	theirs := env.seedMail(other, "inbox", "白名单外", "李四", "li@example.com", 1, false)
	trashed := env.seedMail(allowed, "trash", "废纸篓", "张三", "zhang@example.com", 1, false)
	reader := env.token(repository.NewAgentToken{})
	organizer := env.token(repository.NewAgentToken{PermissionLevel: repository.AgentPermissionOrganize,
		AllowedAccountIDs: []string{allowed.account.ID}})

	cases := []struct {
		name  string
		token *repository.CreatedAgentToken
		args  map[string]any
		code  string
		msgID string
	}{
		{"read token", reader, map[string]any{"message_ids": []string{mine.ID}, "actions": []string{"mark_read"}},
			middleware.ErrCodeAgentForbiddenPermission, mine.ID},
		{"permanent delete", organizer, map[string]any{"message_ids": []string{mine.ID},
			"actions": []string{"mark_read", "delete_permanently"}}, middleware.ErrCodeAgentForbiddenPermanentDelete, mine.ID},
		{"outside whitelist", organizer, map[string]any{"message_ids": []string{mine.ID, theirs.ID},
			"actions": []string{"star"}}, middleware.ErrCodeAgentForbiddenAccount, theirs.ID},
		{"trash message", organizer, map[string]any{"message_ids": []string{trashed.ID},
			"actions": []string{"mark_read"}}, middleware.ErrCodeAgentForbiddenFolder, trashed.ID},
		{"move to junk", organizer, map[string]any{"message_ids": []string{mine.ID}, "actions": []string{"move"},
			"target_folder_id": allowed.folders["junk"]}, middleware.ErrCodeAgentForbiddenFolder, mine.ID},
		{"unknown action", organizer, map[string]any{"message_ids": []string{mine.ID},
			"actions": []string{"explode"}}, "INVALID_REQUEST", mine.ID},
		{"unknown message", organizer, map[string]any{"message_ids": []string{"no-such-message"},
			"actions": []string{"star"}}, "NOT_FOUND", "no-such-message"},
	}
	for _, tc := range cases {
		before := env.organizeAuditRows()
		if text := errorText(t, env.organizeCall(tc.token.Plaintext, tc.args)); !strings.HasPrefix(text, tc.code) {
			t.Fatalf("%s: error = %q, want %s", tc.name, text, tc.code)
		}
		var fresh []repository.AuditEntry
		for id, entry := range env.organizeAuditRows() {
			if _, old := before[id]; !old {
				fresh = append(fresh, entry)
			}
		}
		if len(fresh) != 1 {
			t.Fatalf("%s: new organize_emails audit rows = %d, want 1", tc.name, len(fresh))
		}
		row := fresh[0]
		if row.ActorType != repository.ActorAgentToken || row.ActorID != tc.token.Token.ID {
			t.Fatalf("%s: actor = %s/%s", tc.name, row.ActorType, row.ActorID)
		}
		for _, want := range []string{`"is_error":true`, tc.code, tc.msgID} {
			if !strings.Contains(row.DetailJSON, want) {
				t.Fatalf("%s: detail misses %s: %s", tc.name, want, row.DetailJSON)
			}
		}
		if strings.Contains(row.DetailJSON, tc.token.Plaintext) {
			t.Fatalf("%s: detail leaks the token: %s", tc.name, row.DetailJSON)
		}
	}
	env.assertUntouched(allowed, "inbox", mine)
	env.assertUntouched(other, "inbox", theirs)
}
