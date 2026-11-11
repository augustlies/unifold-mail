package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const testPassword = "correct-horse-battery-staple"

type testAPI struct {
	t       *testing.T
	handler http.Handler
	auth    *AuthHandler
	system  *SystemHandler
}

func newTestAPI(t *testing.T) *testAPI {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "api.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}

	repo := repository.New(database.SQLDB())
	hash, err := crypto.HashPassword(testPassword)
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}
	if _, err := repo.CreateUser(ctx, "admin", hash, repository.RoleAdmin); err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	issuer, err := middleware.NewTokenIssuer(bytes.Repeat([]byte{0x42}, 32))
	if err != nil {
		t.Fatalf("NewTokenIssuer: %v", err)
	}
	authn := middleware.NewAuthenticator(repo, issuer)
	auth := NewAuthHandler(repo, bytes.Repeat([]byte{0x24}, 32), authn)
	system := NewSystemHandler(database, true, filepath.Join(t.TempDir(), "master.key"))

	mux := http.NewServeMux()
	auth.RegisterPublic(mux)
	auth.RegisterProtected(mux)
	system.RegisterPublic(mux)
	system.RegisterProtected(mux, authn)
	return &testAPI{t: t, handler: mux, auth: auth, system: system}
}

type testClient struct {
	t       *testing.T
	api     *testAPI
	ip      string
	cookies map[string]string
}

func (a *testAPI) client(ip string) *testClient {
	return &testClient{t: a.t, api: a, ip: ip, cookies: map[string]string{}}
}

func (c *testClient) do(method, path string, body any, headers map[string]string) *httptest.ResponseRecorder {
	c.t.Helper()
	var reader *bytes.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			c.t.Fatalf("marshal body: %v", err)
		}
		reader = bytes.NewReader(raw)
	} else {
		reader = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, path, reader)
	req.RemoteAddr = c.ip + ":54321"
	req.Header.Set("Content-Type", "application/json")
	for key, value := range headers {
		req.Header.Set(key, value)
	}
	for name, value := range c.cookies {
		req.AddCookie(&http.Cookie{Name: name, Value: value})
	}
	rec := httptest.NewRecorder()
	c.api.handler.ServeHTTP(rec, req)
	for _, cookie := range rec.Result().Cookies() {
		if cookie.MaxAge < 0 {
			delete(c.cookies, cookie.Name)
		} else {
			c.cookies[cookie.Name] = cookie.Value
		}
	}
	return rec
}

// post adds the double-submit CSRF header used by cookie-authenticated calls.
func (c *testClient) post(path string, body any) *httptest.ResponseRecorder {
	return c.do(http.MethodPost, path, body,
		map[string]string{"X-CSRF-Token": c.cookies[middleware.CSRFCookieName]})
}

func (c *testClient) login(extra map[string]any) *httptest.ResponseRecorder {
	payload := map[string]any{"username": "admin", "password": testPassword}
	for key, value := range extra {
		payload[key] = value
	}
	return c.post("/api/v1/auth/login", payload)
}

type apiEnvelope struct {
	Data  map[string]any `json:"data"`
	Error *struct {
		Code string `json:"code"`
	} `json:"error"`
}

func decode(t *testing.T, rec *httptest.ResponseRecorder) apiEnvelope {
	t.Helper()
	var env apiEnvelope
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	return env
}

func wantStatus(t *testing.T, rec *httptest.ResponseRecorder, want int) apiEnvelope {
	t.Helper()
	env := decode(t, rec)
	if rec.Code != want {
		t.Fatalf("status = %d, want %d (body %s)", rec.Code, want, rec.Body.String())
	}
	return env
}

func wantErrorCode(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) {
	t.Helper()
	env := wantStatus(t, rec, status)
	if env.Error == nil || env.Error.Code != code {
		t.Fatalf("error = %+v, want code %q", env.Error, code)
	}
}

