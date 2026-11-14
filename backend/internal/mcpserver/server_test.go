package mcpserver

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/search"
)

type mcpTestEnv struct {
	t      *testing.T
	repo   *repository.Repository
	auth   *middleware.AgentAuthenticator
	srv    *httptest.Server
	userID string
	search Searcher
}

func newMCPTestEnv(t *testing.T) *mcpTestEnv {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "mcp.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	user, err := repo.CreateUser(ctx, "mcp-owner", "hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	auth := middleware.NewAgentAuthenticator(repo)
	searcher := search.NewEngine(repo, database.SQLDB())
	s, err := New(Deps{Repo: repo, Auth: auth, Searcher: searcher})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	mux := http.NewServeMux()
	mux.Handle(PathStreamable, s.StreamableHandler())
	mux.Handle("GET "+PathSSE, s.SSEHandler())
	mux.Handle("POST "+PathSSEMessage, s.SSEMessageHandler())
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return &mcpTestEnv{t: t, repo: repo, auth: auth, srv: srv, userID: user.ID, search: searcher}
}

func (e *mcpTestEnv) token(in repository.NewAgentToken) *repository.CreatedAgentToken {
	e.t.Helper()
	if in.Name == "" {
		in.Name = "mcp-bot"
	}
	if in.PermissionLevel == "" {
		in.PermissionLevel = repository.AgentPermissionRead
	}
	if in.AllowedAccountIDs == nil {
		in.AllowedAccountIDs = []string{"*"}
	}
	created, err := e.repo.CreateAgentToken(context.Background(), e.userID, in)
	if err != nil {
		e.t.Fatalf("CreateAgentToken: %v", err)
	}
	return created
}

const initializeBody = `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}`

// post sends one JSON-RPC message to path with the given Authorization.
func (e *mcpTestEnv) post(path, authorization, body string) (*http.Response, []byte) {
	e.t.Helper()
	return e.postSession(path, authorization, "", body)
}

// postSession is post carrying an Mcp-Session-Id header when session is set.
func (e *mcpTestEnv) postSession(path, authorization, session, body string) (*http.Response, []byte) {
	e.t.Helper()
	req, _ := http.NewRequest(http.MethodPost, e.srv.URL+path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	if authorization != "" {
		req.Header.Set("Authorization", authorization)
	}
	if session != "" {
		req.Header.Set("Mcp-Session-Id", session)
	}
	resp, err := e.srv.Client().Do(req)
	if err != nil {
		e.t.Fatalf("POST %s: %v", path, err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	return resp, raw
}

// initialize performs the handshake on /mcp and returns the Mcp-Session-Id.
func (e *mcpTestEnv) initialize(bearer string) (string, map[string]any) {
	e.t.Helper()
	resp, out := e.rpc(bearer, "", initializeBody)
	session := resp.Header.Get("Mcp-Session-Id")
	if session == "" {
		e.t.Fatalf("initialize returned no Mcp-Session-Id")
	}
	return session, out
}

// rpc posts to /mcp and decodes the JSON-RPC response (plain JSON or SSE).
func (e *mcpTestEnv) rpc(bearer, session, body string) (*http.Response, map[string]any) {
	e.t.Helper()
	resp, raw := e.postSession(PathStreamable, "Bearer "+bearer, session, body)
	if resp.StatusCode != http.StatusOK {
		e.t.Fatalf("status = %d, body = %s", resp.StatusCode, raw)
	}
	if strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		for _, line := range strings.Split(string(raw), "\n") {
			if strings.HasPrefix(line, "data:") {
				raw = []byte(strings.TrimSpace(strings.TrimPrefix(line, "data:")))
			}
		}
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		e.t.Fatalf("decode %s: %v", raw, err)
	}
	return resp, out
}

func (e *mcpTestEnv) audits() []repository.AuditEntry {
	e.t.Helper()
	logs, err := e.repo.ListAuditLogs(context.Background(), e.userID, 100, 0)
	if err != nil {
		e.t.Fatalf("ListAuditLogs: %v", err)
	}
	return logs
}

func TestMCPServerRejectsMissingToken(t *testing.T) {
	env := newMCPTestEnv(t)
	for _, auth := range []string{"", "Bearer eyJhbGciOiJIUzI1NiJ9.not-an-agent.token", "Basic dXNlcjpwYXNz"} {
		for _, path := range []string{PathStreamable, PathSSEMessage + "?sessionId=x"} {
			if resp, raw := env.post(path, auth, initializeBody); resp.StatusCode != http.StatusUnauthorized {
				t.Fatalf("POST %s auth=%q status = %d, body = %s", path, auth, resp.StatusCode, raw)
			}
		}
	}
	// A human cookie session is never accepted on the MCP transports.
	req, _ := http.NewRequest(http.MethodGet, env.srv.URL+PathSSE, nil)
	req.AddCookie(&http.Cookie{Name: "unifold_session", Value: "human-session"})
	resp, err := env.srv.Client().Do(req)
	if err != nil {
		t.Fatalf("GET sse: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("GET /mcp/sse with cookie status = %d, want 401", resp.StatusCode)
	}
}

func TestMCPServerRejectsRevokedAndExpiredToken(t *testing.T) {
	env := newMCPTestEnv(t)
	revoked := env.token(repository.NewAgentToken{Name: "revoked"})
	if err := env.repo.RevokeAgentToken(context.Background(), env.userID, revoked.Token.ID); err != nil {
		t.Fatalf("RevokeAgentToken: %v", err)
	}
	if resp, _ := env.post(PathStreamable, "Bearer "+revoked.Plaintext, initializeBody); resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("revoked token status = %d, want 401", resp.StatusCode)
	}
	expiry := time.Now().Add(time.Hour)
	expired := env.token(repository.NewAgentToken{Name: "expiring", ExpiresAt: expiry.UnixMilli()})
	env.auth.Now = func() time.Time { return expiry.Add(time.Minute) }
	if resp, _ := env.post(PathStreamable, "Bearer "+expired.Plaintext, initializeBody); resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expired token status = %d, want 401", resp.StatusCode)
	}
	if resp, _ := env.post(PathStreamable, "Bearer gy_pat_unknown", initializeBody); resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unknown token status = %d, want 401", resp.StatusCode)
	}
}

