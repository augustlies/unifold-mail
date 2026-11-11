// Package api_test drives milestone M1 end to end on an in-process Unifold
// instance built from cmd/unifold's constructors.
package api_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/autodiscover"
	"github.com/unifold-project/unifold/backend/internal/config"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

const (
	e2eAdminName, e2eAdminPassword = "admin", "correct-horse-battery-staple"
	e2eMailbox, e2eMailboxSecret   = "someone@163.com", "app-password-16x"
)

// e2eEnv is one fully wired instance plus the browser's cookies.
type e2eEnv struct {
	t       *testing.T
	handler http.Handler
	repo    *repository.Repository
	kek     []byte
	userID  string
	cookies map[string]string
}

func TestMilestone1EndToEnd(t *testing.T) {
	ctx := context.Background()
	env := newE2E(t, ctx)
	creds := map[string]any{"username": e2eAdminName, "password": e2eAdminPassword}
	// 1. First start generates an independent master key; health stays minimal.
	health := env.data(env.call(http.MethodGet, "/api/v1/system/health", nil, nil), http.StatusOK)
	if health["status"] != "ok" || health["master_key_unbacked_up"] != nil {
		t.Fatalf("health = %v", health)
	}

	// 2. Password login while TOTP is still off.
	login := env.data(env.call(http.MethodPost, "/api/v1/auth/login", creds, nil), http.StatusOK)
	if login["require_totp"] != false || login["csrf_token"] == "" {
		t.Fatalf("first login = %v", login)
	}

	// 3. Enrol TOTP and confirm it with a live code.
	setup := env.data(env.call(http.MethodPost, "/api/v1/auth/totp/setup", nil, nil), http.StatusOK)
	secret, _ := setup["secret"].(string)
	setupTicket, _ := setup["setup_ticket"].(string)
	if uri, _ := setup["otpauth_uri"].(string); secret == "" || setupTicket == "" ||
		!strings.HasPrefix(uri, "otpauth://totp/") {
		t.Fatalf("totp setup = %v", setup)
	}
	enabled := env.data(env.call(http.MethodPost, "/api/v1/auth/totp/enable",
		map[string]any{"setup_ticket": setupTicket, "code": totpCode(t, secret)}, nil), http.StatusOK)
	if codes, _ := enabled["recovery_codes"].([]any); enabled["totp_enabled"] != true || len(codes) != 8 {
		t.Fatalf("totp enable = %v", enabled)
	}

	// 4. Logout revokes the session, so the old cookie is dead.
	stale := map[string]string{middleware.SessionCookieName: env.cookies[middleware.SessionCookieName]}
	env.data(env.call(http.MethodPost, "/api/v1/auth/logout", nil, nil), http.StatusOK)
	if rec := env.call(http.MethodGet, "/api/v1/accounts", nil, stale); rec.Code != http.StatusUnauthorized {
		t.Fatalf("revoked session status = %d", rec.Code)
	}

	// 5. The next login stops at the TOTP ticket; a code completes it.
	second := env.data(env.call(http.MethodPost, "/api/v1/auth/login", creds, nil), http.StatusOK)
	totpTicket, _ := second["totp_ticket"].(string)
	if second["require_totp"] != true || totpTicket == "" {
		t.Fatalf("second login = %v", second)
	}
	verified := env.data(env.call(http.MethodPost, "/api/v1/auth/totp/verify",
		map[string]any{"totp_ticket": totpTicket, "code": totpCode(t, secret)}, nil), http.StatusOK)
	if verified["require_totp"] != false || env.cookies[middleware.SessionCookieName] == "" {
		t.Fatalf("totp verify = %v", verified)
	}

	// 6. Discovery: built-in 163.com and MX inference for a school domain.
	netease := env.data(env.call(http.MethodPost, "/api/v1/accounts/autodiscover",
		map[string]any{"email_address": "someone@163.com"}, nil), http.StatusOK)["config"].(map[string]any)
	if imap := netease["imap"].(map[string]any); netease["source"] != autodiscover.SourceBuiltin ||
		netease["send_imap_id"] != true || imap["host"] != "imap.163.com" {
		t.Fatalf("163.com discovery = %v", netease)
	}
	if guide := netease["guide"].(map[string]any); len(guide["steps_zh"].([]any)) == 0 {
		t.Fatalf("163.com guide = %v", guide)
	}
	edu := env.data(env.call(http.MethodPost, "/api/v1/accounts/autodiscover",
		map[string]any{"email_address": "zhangsan@school.example.edu.cn"}, nil), http.StatusOK)["config"].(map[string]any)
	if edu["source"] != autodiscover.SourceMX ||
		edu["provider_code"] != autodiscover.ProviderTencentExmail ||
		edu["imap"].(map[string]any)["host"] != "imap.exmail.qq.com" {
		t.Fatalf("ecut.edu.cn discovery = %v", edu)
	}

	// 7. The mailbox runs against the fake servers: NetEase ID is sent
	// automatically and both IMAP and SMTP authenticate.
	fake, err := fakemail.New(fakemail.Config{Username: e2eMailbox, Password: e2eMailboxSecret})
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = fake.Close() })
	payload := fakePayload(t, fake)
	probe := env.data(env.call(http.MethodPost, "/api/v1/accounts/test", payload, nil), http.StatusOK)
	if probe["ok"] != true || probe["imap_ok"] != true || probe["smtp_ok"] != true ||
		probe["send_imap_id"] != true {
		t.Fatalf("connection probe = %v", probe)
	}
	if ids := fake.IDPayloads(); len(ids) != 1 || !strings.Contains(ids[0], "Unifold") {
		t.Fatalf("IMAP ID payloads = %v", ids)
	}

	// 8. Saving seals the credential; no response may leak ciphertext.
	rec := env.call(http.MethodPost, "/api/v1/accounts", payload, nil)
	for _, forbidden := range []string{"encrypted_credential", "encrypted_dek", e2eMailboxSecret} {
		if strings.Contains(rec.Body.String(), forbidden) {
			t.Fatalf("response leaks %q: %s", forbidden, rec.Body.String())
		}
	}
	if created := env.data(rec, http.StatusCreated)["account"].(map[string]any); created["id"] == "" {
		t.Fatalf("created account = %v", created)
	}
	if list := env.data(env.call(http.MethodGet, "/api/v1/accounts", nil, nil), http.StatusOK); list["total"] != 1.0 {
		t.Fatalf("account list = %v", list)
	}
	accounts, err := env.repo.ListAccounts(ctx, env.userID)
	if err != nil || len(accounts) != 1 {
		t.Fatalf("ListAccounts: %v (%d rows)", err, len(accounts))
	}
	plain, err := crypto.OpenCredential(env.kek, accounts[0].EncryptedCredential, accounts[0].EncryptedDEK)
	if err != nil || string(plain) != e2eMailboxSecret {
		t.Fatalf("stored credential does not open: %v", err)
	}
	sealedBefore := accounts[0].EncryptedCredential

	// 9. Rotation re-wraps only the DEK: the ciphertext is untouched, the old
	// KEK fails, the new one opens the mailbox and it still connects.
	newKEK := randomKey(t)
	if rotated, err := env.repo.RotateMasterKey(ctx, env.kek, newKEK); err != nil || rotated.Accounts != 1 {
		t.Fatalf("RotateMasterKey = %+v, %v", rotated, err)
	}
	accounts, err = env.repo.ListAccounts(ctx, env.userID)
	if err != nil || len(accounts) != 1 {
		t.Fatalf("ListAccounts after rotation: %v", err)
	}
	rotated := accounts[0]
	if rotated.EncryptedCredential != sealedBefore || rotated.KeyVersion != 2 {
		t.Fatalf("rotation rewrote the credential or key version: %+v", rotated)
	}
	if _, err := crypto.OpenCredential(env.kek, rotated.EncryptedCredential,
		rotated.EncryptedDEK); err == nil {
		t.Fatal("the old master key still opens the rotated credential")
	}
	plain, err = crypto.OpenCredential(newKEK, rotated.EncryptedCredential, rotated.EncryptedDEK)
	if err != nil || string(plain) != e2eMailboxSecret {
		t.Fatalf("rotated credential does not open with the new key: %v", err)
	}
	payload["credential"] = string(plain)
	probe = env.data(env.call(http.MethodPost, "/api/v1/accounts/test", payload, nil), http.StatusOK)
	if probe["ok"] != true || probe["imap_ok"] != true {
		t.Fatalf("probe after rotation = %v", probe)
	}
}

