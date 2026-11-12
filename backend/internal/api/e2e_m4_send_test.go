package api_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// M4-T10c: an Agent mail sent over MCP with a human-approval token is only
// queued; the token cannot approve it (403, audited); the human approval sends
// it through fakemail SMTP exactly once; and auto-send tokens stop at their
// daily limit. The fixtures come from M4-T10a and M3-T10a.

const m4ApprovalBody = "M4 审批全链路的机密正文：请把合同终稿发给我。"

// m4AgentPost sends one JSON POST with the agent token as Bearer and no cookies.
func (e *m2Env) m4AgentPost(token, path string, body any) *httptest.ResponseRecorder {
	e.t.Helper()
	raw, _ := json.Marshal(body)
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	e.handler.ServeHTTP(rec, req)
	return rec
}

// m4ErrorCode decodes the error code of a JSON error envelope with status want.
func m4ErrorCode(t *testing.T, rec *httptest.ResponseRecorder, want int) string {
	t.Helper()
	var envelope struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if rec.Code != want || json.Unmarshal(rec.Body.Bytes(), &envelope) != nil {
		t.Fatalf("status = %d (body %s), want %d with an error envelope", rec.Code, rec.Body.String(), want)
	}
	return envelope.Error.Code
}

// m4AuditTrail returns every audit row of the human's user, oldest first.
func (e *m2Env) m4AuditTrail(t *testing.T) []repository.AuditEntry {
	t.Helper()
	path := "/api/v1/audit-logs?limit=" + strconv.Itoa(repository.MaxAuditLimit)
	raw, _ := json.Marshal(e.data(e.call(http.MethodGet, path, nil, nil), http.StatusOK)["audit_logs"])
	var rows []repository.AuditEntry
	if err := json.Unmarshal(raw, &rows); err != nil || len(rows) >= repository.MaxAuditLimit {
		t.Fatalf("audit trail: %d rows, err %v", len(rows), err)
	}
	slices.SortFunc(rows, func(a, b repository.AuditEntry) int { return int(a.ID - b.ID) })
	return rows
}

// m4StepIndex is the position of the first row at or after from that matches.
func m4StepIndex(rows []repository.AuditEntry, from int, match func(repository.AuditEntry) bool) int {
	for i := from; i < len(rows); i++ {
		if match(rows[i]) {
			return i
		}
	}
	return -1
}

