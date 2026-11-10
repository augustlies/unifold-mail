package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
	"github.com/unifold-project/unifold/backend/internal/smtpengine"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

const agentSendPassword = "agent-app-password"

// agentSendFixture is a SendHandler built directly over a migrated database, a
// real SMTP engine pointed at fakemail and the Agent send service.
type agentSendFixture struct {
	t        *testing.T
	repo     *repository.Repository
	hub      *events.Hub
	smtp     *fakemail.Server
	sentCopy *recordingSentCopy
	handler  *SendHandler
	userID   string
	account  *repository.Account
	other    *repository.Account
}

// recordingSentCopy records the sent copies handed over after a real send.
type recordingSentCopy struct {
	accounts []string
	raws     [][]byte
}

func (r *recordingSentCopy) HandleSentCopy(_ context.Context, _ string, account *repository.Account, raw []byte) error {
	r.accounts = append(r.accounts, account.ID)
	r.raws = append(r.raws, raw)
	return nil
}

func newAgentSendFixture(t *testing.T) *agentSendFixture {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "agent-send.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	user, err := repo.CreateUser(ctx, "alice", "argon2-hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	server, err := fakemail.New(fakemail.Config{Username: "alice@163.com", Password: agentSendPassword})
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	kek := bytes.Repeat([]byte{0x11}, crypto.KeySize)
	f := &agentSendFixture{t: t, repo: repo, hub: events.NewHub(), smtp: server,
		sentCopy: &recordingSentCopy{}, userID: user.ID}
	t.Cleanup(f.hub.Close)
	f.account = f.createAccount(kek, "alice@163.com")
	f.other = f.createAccount(kek, "alice-work@163.com")

	sender := smtpengine.NewSender(repo, repo, kek)
	sender.RateWait = 10 * time.Millisecond
	sender.Timeout = 10 * time.Second
	f.handler = NewSendHandler(repo, nil, sender, f.sentCopy, nil, nil)
	f.handler.Approval = NewAgentSendService(repo, sender, f.sentCopy, nil, f.hub)
	return f
}

func (f *agentSendFixture) createAccount(kek []byte, email string) *repository.Account {
	f.t.Helper()
	cred, dek, _, err := crypto.SealCredential(kek, 1, []byte(agentSendPassword))
	if err != nil {
		f.t.Fatalf("SealCredential: %v", err)
	}
	host, portText, _ := net.SplitHostPort(f.smtp.SMTPAddr())
	port, _ := strconv.Atoi(portText)
	account, err := f.repo.CreateAccount(context.Background(), f.userID, repository.NewAccount{
		EmailAddress: email, DisplayName: "Alice", ProviderCode: "netease",
		IMAPHost: "imap.163.com", IMAPUsername: email,
		SMTPHost: host, SMTPPort: port, SMTPSecurity: "none", SMTPUsername: "alice@163.com",
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1, SyncDays: -1,
	})
	if err != nil {
		f.t.Fatalf("CreateAccount: %v", err)
	}
	return account
}

// agent issues a real token row (approvals reference it) and returns the
// identity the Agent middleware would have injected.
func (f *agentSendFixture) agent(level string, approval bool, limit int, allowed ...string) middleware.AgentIdentity {
	f.t.Helper()
	created, err := f.repo.CreateAgentToken(context.Background(), f.userID, repository.NewAgentToken{
		Name: "bot", PermissionLevel: level, AllowedAccountIDs: allowed,
		RequireSendApproval: approval, DailySendLimit: limit,
	})
	if err != nil {
		f.t.Fatalf("CreateAgentToken: %v", err)
	}
	tok := created.Token
	return middleware.AgentIdentity{UserID: f.userID, TokenID: tok.ID, PermissionLevel: tok.PermissionLevel,
		AllowedAccountIDs: tok.AllowedAccountIDs, RequireSendApproval: tok.RequireSendApproval,
		DailySendLimit: tok.DailySendLimit, IPAddress: "203.0.113.7"}
}

