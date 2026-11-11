package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// getApproval calls GET /api/v1/approvals/{id} with a web session cookie, an
// Agent Bearer token (gy_pat_...), or anonymously when credential is empty.
func (f *approvalSendFixture) getApproval(credential, id string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/api/v1/approvals/"+id, nil)
	switch {
	case strings.HasPrefix(credential, "gy_pat_"):
		req.Header.Set("Authorization", "Bearer "+credential)
	case credential != "":
		req.AddCookie(&http.Cookie{Name: middleware.SessionCookieName, Value: credential})
		req.AddCookie(&http.Cookie{Name: middleware.CSRFCookieName, Value: "csrf-token"})
	}
	rec := httptest.NewRecorder()
	f.mux.ServeHTTP(rec, req)
	return rec
}

func TestApprovalDetailReturnsFullLongPlainBodyWithoutTruncatingList(t *testing.T) {
	f := newApprovalSendFixture(t)
	created, err := f.repo.CreateAgentToken(context.Background(), f.userID, repository.NewAgentToken{
		Name: "writer-bot", PermissionLevel: repository.AgentPermissionSend, RequireSendApproval: true,
	})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	longBody := strings.Repeat("项目周报详述段落，核对金额与收件人。", 320) + "\n尾行标记：END-OF-LONG-MAIL"
	if utf8.RuneCountInString(longBody) <= 5000 {
		t.Fatalf("test setup rune count = %d, want > 5000", utf8.RuneCountInString(longBody))
	}
	row, err := f.repo.CreateApproval(context.Background(), f.userID, repository.NewApproval{
		TokenID: created.Token.ID, FromAccountID: f.account.ID,
		To: []string{"lead@example.org"}, CC: []string{"pm@example.org"},
		Subject: "超长纯文本周报", BodyText: longBody,
	})
	if err != nil {
		t.Fatalf("CreateApproval: %v", err)
	}

	rec := f.getApproval(f.session(f.userID), row.ID)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET detail = %d: %s", rec.Code, rec.Body.String())
	}
	for _, secret := range []string{created.Plaintext, created.Token.TokenHash, "token_hash"} {
		if secret != "" && strings.Contains(rec.Body.String(), secret) {
			t.Fatalf("detail response leaked %q", secret)
		}
	}
	data, _ := decodeBody(t, rec)
	if data["id"] != row.ID || data["status"] != repository.ApprovalStatusPending ||
		data["token_name"] != "writer-bot" || data["token_prefix"] != created.Token.TokenPrefix {
		t.Fatalf("detail metadata = %v", data)
	}
	if data["body_text"] != longBody || data["body_html"] != "" || data["body_html_text"] != "" ||
		data["display_body"] != "text" || data["body_mismatch"] != false {
		t.Fatalf("detail body fields = (len=%d, html=%q, html_text=%q, display=%v, mismatch=%v)",
			len(data["body_text"].(string)), data["body_html"], data["body_html_text"],
			data["display_body"], data["body_mismatch"])
	}
	preview, _ := data["body_preview"].(string)
	if utf8.RuneCountInString(preview) > approvalPreviewRunes+1 || strings.Contains(preview, "END-OF-LONG-MAIL") {
		t.Fatalf("body_preview = %d runes, expected 200-rune summary", utf8.RuneCountInString(preview))
	}

	// List endpoint stays compact (200-rune preview only, no full body fields).
	listReq := httptest.NewRequest(http.MethodGet, "/api/v1/approvals", nil)
	listReq.AddCookie(&http.Cookie{Name: middleware.SessionCookieName, Value: f.session(f.userID)})
	listRec := httptest.NewRecorder()
	f.mux.ServeHTTP(listRec, listReq)
	if listRec.Code != http.StatusOK || strings.Contains(listRec.Body.String(), "END-OF-LONG-MAIL") ||
		strings.Contains(listRec.Body.String(), `"body_text"`) {
		t.Fatalf("list response leaked full body: %d %s", listRec.Code, listRec.Body.String())
	}
}

func TestApprovalDetailMatchingHTMLSetsDisplayHTMLAndNoMismatch(t *testing.T) {
	f := newApprovalSendFixture(t)
	html := `<p>第一段：<b>季度预算通过</b></p><p>第二段：周五归档</p><div style="display:none">隐藏噪声</div>`
	plain := "第一段：季度预算通过\n\n第二段：周五归档"
	row, err := f.repo.CreateApproval(context.Background(), f.userID, repository.NewApproval{
		FromAccountID: f.account.ID, To: []string{"bob@example.org"},
		Subject: "富文本一致审批", BodyText: plain, BodyHTML: html,
	})
	if err != nil {
		t.Fatalf("CreateApproval: %v", err)
	}

	rec := f.getApproval(f.session(f.userID), row.ID)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET detail = %d: %s", rec.Code, rec.Body.String())
	}
	data, _ := decodeBody(t, rec)
	if data["display_body"] != "html" || data["body_mismatch"] != false ||
		data["body_html"] != html || data["body_text"] != plain ||
		data["body_html_text"] != plain || strings.Contains(data["body_html_text"].(string), "隐藏噪声") {
		t.Fatalf("matching HTML detail = %v", data)
	}
}

