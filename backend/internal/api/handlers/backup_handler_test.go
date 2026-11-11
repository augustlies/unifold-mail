package handlers_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const (
	backupTestPassword = "MySecretBackup#2026"
	backupMemberPass   = "member-password-123"
)

// backupHost is one server with its own database and master key, reached
// through the production router.
type backupHost struct {
	t       *testing.T
	handler http.Handler
	repo    *repository.Repository
	kek     []byte
	userID  string
}

func newBackupHost(t *testing.T, kekByte byte) *backupHost {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "backup.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	admin := backupCreateUser(t, repo, "admin", adminPassword, repository.RoleAdmin)
	backupCreateUser(t, repo, "member", backupMemberPass, repository.RoleMember)
	kek := bytes.Repeat([]byte{kekByte}, crypto.KeySize)
	handler, err := api.New(api.Options{
		Repo: repo, KEK: kek, SigningKey: bytes.Repeat([]byte{0x42}, 32),
		Database: database, MasterKeyPath: filepath.Join(t.TempDir(), "master.key"),
	})
	if err != nil {
		t.Fatalf("api.New: %v", err)
	}
	return &backupHost{t: t, handler: handler, repo: repo, kek: kek, userID: admin}
}

func backupCreateUser(t *testing.T, repo *repository.Repository, name, password, role string) string {
	t.Helper()
	hash, err := crypto.HashPassword(password)
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}
	user, err := repo.CreateUser(context.Background(), name, hash, role)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	return user.ID
}

// login returns the session cookies of username.
func (h *backupHost) login(username, password string) map[string]string {
	h.t.Helper()
	rec := h.send(http.MethodPost, "/api/v1/auth/login",
		map[string]any{"username": username, "password": password}, nil, "")
	if rec.Code != http.StatusOK {
		h.t.Fatalf("login %s = %d (%s)", username, rec.Code, rec.Body.String())
	}
	cookies := map[string]string{}
	for _, c := range rec.Result().Cookies() {
		cookies[c.Name] = c.Value
	}
	return cookies
}

