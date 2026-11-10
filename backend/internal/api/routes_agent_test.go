package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
)

// agentRoutesEnv is the production router built by New, with one user, one
// mailbox and a human web session.
type agentRoutesEnv struct {
	t       *testing.T
	repo    *repository.Repository
	handler http.Handler
	userID  string
	account string
	session string
}

func newAgentRoutesEnv(t *testing.T) *agentRoutesEnv {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "agent-routes.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	handler, err := New(Options{Repo: repo, KEK: bytes.Repeat([]byte{0x11}, crypto.KeySize),
		SigningKey: bytes.Repeat([]byte{0x42}, 32), Database: database})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	t.Cleanup(func() { _ = handler.(interface{ Close() error }).Close() })

	user, err := repo.CreateUser(ctx, "alice", "argon2-hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	account, err := repo.CreateAccount(ctx, user.ID, repository.NewAccount{
		EmailAddress: "alice@163.com", DisplayName: "Alice", ProviderCode: "netease",
		IMAPHost: "imap.163.com", IMAPUsername: "alice@163.com",
		SMTPHost: "127.0.0.1", SMTPPort: 1, SMTPSecurity: "none", SMTPUsername: "alice@163.com",
		EncryptedCredential: "sealed", EncryptedDEK: "sealed", KeyVersion: 1, SyncDays: -1,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	session := "agent-routes-session"
	sum := sha256.Sum256([]byte(session))
	if _, err := repo.CreateSession(ctx, user.ID, repository.NewSession{
		TokenHash: hex.EncodeToString(sum[:]), ClientType: repository.ClientWeb, ExpiresAt: 1 << 60,
	}); err != nil {
		t.Fatalf("CreateSession: %v", err)
	}
	return &agentRoutesEnv{t: t, repo: repo, handler: handler, userID: user.ID,
		account: account.ID, session: session}
}

// token issues an Agent token and returns its plaintext.
func (e *agentRoutesEnv) token(level string) string {
	e.t.Helper()
	created, err := e.repo.CreateAgentToken(context.Background(), e.userID, repository.NewAgentToken{
		Name: "bot-" + level, PermissionLevel: level, AllowedAccountIDs: []string{"*"},
		RequireSendApproval: true, DailySendLimit: 5,
	})
	if err != nil {
		e.t.Fatalf("CreateAgentToken: %v", err)
	}
	return created.Plaintext
}