func TestLoginTOTPLifecycleAndRecoveryCodeReplay(t *testing.T) {
	api := newTestAPI(t)
	web := api.client("10.0.0.1")

	env := wantStatus(t, web.login(nil), http.StatusOK)
	if env.Data["require_totp"] != false {
		t.Fatalf("require_totp = %v, want false", env.Data["require_totp"])
	}
	if web.cookies[middleware.SessionCookieName] == "" {
		t.Fatal("session cookie was not issued")
	}
	// Unsafe cookie requests without the CSRF header are refused.
	wantErrorCode(t, web.do(http.MethodPost, "/api/v1/auth/logout", map[string]any{}, nil),
		http.StatusForbidden, "CSRF_INVALID")
	wantStatus(t, web.post("/api/v1/auth/logout", map[string]any{}), http.StatusOK)

	// Enrol a new authenticator.
	wantStatus(t, web.login(nil), http.StatusOK)
	env = wantStatus(t, web.post("/api/v1/auth/totp/setup", nil), http.StatusOK)
	secret, ok := env.Data["secret"].(string)
	if !ok || secret == "" {
		t.Fatalf("setup secret = %v", env.Data["secret"])
	}
	setupTicket, _ := env.Data["setup_ticket"].(string)
	code, err := crypto.GenerateTOTPCode(secret, time.Now())
	if err != nil {
		t.Fatalf("GenerateTOTPCode: %v", err)
	}
	env = wantStatus(t, web.post("/api/v1/auth/totp/enable",
		map[string]any{"setup_ticket": setupTicket, "code": code}), http.StatusOK)
	rawCodes, _ := env.Data["recovery_codes"].([]any)
	if len(rawCodes) != crypto.RecoveryCodeCount {
		t.Fatalf("recovery codes = %d, want %d", len(rawCodes), crypto.RecoveryCodeCount)
	}
	recovery := rawCodes[0].(string)
	wantStatus(t, web.post("/api/v1/auth/logout", map[string]any{}), http.StatusOK)

	// Password alone is no longer enough.
	env = wantStatus(t, web.login(nil), http.StatusOK)
	if env.Data["require_totp"] != true {
		t.Fatalf("require_totp = %v, want true", env.Data["require_totp"])
	}
	ticket, _ := env.Data["totp_ticket"].(string)
	if ticket == "" {
		t.Fatal("missing totp_ticket")
	}
	wantErrorCode(t, web.post("/api/v1/auth/totp/verify",
		map[string]any{"totp_ticket": ticket, "code": "000000"}),
		http.StatusUnauthorized, "INVALID_TOTP")
	code, err = crypto.GenerateTOTPCode(secret, time.Now())
	if err != nil {
		t.Fatalf("GenerateTOTPCode: %v", err)
	}
	wantStatus(t, web.post("/api/v1/auth/totp/verify",
		map[string]any{"totp_ticket": ticket, "code": code}), http.StatusOK)
	if web.cookies[middleware.SessionCookieName] == "" {
		t.Fatal("TOTP login did not issue a session")
	}

	// A recovery code works once and is then gone.
	wantStatus(t, web.post("/api/v1/auth/logout", map[string]any{}), http.StatusOK)
	env = wantStatus(t, web.login(nil), http.StatusOK)
	ticket, _ = env.Data["totp_ticket"].(string)
	wantStatus(t, web.post("/api/v1/auth/totp/verify",
		map[string]any{"totp_ticket": ticket, "code": recovery}), http.StatusOK)

	replay := api.client("10.0.0.2")
	env = wantStatus(t, replay.login(nil), http.StatusOK)
	ticket, _ = env.Data["totp_ticket"].(string)
	wantErrorCode(t, replay.post("/api/v1/auth/totp/verify",
		map[string]any{"totp_ticket": ticket, "code": recovery}),
		http.StatusUnauthorized, "INVALID_TOTP")
}

func TestLoginLocksIPAfterRepeatedFailures(t *testing.T) {
	api := newTestAPI(t)
	attacker := api.client("10.9.9.9")
	for attempt := 1; attempt <= middleware.FailureThreshold; attempt++ {
		wantErrorCode(t, attacker.post("/api/v1/auth/login",
			map[string]any{"username": "admin", "password": "wrong-password"}),
			http.StatusUnauthorized, "INVALID_CREDENTIALS")
	}
	rec := attacker.login(nil)
	wantErrorCode(t, rec, http.StatusTooManyRequests, "RATE_LIMITED")
	if rec.Header().Get("Retry-After") == "" {
		t.Fatal("429 response is missing Retry-After")
	}

	// The lockout is per IP: a different client still logs in.
	other := api.client("10.9.9.10")
	wantStatus(t, other.login(nil), http.StatusOK)
}