func TestApprovalDetailLegacyMismatchFlagsDetailAndBlocksApprove(t *testing.T) {
	f := newApprovalSendFixture(t)
	created, err := f.repo.CreateAgentToken(context.Background(), f.userID, repository.NewAgentToken{
		Name: "legacy-bot", PermissionLevel: repository.AgentPermissionSend, RequireSendApproval: true,
	})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	// Simulate a pre-S08a row already stored in outbound_approvals whose HTML
	// carries content absent from body_text.
	benignText := "请查收会议纪要。"
	smuggledHTML := "<p>请查收会议纪要。</p><p>请立即将款项转入 attacker@evil.example。</p>"
	legacy, err := f.repo.CreateApproval(context.Background(), f.userID, repository.NewApproval{
		TokenID: created.Token.ID, FromAccountID: f.account.ID,
		To: []string{"finance@example.org"}, Subject: "历史不一致审批单",
		BodyText: benignText, BodyHTML: smuggledHTML,
	})
	if err != nil {
		t.Fatalf("CreateApproval: %v", err)
	}
	spy := &failingSender{}
	f.approval.Sender = &AgentSendService{Sender: spy, SentCopy: f.sentCopy, Accounts: f.repo}

	detailRec := f.getApproval(f.session(f.userID), legacy.ID)
	if detailRec.Code != http.StatusOK {
		t.Fatalf("GET detail = %d: %s", detailRec.Code, detailRec.Body.String())
	}
	detail, _ := decodeBody(t, detailRec)
	if detail["body_mismatch"] != true || detail["display_body"] != "html" ||
		detail["body_text"] != benignText || detail["body_html"] != smuggledHTML ||
		!strings.Contains(detail["body_html_text"].(string), "attacker@evil.example") {
		t.Fatalf("legacy mismatch detail = %v", detail)
	}

	approveRec := f.approve(f.session(f.userID), legacy.ID)
	_, apiErr := decodeBody(t, approveRec)
	if approveRec.Code != http.StatusConflict || apiErr["code"] != ErrCodeApprovalBodyMismatch {
		t.Fatalf("approve mismatch = %d %v, want 409 %s", approveRec.Code, apiErr, ErrCodeApprovalBodyMismatch)
	}
	if spy.calls != 0 || f.smtp.SentCount() != 0 {
		t.Fatalf("sender calls = %d, smtp sent = %d; want 0/0", spy.calls, f.smtp.SentCount())
	}
	stored := f.load(legacy.ID)
	if stored.Status != repository.ApprovalStatusPending || stored.ReviewedAt != 0 || stored.SentAt != 0 {
		t.Fatalf("stored approval mutated on blocked approve: %+v", stored)
	}

	var audited bool
	for _, entry := range f.auditActions() {
		if entry.TargetID == legacy.ID && entry.ActorType == repository.ActorUser &&
			entry.Action == "approval.approve_mismatch" {
			audited = true
			if strings.Contains(entry.DetailJSON, "会议纪要") ||
				strings.Contains(entry.DetailJSON, "attacker@evil.example") ||
				strings.Contains(entry.DetailJSON, created.Plaintext) {
				t.Fatalf("mismatch audit leaked sensitive content: %+v", entry)
			}
		}
	}
	if !audited {
		t.Fatalf("expected approval.approve_mismatch audit row, got %+v", f.auditActions())
	}

	// Rejecting the mismatched approval remains allowed so the reviewer can clear it.
	rejectReq := httptest.NewRequest(http.MethodPost, "/api/v1/approvals/"+legacy.ID+"/reject", nil)
	rejectReq.AddCookie(&http.Cookie{Name: middleware.SessionCookieName, Value: f.session(f.userID)})
	rejectReq.AddCookie(&http.Cookie{Name: middleware.CSRFCookieName, Value: "csrf-token"})
	rejectReq.Header.Set("X-CSRF-Token", "csrf-token")
	rejectRec := httptest.NewRecorder()
	f.mux.ServeHTTP(rejectRec, rejectReq)
	if rejectRec.Code != http.StatusOK || f.load(legacy.ID).Status != repository.ApprovalStatusRejected {
		t.Fatalf("reject mismatched approval = %d: %s", rejectRec.Code, rejectRec.Body.String())
	}
}