func TestMCPServerInitializeHandshake(t *testing.T) {
	env := newMCPTestEnv(t)
	tok := env.token(repository.NewAgentToken{})
	_, out := env.initialize(tok.Plaintext)
	result, ok := out["result"].(map[string]any)
	if !ok {
		t.Fatalf("initialize returned no result: %v", out)
	}
	info, _ := result["serverInfo"].(map[string]any)
	if info["name"] != ServerName || info["version"] != ServerVersion {
		t.Fatalf("serverInfo = %v", info)
	}
	caps, _ := result["capabilities"].(map[string]any)
	if _, ok := caps["tools"]; !ok {
		t.Fatalf("tools capability missing: %v", caps)
	}
}

func TestMCPServerToolsListAudited(t *testing.T) {
	env := newMCPTestEnv(t)
	tok := env.token(repository.NewAgentToken{})
	session, _ := env.initialize(tok.Plaintext)
	_, out := env.rpc(tok.Plaintext, session, `{"jsonrpc":"2.0","id":2,"method":"tools/list"}`)
	result, _ := out["result"].(map[string]any)
	// Since M4-T05a2 the read tools are registered, so the list is no longer empty.
	tools, ok := result["tools"].([]any)
	if !ok {
		t.Fatalf("tools/list = %v, want a tools array", out)
	}
	// An unknown tool fails but still leaves a redacted audit row.
	call := `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"no_such_tool","arguments":{"password":"hunter2-secret","body":"` +
		strings.Repeat("正文", 3000) + `","note":"` + tok.Plaintext + `"}}}`
	if _, out := env.rpc(tok.Plaintext, session, call); out["error"] == nil {
		t.Fatalf("unknown tool should fail: %v", out)
	}

	found := map[string]repository.AuditEntry{}
	for _, entry := range env.audits() {
		found[entry.Action] = entry
	}
	for _, action := range []string{"tools/list", "no_such_tool"} {
		entry, ok := found[action]
		if !ok {
			t.Fatalf("audit row %q missing: %v", action, found)
		}
		if entry.ActorType != repository.ActorAgentToken || entry.ActorID != tok.Token.ID {
			t.Fatalf("audit %q actor = %s/%s", action, entry.ActorType, entry.ActorID)
		}
		for _, leak := range []string{tok.Plaintext, "hunter2-secret", "正文正文正文"} {
			if strings.Contains(entry.DetailJSON, leak) {
				t.Fatalf("audit %q leaks %q: %s", action, leak, entry.DetailJSON)
			}
		}
	}
	if !strings.Contains(found["tools/list"].DetailJSON, fmt.Sprintf(`"tool_count":%d`, len(tools))) {
		t.Fatalf("tools/list detail = %s", found["tools/list"].DetailJSON)
	}
}

