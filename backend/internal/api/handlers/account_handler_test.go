package handlers_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

const (
	adminPassword = "correct-horse-battery-staple"
	mailboxSecret = "app-password-16x"
	mailboxEmail  = "user@example.com"
)

type harness struct {
	t       *testing.T
	handler http.Handler
	repo    *repository.Repository
	kek     []byte
	fake    *fakemail.Server
	cookies map[string]string
}

// newHarness starts a migrated database, an administrator session and a fake
// IMAP/SMTP pair, all reachable through the production router.
func newHarness(t *testing.T, fakeCfg fakemail.Config) *harness {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "accounts.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	hash, err := crypto.HashPassword(adminPassword)
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}
	if _, err := repo.CreateUser(ctx, "admin", hash, repository.RoleAdmin); err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	kek := bytes.Repeat([]byte{0x24}, crypto.KeySize)
	handler, err := api.New(api.Options{
		Repo: repo, KEK: kek, SigningKey: bytes.Repeat([]byte{0x42}, 32),
		Database:      database,
		MasterKeyPath: filepath.Join(t.TempDir(), "master.key"),
		SecureCookies: false,
		Discovery:     nil,
	})
	if err != nil {
		t.Fatalf("api.New: %v", err)
	}
	fake, err := fakemail.New(fakeCfg)
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = fake.Close() })

	h := &harness{t: t, handler: handler, repo: repo, kek: kek, fake: fake,
		cookies: map[string]string{}}
	h.login()
	return h
}

func (h *harness) login() {
	h.t.Helper()
	rec := h.call(http.MethodPost, "/api/v1/auth/login",
		map[string]any{"username": "admin", "password": adminPassword})
	if rec.Code != http.StatusOK {
		h.t.Fatalf("login status = %d (%s)", rec.Code, rec.Body.String())
	}
	for _, cookie := range rec.Result().Cookies() {
		h.cookies[cookie.Name] = cookie.Value
	}
}

func (h *harness) do(method, path string, body any) *httptest.ResponseRecorder {
	h.t.Helper()
	return h.call(method, path, body)
}

// call attaches the session cookie and, for unsafe methods, the CSRF header.
func (h *harness) call(method, path string, body any) *httptest.ResponseRecorder {
	h.t.Helper()
	var reader *bytes.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			h.t.Fatalf("marshal: %v", err)
		}
		reader = bytes.NewReader(raw)
	} else {
		reader = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, path, reader)
	req.Header.Set("Content-Type", "application/json")
	for name, value := range h.cookies {
		req.AddCookie(&http.Cookie{Name: name, Value: value})
	}
	if method != http.MethodGet {
		req.Header.Set("X-CSRF-Token", h.cookies[middleware.CSRFCookieName])
	}
	rec := httptest.NewRecorder()
	h.handler.ServeHTTP(rec, req)
	return rec
}

type envelope struct {
	Data  json.RawMessage `json:"data"`
	Error *struct {
		Code string `json:"code"`
	} `json:"error"`
}

func dataOf(t *testing.T, rec *httptest.ResponseRecorder, want int) map[string]any {
	t.Helper()
	var env envelope
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	if rec.Code != want {
		t.Fatalf("status = %d, want %d (body %s)", rec.Code, want, rec.Body.String())
	}
	var data map[string]any
	if len(env.Data) > 0 {
		if err := json.Unmarshal(env.Data, &data); err != nil {
			t.Fatalf("decode data: %v", err)
		}
	}
	return data
}

// serverPayload describes the fake servers the way the wizard does.
func (h *harness) serverPayload(sendID bool, email string) map[string]any {
	imapHost, imapPort, _ := net.SplitHostPort(h.fake.IMAPAddr())
	smtpHost, smtpPort, _ := net.SplitHostPort(h.fake.SMTPAddr())
	imapNumber, _ := strconv.Atoi(imapPort)
	smtpNumber, _ := strconv.Atoi(smtpPort)
	return map[string]any{
		"email_address": email,
		"provider_code": "custom",
		"credential":    mailboxSecret,
		"send_imap_id":  sendID,
		"receive_only":  false,
		"imap": map[string]any{"host": imapHost, "port": imapNumber,
			"security": "none", "username": email},
		"smtp": map[string]any{"host": smtpHost, "port": smtpNumber,
			"security": "none", "username": email},
	}
}

