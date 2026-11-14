package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
)

func TestAuthSessionMe(t *testing.T) {
	api := newTestAPI(t)

	// Unauthenticated request -> 401.
	anon := api.client("10.10.0.1")
	wantStatus(t, anon.do(http.MethodGet, "/api/v1/auth/session", nil, nil), http.StatusUnauthorized)

	// Login with cookie -> 200 with username, role, expires_at ~30d.
	web := api.client("10.10.0.2")
	before := time.Now().UnixMilli()
	wantStatus(t, web.login(nil), http.StatusOK)

	rec := web.do(http.MethodGet, "/api/v1/auth/session", nil, nil)
	wantStatus(t, rec, http.StatusOK)

	rawBody := rec.Body.String()
	sessCookie := web.cookies[middleware.SessionCookieName]
	csrfCookie := web.cookies[middleware.CSRFCookieName]
	if sessCookie != "" && strings.Contains(rawBody, sessCookie) {
		t.Fatalf("response body leaked session cookie value")
	}
	if csrfCookie != "" && strings.Contains(rawBody, csrfCookie) {
		t.Fatalf("response body leaked csrf cookie value")
	}
	if strings.Contains(rawBody, "token_hash") {
		t.Fatalf("response body leaked token_hash")
	}

	var env struct {
		Data struct {
			Username  string `json:"username"`
			Role      string `json:"role"`
			ExpiresAt int64  `json:"expires_at"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if env.Data.Username != "admin" {
		t.Fatalf("username = %q, want %q", env.Data.Username, "admin")
	}
	if env.Data.Role != "admin" {
		t.Fatalf("role = %q, want %q", env.Data.Role, "admin")
	}
	thirtyDaysMs := int64((30 * 24 * time.Hour) / time.Millisecond)
	if env.Data.ExpiresAt < before+thirtyDaysMs-60_000 || env.Data.ExpiresAt > before+thirtyDaysMs+60_000 {
		t.Fatalf("expires_at = %d, want around %d", env.Data.ExpiresAt, before+thirtyDaysMs)
	}

	// After logout, same cookie -> 401.
	savedSess := sessCookie
	wantStatus(t, web.post("/api/v1/auth/logout", nil), http.StatusOK)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/session", nil)
	req.RemoteAddr = "10.10.0.2:12345"
	req.AddCookie(&http.Cookie{Name: middleware.SessionCookieName, Value: savedSess})
	recAfterLogout := httptest.NewRecorder()
	api.handler.ServeHTTP(recAfterLogout, req)
	wantStatus(t, recAfterLogout, http.StatusUnauthorized)

	// After revoke-all, same cookie -> 401.
	web2 := api.client("10.10.0.3")
	wantStatus(t, web2.login(nil), http.StatusOK)
	savedSess2 := web2.cookies[middleware.SessionCookieName]
	wantStatus(t, web2.post("/api/v1/auth/sessions/revoke-all", nil), http.StatusOK)
	req2 := httptest.NewRequest(http.MethodGet, "/api/v1/auth/session", nil)
	req2.RemoteAddr = "10.10.0.3:12345"
	req2.AddCookie(&http.Cookie{Name: middleware.SessionCookieName, Value: savedSess2})
	recAfterRevoke := httptest.NewRecorder()
	api.handler.ServeHTTP(recAfterRevoke, req2)
	wantStatus(t, recAfterRevoke, http.StatusUnauthorized)

	// Agent token gy_pat_... -> 401.
	agentReq := httptest.NewRequest(http.MethodGet, "/api/v1/auth/session", nil)
	agentReq.RemoteAddr = "10.10.0.4:12345"
	agentReq.Header.Set("Authorization", "Bearer gy_pat_dummy")
	agentRec := httptest.NewRecorder()
	api.handler.ServeHTTP(agentRec, agentReq)
	wantStatus(t, agentRec, http.StatusUnauthorized)
}