// newE2E builds the stack: generated key, migrated database, administrator,
// discovery engine and the production router.
func newE2E(t *testing.T, ctx context.Context) *e2eEnv {
	t.Helper()
	dataDir := t.TempDir()
	keyPath := filepath.Join(t.TempDir(), "secrets", "master.key")
	cfg, err := (&config.Loader{
		LookupEnv:    func(string) (string, bool) { return "", false },
		FilePaths:    []string{filepath.Join(t.TempDir(), "missing.key")},
		GeneratePath: keyPath,
		Rand:         rand.Reader,
		WarnOut:      io.Discard,
	}).Load()
	if err != nil {
		t.Fatalf("config.Load: %v", err)
	}
	if !cfg.MasterKeyAutoGenerated || cfg.MasterKeyPath != keyPath || strings.HasPrefix(keyPath, dataDir) {
		t.Fatalf("master key was not generated independently: %+v", cfg)
	}

	database, err := db.Open(ctx, filepath.Join(dataDir, "unifold.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	hash, err := crypto.HashPassword(e2eAdminPassword)
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}
	admin, err := repo.CreateUser(ctx, e2eAdminName, hash, repository.RoleAdmin)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	handler, err := api.New(api.Options{
		Repo: repo, KEK: cfg.MasterKey, SigningKey: randomKey(t),
		Database:               database,
		MasterKeyAutoGenerated: cfg.MasterKeyAutoGenerated,
		MasterKeyPath:          cfg.MasterKeyPath,
		Discovery:              e2eDiscovery,
	})
	if err != nil {
		t.Fatalf("api.New: %v", err)
	}
	return &e2eEnv{t: t, handler: handler, repo: repo, kek: cfg.MasterKey,
		userID: admin.ID, cookies: map[string]string{}}
}

var e2eDiscovery = autodiscover.New(&http.Client{Transport: offlineTransport{}},
	staticMX{"ecut.edu.cn": {{Host: "mx.exmail.qq.com."}}})

type offlineTransport struct{}

func (offlineTransport) RoundTrip(*http.Request) (*http.Response, error) {
	return nil, errors.New("offline: ISPDB is disabled in this test")
}

type staticMX map[string][]*net.MX

func (m staticMX) LookupMX(_ context.Context, name string) ([]*net.MX, error) {
	if records, ok := m[name]; ok {
		return records, nil
	}
	return nil, errors.New("no MX record")
}

// call sends one request with cookies (nil means the session's own cookies),
// the CSRF header for unsafe methods, and records every returned cookie.
func (e *e2eEnv) call(method, path string, body any, cookies map[string]string) *httptest.ResponseRecorder {
	e.t.Helper()
	if cookies == nil {
		cookies = e.cookies
	}
	var raw []byte
	if body != nil {
		var err error
		if raw, err = json.Marshal(body); err != nil {
			e.t.Fatalf("marshal: %v", err)
		}
	}
	req := httptest.NewRequest(method, path, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	for name, value := range cookies {
		if value != "" {
			req.AddCookie(&http.Cookie{Name: name, Value: value})
		}
	}
	if method != http.MethodGet && method != http.MethodHead {
		req.Header.Set("X-CSRF-Token", cookies[middleware.CSRFCookieName])
	}
	rec := httptest.NewRecorder()
	e.handler.ServeHTTP(rec, req)
	for _, cookie := range rec.Result().Cookies() {
		if cookie.Value == "" {
			delete(e.cookies, cookie.Name)
			continue
		}
		e.cookies[cookie.Name] = cookie.Value
	}
	return rec
}

func (e *e2eEnv) data(rec *httptest.ResponseRecorder, want int) map[string]any {
	e.t.Helper()
	if rec.Code != want {
		e.t.Fatalf("status = %d, want %d (body %s)", rec.Code, want, rec.Body.String())
	}
	var envelope struct {
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		e.t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	return envelope.Data
}

func totpCode(t *testing.T, secret string) string {
	t.Helper()
	code, err := crypto.GenerateTOTPCode(secret, time.Now())
	if err != nil {
		t.Fatalf("GenerateTOTPCode: %v", err)
	}
	return code
}

func randomKey(t *testing.T) []byte {
	t.Helper()
	key := make([]byte, crypto.KeySize)
	if _, err := rand.Read(key); err != nil {
		t.Fatalf("rand.Read: %v", err)
	}
	return key
}

// fakePayload describes the fake servers the way the add-mailbox wizard does,
// using a 163.com address so the probe enables the NetEase ID handshake.
func fakePayload(t *testing.T, fake *fakemail.Server) map[string]any {
	t.Helper()
	imapHost, imapPort := splitAddr(t, fake.IMAPAddr())
	smtpHost, smtpPort := splitAddr(t, fake.SMTPAddr())
	return map[string]any{
		"email_address": e2eMailbox, "provider_code": "netease",
		"credential": e2eMailboxSecret, "send_imap_id": false, "receive_only": false,
		"imap": map[string]any{"host": imapHost, "port": imapPort,
			"security": "none", "username": e2eMailbox},
		"smtp": map[string]any{"host": smtpHost, "port": smtpPort,
			"security": "none", "username": e2eMailbox},
	}
}

func splitAddr(t *testing.T, addr string) (string, int) {
	t.Helper()
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		t.Fatalf("split %q: %v", addr, err)
	}
	number, err := strconv.Atoi(port)
	if err != nil {
		t.Fatalf("port %q: %v", port, err)
	}
	return host, number
}
