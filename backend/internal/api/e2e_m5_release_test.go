package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// M5-T08b release candidate regression: human locale preferences, minimal
// public health probe, gy_pat_ 401 rejection on session-only backup and
// preference endpoints, and non-admin 403 rejection on all backup endpoints.

const (
	m5ReleaseMemberName = "release-member"
	m5ReleaseMemberPass = "member-correct-horse-staple"
)

func TestMilestone5Release(t *testing.T) {
	ctx := context.Background()
	env := newM2Env(t)

	// 1. Public health probe answers 200 with status only; detailed status requires a session.
	for _, cookies := range []map[string]string{nil, env.cookies} {
		health := env.data(m5ReleaseRequest(t, env.handler, http.MethodGet, "/api/v1/system/health", nil, cookies, ""), http.StatusOK)
		if health["status"] != "ok" {
			t.Fatalf("GET /api/v1/system/health = %v, want status ok", health)
		}
		for _, hidden := range []string{"database", "alloc_mb", "sys_mb", "master_key_unbacked_up"} {
			if _, leaked := health[hidden]; leaked {
				t.Fatalf("health leaked field %q", hidden)
			}
		}
	}
	if code := m4ErrorCode(t, m5ReleaseRequest(t, env.handler, http.MethodGet, "/api/v1/system/status", nil, nil, ""),
		http.StatusUnauthorized); code != "UNAUTHORIZED" {
		t.Fatalf("anonymous status code = %q, want UNAUTHORIZED", code)
	}
	status := env.data(env.call(http.MethodGet, "/api/v1/system/status", nil, nil), http.StatusOK)
	if status["status"] != "ok" || status["master_key_unbacked_up"] != true {
		t.Fatalf("authenticated status = %v", status)
	}

	// 2. Human session PATCH /api/v1/preferences -> en-US, then GET agrees.
	if got := env.data(env.call(http.MethodGet, "/api/v1/preferences", nil, nil), http.StatusOK)["locale"]; got != repository.LocaleSystem {
		t.Fatalf("initial locale = %v, want %s", got, repository.LocaleSystem)
	}
	patched := env.data(env.call(http.MethodPatch, "/api/v1/preferences",
		map[string]any{"locale": repository.LocaleEnUS}, nil), http.StatusOK)
	if patched["locale"] != repository.LocaleEnUS {
		t.Fatalf("PATCH /api/v1/preferences = %v, want %s", patched, repository.LocaleEnUS)
	}
	fetched := env.data(env.call(http.MethodGet, "/api/v1/preferences", nil, nil), http.StatusOK)
	if fetched["locale"] != repository.LocaleEnUS {
		t.Fatalf("GET /api/v1/preferences after PATCH = %v, want %s", fetched, repository.LocaleEnUS)
	}
	if code := m4ErrorCode(t, env.call(http.MethodPatch, "/api/v1/preferences",
		map[string]any{"locale": "fr-FR"}, nil), http.StatusBadRequest); code != handlers.ErrCodeInvalidLocale {
		t.Fatalf("invalid locale code = %q, want %s", code, handlers.ErrCodeInvalidLocale)
	}

	// 3. Active send-level gy_pat_ token works on Agent routes, but gets 401 on
	// backup export/import/snapshot and preferences GET/PATCH.
	accountID := env.createAccount(m2GmailAddress, "gmail", env.gmail)
	_, agentToken, _ := env.m4IssueToken(t, "send", []string{accountID}, false, 20)
	if rec := env.m4AgentGet(agentToken, "/api/v1/messages"); rec.Code != http.StatusOK {
		t.Fatalf("sanity check GET /api/v1/messages with gy_pat_ = %d, want 200", rec.Code)
	}

	agentCases := []struct {
		method string
		path   string
		body   any
	}{
		{http.MethodPost, "/api/v1/system/backup/export", map[string]any{
			"current_password": m2AdminPassword, "backup_password": m5BackupPassword,
		}},
		{http.MethodPost, "/api/v1/system/backup/import", map[string]any{
			"backup_password": m5BackupPassword, "package": map[string]any{},
		}},
		{http.MethodPost, "/api/v1/system/backup/snapshot", map[string]any{
			"current_password": m2AdminPassword,
		}},
		{http.MethodGet, "/api/v1/preferences", nil},
		{http.MethodPatch, "/api/v1/preferences", map[string]any{"locale": repository.LocaleZhCN}},
		{http.MethodGet, "/api/v1/system/status", nil},
		{http.MethodPost, "/api/v1/system/master-key/ack-backup", nil},
	}
	for _, tc := range agentCases {
		rec := m5ReleaseRequest(t, env.handler, tc.method, tc.path, tc.body, nil, agentToken)
		if code := m4ErrorCode(t, rec, http.StatusUnauthorized); code != "AGENT_TOKEN_NOT_ALLOWED" {
			t.Fatalf("gy_pat_ %s %s code = %q, want AGENT_TOKEN_NOT_ALLOWED", tc.method, tc.path, code)
		}
		anon := m5ReleaseRequest(t, env.handler, tc.method, tc.path, tc.body, nil, "")
		if code := m4ErrorCode(t, anon, http.StatusUnauthorized); code != "UNAUTHORIZED" {
			t.Fatalf("anonymous %s %s code = %q, want UNAUTHORIZED", tc.method, tc.path, code)
		}
	}
	if rec := m5ReleaseRequest(t, env.handler, http.MethodGet, "/api/v1/system/backup/snapshot", nil, nil, agentToken); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET /api/v1/system/backup/snapshot = %d, want 405", rec.Code)
	}
	if got := env.data(env.call(http.MethodGet, "/api/v1/preferences", nil, nil), http.StatusOK)["locale"]; got != repository.LocaleEnUS {
		t.Fatalf("admin locale after rejected gy_pat_ PATCH = %v, want %s", got, repository.LocaleEnUS)
	}

	// 4. Non-admin member session: preferences work for self, all three backup endpoints answer 403 FORBIDDEN.
	memberCookies := m5CreateAndLoginMember(t, ctx, env)
	memberPref := env.data(m5ReleaseRequest(t, env.handler, http.MethodPatch, "/api/v1/preferences",
		map[string]any{"locale": repository.LocaleZhCN}, memberCookies, ""), http.StatusOK)
	if memberPref["locale"] != repository.LocaleZhCN {
		t.Fatalf("member PATCH /api/v1/preferences = %v, want %s", memberPref, repository.LocaleZhCN)
	}
	if got := env.data(env.call(http.MethodGet, "/api/v1/preferences", nil, nil), http.StatusOK)["locale"]; got != repository.LocaleEnUS {
		t.Fatalf("admin locale after member PATCH = %v, want %s", got, repository.LocaleEnUS)
	}

	backupForbidden := []struct {
		path string
		body any
	}{
		{"/api/v1/system/backup/export", map[string]any{
			"current_password": m5ReleaseMemberPass, "backup_password": m5BackupPassword,
		}},
		{"/api/v1/system/backup/import", map[string]any{
			"backup_password": m5BackupPassword, "package": map[string]any{},
		}},
		{"/api/v1/system/backup/snapshot", map[string]any{
			"current_password": m5ReleaseMemberPass,
		}},
		{"/api/v1/system/master-key/ack-backup", nil},
	}
	for _, tc := range backupForbidden {
		rec := m5ReleaseRequest(t, env.handler, http.MethodPost, tc.path, tc.body, memberCookies, "")
		if code := m4ErrorCode(t, rec, http.StatusForbidden); code != "FORBIDDEN" {
			t.Fatalf("non-admin POST %s code = %q, want FORBIDDEN", tc.path, code)
		}
	}
	for _, row := range env.m4AuditTrail(t) {
		if row.Action == "backup.export" || row.Action == "backup.import" || row.Action == "backup.snapshot" {
			t.Fatalf("rejected backup calls wrote unexpected audit action %q", row.Action)
		}
	}
}

