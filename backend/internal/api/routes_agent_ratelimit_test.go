package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const mcpInitBody = `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}`

func postMCPRequest(h http.Handler, remoteAddr, bearer string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(mcpInitBody))
	req.RemoteAddr = remoteAddr
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func assertRateLimited429(t *testing.T, rec *httptest.ResponseRecorder, secret string) {
	t.Helper()
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("status = %d (%s), want 429", rec.Code, rec.Body.String())
	}
	retryAfter := rec.Header().Get("Retry-After")
	secs, err := strconv.Atoi(retryAfter)
	if err != nil || secs < 1 {
		t.Fatalf("Retry-After = %q, want integer >= 1", retryAfter)
	}
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode 429 body: %v (%s)", err, rec.Body.String())
	}
	if got := errorCode(body); got != "RATE_LIMITED" {
		t.Fatalf("error.code = %q, want RATE_LIMITED (%v)", got, body)
	}
	if secret != "" && strings.Contains(rec.Body.String(), secret) {
		t.Fatalf("429 response leaked secret token")
	}
}

func TestMCPRateLimitAgentTokenKey(t *testing.T) {
	const raw = "gy_pat_very_secret_token_987654321"
	sum := sha256.Sum256([]byte(raw))
	wantKey := "tok:" + hex.EncodeToString(sum[:])[:16]

	req := httptest.NewRequest(http.MethodPost, "/mcp", nil)
	req.RemoteAddr = "203.0.113.5:12345"
	req.Header.Set("Authorization", "Bearer "+raw)

	got := middleware.AgentTokenRateKey(req)
	if got != wantKey {
		t.Fatalf("AgentTokenRateKey = %q, want %q", got, wantKey)
	}
	if strings.Contains(got, raw) || strings.Contains(got, "gy_pat_") || strings.Contains(got, "secret") {
		t.Fatalf("AgentTokenRateKey(%q) must not contain plaintext token fragments", got)
	}

	reqLower := httptest.NewRequest(http.MethodPost, "/mcp", nil)
	reqLower.Header.Set("Authorization", "bearer   "+raw+"  ")
	if gotLower := middleware.AgentTokenRateKey(reqLower); gotLower != wantKey {
		t.Fatalf("case-insensitive bearer key = %q, want %q", gotLower, wantKey)
	}

	for _, authHeader := range []string{"", "Basic dXNlcjpwYXNz", "Bearer    "} {
		r := httptest.NewRequest(http.MethodPost, "/mcp", nil)
		r.RemoteAddr = "203.0.113.5:12345"
		if authHeader != "" {
			r.Header.Set("Authorization", authHeader)
		}
		if fallback := middleware.AgentTokenRateKey(r); fallback != "ip:203.0.113.5" {
			t.Fatalf("header %q -> key %q, want ip:203.0.113.5", authHeader, fallback)
		}
	}
	if nilKey := middleware.AgentTokenRateKey(nil); nilKey != "ip:" {
		t.Fatalf("nil request key = %q, want ip:", nilKey)
	}

	okHandler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	limiter := middleware.NewLimiter(2, 0, 0)
	guarded := limiter.KeyedMiddleware(middleware.AgentTokenRateKey)(okHandler)
	for i := 0; i < 2; i++ {
		rec := httptest.NewRecorder()
		guarded.ServeHTTP(rec, req)
		if rec.Code != http.StatusNoContent {
			t.Fatalf("call %d = %d, want 204", i+1, rec.Code)
		}
	}
	rec := httptest.NewRecorder()
	guarded.ServeHTTP(rec, req)
	assertRateLimited429(t, rec, raw)

	// Nil key func falls back to ClientIP.
	ipGuarded := middleware.NewLimiter(1, 0, 0).KeyedMiddleware(nil)(okHandler)
	first := httptest.NewRecorder()
	ipGuarded.ServeHTTP(first, req)
	second := httptest.NewRecorder()
	ipGuarded.ServeHTTP(second, req)
	assertRateLimited429(t, second, raw)
}