func (h *backupHost) send(method, path string, body any, cookies map[string]string, bearer string) *httptest.ResponseRecorder {
	h.t.Helper()
	raw, ok := body.([]byte)
	if !ok {
		var err error
		if raw, err = json.Marshal(body); err != nil {
			h.t.Fatalf("marshal: %v", err)
		}
	}
	req := httptest.NewRequest(method, path, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	for name, value := range cookies {
		req.AddCookie(&http.Cookie{Name: name, Value: value})
	}
	if cookies != nil {
		req.Header.Set("X-CSRF-Token", cookies[middleware.CSRFCookieName])
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	rec := httptest.NewRecorder()
	h.handler.ServeHTTP(rec, req)
	return rec
}

// seedAccounts creates three mailboxes sealed with the host's KEK.
func (h *backupHost) seedAccounts() []repository.Account {
	h.t.Helper()
	out := make([]repository.Account, 0, 3)
	for i := 1; i <= 3; i++ {
		encCred, encDEK, ver, err := crypto.SealCredential(h.kek, crypto.DefaultKeyVersion, []byte(backupAuthCode(i)))
		if err != nil {
			h.t.Fatalf("SealCredential: %v", err)
		}
		account, err := h.repo.CreateAccount(context.Background(), h.userID, repository.NewAccount{
			EmailAddress: fmt.Sprintf("box%d@example.com", i), DisplayName: fmt.Sprintf("邮箱 %d", i),
			ProviderCode: "qq", AuthType: "password",
			IMAPHost: "imap.example.com", IMAPPort: 993, IMAPSecurity: "tls",
			SMTPHost: "smtp.example.com", SMTPPort: 465, SMTPSecurity: "tls",
			EncryptedCredential: encCred, EncryptedDEK: encDEK, KeyVersion: ver, SyncDays: 30,
		})
		if err != nil {
			h.t.Fatalf("CreateAccount: %v", err)
		}
		out = append(out, *account)
	}
	return out
}

func backupAuthCode(i int) string { return fmt.Sprintf("authcode-%d-QWERTYzxcv", i) }

func (h *backupHost) export(cookies map[string]string) json.RawMessage {
	h.t.Helper()
	rec := h.send(http.MethodPost, "/api/v1/system/backup/export",
		map[string]string{"current_password": adminPassword, "backup_password": backupTestPassword}, cookies, "")
	data := dataOf(h.t, rec, http.StatusOK)
	if name, _ := data["filename"].(string); !strings.HasPrefix(name, "unifold-config-") || !strings.HasSuffix(name, ".unifold.enc") {
		h.t.Fatalf("filename = %q", name)
	}
	pkg, err := json.Marshal(data["package"])
	if err != nil {
		h.t.Fatalf("marshal package: %v", err)
	}
	for i := 1; i <= 3; i++ {
		if strings.Contains(rec.Body.String(), backupAuthCode(i)) {
			h.t.Fatalf("export response leaks auth code %d", i)
		}
	}
	return pkg
}

func backupErrorCode(t *testing.T, rec *httptest.ResponseRecorder, wantStatus int) string {
	t.Helper()
	var env envelope
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil || env.Error == nil {
		t.Fatalf("not an error envelope: %s", rec.Body.String())
	}
	if rec.Code != wantStatus {
		t.Fatalf("status = %d, want %d (%s)", rec.Code, wantStatus, rec.Body.String())
	}
	return env.Error.Code
}

// backupAuditDetail returns the detail of action and asserts no secret leaked.
func (h *backupHost) backupAuditDetail(action string, secrets ...string) string {
	h.t.Helper()
	entries, err := h.repo.ListAuditLogs(context.Background(), h.userID, 100, 0)
	if err != nil {
		h.t.Fatalf("ListAuditLogs: %v", err)
	}
	for _, e := range entries {
		if e.Action != action {
			continue
		}
		if e.ActorType != repository.ActorUser || e.TargetType != "system" {
			h.t.Fatalf("audit %s = %+v", action, e)
		}
		for _, s := range secrets {
			if strings.Contains(e.DetailJSON, s) {
				h.t.Fatalf("audit %s leaks a secret: %s", action, e.DetailJSON)
			}
		}
		return e.DetailJSON
	}
	h.t.Fatalf("no audit entry %s", action)
	return ""
}

func TestBackupHandlerCrossMasterKeyMigration(t *testing.T) {
	hostA, hostB := newBackupHost(t, 0xA1), newBackupHost(t, 0xB2)
	accountsA := hostA.seedAccounts()
	pkg := hostA.export(hostA.login("admin", adminPassword))
	secrets := []string{adminPassword, backupTestPassword, backupAuthCode(1), backupAuthCode(2), backupAuthCode(3)}
	if got := hostA.backupAuditDetail("backup.export", secrets...); got != `{"account_count":3}` {
		t.Fatalf("export audit detail = %s", got)
	}

	// Copying A's ciphertext to B is useless: MasterKey_B cannot open it.
	for _, a := range accountsA {
		if _, err := crypto.OpenCredential(hostB.kek, a.EncryptedCredential, a.EncryptedDEK); err == nil {
			t.Fatalf("MasterKey_B opened A's credential for %s", a.EmailAddress)
		}
	}

	cookiesB := hostB.login("admin", adminPassword)
	wrong := hostB.send(http.MethodPost, "/api/v1/system/backup/import",
		map[string]any{"backup_password": "WrongBackup#2026", "package": pkg}, cookiesB, "")
	if code := backupErrorCode(t, wrong, http.StatusBadRequest); code != "ERR_BACKUP_DECRYPT_FAILED" {
		t.Fatalf("wrong backup password code = %s", code)
	}

	rec := hostB.send(http.MethodPost, "/api/v1/system/backup/import",
		map[string]any{"backup_password": backupTestPassword, "package": pkg}, cookiesB, "")
	data := dataOf(t, rec, http.StatusOK)
	if data["imported"] != float64(3) || data["agent_tokens_not_restored"] != float64(0) {
		t.Fatalf("import result = %v", data)
	}
	if skipped, ok := data["skipped"].([]any); !ok || len(skipped) != 0 {
		t.Fatalf("skipped = %v", data["skipped"])
	}
	restored, err := hostB.repo.ListAccounts(context.Background(), hostB.userID)
	if err != nil || len(restored) != 3 {
		t.Fatalf("ListAccounts on B = %d, %v", len(restored), err)
	}
	for _, b := range restored {
		plain, err := crypto.OpenCredential(hostB.kek, b.EncryptedCredential, b.EncryptedDEK)
		if err != nil {
			t.Fatalf("MasterKey_B cannot open restored %s: %v", b.EmailAddress, err)
		}
		var idx int
		if _, err := fmt.Sscanf(b.EmailAddress, "box%d@example.com", &idx); err != nil || string(plain) != backupAuthCode(idx) {
			t.Fatalf("restored credential for %s mismatch", b.EmailAddress)
		}
	}
	want := `{"agent_tokens_not_restored":0,"imported":3,"skipped":0}`
	if got := hostB.backupAuditDetail("backup.import", secrets...); got != want {
		t.Fatalf("import audit detail = %s, want %s", got, want)
	}

	again := dataOf(t, hostB.send(http.MethodPost, "/api/v1/system/backup/import",
		map[string]any{"backup_password": backupTestPassword, "package": pkg}, cookiesB, ""), http.StatusOK)
	if skipped, _ := again["skipped"].([]any); again["imported"] != float64(0) || len(skipped) != 3 {
		t.Fatalf("second import = %v", again)
	}
}

func TestBackupHandlerExportRejections(t *testing.T) {
	host := newBackupHost(t, 0x11)
	host.seedAccounts()
	admin := host.login("admin", adminPassword)
	path := "/api/v1/system/backup/export"

	rec := host.send(http.MethodPost, path,
		map[string]string{"current_password": "not-my-password", "backup_password": backupTestPassword}, admin, "")
	if code := backupErrorCode(t, rec, http.StatusUnauthorized); code != "INVALID_CREDENTIALS" {
		t.Fatalf("wrong current password code = %s", code)
	}
	rec = host.send(http.MethodPost, path,
		map[string]string{"current_password": adminPassword, "backup_password": "七个汉字的密码"}, admin, "")
	if code := backupErrorCode(t, rec, http.StatusBadRequest); code != "ERR_BACKUP_PASSWORD_TOO_SHORT" {
		t.Fatalf("short backup password code = %s", code)
	}
	if strings.Contains(rec.Body.String(), "七个汉字的密码") {
		t.Fatal("error response echoes the backup password")
	}
}

func TestBackupHandlerImportRejections(t *testing.T) {
	host := newBackupHost(t, 0x22)
	admin := host.login("admin", adminPassword)
	path := "/api/v1/system/backup/import"
	cases := []struct {
		name string
		body any
		code string
	}{
		{"short password", map[string]any{"backup_password": "short", "package": map[string]string{}}, "ERR_BACKUP_PASSWORD_TOO_SHORT"},
		{"bad format", map[string]any{"backup_password": backupTestPassword,
			"package": map[string]string{"format": "zip", "kdf": "argon2id"}}, "ERR_BACKUP_FORMAT_INVALID"},
		{"missing package", map[string]any{"backup_password": backupTestPassword}, "ERR_BACKUP_FORMAT_INVALID"},
		{"not json", []byte("{nope"), "INVALID_REQUEST"},
	}
	for _, tc := range cases {
		rec := host.send(http.MethodPost, path, tc.body, admin, "")
		if code := backupErrorCode(t, rec, http.StatusBadRequest); code != tc.code {
			t.Fatalf("%s: code = %s, want %s", tc.name, code, tc.code)
		}
	}
	huge := []byte(`{"backup_password":"` + backupTestPassword + `","package":"` + strings.Repeat("A", 1<<20) + `"}`)
	if rec := host.send(http.MethodPost, path, huge, admin, ""); rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized import = %d (%s)", rec.Code, rec.Body.String())
	}
}

func TestBackupHandlerRequiresAdminSession(t *testing.T) {
	host := newBackupHost(t, 0x33)
	accounts := host.seedAccounts()
	member := host.login("member", backupMemberPass)
	token, err := host.repo.CreateAgentToken(context.Background(), host.userID, repository.NewAgentToken{
		Name: "agent", PermissionLevel: "send", AllowedAccountIDs: []string{accounts[0].ID},
		RequireSendApproval: true, DailySendLimit: 20,
	})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	bodies := map[string]any{
		"/api/v1/system/backup/export": map[string]string{"current_password": backupMemberPass, "backup_password": backupTestPassword},
		"/api/v1/system/backup/import": map[string]any{"backup_password": backupTestPassword, "package": map[string]string{}},
	}
	for path, body := range bodies {
		if code := backupErrorCode(t, host.send(http.MethodPost, path, body, member, ""), http.StatusForbidden); code != "FORBIDDEN" {
			t.Fatalf("member %s code = %s", path, code)
		}
		if rec := host.send(http.MethodPost, path, body, nil, token.Plaintext); rec.Code != http.StatusUnauthorized {
			t.Fatalf("gy_pat_ %s = %d, want 401", path, rec.Code)
		}
		if rec := host.send(http.MethodPost, path, body, nil, ""); rec.Code != http.StatusUnauthorized {
			t.Fatalf("anonymous %s = %d, want 401", path, rec.Code)
		}
	}
}