func TestAccountLifecycleThroughFakeServers(t *testing.T) {
	h := newHarness(t, fakemail.Config{Username: mailboxEmail, Password: mailboxSecret})
	ctx := context.Background()

	// 1. Discovery: the built-in table needs no network.
	data := dataOf(t, h.do(http.MethodPost, "/api/v1/accounts/autodiscover",
		map[string]any{"email_address": "someone@163.com"}), http.StatusOK)
	cfg := data["config"].(map[string]any)
	if cfg["send_imap_id"] != true || cfg["source"] != "builtin" {
		t.Fatalf("discovery config = %v", cfg)
	}
	if imap := cfg["imap"].(map[string]any); imap["host"] != "imap.163.com" {
		t.Fatalf("imap host = %v", imap["host"])
	}
	if guide := cfg["guide"].(map[string]any); len(guide["steps_zh"].([]any)) == 0 {
		t.Fatal("discovery returned no Chinese guide steps")
	}

	// 2. Connectivity: NetEase-style ID is sent and SMTP authenticates.
	payload := h.serverPayload(true, mailboxEmail)
	data = dataOf(t, h.do(http.MethodPost, "/api/v1/accounts/test", payload), http.StatusOK)
	if data["ok"] != true || data["imap_ok"] != true || data["smtp_ok"] != true {
		t.Fatalf("probe result = %v", data)
	}
	if payloads := h.fake.IDPayloads(); len(payloads) != 1 {
		t.Fatalf("ID commands = %d, want 1", len(payloads))
	}

	// 3. Create: the credential is sealed and never returned.
	create := h.serverPayload(true, mailboxEmail)
	create["display_name"] = "个人邮箱"
	create["color"] = "#3B82F6"
	create["sync_days"] = 90
	rec := h.do(http.MethodPost, "/api/v1/accounts", create)
	assertNoSecret(t, rec, mailboxSecret)
	data = dataOf(t, rec, http.StatusCreated)
	account := data["account"].(map[string]any)
	accountID, _ := account["id"].(string)
	if accountID == "" || account["sync_days"] != 90.0 {
		t.Fatalf("created account = %v", account)
	}

	accounts, err := h.repo.ListAccounts(ctx, account["user_id"].(string))
	if err != nil || len(accounts) != 1 {
		t.Fatalf("ListAccounts: %v (%d rows)", err, len(accounts))
	}
	plain, err := crypto.OpenCredential(h.kek, accounts[0].EncryptedCredential, accounts[0].EncryptedDEK)
	if err != nil || string(plain) != mailboxSecret {
		t.Fatalf("sealed credential does not open: %v", err)
	}
	if accounts[0].EncryptedCredential == mailboxSecret {
		t.Fatal("credential was stored in plaintext")
	}

	// 4. List never exposes ciphertext.
	rec = h.do(http.MethodGet, "/api/v1/accounts", nil)
	assertNoSecret(t, rec, mailboxSecret)
	data = dataOf(t, rec, http.StatusOK)
	if data["total"] != 1.0 {
		t.Fatalf("total = %v", data["total"])
	}

	// 5. Patch, including a rotated credential.
	data = dataOf(t, h.do(http.MethodPatch, "/api/v1/accounts/"+accountID,
		map[string]any{"display_name": "工作邮箱", "receive_only": true,
			"credential": "rotated-app-password"}), http.StatusOK)
	updated := data["account"].(map[string]any)
	if updated["display_name"] != "工作邮箱" || updated["receive_only"] != true {
		t.Fatalf("patched account = %v", updated)
	}
	accounts, _ = h.repo.ListAccounts(ctx, accounts[0].UserID)
	plain, err = crypto.OpenCredential(h.kek, accounts[0].EncryptedCredential, accounts[0].EncryptedDEK)
	if err != nil || string(plain) != "rotated-app-password" {
		t.Fatalf("patched credential does not open: %v", err)
	}

	// 6. Delete.
	data = dataOf(t, h.do(http.MethodDelete, "/api/v1/accounts/"+accountID, nil), http.StatusOK)
	if data["deleted"] != true {
		t.Fatalf("delete response = %v", data)
	}
	data = dataOf(t, h.do(http.MethodGet, "/api/v1/accounts", nil), http.StatusOK)
	if data["total"] != 0.0 {
		t.Fatalf("mailbox survived delete: %v", data)
	}
}