func TestMCPRateLimitPerTokenAndRestIsolation(t *testing.T) {
	env := newAgentRoutesEnv(t)
	tokenA := env.token(repository.AgentPermissionRead)
	tokenB := env.token(repository.AgentPermissionRead)
	const clientAddr = "203.0.113.10:40000"

	for i := 1; i <= middleware.GeneralRequestsPerMinute; i++ {
		rec := postMCPRequest(env.handler, clientAddr, tokenA)
		if rec.Code != http.StatusOK {
			t.Fatalf("tokenA call %d = %d (%s), want 200", i, rec.Code, rec.Body.String())
		}
	}

	// 121st request on /mcp with tokenA is throttled with 429 + Retry-After.
	rec121 := postMCPRequest(env.handler, clientAddr, tokenA)
	assertRateLimited429(t, rec121, tokenA)

	// /mcp/sse and /mcp/message share the same MCP limiters and reject tokenA too.
	sseReq := httptest.NewRequest(http.MethodGet, "/mcp/sse", nil)
	sseReq.RemoteAddr = clientAddr
	sseReq.Header.Set("Authorization", "Bearer "+tokenA)
	sseRec := httptest.NewRecorder()
	env.handler.ServeHTTP(sseRec, sseReq)
	assertRateLimited429(t, sseRec, tokenA)

	msgReq := httptest.NewRequest(http.MethodPost, "/mcp/message?sessionId=none", strings.NewReader(`{}`))
	msgReq.RemoteAddr = clientAddr
	msgReq.Header.Set("Authorization", "Bearer "+tokenA)
	msgRec := httptest.NewRecorder()
	env.handler.ServeHTTP(msgRec, msgReq)
	assertRateLimited429(t, msgRec, tokenA)

	// Switching to tokenB from the same IP works immediately.
	recB := postMCPRequest(env.handler, clientAddr, tokenB)
	if recB.Code != http.StatusOK {
		t.Fatalf("tokenB call = %d (%s), want 200", recB.Code, recB.Body.String())
	}

	// REST endpoints have independent limiters and remain unaffected for both
	// the MCP-throttled tokenA and the human session on the same IP.
	restAgent := httptest.NewRequest(http.MethodGet, "/api/v1/messages", nil)
	restAgent.RemoteAddr = clientAddr
	restAgent.Header.Set("Authorization", "Bearer "+tokenA)
	restAgentRec := httptest.NewRecorder()
	env.handler.ServeHTTP(restAgentRec, restAgent)
	if restAgentRec.Code != http.StatusOK {
		t.Fatalf("REST /api/v1/messages with MCP-exhausted tokenA = %d (%s), want 200",
			restAgentRec.Code, restAgentRec.Body.String())
	}

	restHuman := httptest.NewRequest(http.MethodGet, "/api/v1/approvals", nil)
	restHuman.RemoteAddr = clientAddr
	restHuman.AddCookie(&http.Cookie{Name: middleware.SessionCookieName, Value: env.session})
	restHumanRec := httptest.NewRecorder()
	env.handler.ServeHTTP(restHumanRec, restHuman)
	if restHumanRec.Code != http.StatusOK {
		t.Fatalf("REST /api/v1/approvals from same IP = %d (%s), want 200",
			restHumanRec.Code, restHumanRec.Body.String())
	}
}

func TestMCPRateLimitPerIPForgedTokensBeforeAuth(t *testing.T) {
	env := newAgentRoutesEnv(t)
	validToken := env.token(repository.AgentPermissionRead)
	const attackerAddr = "198.51.100.77:51000"
	const otherIPAddr = "198.51.100.88:51000"

	// 600 distinct forged tokens from one IP get 401 (none hits per-token 120).
	// Include both gy_pat_-prefixed and arbitrary forged bearers so auth rejection
	// is exercised without spending >100ms in 600 serial SQLite lookups under -race.
	for i := 1; i <= middleware.MCPIPRequestsPerMinute; i++ {
		forged := fmt.Sprintf("forged_bearer_%04d", i)
		if i <= 5 {
			forged = fmt.Sprintf("gy_pat_forged_%04d", i)
		}
		rec := postMCPRequest(env.handler, attackerAddr, forged)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("forged call %d = %d (%s), want 401", i, rec.Code, rec.Body.String())
		}
	}

	// 601st request from that IP is stopped by perIP with 429 before auth.
	rec601 := postMCPRequest(env.handler, attackerAddr, "gy_pat_forged_0601")
	assertRateLimited429(t, rec601, "gy_pat_forged_0601")

	// /mcp/sse and /mcp/message from the blocked IP also get 429 before auth,
	// even if carrying a valid token.
	sseReq := httptest.NewRequest(http.MethodGet, "/mcp/sse", nil)
	sseReq.RemoteAddr = attackerAddr
	sseReq.Header.Set("Authorization", "Bearer "+validToken)
	sseRec := httptest.NewRecorder()
	env.handler.ServeHTTP(sseRec, sseReq)
	assertRateLimited429(t, sseRec, validToken)

	msgReq := httptest.NewRequest(http.MethodPost, "/mcp/message?sessionId=none", strings.NewReader(`{}`))
	msgReq.RemoteAddr = attackerAddr
	msgReq.Header.Set("Authorization", "Bearer "+validToken)
	msgRec := httptest.NewRecorder()
	env.handler.ServeHTTP(msgRec, msgReq)
	assertRateLimited429(t, msgRec, validToken)

	// Forged token spray did not write audit_logs rows.
	logs, err := env.repo.ListAuditLogs(context.Background(), env.userID, 50, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	if len(logs) != 0 {
		t.Fatalf("audit_logs count = %d, want 0 after forged token spray", len(logs))
	}

	// Another client IP can still call /mcp, and REST on attackerAddr still works.
	if recOther := postMCPRequest(env.handler, otherIPAddr, validToken); recOther.Code != http.StatusOK {
		t.Fatalf("other IP /mcp = %d (%s), want 200", recOther.Code, recOther.Body.String())
	}
	restReq := httptest.NewRequest(http.MethodGet, "/api/v1/messages", nil)
	restReq.RemoteAddr = attackerAddr
	restReq.Header.Set("Authorization", "Bearer "+validToken)
	restRec := httptest.NewRecorder()
	env.handler.ServeHTTP(restRec, restReq)
	if restRec.Code != http.StatusOK {
		t.Fatalf("REST /api/v1/messages from MCP-blocked IP = %d (%s), want 200",
			restRec.Code, restRec.Body.String())
	}
}
