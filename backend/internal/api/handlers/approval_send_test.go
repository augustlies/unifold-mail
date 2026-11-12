package handlers

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
	"github.com/unifold-project/unifold/backend/internal/smtpengine"
)

// approvalSendFixture mounts the approval routes behind the human-or-agent
// authenticator over the Agent send fixture (real SMTP engine + fakemail).
type approvalSendFixture struct {
	*agentSendFixture
	mux      *http.ServeMux
	approval *ApprovalHandler
	service  *AgentSendService
	sessions map[string]string
}

// failingSender stands in for an SMTP server that refuses the mail.
type failingSender struct{ calls int }

func (s *failingSender) SendEmail(context.Context, string, smtpengine.SendRequest) (*smtpengine.SendResult, error) {
	s.calls++
	return nil, errors.New("smtpengine: send via smtp.163.com: 550 mailbox unavailable")
}

func newApprovalSendFixture(t *testing.T) *approvalSendFixture {
	t.Helper()
	base := newAgentSendFixture(t)
	issuer, err := middleware.NewTokenIssuer(bytes.Repeat([]byte{0x42}, 32))
	if err != nil {
		t.Fatalf("NewTokenIssuer: %v", err)
	}
	either := middleware.NewEitherAuthenticator(middleware.NewAuthenticator(base.repo, issuer),
		middleware.NewAgentAuthenticator(base.repo))
	service, ok := base.handler.Approval.(*AgentSendService)
	if !ok {
		t.Fatalf("send handler interceptor is %T, want *AgentSendService", base.handler.Approval)
	}
	handler := NewApprovalHandler(base.repo, either, base.hub, &middleware.AgentAuditor{Repo: base.repo})
	handler.Sender = service
	mux := http.NewServeMux()
	handler.RegisterProtected(mux)
	return &approvalSendFixture{agentSendFixture: base, mux: mux, approval: handler, service: service,
		sessions: map[string]string{}}
}

// session returns userID's web session cookie, creating the session once.
func (f *approvalSendFixture) session(userID string) string {
	f.t.Helper()
	if raw, ok := f.sessions[userID]; ok {
		return raw
	}
	raw := "approval-session-" + userID
	f.sessions[userID] = raw
	sum := sha256.Sum256([]byte(raw))
	if _, err := f.repo.CreateSession(context.Background(), userID, repository.NewSession{
		TokenHash: hex.EncodeToString(sum[:]), ClientType: repository.ClientWeb,
		ExpiresAt: time.Now().Add(time.Hour).UnixMilli(),
	}); err != nil {
		f.t.Fatalf("CreateSession: %v", err)
	}
	return raw
}

// approve posts /approve with a session cookie or, for a gy_pat_ value, as an Agent.
func (f *approvalSendFixture) approve(credential, approvalID string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/api/v1/approvals/"+approvalID+"/approve", nil)
	if strings.HasPrefix(credential, "gy_pat_") {
		req.Header.Set("Authorization", "Bearer "+credential)
	} else {
		req.AddCookie(&http.Cookie{Name: middleware.SessionCookieName, Value: credential})
		req.AddCookie(&http.Cookie{Name: middleware.CSRFCookieName, Value: "csrf-token"})
		req.Header.Set("X-CSRF-Token", "csrf-token")
	}
	rec := httptest.NewRecorder()
	f.mux.ServeHTTP(rec, req)
	return rec
}

func (f *approvalSendFixture) load(id string) *repository.Approval {
	f.t.Helper()
	approval, err := f.repo.GetApproval(context.Background(), f.userID, id)
	if err != nil {
		f.t.Fatalf("GetApproval: %v", err)
	}
	return approval
}

// queued sends one mail as an approval-mode agent and returns the approval id.
func (f *approvalSendFixture) queued() string {
	f.t.Helper()
	body := f.send(f.agent(repository.AgentPermissionSend, true, 5, "*"), f.account.ID, http.StatusAccepted)
	id, _ := body["approval_id"].(string)
	if id == "" {
		f.t.Fatalf("send body = %v, want an approval_id", body)
	}
	return id
}

