package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func assertCookiesCleared(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	cleared := map[string]bool{}
	for _, c := range rec.Result().Cookies() {
		if c.MaxAge < 0 && c.Value == "" {
			cleared[c.Name] = true
		}
	}
	for _, name := range []string{middleware.SessionCookieName, middleware.CSRFCookieName} {
		if !cleared[name] {
			t.Fatalf("expected Set-Cookie clearing %s, got %+v", name, rec.Result().Cookies())
		}
	}
}

func TestAuthPasswordValidationAndWrongCurrent(t *testing.T) {
	api := newTestAPI(t)
	web := api.client("10.10.0.1")
	wantStatus(t, web.login(nil), http.StatusOK)

	// Missing CSRF on cookie POST is rejected with 403 CSRF_INVALID.
	wantErrorCode(t, web.do(http.MethodPost, "/api/v1/auth/password", map[string]any{
		"current_password": testPassword,
		"new_password":     "another-strong-passphrase-99",
	}, nil), http.StatusForbidden, "CSRF_INVALID")

	// Malformed JSON returns 400 INVALID_REQUEST.
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/password", strings.NewReader("{bad"))
	req.RemoteAddr = "10.10.0.2:12345"
	req.AddCookie(&http.Cookie{Name: middleware.SessionCookieName, Value: web.cookies[middleware.SessionCookieName]})
	req.AddCookie(&http.Cookie{Name: middleware.CSRFCookieName, Value: web.cookies[middleware.CSRFCookieName]})
	req.Header.Set("X-CSRF-Token", web.cookies[middleware.CSRFCookieName])
	rec := httptest.NewRecorder()
	api.handler.ServeHTTP(rec, req)
	wantErrorCode(t, rec, http.StatusBadRequest, "INVALID_REQUEST")

	// Wrong current password -> 403 INVALID_CREDENTIALS (not 401), password unchanged.
	c1 := api.client("10.10.0.3")
	c1.cookies = map[string]string{
		middleware.SessionCookieName: web.cookies[middleware.SessionCookieName],
		middleware.CSRFCookieName:    web.cookies[middleware.CSRFCookieName],
	}
	wantErrorCode(t, c1.post("/api/v1/auth/password", map[string]any{
		"current_password": "wrong-current-password",
		"new_password":     "another-strong-passphrase-99",
	}), http.StatusForbidden, "INVALID_CREDENTIALS")

	// Too short (< 12 runes, ASCII and CJK) and identical to current -> 400 PASSWORD_TOO_WEAK.
	for _, weak := range []string{"short-11chr", "十一个汉字还不够十二位", testPassword} {
		wantErrorCode(t, c1.post("/api/v1/auth/password", map[string]any{
			"current_password": testPassword,
			"new_password":     weak,
		}), http.StatusBadRequest, "PASSWORD_TOO_WEAK")
	}

	// Old password still works; candidate new password does not.
	verify := api.client("10.10.0.4")
	wantErrorCode(t, verify.post("/api/v1/auth/login", map[string]any{
		"username": "admin", "password": "another-strong-passphrase-99",
	}), http.StatusUnauthorized, "INVALID_CREDENTIALS")
	wantStatus(t, verify.login(nil), http.StatusOK)

	// 12 CJK runes satisfy MinLoginPasswordLen measured in runes.
	cjkClient := api.client("10.10.0.5")
	cjkClient.cookies = map[string]string{
		middleware.SessionCookieName: verify.cookies[middleware.SessionCookieName],
		middleware.CSRFCookieName:    verify.cookies[middleware.CSRFCookieName],
	}
	wantStatus(t, cjkClient.post("/api/v1/auth/password", map[string]any{
		"current_password": testPassword,
		"new_password":     "正正好十二个汉字的新口令",
	}), http.StatusOK)
}

func TestAuthPasswordChangeRevokesAllSessionsAndAudits(t *testing.T) {
	ctx := context.Background()
	api := newTestAPI(t)

	// Add a second user to verify user_id isolation when revoking sessions.
	otherHash, err := crypto.HashPassword("member-initial-password-123")
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}
	if _, err := api.auth.Repo.CreateUser(ctx, "member", otherHash, repository.RoleMember); err != nil {
		t.Fatalf("CreateUser member: %v", err)
	}
	otherWeb := api.client("10.11.0.1")
	wantStatus(t, otherWeb.post("/api/v1/auth/login", map[string]any{
		"username": "member", "password": "member-initial-password-123",
	}), http.StatusOK)

	// Create two sessions for admin: one Web cookie and one mobile refresh token.
	web := api.client("10.11.0.2")
	wantStatus(t, web.login(nil), http.StatusOK)
	oldSessionCookie := web.cookies[middleware.SessionCookieName]
	oldCSRFCookie := web.cookies[middleware.CSRFCookieName]

	mobile := api.client("10.11.0.3")
	mobileEnv := wantStatus(t, mobile.login(map[string]any{"client": "mobile"}), http.StatusOK)
	refreshToken, _ := mobileEnv.Data["refresh_token"].(string)
	if refreshToken == "" {
		t.Fatal("missing mobile refresh_token")
	}

	newPass := "brand-new-passphrase-2026!"
	changer := api.client("10.11.0.4")
	changer.cookies = map[string]string{
		middleware.SessionCookieName: oldSessionCookie,
		middleware.CSRFCookieName:    oldCSRFCookie,
	}
	rec := changer.post("/api/v1/auth/password", map[string]any{
		"current_password": testPassword,
		"new_password":     newPass,
	})
	env := wantStatus(t, rec, http.StatusOK)
	if env.Data["password_changed"] != true {
		t.Fatalf("password_changed = %v, want true", env.Data["password_changed"])
	}
	if env.Data["sessions_revoked"] != float64(2) {
		t.Fatalf("sessions_revoked = %v, want 2", env.Data["sessions_revoked"])
	}
	assertCookiesCleared(t, rec)

	// Every user_sessions row for admin is gone.
	admin, err := api.auth.Repo.GetUserByUsername(ctx, "admin")
	if err != nil {
		t.Fatalf("GetUserByUsername: %v", err)
	}
	if left, err := api.auth.Repo.RevokeAllSessions(ctx, admin.ID); err != nil || left != 0 {
		t.Fatalf("remaining admin sessions = %d (err=%v), want 0", left, err)
	}

	// Replaying the old Web cookie or old mobile refresh token fails with 401.
	staleWeb := api.client("10.11.0.5")
	staleWeb.cookies = map[string]string{
		middleware.SessionCookieName: oldSessionCookie,
		middleware.CSRFCookieName:    oldCSRFCookie,
	}
	wantErrorCode(t, staleWeb.do(http.MethodGet, "/api/v1/system/status", nil, nil),
		http.StatusUnauthorized, "UNAUTHORIZED")
	wantErrorCode(t, mobile.post("/api/v1/auth/refresh", map[string]any{"refresh_token": refreshToken}),
		http.StatusUnauthorized, "INVALID_REFRESH_TOKEN")

	// The other user's session remains valid.
	wantStatus(t, otherWeb.do(http.MethodGet, "/api/v1/system/status", nil, nil), http.StatusOK)

	// Old password fails to log in; new password succeeds.
	fresh := api.client("10.11.0.6")
	wantErrorCode(t, fresh.post("/api/v1/auth/login", map[string]any{
		"username": "admin", "password": testPassword,
	}), http.StatusUnauthorized, "INVALID_CREDENTIALS")
	wantStatus(t, fresh.post("/api/v1/auth/login", map[string]any{
		"username": "admin", "password": newPass,
	}), http.StatusOK)

	// Audit log contains auth.password_changed with count and neither password plaintext.
	logs, err := api.auth.Repo.ListAuditLogs(ctx, admin.ID, 20, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	found := false
	for _, entry := range logs {
		if strings.Contains(entry.DetailJSON, testPassword) || strings.Contains(entry.DetailJSON, newPass) {
			t.Fatalf("audit detail leaked password plaintext: %s", entry.DetailJSON)
		}
		if entry.Action == "auth.password_changed" {
			found = true
			if entry.ActorType != repository.ActorUser || !strings.Contains(entry.DetailJSON, `"sessions_revoked":2`) {
				t.Fatalf("unexpected audit entry: %+v", entry)
			}
		}
	}
	if !found {
		t.Fatalf("auth.password_changed audit entry not found in %+v", logs)
	}
}

func TestAuthPasswordRevokeAllSessionsEndpoint(t *testing.T) {
	ctx := context.Background()
	api := newTestAPI(t)

	web := api.client("10.12.0.1")
	wantStatus(t, web.login(nil), http.StatusOK)
	oldSessionCookie := web.cookies[middleware.SessionCookieName]
	oldCSRFCookie := web.cookies[middleware.CSRFCookieName]

	mobile := api.client("10.12.0.2")
	mobileEnv := wantStatus(t, mobile.login(map[string]any{"client": "mobile"}), http.StatusOK)
	refreshToken, _ := mobileEnv.Data["refresh_token"].(string)

	// Missing CSRF on cookie POST is rejected.
	wantErrorCode(t, web.do(http.MethodPost, "/api/v1/auth/sessions/revoke-all", nil, nil),
		http.StatusForbidden, "CSRF_INVALID")

	rec := web.post("/api/v1/auth/sessions/revoke-all", nil)
	env := wantStatus(t, rec, http.StatusOK)
	if env.Data["sessions_revoked"] != float64(2) {
		t.Fatalf("sessions_revoked = %v, want 2", env.Data["sessions_revoked"])
	}
	assertCookiesCleared(t, rec)

	staleWeb := api.client("10.12.0.3")
	staleWeb.cookies = map[string]string{
		middleware.SessionCookieName: oldSessionCookie,
		middleware.CSRFCookieName:    oldCSRFCookie,
	}
	wantErrorCode(t, staleWeb.do(http.MethodGet, "/api/v1/system/status", nil, nil),
		http.StatusUnauthorized, "UNAUTHORIZED")
	wantErrorCode(t, mobile.post("/api/v1/auth/refresh", map[string]any{"refresh_token": refreshToken}),
		http.StatusUnauthorized, "INVALID_REFRESH_TOKEN")

	admin, err := api.auth.Repo.GetUserByUsername(ctx, "admin")
	if err != nil {
		t.Fatalf("GetUserByUsername: %v", err)
	}
	logs, err := api.auth.Repo.ListAuditLogs(ctx, admin.ID, 10, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	if len(logs) == 0 || logs[0].Action != "auth.sessions_revoked_all" ||
		!strings.Contains(logs[0].DetailJSON, `"sessions_revoked":2`) {
		t.Fatalf("expected auth.sessions_revoked_all audit log, got %+v", logs)
	}
}

func TestAuthPasswordRejectsAgentTokenAndLocksOutBruteForce(t *testing.T) {
	ctx := context.Background()
	api := newTestAPI(t)
	admin, err := api.auth.Repo.GetUserByUsername(ctx, "admin")
	if err != nil {
		t.Fatalf("GetUserByUsername: %v", err)
	}
	created, err := api.auth.Repo.CreateAgentToken(ctx, admin.ID, repository.NewAgentToken{
		Name:            "cli-agent",
		PermissionLevel: repository.AgentPermissionSend,
	})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	agentClient := api.client("10.13.0.1")
	bearer := map[string]string{"Authorization": "Bearer " + created.Plaintext}
	wantErrorCode(t, agentClient.do(http.MethodPost, "/api/v1/auth/password", map[string]any{
		"current_password": testPassword,
		"new_password":     "agent-must-not-change-pw",
	}, bearer), http.StatusUnauthorized, "AGENT_TOKEN_NOT_ALLOWED")
	wantErrorCode(t, agentClient.do(http.MethodPost, "/api/v1/auth/sessions/revoke-all", nil, bearer),
		http.StatusUnauthorized, "AGENT_TOKEN_NOT_ALLOWED")

	// 5 consecutive wrong current passwords return 403; the 6th returns 429 RATE_LIMITED.
	loginClient := api.client("10.13.0.2")
	wantStatus(t, loginClient.login(nil), http.StatusOK)

	attacker := api.client("10.13.0.3")
	attacker.cookies = map[string]string{
		middleware.SessionCookieName: loginClient.cookies[middleware.SessionCookieName],
		middleware.CSRFCookieName:    loginClient.cookies[middleware.CSRFCookieName],
	}
	for attempt := 1; attempt <= middleware.FailureThreshold; attempt++ {
		wantErrorCode(t, attacker.post("/api/v1/auth/password", map[string]any{
			"current_password": "wrong-password-guess",
			"new_password":     "valid-length-new-password-123",
		}), http.StatusForbidden, "INVALID_CREDENTIALS")
	}
	rec := attacker.post("/api/v1/auth/password", map[string]any{
		"current_password": testPassword,
		"new_password":     "valid-length-new-password-123",
	})
	wantErrorCode(t, rec, http.StatusTooManyRequests, "RATE_LIMITED")
	retryAfter, err := strconv.Atoi(rec.Header().Get("Retry-After"))
	if err != nil || retryAfter < 60 {
		t.Fatalf("Retry-After = %q, want >= 60s lockout", rec.Header().Get("Retry-After"))
	}
}

func TestAuthPasswordSpecAlignment(t *testing.T) {
	lines := specLines(t)
	pwOp := specOperation(t, lines, "/api/v1/auth/password", "post")
	if got := specResponseCodes(t, pwOp); !slices.Equal(got, []string{"200", "400", "401", "403", "429"}) {
		t.Fatalf("POST /api/v1/auth/password responses = %v", got)
	}
	pwText := strings.Join(pwOp, "\n")
	for _, want := range []string{"operationId: changePassword", "CSRF", "ChangePasswordRequest", "ChangePasswordEnvelope"} {
		if !strings.Contains(pwText, want) {
			t.Fatalf("POST /api/v1/auth/password spec missing %q", want)
		}
	}
	revOp := specOperation(t, lines, "/api/v1/auth/sessions/revoke-all", "post")
	if got := specResponseCodes(t, revOp); !slices.Equal(got, []string{"200", "400", "401", "403", "429"}) {
		t.Fatalf("POST /api/v1/auth/sessions/revoke-all responses = %v", got)
	}
	revText := strings.Join(revOp, "\n")
	for _, want := range []string{"operationId: revokeAllSessions", "CSRF", "RevokeSessionsEnvelope"} {
		if !strings.Contains(revText, want) {
			t.Fatalf("POST /api/v1/auth/sessions/revoke-all spec missing %q", want)
		}
	}
	assertSameFields(t, "ChangePasswordRequest", schemaProps(t, lines, "ChangePasswordRequest"),
		[]string{"current_password", "new_password"})
	assertSameFields(t, "ChangePasswordPayload", schemaProps(t, lines, "ChangePasswordPayload"),
		[]string{"password_changed", "sessions_revoked"})
	assertSameFields(t, "RevokeSessionsPayload", schemaProps(t, lines, "RevokeSessionsPayload"),
		[]string{"sessions_revoked"})
}