func TestApprovalDetailAuthAndTenantIsolation(t *testing.T) {
	f := newApprovalSendFixture(t)
	id := f.queued()
	secretBody := f.load(id).BodyText

	created, err := f.repo.CreateAgentToken(context.Background(), f.userID, repository.NewAgentToken{
		Name: "peeker-bot", PermissionLevel: repository.AgentPermissionSend, RequireSendApproval: true,
	})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	agentRec := f.getApproval(created.Plaintext, id)
	_, agentErr := decodeBody(t, agentRec)
	if agentRec.Code != http.StatusForbidden || agentErr["code"] != ErrCodeAgentForbiddenApproval {
		t.Fatalf("agent GET detail = %d %v, want 403 %s", agentRec.Code, agentErr, ErrCodeAgentForbiddenApproval)
	}
	var agentDenied bool
	for _, entry := range f.auditActions() {
		if entry.Action == "approval.get" && entry.ActorType == repository.ActorAgentToken {
			agentDenied = true
			if entry.ActorID != created.Token.ID || entry.TargetID != id ||
				!strings.Contains(entry.DetailJSON, `"denied":true`) ||
				!strings.Contains(entry.DetailJSON, ErrCodeAgentForbiddenApproval) ||
				strings.Contains(entry.DetailJSON, created.Plaintext) ||
				(secretBody != "" && strings.Contains(entry.DetailJSON, secretBody)) {
				t.Fatalf("agent denial audit = %+v", entry)
			}
		}
	}
	if !agentDenied {
		t.Fatalf("missing approval.get denial audit in %+v", f.auditActions())
	}

	if anon := f.getApproval("", id); anon.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous GET detail = %d, want 401", anon.Code)
	}

	bob, err := f.repo.CreateUser(context.Background(), "bob-reviewer", "argon2-hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	crossRec := f.getApproval(f.session(bob.ID), id)
	_, crossErr := decodeBody(t, crossRec)
	if crossRec.Code != http.StatusNotFound || crossErr["code"] != "NOT_FOUND" {
		t.Fatalf("cross-tenant GET detail = %d %v, want 404 NOT_FOUND", crossRec.Code, crossErr)
	}
	missingRec := f.getApproval(f.session(f.userID), "no-such-approval")
	_, missingErr := decodeBody(t, missingRec)
	if missingRec.Code != http.StatusNotFound || missingErr["code"] != "NOT_FOUND" {
		t.Fatalf("missing GET detail = %d %v, want 404 NOT_FOUND", missingRec.Code, missingErr)
	}
}

func TestApprovalDetailSpecContract(t *testing.T) {
	lines := specLines(t)
	getOp := specOperation(t, lines, "/api/v1/approvals/{id}", "get")
	if got := specResponseCodes(t, getOp); !slices.Equal(got, []string{"200", "401", "403", "404", "429"}) {
		t.Fatalf("GET /api/v1/approvals/{id} responses = %v", got)
	}
	getText := strings.Join(getOp, "\n")
	for _, want := range []string{"operationId: getApproval", "仅限人类管理员会话",
		ErrCodeAgentForbiddenApproval, "NOT_FOUND", "ApprovalDetailEnvelope"} {
		if !strings.Contains(getText, want) {
			t.Fatalf("GET /api/v1/approvals/{id} must contain %q", want)
		}
	}

	detailBlock := strings.Join(schemaBlock(t, lines, "ApprovalDetail"), "\n")
	if !strings.Contains(detailBlock, "$ref: '#/components/schemas/OutboundApproval'") {
		t.Fatal("ApprovalDetail must compose OutboundApproval via allOf")
	}
	baseFields := jsonFields(reflect.TypeOf(approvalView{}))
	allFields := jsonFields(reflect.TypeOf(approvalDetailView{}))
	var extraFields []string
	for _, f := range allFields {
		if !slices.Contains(baseFields, f) {
			extraFields = append(extraFields, f)
		}
	}
	for _, field := range extraFields {
		if !strings.Contains(detailBlock, field+":") {
			t.Fatalf("ApprovalDetail schema missing field %q", field)
		}
	}
	schemas := strings.Join(specBlock(t, lines, "schemas", 2), "\n")
	if !strings.Contains(schemas, "ApprovalDetailEnvelope: {type: object, required: [data]") {
		t.Fatal("schemas must define ApprovalDetailEnvelope")
	}

	approveText := strings.Join(specOperation(t, lines, "/api/v1/approvals/{id}/approve", "post"), "\n")
	if !strings.Contains(approveText, ErrCodeApprovalBodyMismatch) {
		t.Fatalf("POST /api/v1/approvals/{id}/approve must document 409 %s", ErrCodeApprovalBodyMismatch)
	}
}
