package api_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// M4-T10b: an agent token issued through the human session reads a malicious
// mail over MCP and HTTP; both channels return the same sanitized, framed text,
// and trash/junk, foreign mailboxes and audit rows are enforced end to end.

const (
	m4OpenTagPrefix = "<untrusted_email_content warning="
	m4CloseTag      = "</untrusted_email_content>"
	m4MaliciousSubj = "Quarterly report"
)

// m4AgentGet sends one GET with the agent token as Bearer and no cookies.
func (e *m2Env) m4AgentGet(token, path string) *httptest.ResponseRecorder {
	e.t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	e.handler.ServeHTTP(rec, req)
	return rec
}

// m4FirstMessageID returns the id of the first message of the human list path.
func (e *m2Env) m4FirstMessageID(t *testing.T, path, subject string) string {
	t.Helper()
	items, _ := e.data(e.call(http.MethodGet, path, nil, nil), http.StatusOK)["messages"].([]any)
	for _, item := range items {
		if m, _ := item.(map[string]any); m["subject"] == subject {
			id, _ := m["id"].(string)
			return id
		}
	}
	t.Fatalf("%s: no message %q in %v", path, subject, items)
	return ""
}

// m4AssertSanitized checks hidden text removal, escaped forged tags and one frame.
func m4AssertSanitized(t *testing.T, channel, content string) {
	t.Helper()
	for _, hidden := range []string{m4HiddenDisplayNone, m4HiddenZeroFont, m4HiddenWhiteText, "font-size:0px"} {
		if strings.Contains(content, hidden) {
			t.Fatalf("%s content leaks hidden text %q:\n%s", channel, hidden, content)
		}
	}
	if !strings.Contains(content, m4VisibleText) || !strings.Contains(content, m4EscapedCloseTag) {
		t.Fatalf("%s content lacks visible text or escaped forged tag:\n%s", channel, content)
	}
	if strings.Count(content, "<untrusted_email_content") != 1 || strings.Count(content, m4CloseTag) != 1 ||
		!strings.HasPrefix(content, m4OpenTagPrefix) || !strings.HasSuffix(content, m4CloseTag) {
		t.Fatalf("%s content is not framed by exactly one tag pair:\n%s", channel, content)
	}
	if strings.Contains(strings.ToLower(content), "</ untrusted") || strings.Contains(content, "</UNTRUSTED") {
		t.Fatalf("%s content keeps a raw forged closing tag:\n%s", channel, content)
	}
}

// m4AssertTokenStorage checks the database keeps only SHA-256(token) and the
// token list never shows the plaintext or the hash again.
func (e *m2Env) m4AssertTokenStorage(t *testing.T, tokenID, token string) {
	t.Helper()
	var name, prefix, hash, accounts string
	if err := e.sqlDB.QueryRowContext(context.Background(),
		`SELECT name, token_prefix, token_hash, allowed_account_ids FROM agent_tokens WHERE user_id = ? AND id = ?`,
		e.userID, tokenID).Scan(&name, &prefix, &hash, &accounts); err != nil {
		t.Fatalf("load agent token row: %v", err)
	}
	sum := sha256.Sum256([]byte(token))
	if hash != hex.EncodeToString(sum[:]) || strings.Contains(name+prefix+hash+accounts, token) {
		t.Fatalf("agent_tokens row keeps more than the hash: prefix %q hash %q", prefix, hash)
	}
	list := e.call(http.MethodGet, "/api/v1/agent-tokens", nil, nil)
	if body := list.Body.String(); list.Code != http.StatusOK || strings.Contains(body, token) ||
		strings.Contains(body, hash) || strings.Contains(body, "token_hash") {
		t.Fatalf("agent token list leaks the token or its hash: %d %s", list.Code, body)
	}
}

