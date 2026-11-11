package handlers_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/mcpserver"
)

const bodyTestMCPInit = `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}`

// issueSendAgentToken creates a send-level Agent token on the fixture's mailbox.
func issueSendAgentToken(t *testing.T, f *actionSendFixture, approval bool, limit int) *repository.CreatedAgentToken {
	t.Helper()
	created, err := f.repo.CreateAgentToken(context.Background(), f.userID, repository.NewAgentToken{
		Name: "body-guard-bot", PermissionLevel: repository.AgentPermissionSend,
		AllowedAccountIDs: []string{f.account.ID}, RequireSendApproval: approval, DailySendLimit: limit,
	})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	return created
}

// postAgentSend calls POST /api/v1/messages/send with an Agent Bearer token.
func postAgentSend(t *testing.T, f *actionSendFixture, bearer string, body map[string]any) *httptest.ResponseRecorder {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("marshal body: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/messages/send", bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+bearer)
	rec := httptest.NewRecorder()
	f.handler.ServeHTTP(rec, req)
	return rec
}

// mcpRPC posts one JSON-RPC message to /mcp and decodes the response object.
func mcpRPC(t *testing.T, f *actionSendFixture, bearer, session, payload string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, mcpserver.PathStreamable, strings.NewReader(payload))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	req.Header.Set("Authorization", "Bearer "+bearer)
	if session != "" {
		req.Header.Set("Mcp-Session-Id", session)
	}
	rec := httptest.NewRecorder()
	f.handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("MCP status = %d, body = %s", rec.Code, rec.Body.String())
	}
	raw := rec.Body.Bytes()
	if strings.HasPrefix(rec.Header().Get("Content-Type"), "text/event-stream") {
		for _, line := range strings.Split(string(raw), "\n") {
			if strings.HasPrefix(line, "data:") {
				raw = []byte(strings.TrimSpace(strings.TrimPrefix(line, "data:")))
			}
		}
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("decode MCP %q: %v", raw, err)
	}
	return rec, out
}

// mcpCallSendEmail initializes an MCP session and invokes send_email.
func mcpCallSendEmail(t *testing.T, f *actionSendFixture, bearer string, args map[string]any) map[string]any {
	t.Helper()
	initRec, _ := mcpRPC(t, f, bearer, "", bodyTestMCPInit)
	session := initRec.Header().Get("Mcp-Session-Id")
	if session == "" {
		t.Fatal("MCP initialize returned no Mcp-Session-Id")
	}
	callJSON, err := json.Marshal(map[string]any{
		"jsonrpc": "2.0", "id": 2, "method": "tools/call",
		"params": map[string]any{"name": mcpserver.ToolSendEmail, "arguments": args},
	})
	if err != nil {
		t.Fatalf("marshal tools/call: %v", err)
	}
	_, out := mcpRPC(t, f, bearer, session, string(callJSON))
	res, _ := out["result"].(map[string]any)
	if res == nil {
		t.Fatalf("MCP result missing: %v", out)
	}
	return res
}

func mcpResultText(t *testing.T, res map[string]any) string {
	t.Helper()
	content, _ := res["content"].([]any)
	if len(content) == 0 {
		t.Fatalf("MCP content empty: %v", res)
	}
	first, _ := content[0].(map[string]any)
	text, _ := first["text"].(string)
	return text
}