// TestNeteaseUnsafeLoginRetrySendID proves the probe recovers from "Unsafe
// Login" by retrying once with the RFC 2971 ID handshake.
func TestNeteaseUnsafeLoginRetrySendID(t *testing.T) {
	h := newHarness(t, fakemail.Config{Username: mailboxEmail,
		Password: mailboxSecret, RequireID: true})

	payload := h.serverPayload(false, mailboxEmail) // not a NetEase domain
	data := dataOf(t, h.do(http.MethodPost, "/api/v1/accounts/test", payload), http.StatusOK)
	if data["ok"] != true || data["send_imap_id"] != true {
		t.Fatalf("retry result = %v", data)
	}
	if payloads := h.fake.IDPayloads(); len(payloads) != 1 {
		t.Fatalf("ID commands = %d, want 1", len(payloads))
	}
}

func TestAccountFailuresAreDiagnosed(t *testing.T) {
	rejected := newHarness(t, fakemail.Config{Username: mailboxEmail,
		Password: mailboxSecret, RejectAuth: true})
	data := dataOf(t, rejected.do(http.MethodPost, "/api/v1/accounts/test",
		rejected.serverPayload(true, mailboxEmail)), http.StatusOK)
	if data["ok"] != false {
		t.Fatalf("rejected login reported = %v", data)
	}
	if diagnosis := data["diagnosis"].(map[string]any); diagnosis["code"] != "AUTH_FAILED_NEED_APP_PASSWORD" {
		t.Fatalf("diagnosis = %v", diagnosis)
	}

	unsafe := newHarness(t, fakemail.Config{Username: mailboxEmail,
		Password: mailboxSecret, UnsafeLogin: true})
	data = dataOf(t, unsafe.do(http.MethodPost, "/api/v1/accounts/test",
		unsafe.serverPayload(true, mailboxEmail)), http.StatusOK)
	if diagnosis := data["diagnosis"].(map[string]any); diagnosis["code"] != "NETEASE_UNSAFE_LOGIN" {
		t.Fatalf("diagnosis = %v", diagnosis)
	}

	anonymous := &harness{t: t, handler: unsafe.handler, cookies: map[string]string{}}
	var env envelope
	rec := anonymous.do(http.MethodGet, "/api/v1/accounts", nil)
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if rec.Code != http.StatusUnauthorized || env.Error == nil || env.Error.Code != "UNAUTHORIZED" {
		t.Fatalf("anonymous list = %d %s", rec.Code, rec.Body.String())
	}
}

// TestProbeFallbackAndRefusedDiagnosis exercises the probe without the HTTP
// layer: the UnSafe Login retry and the connection-refused diagnosis.
func TestProbeFallbackAndRefusedDiagnosis(t *testing.T) {
	fake, err := fakemail.New(fakemail.Config{Username: mailboxEmail,
		Password: mailboxSecret, RequireID: true})
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = fake.Close() })
	host, port, _ := net.SplitHostPort(fake.IMAPAddr())
	number, _ := strconv.Atoi(port)

	result := imapengine.TestAccountConnection(context.Background(), imapengine.Config{
		EmailAddress: "user@corp.example", IMAPUsername: mailboxEmail,
		IMAPHost: host, IMAPPort: number, IMAPSecurity: "none",
		Credential: mailboxSecret, ReceiveOnly: true})
	if !result.OK || !result.SendIMAPID {
		t.Fatalf("probe did not recover with ID: %+v", result)
	}

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	closedHost, closedPort, _ := net.SplitHostPort(listener.Addr().String())
	_ = listener.Close()
	closedNumber, _ := strconv.Atoi(closedPort)
	result = imapengine.TestAccountConnection(context.Background(), imapengine.Config{
		EmailAddress: "user@corp.example", IMAPUsername: mailboxEmail,
		IMAPHost: closedHost, IMAPPort: closedNumber, IMAPSecurity: "none",
		Credential: mailboxSecret, ReceiveOnly: true})
	if result.OK || result.Diagnosis == nil || result.Diagnosis.Code != imapengine.CodeConnectionRefus {
		t.Fatalf("refused diagnosis = %+v", result)
	}
}

// assertNoSecret fails when a response leaks ciphertext or plaintext fields.
func assertNoSecret(t *testing.T, rec *httptest.ResponseRecorder, secret string) {
	t.Helper()
	body := rec.Body.String()
	for _, forbidden := range []string{"encrypted_credential", "encrypted_dek", secret} {
		if bytes.Contains([]byte(body), []byte(forbidden)) {
			t.Fatalf("response leaks %q: %s", forbidden, body)
		}
	}
}