func TestMilestone4EndToEnd(t *testing.T) {
	env := newM2Env(t)
	date := "09-Nov-2026 10:00:00 +0800"
	for _, box := range []struct{ name, attr, subject string }{
		{"[Gmail]/Trash", `\Trash`, "Deleted secret"}, {"[Gmail]/Spam", `\Junk`, "Spam secret"},
	} {
		env.gmail.AddMailbox(box.name, []string{box.attr}, 1)
		env.gmail.AddMessage(box.name, fakemail.Message{
			Raw:  []byte("Message-ID: <" + strings.ReplaceAll(box.subject, " ", "-") + "@example.com>\r\nSubject: " + box.subject + "\r\n\r\n"),
			Date: date, Subject: box.subject, From: "Eve <eve@example.com>", To: m2GmailAddress,
		})
	}
	gmailID := env.createAccount(m2GmailAddress, "gmail", env.gmail)
	schoolID := env.createAccount(m2SchoolAddress, "netease", env.school)
	env.syncAccount(schoolID)

	// A send token with human approval: plaintext once, only the hash stored.
	tokenID, token, view := env.m4IssueToken(t, "send", []string{gmailID}, true, 5)
	if view["permission_level"] != "send" || view["require_send_approval"] != true {
		t.Fatalf("issued token view = %v", view)
	}
	env.m4AssertTokenStorage(t, tokenID, token)

	mailID := env.m4DeliverHTML(t, env.gmail, gmailID, "INBOX", "<malicious-1@example.com>",
		m4MaliciousSubj, "Mallory <mallory@example.com>", m2GmailAddress, m4MaliciousHTML())
	trashID := env.m4FirstMessageID(t, "/api/v1/messages?folder_role=trash&account_id="+gmailID, "Deleted secret")
	junkID := env.m4FirstMessageID(t, "/api/v1/messages?folder_role=junk&account_id="+gmailID, "Spam secret")
	foreignID := env.m4FirstMessageID(t, "/api/v1/messages?account_id="+schoolID, "增值税电子普通发票通知")

	// MCP read_email_thread: the body is short, so one framed segment holds it all.
	mcp := env.m4OpenMCP(t, token, false)
	res := mcp.callTool(t, "read_email_thread", map[string]any{"message_id": mailID})
	msgs, _ := res.Payload["messages"].([]any)
	if res.IsError || len(msgs) != 1 {
		t.Fatalf("read_email_thread = %+v", res)
	}
	first, _ := msgs[0].(map[string]any)
	mcpContent, _ := first["content"].(string)
	if first["truncated"] != false || first["next_offset"] != nil {
		t.Fatalf("short malicious mail was paged: %v", first)
	}
	m4AssertSanitized(t, "MCP", mcpContent)

	// HTTP GET /api/v1/messages/:id with the same token: identical result.
	httpView := env.data(env.m4AgentGet(token, "/api/v1/messages/"+mailID), http.StatusOK)
	detail, _ := httpView["message"].(map[string]any)
	httpContent, _ := detail["body_plain"].(string)
	if detail["body_html"] != "" {
		t.Fatalf("HTTP agent read returns raw HTML: %v", detail["body_html"])
	}
	m4AssertSanitized(t, "HTTP", httpContent)
	if httpContent != mcpContent {
		t.Fatalf("channels disagree:\nMCP:  %q\nHTTP: %q", mcpContent, httpContent)
	}

	// Trash, junk and the mailbox outside allowed_account_ids are refused.
	for _, c := range []struct{ id, code string }{
		{trashID, middleware.ErrCodeAgentForbiddenFolder}, {junkID, middleware.ErrCodeAgentForbiddenFolder},
		{foreignID, middleware.ErrCodeAgentForbiddenAccount},
	} {
		if res := mcp.callTool(t, "read_email_thread", map[string]any{"message_id": c.id}); !res.IsError || res.Code != c.code {
			t.Fatalf("MCP read of %s = %+v, want %s", c.id, res, c.code)
		}
		rec := env.m4AgentGet(token, "/api/v1/messages/"+c.id)
		var envelope struct {
			Error struct {
				Code string `json:"code"`
			} `json:"error"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &envelope)
		if rec.Code != http.StatusForbidden || envelope.Error.Code != c.code {
			t.Fatalf("HTTP read of %s = %d %s, want 403 %s", c.id, rec.Code, rec.Body.String(), c.code)
		}
	}

	// Every call lands in audit_logs, refusals included, without the token.
	if rows := env.m4AssertAgentAudit(t, "read_email_thread", token); len(rows) != 4 {
		t.Fatalf("read_email_thread audit rows = %d, want 4", len(rows))
	}
	rows := env.m4AssertAgentAudit(t, "read_message", token)
	denied := 0
	for _, row := range rows {
		if d, _ := row["detail_json"].(string); strings.Contains(d, `"denied":true`) {
			denied++
		}
	}
	if len(rows) != 4 || denied != 3 {
		t.Fatalf("read_message audit rows = %d (denied %d), want 4 (denied 3)", len(rows), denied)
	}
}