func TestMilestone4SendApproval(t *testing.T) {
	env := newM2Env(t)
	gmailID := env.createAccount(m2GmailAddress, "gmail", env.gmail)
	env.syncAccount(gmailID)
	stream := env.m3OpenSSE(t)
	defer stream.close()

	// 1. A send token with human approval: send_email only queues the mail.
	tokenID, token, _ := env.m4IssueToken(t, "send", []string{gmailID}, true, 5)
	mcp := env.m4OpenMCP(t, token, false)
	subject, to := "合同终稿", "boss@example.com"
	res := mcp.callTool(t, "send_email", map[string]any{"account_id": gmailID,
		"to": []string{to}, "subject": subject, "body_text": m4ApprovalBody})
	approvalID, _ := res.Payload["approval_id"].(string)
	if res.IsError || res.Payload["status"] != handlers.AgentSendStatusPending || approvalID == "" {
		t.Fatalf("send_email with approval = %+v", res)
	}
	stream.m4WaitApprovalPending(t, approvalID, m2GmailAddress, subject, to)
	if got := env.gmail.SentCount(); got != 0 {
		t.Fatalf("SMTP accepted %d messages before approval, want 0", got)
	}
	if m4AssertApproval(t, env, approvalID, repository.ApprovalStatusPending) {
		t.Fatalf("pending approval %s already carries reviewed_at/sent_at", approvalID)
	}

	// 2. The token tries to approve its own mail: 403, nothing changes.
	approvePath := "/api/v1/approvals/" + approvalID + "/approve"
	if code := m4ErrorCode(t, env.m4AgentPost(token, approvePath, nil), http.StatusForbidden); code != handlers.ErrCodeAgentForbiddenApproval {
		t.Fatalf("agent self-approval code = %q, want %s", code, handlers.ErrCodeAgentForbiddenApproval)
	}
	if m4AssertApproval(t, env, approvalID, repository.ApprovalStatusPending) {
		t.Fatalf("pending approval %s already carries reviewed_at/sent_at", approvalID)
	}
	if got := env.gmail.SentCount(); got != 0 {
		t.Fatalf("SMTP accepted %d messages after the refused self-approval, want 0", got)
	}

	// 3. The human approves: 202 is returned immediately, then SMTP delivers in the background.
	approved := env.data(env.call(http.MethodPost, approvePath, nil, nil), http.StatusAccepted)
	if approved["status"] != repository.ApprovalStatusApprovedSent {
		t.Fatalf("approve response = %v", approved)
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if env.gmail.SentCount() >= 1 && m4AssertApproval(t, env, approvalID, repository.ApprovalStatusApprovedSent) {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if !m4AssertApproval(t, env, approvalID, repository.ApprovalStatusApprovedSent) {
		t.Fatalf("approved approval %s lacks reviewed_at or sent_at", approvalID)
	}
	sent := env.gmail.SentMessages()
	if len(sent) != 1 || !slices.Equal(sent[0].To, []string{to}) || sent[0].From != m2GmailAddress {
		t.Fatalf("SMTP after approval = %d messages %+v, want one to %s", len(sent), sent, to)
	}

	// A second approval loses the compare-and-swap and sends nothing more.
	if code := m4ErrorCode(t, env.call(http.MethodPost, approvePath, nil, nil), http.StatusConflict); code != "ERR_APPROVAL_ALREADY_DECIDED" {
		t.Fatalf("second approval code = %q", code)
	}
	if got := env.gmail.SentCount(); got != 1 {
		t.Fatalf("SMTP accepted %d messages after the second approval, want 1", got)
	}

	// 4. audit_logs holds the whole flow in order, without token or body.
	m4AssertApprovalTrail(t, env.m4AuditTrail(t), tokenID, approvalID, token)

	// 5. An auto-send token sends at once (auto_sent) until its daily limit.
	_, autoToken, _ := env.m4IssueToken(t, "send", []string{gmailID}, false, 1)
	auto := env.m4OpenMCP(t, autoToken, false)
	res = auto.callTool(t, "send_email", map[string]any{"account_id": gmailID,
		"to": []string{to}, "subject": "免确认直发", "body_text": "直发正文"})
	autoID, _ := res.Payload["approval_id"].(string)
	if res.IsError || res.Payload["status"] != handlers.AgentSendStatusSent || autoID == "" {
		t.Fatalf("auto send_email = %+v", res)
	}
	if got := env.gmail.SentCount(); got != 2 {
		t.Fatalf("SMTP accepted %d messages after the auto send, want 2", got)
	}
	m4AssertApproval(t, env, autoID, repository.ApprovalStatusAutoSent) // listed as auto_sent

	over := env.m4AgentPost(autoToken, "/api/v1/messages/send", map[string]any{
		"account_id": gmailID, "to": []string{to}, "subject": "超出上限", "body_text": "不应发出"})
	if code := m4ErrorCode(t, over, http.StatusTooManyRequests); code != "ERR_DAILY_SEND_LIMIT_EXCEEDED" {
		t.Fatalf("over-limit HTTP send code = %q", code)
	}
	if res = auto.callTool(t, "send_email", map[string]any{"account_id": gmailID,
		"to": []string{to}, "subject": "超出上限", "body_text": "不应发出"}); res.Code != "ERR_DAILY_SEND_LIMIT_EXCEEDED" {
		t.Fatalf("over-limit MCP send_email = %+v", res)
	}
	if got := env.gmail.SentCount(); got != 2 {
		t.Fatalf("SMTP accepted %d messages after the over-limit sends, want 2", got)
	}
}

// m4AssertApproval finds the approval in the list filtered by status and
// returns whether reviewed_at and sent_at are both written.
func m4AssertApproval(t *testing.T, env *m2Env, id, status string) (stamped bool) {
	t.Helper()
	path := "/api/v1/approvals?status=" + status + "&limit=200"
	items, _ := env.data(env.call(http.MethodGet, path, nil, nil), http.StatusOK)["approvals"].([]any)
	for _, item := range items {
		if a, _ := item.(map[string]any); a["id"] == id {
			reviewed, _ := a["reviewed_at"].(float64)
			sentAt, _ := a["sent_at"].(float64)
			return reviewed > 0 && sentAt > 0
		}
	}
	t.Fatalf("approval %s not listed with status %s: %v", id, status, items)
	return false
}

// m4AssertApprovalTrail checks the ordered trail: the token's send_email
// (outcome pending) -> its refused approval.approve (denied, 403 code) -> the
// human approval.approve, written only after SMTP accepted the mail.
func m4AssertApprovalTrail(t *testing.T, rows []repository.AuditEntry, tokenID, approvalID, token string) {
	t.Helper()
	agentRow := func(action string) func(repository.AuditEntry) bool {
		return func(r repository.AuditEntry) bool {
			return r.ActorType == repository.ActorAgentToken && r.ActorID == tokenID && r.Action == action
		}
	}
	queued := m4StepIndex(rows, 0, func(r repository.AuditEntry) bool {
		return agentRow("send_email")(r) && r.TargetID == approvalID && strings.Contains(r.DetailJSON, `"outcome":"pending"`)
	})
	denied := m4StepIndex(rows, queued+1, func(r repository.AuditEntry) bool {
		return agentRow("approval.approve")(r) && r.TargetID == approvalID &&
			strings.Contains(r.DetailJSON, `"denied":true`) &&
			strings.Contains(r.DetailJSON, handlers.ErrCodeAgentForbiddenApproval)
	})
	human := m4StepIndex(rows, denied+1, func(r repository.AuditEntry) bool {
		return r.ActorType == repository.ActorUser && r.Action == "approval.approve" && r.TargetID == approvalID
	})
	if queued < 0 || denied < 0 || human < 0 {
		t.Fatalf("audit trail out of order (send_email %d, agent approve %d, human approve %d): %+v",
			queued, denied, human, rows)
	}
	for _, r := range rows {
		if strings.Contains(r.DetailJSON, token) || strings.Contains(r.DetailJSON, m4ApprovalBody) ||
			strings.Contains(r.TargetID, token) {
			t.Fatalf("audit row %d (%s) leaks the token or the body: %s", r.ID, r.Action, r.DetailJSON)
		}
	}
	if len(slices.DeleteFunc(slices.Clone(rows), func(r repository.AuditEntry) bool {
		return !agentRow("approval.approve")(r)
	})) != 1 {
		t.Fatalf("want exactly one refused agent approval row: %+v", rows)
	}
}