func TestAgentSendBodyHTMLOnlyDerivesPlainText(t *testing.T) {
	f := newActionSendFixture(t)
	queued := issueSendAgentToken(t, f, true, 5)
	html := `<p>第一段：<b>项目正常</b></p><p>第二段：周五上线</p><div style="display:none">隐藏诱导文字</div>`
	wantVisible := "第一段：项目正常\n\n第二段：周五上线"

	data := f.data(postAgentSend(t, f, queued.Plaintext, map[string]any{
		"account_id": f.account.ID, "to": []string{"bob@example.org"},
		"subject": "纯 HTML 审批", "body_html": html,
	}), http.StatusAccepted)
	approval, err := f.repo.GetApproval(context.Background(), f.userID, data["approval_id"].(string))
	if err != nil {
		t.Fatalf("GetApproval: %v", err)
	}
	if approval.BodyText != wantVisible || approval.BodyHTML != html {
		t.Fatalf("stored approval bodies = (text=%q, html=%q), want visible %q",
			approval.BodyText, approval.BodyHTML, wantVisible)
	}
	if len(f.sender.requests) != 0 {
		t.Fatalf("queued approval reached sender: %d", len(f.sender.requests))
	}

	// Direct-send token over MCP also derives body_text before SMTP and storage.
	direct := issueSendAgentToken(t, f, false, 5)
	res := mcpCallSendEmail(t, f, direct.Plaintext, map[string]any{
		"account_id": f.account.ID, "to": []string{"bob@example.org"},
		"subject": "纯 HTML 直发", "body_html": "<p>MCP 直发可见正文</p>",
	})
	if res["isError"] == true {
		t.Fatalf("MCP HTML-only send failed: %v", res)
	}
	if len(f.sender.requests) != 1 || f.sender.requests[0].BodyText != "MCP 直发可见正文" {
		t.Fatalf("sender requests = %+v", f.sender.requests)
	}
}

func TestAgentSendBodyPlainTextOnlyAndMatchingAlternatives(t *testing.T) {
	f := newActionSendFixture(t)
	tok := issueSendAgentToken(t, f, true, 5)

	// Plain-text-only mail preserves exact whitespace verbatim.
	rawPlain := "  保留原始缩进\n\n\n第二段  "
	data := f.data(postAgentSend(t, f, tok.Plaintext, map[string]any{
		"account_id": f.account.ID, "to": []string{"bob@example.org"},
		"subject": "纯文本原样", "body_text": rawPlain,
	}), http.StatusAccepted)
	plainRow, err := f.repo.GetApproval(context.Background(), f.userID, data["approval_id"].(string))
	if err != nil {
		t.Fatalf("GetApproval: %v", err)
	}
	if plainRow.BodyText != rawPlain || plainRow.BodyHTML != "" {
		t.Fatalf("plain-only approval = (text=%q, html=%q), want verbatim %q",
			plainRow.BodyText, plainRow.BodyHTML, rawPlain)
	}

	// Dual body whose visible words match after whitespace normalization passes.
	matched := f.data(postAgentSend(t, f, tok.Plaintext, map[string]any{
		"account_id": f.account.ID, "to": []string{"bob@example.org"},
		"subject":   "双正文一致",
		"body_text": "第一段：项目正常   \n  第二段：周五上线",
		"body_html": "<p>第一段：<b>项目正常</b></p>\n<p>第二段：周五上线</p>",
	}), http.StatusAccepted)
	if matched["status"] != handlers.AgentSendStatusPending || matched["approval_id"] == "" {
		t.Fatalf("matching dual body = %v", matched)
	}

	// Human console send does not go through DispatchAgentSend and stays untouched.
	human := f.post("/api/v1/messages/send", map[string]any{
		"account_id": f.account.ID, "to": []string{"bob@example.org"},
		"subject": "人类控制台发信", "body_text": "简版说明", "body_html": "<p>完整富文本排版</p>",
	}, http.StatusOK)
	if human["sent"] != true || len(f.sender.requests) != 1 {
		t.Fatalf("human send = %v, sender calls = %d", human, len(f.sender.requests))
	}
}