// send posts one mail from accountID as agent and decodes the response body.
func (f *agentSendFixture) send(agent middleware.AgentIdentity, accountID string, want int) map[string]any {
	f.t.Helper()
	raw, _ := json.Marshal(map[string]any{"account_id": accountID, "to": []string{"bob@example.org"},
		"subject": "周报", "body_text": "本周进展见附件。"})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/messages/send", bytes.NewReader(raw))
	req = req.WithContext(middleware.WithAgentIdentity(req.Context(), agent))
	rec := httptest.NewRecorder()
	handle(f.handler.Send).ServeHTTP(rec, req)
	if rec.Code != want {
		f.t.Fatalf("status = %d, want %d: %s", rec.Code, want, rec.Body.String())
	}
	var envelope struct {
		Data  map[string]any `json:"data"`
		Error map[string]any `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		f.t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	if envelope.Error != nil {
		return map[string]any{"error": envelope.Error}
	}
	return envelope.Data
}

func (f *agentSendFixture) approvals(status string) []repository.Approval {
	f.t.Helper()
	list, err := f.repo.ListApprovals(context.Background(), f.userID, status, 0, 0)
	if err != nil {
		f.t.Fatalf("ListApprovals: %v", err)
	}
	return list
}

func (f *agentSendFixture) auditActions() []repository.AuditEntry {
	f.t.Helper()
	logs, err := f.repo.ListAuditLogs(context.Background(), f.userID, 0, 0)
	if err != nil {
		f.t.Fatalf("ListAuditLogs: %v", err)
	}
	return logs
}

func errorCode(body map[string]any) string {
	envelope, _ := body["error"].(map[string]any)
	code, _ := envelope["code"].(string)
	return code
}

func TestAgentSendQueuesPendingApproval(t *testing.T) {
	f := newAgentSendFixture(t)
	sub := f.hub.Subscribe(context.Background(), f.userID)
	defer sub.Cancel()
	agent := f.agent(repository.AgentPermissionSend, true, 5, f.account.ID)

	body := f.send(agent, f.account.ID, http.StatusAccepted)
	approvalID, _ := body["approval_id"].(string)
	if body["status"] != "pending_approval" || approvalID == "" {
		t.Fatalf("body = %v, want pending_approval with an approval_id", body)
	}
	if f.smtp.SentCount() != 0 || len(f.sentCopy.raws) != 0 {
		t.Fatalf("SMTP was used for a pending approval: sent=%d", f.smtp.SentCount())
	}
	pending := f.approvals(repository.ApprovalStatusPending)
	if len(pending) != 1 || pending[0].ID != approvalID || pending[0].TokenID != agent.TokenID {
		t.Fatalf("pending approvals = %+v", pending)
	}

	select {
	case frame := <-sub.Frames:
		text := string(frame)
		for _, want := range []string{"event: approval.pending", approvalID, agent.TokenID,
			"alice@163.com", "bob@example.org", "周报"} {
			if !strings.Contains(text, want) {
				t.Fatalf("SSE frame is missing %q: %s", want, text)
			}
		}
		if strings.Contains(text, "本周进展") {
			t.Fatalf("SSE frame leaked the body: %s", text)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("no approval.pending event")
	}

	logs := f.auditActions()
	if len(logs) != 1 || logs[0].ActorType != repository.ActorAgentToken || logs[0].ActorID != agent.TokenID ||
		logs[0].Action != "send_email" || logs[0].TargetID != approvalID {
		t.Fatalf("audit logs = %+v", logs)
	}
	if strings.Contains(logs[0].DetailJSON, "本周进展") {
		t.Fatalf("audit detail leaked the body: %s", logs[0].DetailJSON)
	}
}

func TestAgentSendAutoSendsWithinLimit(t *testing.T) {
	f := newAgentSendFixture(t)
	agent := f.agent(repository.AgentPermissionSend, false, 1, "*")

	body := f.send(agent, f.account.ID, http.StatusOK)
	if body["sent"] != true || body["status"] != "sent" || body["message_id"] == "" {
		t.Fatalf("body = %v, want a sent message", body)
	}
	if f.smtp.SentCount() != 1 {
		t.Fatalf("SentCount = %d, want 1", f.smtp.SentCount())
	}
	if sent := f.smtp.SentMessages()[0]; len(sent.To) != 1 || sent.To[0] != "bob@example.org" {
		t.Fatalf("RCPT TO = %v", sent.To)
	}
	if len(f.sentCopy.accounts) != 1 || f.sentCopy.accounts[0] != f.account.ID {
		t.Fatalf("sent copy accounts = %v", f.sentCopy.accounts)
	}
	auto := f.approvals(repository.ApprovalStatusAutoSent)
	if len(auto) != 1 || auto[0].TokenID != agent.TokenID || auto[0].ID != body["approval_id"] {
		t.Fatalf("auto_sent approvals = %+v, body = %v", auto, body)
	}
	logs := f.auditActions()
	if len(logs) != 1 || logs[0].ActorID != agent.TokenID || !strings.Contains(logs[0].DetailJSON, "auto_sent") {
		t.Fatalf("audit logs = %+v", logs)
	}
}

func TestAgentSendRejectsOverDailyLimit(t *testing.T) {
	f := newAgentSendFixture(t)
	agent := f.agent(repository.AgentPermissionSend, false, 1, "*")
	f.send(agent, f.account.ID, http.StatusOK)

	body := f.send(agent, f.account.ID, http.StatusTooManyRequests)
	envelope, _ := body["error"].(map[string]any)
	if errorCode(body) != "ERR_DAILY_SEND_LIMIT_EXCEEDED" || envelope["limit"] != float64(1) || envelope["used"] != float64(1) {
		t.Fatalf("body = %v, want ERR_DAILY_SEND_LIMIT_EXCEEDED with limit 1 used 1", body)
	}
	if f.smtp.SentCount() != 1 {
		t.Fatalf("SentCount = %d, want the second send blocked", f.smtp.SentCount())
	}
	if n := len(f.approvals(repository.ApprovalStatusAutoSent)); n != 1 {
		t.Fatalf("auto_sent rows = %d, want 1", n)
	}
	if logs := f.auditActions(); len(logs) != 2 || !strings.Contains(logs[0].DetailJSON, "daily_limit_exceeded") {
		t.Fatalf("audit logs = %+v", logs)
	}
}

func TestAgentSendRejectsLowPermission(t *testing.T) {
	f := newAgentSendFixture(t)
	for _, level := range []string{repository.AgentPermissionRead, repository.AgentPermissionOrganize} {
		for _, approval := range []bool{true, false} {
			body := f.send(f.agent(level, approval, 5, "*"), f.account.ID, http.StatusForbidden)
			if errorCode(body) != middleware.ErrCodeAgentForbiddenPermission {
				t.Fatalf("%s token: body = %v", level, body)
			}
		}
	}
	if f.smtp.SentCount() != 0 || len(f.approvals("")) != 0 {
		t.Fatal("a low-permission token reached SMTP or the queue")
	}
}

func TestAgentSendRejectsAccountOutsideWhitelist(t *testing.T) {
	f := newAgentSendFixture(t)
	for _, approval := range []bool{true, false} {
		agent := f.agent(repository.AgentPermissionSend, approval, 5, f.account.ID)
		body := f.send(agent, f.other.ID, http.StatusForbidden)
		if errorCode(body) != middleware.ErrCodeAgentForbiddenAccount {
			t.Fatalf("approval=%v: body = %v", approval, body)
		}
	}
	if f.smtp.SentCount() != 0 || len(f.approvals("")) != 0 {
		t.Fatal("a non-whitelisted mailbox reached SMTP or the queue")
	}
}

func TestAgentSendServiceSkipsHumanCallers(t *testing.T) {
	f := newAgentSendFixture(t)
	service := NewAgentSendService(f.repo, nil, nil, nil, f.hub)
	result, err := service.InterceptSend(context.Background(), f.userID, SendRequest{AccountID: f.account.ID})
	if result != nil || err != nil {
		t.Fatalf("InterceptSend for a human = (%v, %v), want (nil, nil)", result, err)
	}
}
