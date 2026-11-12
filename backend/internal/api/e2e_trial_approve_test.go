package api_test

import (
	"bytes"
	"encoding/base64"
	"io"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/http"
	"net/mail"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// M6-F01: the trial path the owner walked. An Agent token that requires
// approval by default sends over MCP; the mail waits in the queue (visible to
// the token through list_pending_approvals); the human, in the web Cookie
// session with X-CSRF-Token, reads the detail and approves; fakemail SMTP gets
// exactly that one mail; a second approval is 409. An HTML-only send must not be
// flagged body_mismatch and is approved the same way. Failures never print the
// token plaintext.

// trialMail is what one MCP send_email submits and what SMTP must carry.
type trialMail struct {
	subject, bodyText, bodyHTML string
	to                          []string
	wantPlain, wantHTML         string // decoded SMTP body parts must contain these
}

func TestTrialMCPSendThenWebApprove(t *testing.T) {
	env := newM2Env(t)
	gmailID := env.createAccount(m2GmailAddress, "gmail", env.gmail)
	env.syncAccount(gmailID)
	token := trialIssueDefaultToken(t, env, gmailID)
	mcp := env.m4OpenMCP(t, token, false)

	text := "试用审批正文：请把下周的排期发给我。\r\n第二行。"
	trialSendAndApprove(t, env, mcp, gmailID, trialMail{
		subject: "试用：MCP 发信网页批准", bodyText: text, to: []string{"boss@example.com"},
		wantPlain: text,
	})
	trialSendAndApprove(t, env, mcp, gmailID, trialMail{
		subject: "试用：只有 HTML", bodyHTML: "<p>HTML 审批正文：<b>只有 HTML</b></p>",
		to: []string{"boss@example.com", "peer@example.com"}, wantPlain: "只有 HTML", wantHTML: "<b>只有 HTML</b>",
	})
}

// trialIssueDefaultToken creates a send token without require_send_approval,
// so the server default (approval required) applies; returns the plaintext.
func trialIssueDefaultToken(t *testing.T, env *m2Env, accountID string) string {
	t.Helper()
	view := env.data(env.call(http.MethodPost, "/api/v1/agent-tokens", map[string]any{
		"name": "试用 key", "permission_level": "send", "allowed_account_ids": []string{accountID},
		"daily_send_limit": 5,
	}, nil), http.StatusCreated)
	token, _ := view["token"].(string)
	if !strings.HasPrefix(token, "gy_pat_") || view["require_send_approval"] != true {
		t.Fatalf("default agent token: prefix ok %v, require_send_approval %v",
			strings.HasPrefix(token, "gy_pat_"), view["require_send_approval"])
	}
	return token
}

// trialSendAndApprove runs one MCP send → web approve round and checks SMTP.
func trialSendAndApprove(t *testing.T, env *m2Env, mcp *m4MCP, accountID string, m trialMail) {
	t.Helper()
	before := env.gmail.SentCount()
	args := map[string]any{"account_id": accountID, "to": m.to, "subject": m.subject}
	if m.bodyText != "" {
		args["body_text"] = m.bodyText
	}
	if m.bodyHTML != "" {
		args["body_html"] = m.bodyHTML
	}
	res := mcp.callTool(t, "send_email", args)
	approvalID, _ := res.Payload["approval_id"].(string)
	if res.IsError || res.Payload["status"] != handlers.AgentSendStatusPending || approvalID == "" {
		t.Fatalf("%s: send_email = error %v code %q status %v", m.subject, res.IsError, res.Code, res.Payload["status"])
	}
	if got := env.gmail.SentCount(); got != before {
		t.Fatalf("%s: SMTP accepted %d new messages before approval, want 0", m.subject, got-before)
	}

	// The token sees its own pending approval but has no way to approve it.
	pending := mcp.callTool(t, "list_pending_approvals", map[string]any{})
	if pending.IsError || !trialListsApproval(pending.Payload, approvalID) {
		t.Fatalf("%s: list_pending_approvals misses %s: %s", m.subject, approvalID, pending.Text)
	}

	// The human acts through the browser session: cookies + X-CSRF-Token (env.call).
	if env.cookies[middleware.CSRFCookieName] == "" {
		t.Fatalf("web session has no CSRF cookie")
	}
	path := "/api/v1/approvals/" + approvalID
	detail := env.data(env.call(http.MethodGet, path, nil, nil), http.StatusOK)
	if detail["body_mismatch"] != false || detail["subject"] != m.subject || detail["status"] != repository.ApprovalStatusPending {
		t.Fatalf("%s: approval detail mismatch %v subject %v status %v",
			m.subject, detail["body_mismatch"], detail["subject"], detail["status"])
	}
	approved := env.data(env.call(http.MethodPost, path+"/approve", nil, nil), http.StatusAccepted)
	if approved["status"] != repository.ApprovalStatusApprovedSent {
		t.Fatalf("%s: approve status = %v", m.subject, approved["status"])
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if env.gmail.SentCount() >= before+1 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}

	sent := env.gmail.SentMessages()
	if len(sent) != before+1 {
		t.Fatalf("%s: SMTP accepted %d new messages after approval, want 1", m.subject, len(sent)-before)
	}
	got := sent[before]
	if got.From != m2GmailAddress || !slices.Equal(got.To, m.to) {
		t.Fatalf("%s: SMTP envelope from %q to %v, want %q to %v", m.subject, got.From, got.To, m2GmailAddress, m.to)
	}
	subject, plain, html := trialDecodeMail(t, got.Data)
	if subject != m.subject {
		t.Fatalf("SMTP subject = %q, want %q", subject, m.subject)
	}
	if !strings.Contains(normalizeCRLF(plain), normalizeCRLF(m.wantPlain)) {
		t.Fatalf("%s: SMTP plain body = %q, want it to contain %q", m.subject, plain, m.wantPlain)
	}
	if m.wantHTML != "" && !strings.Contains(html, m.wantHTML) {
		t.Fatalf("%s: SMTP HTML body = %q, want it to contain %q", m.subject, html, m.wantHTML)
	}

	// Approving again loses the compare-and-swap and sends nothing more.
	if code := m4ErrorCode(t, env.call(http.MethodPost, path+"/approve", nil, nil), http.StatusConflict); code != "ERR_APPROVAL_ALREADY_DECIDED" {
		t.Fatalf("%s: second approval code = %q", m.subject, code)
	}
	if n := env.gmail.SentCount(); n != before+1 {
		t.Fatalf("%s: SMTP accepted %d new messages after the second approval, want 1", m.subject, n-before)
	}
}

// trialListsApproval reports whether list_pending_approvals returned approvalID.
func trialListsApproval(payload map[string]any, approvalID string) bool {
	items, _ := payload["approvals"].([]any)
	for _, item := range items {
		if entry, _ := item.(map[string]any); entry["approval_id"] == approvalID && entry["status"] == repository.ApprovalStatusPending {
			return true
		}
	}
	return false
}

func normalizeCRLF(s string) string {
	return strings.TrimSpace(strings.ReplaceAll(s, "\r\n", "\n"))
}

// trialDecodeMail parses the raw SMTP DATA: decoded subject, text/plain and text/html parts.
func trialDecodeMail(t *testing.T, raw []byte) (subject, plain, html string) {
	t.Helper()
	msg, err := mail.ReadMessage(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("parse SMTP message: %v", err)
	}
	if subject, err = new(mime.WordDecoder).DecodeHeader(msg.Header.Get("Subject")); err != nil {
		t.Fatalf("decode subject: %v", err)
	}
	plain, html = trialWalkMIME(t, msg.Header.Get("Content-Type"), msg.Header.Get("Content-Transfer-Encoding"), msg.Body)
	return subject, plain, html
}

// trialWalkMIME collects text/plain and text/html leaves, undoing the transfer encoding.
func trialWalkMIME(t *testing.T, contentType, encoding string, r io.Reader) (plain, html string) {
	t.Helper()
	media, params, err := mime.ParseMediaType(contentType)
	if err != nil {
		media = "text/plain"
	}
	if strings.HasPrefix(media, "multipart/") {
		mr := multipart.NewReader(r, params["boundary"])
		for {
			part, err := mr.NextRawPart()
			if err == io.EOF {
				return plain, html
			}
			if err != nil {
				t.Fatalf("read MIME part: %v", err)
			}
			p, h := trialWalkMIME(t, part.Header.Get("Content-Type"), part.Header.Get("Content-Transfer-Encoding"), part)
			plain, html = plain+p, html+h
		}
	}
	switch strings.ToLower(strings.TrimSpace(encoding)) {
	case "base64":
		r = base64.NewDecoder(base64.StdEncoding, r)
	case "quoted-printable":
		r = quotedprintable.NewReader(r)
	}
	body, err := io.ReadAll(r)
	if err != nil {
		t.Fatalf("decode %s part: %v", media, err)
	}
	switch media {
	case "text/plain":
		return string(body), ""
	case "text/html":
		return "", string(body)
	}
	return "", ""
}