// waitEvent returns the first frame of the given type, failing after 2s.
func waitEvent(t *testing.T, frames <-chan []byte, eventType string) string {
	t.Helper()
	deadline := time.After(2 * time.Second)
	for {
		select {
		case frame := <-frames:
			if text := string(frame); strings.Contains(text, "event: "+eventType) {
				return text
			}
		case <-deadline:
			t.Fatalf("no %s event", eventType)
		}
	}
}

func decodeBody(t *testing.T, rec *httptest.ResponseRecorder) (map[string]any, map[string]any) {
	t.Helper()
	var envelope struct {
		Data  map[string]any `json:"data"`
		Error map[string]any `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	return envelope.Data, envelope.Error
}

func TestApprovalSendQueueThenHumanApproveSends(t *testing.T) {
	f := newApprovalSendFixture(t)
	sub := f.hub.Subscribe(context.Background(), f.userID)
	defer sub.Cancel()

	id := f.queued()
	if pending := waitEvent(t, sub.Frames, events.TypeApprovalPending); !strings.Contains(pending, id) {
		t.Fatalf("approval.pending frame lacks the id: %s", pending)
	}
	if f.smtp.SentCount() != 0 {
		t.Fatal("a queued approval reached SMTP before review")
	}

	rec := f.approve(f.session(f.userID), id)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("approve = %d: %s", rec.Code, rec.Body.String())
	}
	data, _ := decodeBody(t, rec)
	if data["id"] != id || data["status"] != repository.ApprovalStatusApprovedSent {
		t.Fatalf("approve body = %v", data)
	}
	if approved := waitEvent(t, sub.Frames, TypeApprovalApproved); !strings.Contains(approved, id) {
		t.Fatalf("approval.approved frame lacks the id: %s", approved)
	}
	if f.smtp.SentCount() != 1 || f.smtp.SentMessages()[0].To[0] != "bob@example.org" {
		t.Fatalf("SMTP sent %d mails, want 1 to bob", f.smtp.SentCount())
	}
	if len(f.sentCopy.accounts) != 1 || f.sentCopy.accounts[0] != f.account.ID {
		t.Fatalf("sent copy accounts = %v", f.sentCopy.accounts)
	}
	stored := f.load(id)
	if stored.Status != repository.ApprovalStatusApprovedSent || stored.SentAt == 0 ||
		stored.ReviewedAt == 0 || stored.ErrorMessage != "" {
		t.Fatalf("stored approval = %+v", stored)
	}

	var found bool
	for _, entry := range f.auditActions() {
		if entry.Action != "approval.approve" {
			continue
		}
		found = true
		if entry.ActorType != repository.ActorUser || entry.TargetID != id ||
			!strings.Contains(entry.DetailJSON, stored.TokenID) || !strings.Contains(entry.DetailJSON, "bob@example.org") ||
			!strings.Contains(entry.DetailJSON, f.account.ID) || strings.Contains(entry.DetailJSON, "本周进展") {
			t.Fatalf("approve audit = %+v", entry)
		}
	}
	if !found {
		t.Fatalf("no approval.approve audit row: %+v", f.auditActions())
	}

	if again := f.approve(f.session(f.userID), id); again.Code != http.StatusConflict {
		t.Fatalf("second approve = %d, want 409", again.Code)
	}
	if f.smtp.SentCount() != 1 {
		t.Fatalf("SentCount = %d after a repeated approve, want 1", f.smtp.SentCount())
	}
}

func TestApprovalApproveRejectsAgentToken(t *testing.T) {
	f := newApprovalSendFixture(t)
	id := f.queued()
	created, err := f.repo.CreateAgentToken(context.Background(), f.userID, repository.NewAgentToken{
		Name: "self-approver", PermissionLevel: repository.AgentPermissionSend, RequireSendApproval: true})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	rec := f.approve(created.Plaintext, id)
	_, apiErr := decodeBody(t, rec)
	if rec.Code != http.StatusForbidden || apiErr["code"] != ErrCodeAgentForbiddenApproval {
		t.Fatalf("agent approve = %d %v, want 403 %s", rec.Code, apiErr, ErrCodeAgentForbiddenApproval)
	}
	if f.smtp.SentCount() != 0 || f.load(id).Status != repository.ApprovalStatusPending {
		t.Fatal("an agent approve changed the approval or sent mail")
	}
}

func TestApprovalApproveSendFailureMarksFailed(t *testing.T) {
	f := newApprovalSendFixture(t)
	sub := f.hub.Subscribe(context.Background(), f.userID)
	defer sub.Cancel()
	id := f.queued()
	broken := &failingSender{}
	f.approval.Sender = &AgentSendService{Sender: broken, SentCopy: f.sentCopy, Accounts: f.repo}

	rec := f.approve(f.session(f.userID), id)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("approve = %d %s", rec.Code, rec.Body.String())
	}
	if frame := waitEvent(t, sub.Frames, TypeApprovalFailed); !strings.Contains(frame, id) {
		t.Fatalf("approval.failed frame lacks the id: %s", frame)
	}
	stored := f.load(id)
	if stored.Status != repository.ApprovalStatusFailed || stored.SentAt != 0 ||
		!strings.Contains(stored.ErrorMessage, "550 mailbox unavailable") || stored.ReviewedAt == 0 {
		t.Fatalf("stored approval = %+v", stored)
	}
	if broken.calls != 1 || len(f.sentCopy.raws) != 0 {
		t.Fatalf("sender calls = %d, sent copies = %d", broken.calls, len(f.sentCopy.raws))
	}
	var audited bool
	for _, entry := range f.auditActions() {
		audited = audited || (entry.Action == "approval.approve_failed" && entry.TargetID == id)
	}
	if !audited {
		t.Fatal("no approval.approve_failed audit row")
	}
	if again := f.approve(f.session(f.userID), id); again.Code != http.StatusConflict || broken.calls != 1 {
		t.Fatalf("approve after failure = %d, calls %d; want 409 without a resend", again.Code, broken.calls)
	}
}

func TestApprovalApproveConcurrentSendsOnce(t *testing.T) {
	f := newApprovalSendFixture(t)
	id := f.queued()
	cookie := f.session(f.userID)
	codes := make([]int, 2)
	var wg sync.WaitGroup
	for i := range codes {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			codes[i] = f.approve(cookie, id).Code
		}(i)
	}
	wg.Wait()
	ok, conflict := 0, 0
	for _, code := range codes {
		switch code {
		case http.StatusAccepted:
			ok++
		case http.StatusConflict:
			conflict++
		}
	}
	if ok != 1 || conflict != 1 {
		t.Fatalf("concurrent approve codes = %v, want one 202 and one 409", codes)
	}
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		if f.smtp.SentCount() >= 1 && f.load(id).SentAt != 0 {
			break
		}
	}
	if f.smtp.SentCount() != 1 {
		t.Fatalf("SentCount = %d, want exactly one send", f.smtp.SentCount())
	}
}

func TestApprovalApproveScopesAndConfiguration(t *testing.T) {
	f := newApprovalSendFixture(t)
	id := f.queued()
	bob, err := f.repo.CreateUser(context.Background(), "bob", "argon2-hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	if rec := f.approve(f.session(bob.ID), id); rec.Code != http.StatusNotFound {
		t.Fatalf("cross-user approve = %d, want 404", rec.Code)
	}
	if rec := f.approve(f.session(f.userID), "missing-approval"); rec.Code != http.StatusNotFound {
		t.Fatalf("unknown approval = %d, want 404", rec.Code)
	}
	// approve is POST-only: other methods stay unregistered and do nothing.
	for _, method := range []string{http.MethodGet, http.MethodDelete} {
		rec := httptest.NewRecorder()
		f.mux.ServeHTTP(rec, httptest.NewRequest(method, "/api/v1/approvals/"+id+"/approve", nil))
		if rec.Code != http.StatusNotFound && rec.Code != http.StatusMethodNotAllowed {
			t.Fatalf("%s /approve = %d, want unregistered (404/405)", method, rec.Code)
		}
	}
	f.approval.Sender = nil
	if rec := f.approve(f.session(f.userID), id); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("approve without a sender = %d, want 503", rec.Code)
	}
	if f.smtp.SentCount() != 0 || f.load(id).Status != repository.ApprovalStatusPending {
		t.Fatal("a refused approve changed the approval or sent mail")
	}
}