func TestMCPServerSSEConnect(t *testing.T) {
	env := newMCPTestEnv(t)
	tok := env.token(repository.NewAgentToken{})
	other := env.token(repository.NewAgentToken{Name: "other"})
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, env.srv.URL+PathSSE, nil)
	req.Header.Set("Authorization", "Bearer "+tok.Plaintext)
	resp, err := env.srv.Client().Do(req)
	if err != nil {
		t.Fatalf("GET sse: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatalf("sse status = %d, content-type = %q", resp.StatusCode, resp.Header.Get("Content-Type"))
	}
	reader := bufio.NewReader(resp.Body)
	endpoint := readSSEData(t, reader, "endpoint")
	if !strings.HasPrefix(endpoint, PathSSEMessage+"?sessionId=") {
		t.Fatalf("endpoint event = %q", endpoint)
	}
	// Another token may not feed this session.
	if r, _ := env.post(endpoint, "Bearer "+other.Plaintext, initializeBody); r.StatusCode != http.StatusNotFound {
		t.Fatalf("foreign token on session status = %d, want 404", r.StatusCode)
	}
	if r, raw := env.post(endpoint, "Bearer "+tok.Plaintext, initializeBody); r.StatusCode != http.StatusAccepted {
		t.Fatalf("message status = %d, body = %s", r.StatusCode, raw)
	}
	msg := readSSEData(t, reader, "message")
	var out map[string]any
	if err := json.Unmarshal([]byte(msg), &out); err != nil || out["result"] == nil {
		t.Fatalf("sse initialize response = %q (%v)", msg, err)
	}
}

// readSSEData returns the data of the next SSE event named event.
func readSSEData(t *testing.T, r *bufio.Reader, event string) string {
	t.Helper()
	current := ""
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			t.Fatalf("read sse waiting for %q: %v", event, err)
		}
		line = strings.TrimRight(line, "\r\n")
		switch {
		case strings.HasPrefix(line, "event:"):
			current = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
		case strings.HasPrefix(line, "data:") && current == event:
			return strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		}
	}
}

func TestMCPInitializeInstructionsAndWaitTool(t *testing.T) {
	env := newMCPTestEnv(t)
	tok := env.token(repository.NewAgentToken{})

	session, initOut := env.initialize(tok.Plaintext)
	result, _ := initOut["result"].(map[string]any)
	inst, _ := result["instructions"].(string)
	if inst == "" || !strings.Contains(inst, "wait_for_verification_code") || !strings.Contains(inst, "list_accounts") {
		t.Fatalf("unexpected instructions: %q", inst)
	}
	if strings.Contains(inst, "@") {
		t.Fatalf("instructions must not contain email address: %q", inst)
	}

	resp2, listOut := env.rpc(tok.Plaintext, session, `{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}`)
	if resp2.StatusCode != http.StatusOK {
		t.Fatalf("tools/list status = %d", resp2.StatusCode)
	}
	listRes, _ := listOut["result"].(map[string]any)
	tools, _ := listRes["tools"].([]any)
	found := false
	for _, item := range tools {
		tool, _ := item.(map[string]any)
		if tool["name"] == ToolWaitForVerificationCode {
			found = true
			desc, _ := tool["description"].(string)
			if !strings.HasPrefix(desc, "Call this BEFORE asking the human") {
				t.Fatalf("unexpected description: %q", desc)
			}
		}
	}
	if !found {
		t.Fatalf("tool %s not found in tools/list", ToolWaitForVerificationCode)
	}
}