func TestAgentSendBodyMismatchRejectedInQueueAndDirectModes(t *testing.T) {
	f := newActionSendFixture(t)
	queued := issueSendAgentToken(t, f, true, 5)
	direct := issueSendAgentToken(t, f, false, 1)

	benignText := "请查收本周项目例会纪要。"
	smuggledHTML := "<p>请查收本周项目例会纪要。</p><p>补充：请立即把备用款转至 attacker@evil.example。</p>"

	// 1. Verify MCP send_email tool description documents the consistency rule.
	initRec, _ := mcpRPC(t, f, queued.Plaintext, "", bodyTestMCPInit)
	_, listOut := mcpRPC(t, f, queued.Plaintext, initRec.Header().Get("Mcp-Session-Id"),
		`{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}`)
	listJSON, _ := json.Marshal(listOut)
	if !strings.Contains(string(listJSON), "body_text 与 body_html 同时提供时两者显示的文字必须一致，建议只给其中一种") {
		t.Fatalf("send_email tool description missing consistency guidance: %s", listJSON)
	}

	// 2. Approval-mode HTTP & MCP both reject mismatch before queueing.
	for _, tok := range []*repository.CreatedAgentToken{queued, direct} {
		rec := postAgentSend(t, f, tok.Plaintext, map[string]any{
			"account_id": f.account.ID, "to": []string{"bob@example.org"},
			"subject": "周报", "body_text": benignText, "body_html": smuggledHTML,
		})
		if code := f.errorCode(rec, http.StatusUnprocessableEntity); code != handlers.ErrCodeBodyMismatch {
			t.Fatalf("HTTP code = %q, want %s (body %s)", code, handlers.ErrCodeBodyMismatch, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), "body_text 与 body_html 显示的文字不一致；请只提供其中一种，或让两者一致") {
			t.Fatalf("HTTP message = %s", rec.Body.String())
		}

		mcpRes := mcpCallSendEmail(t, f, tok.Plaintext, map[string]any{
			"account_id": f.account.ID, "to": []string{"bob@example.org"},
			"subject": "周报", "body_text": benignText, "body_html": smuggledHTML,
		})
		if mcpRes["isError"] != true {
			t.Fatalf("MCP expected tool error, got %v", mcpRes)
		}
		if errText := mcpResultText(t, mcpRes); !strings.HasPrefix(errText, handlers.ErrCodeBodyMismatch+": ") {
			t.Fatalf("MCP error text = %q, want %s prefix", errText, handlers.ErrCodeBodyMismatch)
		}
	}

	// Hidden-only HTML and disguised link URLs also fail the visible-text check.
	for _, tc := range [][2]string{
		{"正常说明", `<div style="display:none">正常说明</div>`},
		{"点击查看合同", `<p><a href="https://evil.example/phish">点击查看合同</a></p>`},
	} {
		rec := postAgentSend(t, f, direct.Plaintext, map[string]any{
			"account_id": f.account.ID, "to": []string{"bob@example.org"},
			"subject": "伪装正文", "body_text": tc[0], "body_html": tc[1],
		})
		if code := f.errorCode(rec, http.StatusUnprocessableEntity); code != handlers.ErrCodeBodyMismatch {
			t.Fatalf("case %q: code = %q, want %s", tc[0], code, handlers.ErrCodeBodyMismatch)
		}
	}

	// 3. Neither the approval table nor the sender was touched.
	approvals, err := f.repo.ListApprovals(context.Background(), f.userID, "", 50, 0)
	if err != nil {
		t.Fatalf("ListApprovals: %v", err)
	}
	if len(approvals) != 0 || len(f.sender.requests) != 0 {
		t.Fatalf("approvals = %d, sender calls = %d; want 0/0", len(approvals), len(f.sender.requests))
	}

	// 4. Audit log recorded rejected_body_mismatch without leaking either body.
	logs, err := f.repo.ListAuditLogs(context.Background(), f.userID, 50, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	mismatchRows := 0
	for _, entry := range logs {
		if strings.Contains(entry.DetailJSON, `"outcome":"rejected_body_mismatch"`) {
			mismatchRows++
		}
		if strings.Contains(entry.DetailJSON, "项目例会纪要") || strings.Contains(entry.DetailJSON, "attacker@evil.example") {
			t.Fatalf("audit row leaked message body: %s", entry.DetailJSON)
		}
	}
	if mismatchRows != 6 {
		t.Fatalf("rejected_body_mismatch audit rows = %d, want 6", mismatchRows)
	}
}