// m5CreateAndLoginMember creates a RoleMember user and signs in without touching env.cookies.
func m5CreateAndLoginMember(t *testing.T, ctx context.Context, env *m2Env) map[string]string {
	t.Helper()
	hash, err := crypto.HashPassword(m5ReleaseMemberPass)
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}
	if _, err := env.repo.CreateUser(ctx, m5ReleaseMemberName, hash, repository.RoleMember); err != nil {
		t.Fatalf("CreateUser(member): %v", err)
	}
	rec := m5ReleaseRequest(t, env.handler, http.MethodPost, "/api/v1/auth/login",
		map[string]any{"username": m5ReleaseMemberName, "password": m5ReleaseMemberPass}, nil, "")
	env.data(rec, http.StatusOK)
	cookies := map[string]string{}
	for _, c := range rec.Result().Cookies() {
		cookies[c.Name] = c.Value
	}
	if cookies[middleware.SessionCookieName] == "" || cookies[middleware.CSRFCookieName] == "" {
		t.Fatal("member login did not issue session and CSRF cookies")
	}
	return cookies
}

// m5ReleaseRequest dispatches one HTTP request with optional session cookies or Bearer token
// without mutating m2Env's administrator cookies.
func m5ReleaseRequest(
	t *testing.T,
	handler http.Handler,
	method, path string,
	body any,
	cookies map[string]string,
	bearer string,
) *httptest.ResponseRecorder {
	t.Helper()
	var raw []byte
	if body != nil {
		var err error
		if raw, err = json.Marshal(body); err != nil {
			t.Fatalf("marshal %s %s body: %v", method, path, err)
		}
	}
	req := httptest.NewRequest(method, path, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	for name, value := range cookies {
		if value != "" {
			req.AddCookie(&http.Cookie{Name: name, Value: value})
		}
	}
	if len(cookies) > 0 && method != http.MethodGet && method != http.MethodHead {
		req.Header.Set("X-CSRF-Token", cookies[middleware.CSRFCookieName])
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}