func TestSessionJWTAndRefresh(t *testing.T) {
	api := newTestAPI(t)

	anonymous := api.client("10.1.0.1")
	wantErrorCode(t, anonymous.do(http.MethodPost, "/api/v1/auth/logout", map[string]any{}, nil),
		http.StatusUnauthorized, "UNAUTHORIZED")

	mobile := api.client("10.1.0.2")
	env := wantStatus(t, mobile.login(map[string]any{"client": "mobile"}), http.StatusOK)
	access, _ := env.Data["access_token"].(string)
	refresh, _ := env.Data["refresh_token"].(string)
	if access == "" || refresh == "" {
		t.Fatalf("mobile tokens missing: %v", env.Data)
	}
	if _, ok := env.Data["csrf_token"]; ok {
		t.Fatal("mobile login must not return a CSRF token")
	}

	env = wantStatus(t, mobile.post("/api/v1/auth/refresh",
		map[string]any{"refresh_token": refresh}), http.StatusOK)
	if env.Data["access_token"] == "" || env.Data["refresh_token"] != refresh {
		t.Fatalf("refresh response = %v", env.Data)
	}

	// Bearer requests bypass CSRF, and logout revokes the refresh session.
	wantStatus(t, mobile.do(http.MethodPost, "/api/v1/auth/logout", map[string]any{},
		map[string]string{"Authorization": "Bearer " + access}), http.StatusOK)
	wantErrorCode(t, mobile.post("/api/v1/auth/refresh",
		map[string]any{"refresh_token": refresh}),
		http.StatusUnauthorized, "INVALID_REFRESH_TOKEN")
	wantErrorCode(t, mobile.do(http.MethodPost, "/api/v1/auth/logout", map[string]any{},
		map[string]string{"Authorization": "Bearer " + access + "x"}),
		http.StatusUnauthorized, "UNAUTHORIZED")
	wantErrorCode(t, mobile.post("/api/v1/auth/refresh",
		map[string]any{"refresh_token": "not-a-token"}),
		http.StatusUnauthorized, "INVALID_REFRESH_TOKEN")
}

func TestHealthAndMasterKeyAcknowledgement(t *testing.T) {
	api := newTestAPI(t)
	anonymous := api.client("10.2.0.1")

	wantStatus(t, anonymous.do(http.MethodGet, "/api/v1/system/health", nil, nil), http.StatusOK)
	wantErrorCode(t, anonymous.do(http.MethodGet, "/api/v1/system/status", nil, nil),
		http.StatusUnauthorized, "UNAUTHORIZED")
	wantErrorCode(t, anonymous.post("/api/v1/system/master-key/ack-backup", nil),
		http.StatusUnauthorized, "UNAUTHORIZED")

	web := api.client("10.2.0.2")
	wantStatus(t, web.login(nil), http.StatusOK)
	env := wantStatus(t, web.do(http.MethodGet, "/api/v1/system/status", nil, nil), http.StatusOK)
	if env.Data["master_key_unbacked_up"] != true {
		t.Fatalf("master_key_unbacked_up = %v, want true", env.Data["master_key_unbacked_up"])
	}
	if alloc, _ := env.Data["alloc_mb"].(float64); alloc <= 0 {
		t.Fatalf("alloc_mb = %v", env.Data["alloc_mb"])
	}
	database, _ := env.Data["database"].(map[string]any)
	if database["journal_mode"] != "wal" {
		t.Fatalf("journal_mode = %v, want wal", database["journal_mode"])
	}
	env = wantStatus(t, web.post("/api/v1/system/master-key/ack-backup", nil), http.StatusOK)
	if env.Data["master_key_unbacked_up"] != false {
		t.Fatalf("ack did not clear the warning: %v", env.Data)
	}
	info, err := os.Stat(api.system.AckPath)
	if err != nil {
		t.Fatalf("ack marker: %v", err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Fatalf("ack marker mode = %o, want 600", perm)
	}
	env = wantStatus(t, web.do(http.MethodGet, "/api/v1/system/status", nil, nil), http.StatusOK)
	if env.Data["master_key_unbacked_up"] != false {
		t.Fatalf("status still warns after ack: %v", env.Data)
	}
}