// call sends a request as the Agent bearer, or as the human session when
// bearer is empty and human is true, or anonymously otherwise.
func (e *agentRoutesEnv) call(method, path, bearer string, human bool, body any) (int, map[string]any) {
	e.t.Helper()
	var raw []byte
	if body != nil {
		raw, _ = json.Marshal(body)
	}
	req := httptest.NewRequest(method, path, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	if human {
		req.AddCookie(&http.Cookie{Name: middleware.SessionCookieName, Value: e.session})
		req.AddCookie(&http.Cookie{Name: middleware.CSRFCookieName, Value: "csrf"})
		req.Header.Set("X-CSRF-Token", "csrf")
	}
	rec := httptest.NewRecorder()
	e.handler.ServeHTTP(rec, req)
	out := map[string]any{}
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func errorCode(body map[string]any) string {
	if inner, ok := body["error"].(map[string]any); ok {
		code, _ := inner["code"].(string)
		return code
	}
	code, _ := body["code"].(string)
	return code
}

func sendBody(accountID string) map[string]any {
	return map[string]any{"account_id": accountID, "to": []string{"bob@example.com"},
		"subject": "hello", "body_text": "hi"}
}

// TestApprovalRoutesMountedForHumansAndAgents checks that the production
// router mounts the approval routes behind human-or-agent auth: humans list
// and decide, Agents get 403 ERR_AGENT_FORBIDDEN_APPROVAL rather than 401.
func TestApprovalRoutesMountedForHumansAndAgents(t *testing.T) {
	env := newAgentRoutesEnv(t)
	agent := env.token(repository.AgentPermissionSend)

	if code, body := env.call(http.MethodGet, "/api/v1/approvals", "", true, nil); code != http.StatusOK {
		t.Fatalf("human list = %d %v, want 200", code, body)
	}
	if code, _ := env.call(http.MethodGet, "/api/v1/approvals", "", false, nil); code != http.StatusUnauthorized {
		t.Fatalf("anonymous list = %d, want 401", code)
	}
	if code, _ := env.call(http.MethodPost, "/api/v1/approvals/missing/reject", "", true, nil); code != http.StatusNotFound {
		t.Fatalf("human reject unknown = %d, want 404", code)
	}
	for _, route := range []struct{ method, path string }{
		{http.MethodGet, "/api/v1/approvals"},
		{http.MethodPost, "/api/v1/approvals/any/approve"},
		{http.MethodPost, "/api/v1/approvals/any/reject"},
	} {
		code, body := env.call(route.method, route.path, agent, false, nil)
		if code != http.StatusForbidden || errorCode(body) != "ERR_AGENT_FORBIDDEN_APPROVAL" {
			t.Fatalf("agent %s %s = %d %v, want 403 ERR_AGENT_FORBIDDEN_APPROVAL",
				route.method, route.path, code, body)
		}
	}
}

// TestAgentSendRouteAcceptsSendLevelTokens checks the send route's new chain:
// send-level Agents reach the approval queue (202), lower levels are stopped
// by RequireAgentPermission (403) and anonymous callers still get 401.
func TestAgentSendRouteAcceptsSendLevelTokens(t *testing.T) {
	env := newAgentRoutesEnv(t)
	const path = "/api/v1/messages/send"

	code, body := env.call(http.MethodPost, path, env.token(repository.AgentPermissionSend), false, sendBody(env.account))
	if code != http.StatusAccepted {
		t.Fatalf("send-level agent = %d %v, want 202", code, body)
	}
	data, _ := body["data"].(map[string]any)
	if data == nil {
		data = body
	}
	if data["status"] != "pending_approval" || data["approval_id"] == "" || data["approval_id"] == nil {
		t.Fatalf("send-level agent body = %v, want pending_approval with approval_id", body)
	}
	if code, list := env.call(http.MethodGet, "/api/v1/approvals?status=pending", "", true, nil); code != http.StatusOK ||
		!bytes.Contains(mustJSON(t, list), []byte("bob@example.com")) {
		t.Fatalf("human list after agent send = %d %v, want the queued approval", code, list)
	}

	for _, level := range []string{repository.AgentPermissionRead, repository.AgentPermissionOrganize} {
		code, body := env.call(http.MethodPost, path, env.token(level), false, sendBody(env.account))
		if code != http.StatusForbidden || errorCode(body) != middleware.ErrCodeAgentForbiddenPermission {
			t.Fatalf("%s agent send = %d %v, want 403 %s", level, code, body,
				middleware.ErrCodeAgentForbiddenPermission)
		}
	}
	if code, _ := env.call(http.MethodPost, path, "", false, sendBody(env.account)); code != http.StatusUnauthorized {
		t.Fatalf("anonymous send = %d, want 401", code)
	}
	if code, _ := env.call(http.MethodPost, path, "gy_pat_bogus", false, sendBody(env.account)); code != http.StatusUnauthorized {
		t.Fatalf("unknown agent token send = %d, want 401", code)
	}
	// A human session still reaches the human send path (no SMTP server is
	// listening, so the send itself fails, but never with 401/403).
	if code, body := env.call(http.MethodPost, path, "", true, sendBody(env.account)); code == http.StatusUnauthorized ||
		code == http.StatusForbidden || code == http.StatusAccepted {
		t.Fatalf("human send = %d %v, want the human send path", code, body)
	}
}

func mustJSON(t *testing.T, v any) []byte {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	return raw
}

// TestApprovalHandlerBuiltByMountAgentRoutes checks that routes_agent.go
// itself constructs the ApprovalHandler from the shared human-or-agent
// authenticator, send core and event hub, and mounts its three routes.
func TestApprovalHandlerBuiltByMountAgentRoutes(t *testing.T) {
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "mount-agent.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	issuer, err := middleware.NewTokenIssuer(bytes.Repeat([]byte{0x42}, 32))
	if err != nil {
		t.Fatalf("NewTokenIssuer: %v", err)
	}
	hub := events.NewHub()
	t.Cleanup(hub.Close)
	app := &appRoutes{Repo: repo, Events: hub,
		Either:   middleware.NewEitherAuthenticator(middleware.NewAuthenticator(repo, issuer), middleware.NewAgentAuthenticator(repo)),
		SendCore: handlers.NewAgentSendService(repo, nil, nil, nil, hub)}

	mux := http.NewServeMux()
	mountAgentRoutes(mux, app)
	got := app.ApprovalHandler
	if got == nil || got.Auth != app.Either || got.Sender != app.SendCore || got.Hub != hub || got.Repo != repo {
		t.Fatalf("mountAgentRoutes built %+v, want the shared Either, SendCore, hub and repo", got)
	}

	user, err := repo.CreateUser(ctx, "bob", "argon2-hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	token, err := repo.CreateAgentToken(ctx, user.ID, repository.NewAgentToken{Name: "bot",
		PermissionLevel: repository.AgentPermissionSend, AllowedAccountIDs: []string{"*"}, RequireSendApproval: true})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	for _, route := range []struct{ method, path string }{
		{http.MethodGet, "/api/v1/approvals"},
		{http.MethodPost, "/api/v1/approvals/x/approve"},
		{http.MethodPost, "/api/v1/approvals/x/reject"},
	} {
		req := httptest.NewRequest(route.method, route.path, nil)
		req.Header.Set("Authorization", "Bearer "+token.Plaintext)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden || !bytes.Contains(rec.Body.Bytes(), []byte("ERR_AGENT_FORBIDDEN_APPROVAL")) {
			t.Fatalf("agent %s %s = %d %s, want 403 ERR_AGENT_FORBIDDEN_APPROVAL",
				route.method, route.path, rec.Code, rec.Body.String())
		}
	}
}
