package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func TestChangeUsernameValidationAndErrors(t *testing.T) {
	api := newTestAPI(t)
	web := api.client("10.20.0.1")
	wantStatus(t, web.login(nil), http.StatusOK)

	// Missing CSRF on cookie POST -> 403 CSRF_INVALID.
	wantErrorCode(t, web.do(http.MethodPost, "/api/v1/auth/username", map[string]any{
		"current_password": testPassword,
		"new_username":     "newadmin",
	}, nil), http.StatusForbidden, "CSRF_INVALID")

	// Malformed JSON -> 400 INVALID_REQUEST.
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/username", strings.NewReader("{bad"))
	req.RemoteAddr = "10.20.0.2:12345"
	req.AddCookie(&http.Cookie{Name: middleware.SessionCookieName, Value: web.cookies[middleware.SessionCookieName]})
	req.AddCookie(&http.Cookie{Name: middleware.CSRFCookieName, Value: web.cookies[middleware.CSRFCookieName]})
	req.Header.Set("X-CSRF-Token", web.cookies[middleware.CSRFCookieName])
	rec := httptest.NewRecorder()
	api.handler.ServeHTTP(rec, req)
	wantErrorCode(t, rec, http.StatusBadRequest, "INVALID_REQUEST")

	// Wrong current password -> 403 INVALID_CREDENTIALS, username unchanged.
	c1 := api.client("10.20.0.3")
	c1.cookies = map[string]string{
		middleware.SessionCookieName: web.cookies[middleware.SessionCookieName],
		middleware.CSRFCookieName:    web.cookies[middleware.CSRFCookieName],
	}
	wantErrorCode(t, c1.post("/api/v1/auth/username", map[string]any{
		"current_password": "wrong-current-password",
		"new_username":     "newadmin",
	}), http.StatusForbidden, "INVALID_CREDENTIALS")

	// Invalid usernames: 2 chars, 65 chars, all spaces, control char -> 400 INVALID_USERNAME.
	longName := strings.Repeat("a", MaxUsernameLen+1)
	for _, bad := range []string{"ab", longName, "   ", "bad\nname"} {
		wantErrorCode(t, c1.post("/api/v1/auth/username", map[string]any{
			"current_password": testPassword,
			"new_username":     bad,
		}), http.StatusBadRequest, "INVALID_USERNAME")
	}

	// Same as current username -> 400 USERNAME_UNCHANGED.
	c2 := api.client("10.20.0.4")
	c2.cookies = c1.cookies
	wantErrorCode(t, c2.post("/api/v1/auth/username", map[string]any{
		"current_password": testPassword,
		"new_username":     "admin",
	}), http.StatusBadRequest, "USERNAME_UNCHANGED")

	// Duplicate with another existing user -> 409 USERNAME_TAKEN.
	otherHash, err := crypto.HashPassword(testPassword)
	if err != nil {
		t.Fatalf("hash password: %v", err)
	}
	if _, err := api.auth.Repo.CreateUser(context.Background(), "otheruser", otherHash, repository.RoleMember); err != nil {
		t.Fatalf("create other user: %v", err)
	}
	wantErrorCode(t, c2.post("/api/v1/auth/username", map[string]any{
		"current_password": testPassword,
		"new_username":     "otheruser",
	}), http.StatusConflict, "USERNAME_TAKEN")

	// Username still "admin".
	u, err := api.auth.Repo.GetUserByUsername(context.Background(), "admin")
	if err != nil {
		t.Fatalf("get user: %v", err)
	}
	if u.Username != "admin" {
		t.Fatalf("username = %q, want admin", u.Username)
	}
}

func TestChangeUsernameSuccessAndSessionKept(t *testing.T) {
	api := newTestAPI(t)
	web := api.client("10.20.1.1")
	wantStatus(t, web.login(nil), http.StatusOK)

	// Trim spaces + CJK 3-rune username works.
	rec := web.post("/api/v1/auth/username", map[string]any{
		"current_password": testPassword,
		"new_username":     "  管理员  ",
	})
	wantStatus(t, rec, http.StatusOK)
	var env struct {
		Data struct {
			Username string `json:"username"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if env.Data.Username != "管理员" {
		t.Fatalf("response username = %q, want %q", env.Data.Username, "管理员")
	}

	// Same client session remains valid on protected endpoints.
	wantStatus(t, web.do(http.MethodGet, "/api/v1/system/status", nil, nil), http.StatusOK)

	// Old username login fails (401), new username + original password succeeds.
	oldLogin := api.client("10.20.1.2")
	wantErrorCode(t, oldLogin.post("/api/v1/auth/login", map[string]any{
		"username": "admin", "password": testPassword,
	}), http.StatusUnauthorized, "INVALID_CREDENTIALS")

	newLogin := api.client("10.20.1.3")
	wantStatus(t, newLogin.post("/api/v1/auth/login", map[string]any{
		"username": "管理员", "password": testPassword,
	}), http.StatusOK)

	// Audit log recorded without password.
	admin, err := api.auth.Repo.GetUserByUsername(context.Background(), "管理员")
	if err != nil {
		t.Fatalf("get renamed user: %v", err)
	}
	logs, err := api.auth.Repo.ListAuditLogs(context.Background(), admin.ID, 10, 0)
	if err != nil {
		t.Fatalf("list audit logs: %v", err)
	}
	found := false
	for _, entry := range logs {
		if entry.Action == "auth.username_changed" {
			found = true
			if strings.Contains(entry.DetailJSON, testPassword) {
				t.Fatalf("audit detail leaked password")
			}
			if !strings.Contains(entry.DetailJSON, "管理员") {
				t.Fatalf("audit detail missing new username: %s", entry.DetailJSON)
			}
		}
	}
	if !found {
		t.Fatalf("expected auth.username_changed audit log")
	}
}

func TestChangeUsernameRejectsAgentAndOpenAPISpec(t *testing.T) {
	api := newTestAPI(t)
	admin, err := api.auth.Repo.GetUserByUsername(context.Background(), "admin")
	if err != nil {
		t.Fatalf("get admin: %v", err)
	}
	created, err := api.auth.Repo.CreateAgentToken(context.Background(), admin.ID, repository.NewAgentToken{
		Name:            "agent",
		PermissionLevel: repository.AgentPermissionRead,
	})
	if err != nil {
		t.Fatalf("create agent token: %v", err)
	}
	agent := api.client("10.20.2.1")
	bearer := map[string]string{"Authorization": "Bearer " + created.Plaintext}
	wantErrorCode(t, agent.do(http.MethodPost, "/api/v1/auth/username", map[string]any{
		"current_password": testPassword,
		"new_username":     "agent_renamed",
	}, bearer), http.StatusUnauthorized, "AGENT_TOKEN_NOT_ALLOWED")

	lines := specLines(t)
	op := specOperation(t, lines, "/api/v1/auth/username", "post")
	codes := specResponseCodes(t, op)
	for _, code := range []string{"200", "400", "401", "403", "409", "429"} {
		if !slices.Contains(codes, code) {
			t.Fatalf("openapi /api/v1/auth/username missing response code %s (got %v)", code, codes)
		}
	}
}
