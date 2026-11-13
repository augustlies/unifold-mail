package handlers_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const composeUploadPath = "/api/v1/compose/uploads"

type uploadEnv struct {
	t      *testing.T
	mux    *http.ServeMux
	repo   *repository.Repository
	dir    string
	users  map[string]string            // username -> user id
	logins map[string]map[string]string // username -> session cookies
}

func newUploadEnv(t *testing.T) *uploadEnv {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "uploads.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	issuer, err := middleware.NewTokenIssuer(bytes.Repeat([]byte{0x42}, 32))
	if err != nil {
		t.Fatalf("NewTokenIssuer: %v", err)
	}
	authn := middleware.NewAuthenticator(repo, issuer)
	env := &uploadEnv{t: t, mux: http.NewServeMux(), repo: repo, dir: filepath.Join(t.TempDir(), "compose-uploads"),
		users: map[string]string{}, logins: map[string]map[string]string{}}
	kek := bytes.Repeat([]byte{0x24}, crypto.KeySize)
	handlers.NewAuthHandler(repo, kek, authn).RegisterPublic(env.mux)
	h := handlers.NewComposeUploadHandler(repo, authn, env.dir)
	h.Limiter = middleware.NewLimiter(1000, 0, 0)
	h.RegisterProtected(env.mux)
	for _, name := range []string{"alice", "bob"} {
		hash, _ := crypto.HashPassword(adminPassword)
		user, err := repo.CreateUser(ctx, name, hash, repository.RoleMember)
		if err != nil {
			t.Fatalf("CreateUser: %v", err)
		}
		env.users[name] = user.ID
		env.logins[name] = env.login(name)
	}
	return env
}

func (e *uploadEnv) login(name string) map[string]string {
	raw, _ := json.Marshal(map[string]string{"username": name, "password": adminPassword})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	e.mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		e.t.Fatalf("login %s = %d (%s)", name, rec.Code, rec.Body.String())
	}
	cookies := map[string]string{}
	for _, c := range rec.Result().Cookies() {
		cookies[c.Name] = c.Value
	}
	return cookies
}

// do sends one request as user (empty: anonymous); csrf=false drops the header.
func (e *uploadEnv) do(req *http.Request, user string, csrf bool, bearer string) *httptest.ResponseRecorder {
	if cookies := e.logins[user]; cookies != nil {
		for name, value := range cookies {
			req.AddCookie(&http.Cookie{Name: name, Value: value})
		}
		if csrf {
			req.Header.Set("X-CSRF-Token", cookies[middleware.CSRFCookieName])
		}
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	rec := httptest.NewRecorder()
	e.mux.ServeHTTP(rec, req)
	return rec
}

// uploadRequest builds a multipart POST with one "file" field.
func uploadRequest(t *testing.T, filename, contentType string, content io.Reader) *http.Request {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	header := textproto.MIMEHeader{}
	header.Set("Content-Disposition", `form-data; name="file"; filename="`+filename+`"`)
	if contentType != "" {
		header.Set("Content-Type", contentType)
	}
	part, err := mw.CreatePart(header)
	if err != nil {
		t.Fatalf("CreatePart: %v", err)
	}
	if _, err := io.Copy(part, content); err != nil {
		t.Fatalf("copy: %v", err)
	}
	_ = mw.Close()
	req := httptest.NewRequest(http.MethodPost, composeUploadPath, &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	return req
}

type uploadView struct {
	ID          string `json:"id"`
	Filename    string `json:"filename"`
	ContentType string `json:"content_type"`
	SizeBytes   int64  `json:"size_bytes"`
}

func decodeUpload(t *testing.T, rec *httptest.ResponseRecorder) uploadView {
	t.Helper()
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201 (%s)", rec.Code, rec.Body.String())
	}
	var env struct {
		Data uploadView `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("decode: %v", err)
	}
	return env.Data
}

// filesUnder lists every regular file below dir.
func filesUnder(t *testing.T, dir string) []string {
	t.Helper()
	var out []string
	_ = filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			out = append(out, path)
		}
		return nil
	})
	return out
}

func TestComposeUploadStoresFileOnDisk(t *testing.T) {
	env := newUploadEnv(t)
	content := bytes.Repeat([]byte("报表数据,"), 5000)
	up := decodeUpload(t, env.do(uploadRequest(t, "报表.csv", "text/csv", bytes.NewReader(content)), "alice", true, ""))
	if up.Filename != "报表.csv" || up.ContentType != "text/csv" || up.SizeBytes != int64(len(content)) || up.ID == "" {
		t.Fatalf("upload = %+v", up)
	}
	row, err := env.repo.GetComposeUpload(context.Background(), env.users["alice"], up.ID)
	if err != nil {
		t.Fatalf("GetComposeUpload: %v", err)
	}
	want := filepath.Join(env.dir, env.users["alice"], up.ID+".bin")
	if row.Path != want || row.SizeBytes != int64(len(content)) {
		t.Fatalf("row = %+v, want path %s", row, want)
	}
	stored, err := os.ReadFile(want)
	if err != nil || !bytes.Equal(stored, content) {
		t.Fatalf("stored file differs (err %v, %d bytes)", err, len(stored))
	}
	logs, _ := env.repo.ListAuditLogs(context.Background(), env.users["alice"], 10, 0)
	if len(logs) == 0 || logs[0].Action != "mail.upload_created" ||
		!strings.Contains(logs[0].DetailJSON, `"extension":"csv"`) || strings.Contains(logs[0].DetailJSON, "报表") {
		t.Fatalf("audit = %+v", logs)
	}
}

func TestComposeUploadGuessesContentType(t *testing.T) {
	env := newUploadEnv(t)
	up := decodeUpload(t, env.do(uploadRequest(t, "photo.png", "", strings.NewReader("png")), "alice", true, ""))
	if up.ContentType != "image/png" {
		t.Fatalf("content type = %q, want image/png", up.ContentType)
	}
	up = decodeUpload(t, env.do(uploadRequest(t, "blob", "", strings.NewReader("x")), "alice", true, ""))
	if up.ContentType != "application/octet-stream" {
		t.Fatalf("content type = %q, want application/octet-stream", up.ContentType)
	}
}

func TestComposeUploadRejects21MBAndLeavesNoFile(t *testing.T) {
	env := newUploadEnv(t)
	big := io.LimitReader(zeroReader{}, 21<<20)
	rec := env.do(uploadRequest(t, "big.bin", "application/octet-stream", big), "alice", true, "")
	if code := backupErrorCode(t, rec, http.StatusRequestEntityTooLarge); code != handlers.ErrCodeAttachmentTooLarge {
		t.Fatalf("code = %s", code)
	}
	if files := filesUnder(t, env.dir); len(files) != 0 {
		t.Fatalf("files left behind: %v", files)
	}
	if total, _ := env.repo.SumComposeUploadBytes(context.Background(), env.users["alice"]); total != 0 {
		t.Fatalf("rows left behind: %d bytes", total)
	}
}

func TestComposeUploadCleansTraversalFilename(t *testing.T) {
	env := newUploadEnv(t)
	up := decodeUpload(t, env.do(uploadRequest(t, "../../etc/passwd", "text/plain", strings.NewReader("root")), "alice", true, ""))
	if up.Filename != "passwd" {
		t.Fatalf("filename = %q, want passwd", up.Filename)
	}
	// Quoted-string escaping: the server sees ..\..\win\evil.txt.
	up = decodeUpload(t, env.do(uploadRequest(t, `..\\..\\win\\evil.txt`, "", strings.NewReader("x")), "alice", true, ""))
	if up.Filename != "evil.txt" {
		t.Fatalf("filename = %q, want evil.txt", up.Filename)
	}
	for _, path := range filesUnder(t, env.dir) {
		if filepath.Dir(path) != filepath.Join(env.dir, env.users["alice"]) {
			t.Fatalf("file escaped the user directory: %s", path)
		}
	}
}

func TestComposeUploadDeleteIsUserScoped(t *testing.T) {
	env := newUploadEnv(t)
	up := decodeUpload(t, env.do(uploadRequest(t, "a.txt", "text/plain", strings.NewReader("a")), "alice", true, ""))
	path := filepath.Join(env.dir, env.users["alice"], up.ID+".bin")
	del := func(user string) *httptest.ResponseRecorder {
		return env.do(httptest.NewRequest(http.MethodDelete, composeUploadPath+"/"+up.ID, nil), user, true, "")
	}
	if code := backupErrorCode(t, del("bob"), http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("bob delete code = %s", code)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("bob's delete removed alice's file: %v", err)
	}
	if rec := del("alice"); rec.Code != http.StatusNoContent {
		t.Fatalf("alice delete = %d (%s)", rec.Code, rec.Body.String())
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("file still on disk: %v", err)
	}
	if rec := del("alice"); rec.Code != http.StatusNotFound {
		t.Fatalf("second delete = %d, want 404", rec.Code)
	}
}

func TestComposeUploadRejectsAgentToken(t *testing.T) {
	env := newUploadEnv(t)
	for _, req := range []*http.Request{
		uploadRequest(t, "a.txt", "text/plain", strings.NewReader("a")),
		httptest.NewRequest(http.MethodDelete, composeUploadPath+"/any", nil),
	} {
		rec := env.do(req, "", false, "gy_pat_0123456789abcdef")
		if code := backupErrorCode(t, rec, http.StatusUnauthorized); code != "AGENT_TOKEN_NOT_ALLOWED" {
			t.Fatalf("%s code = %s", req.Method, code)
		}
	}
	if files := filesUnder(t, env.dir); len(files) != 0 {
		t.Fatalf("agent upload wrote files: %v", files)
	}
}

func TestComposeUploadRequiresCSRF(t *testing.T) {
	env := newUploadEnv(t)
	rec := env.do(uploadRequest(t, "a.txt", "text/plain", strings.NewReader("a")), "alice", false, "")
	if code := backupErrorCode(t, rec, http.StatusForbidden); code != "CSRF_INVALID" {
		t.Fatalf("code = %s", code)
	}
	if files := filesUnder(t, env.dir); len(files) != 0 {
		t.Fatalf("CSRF-less upload wrote files: %v", files)
	}
}

func TestComposeUploadRejectsNonMultipart(t *testing.T) {
	env := newUploadEnv(t)
	req := httptest.NewRequest(http.MethodPost, composeUploadPath, strings.NewReader(`{"file":"x"}`))
	req.Header.Set("Content-Type", "application/json")
	if code := backupErrorCode(t, env.do(req, "alice", true, ""), http.StatusBadRequest); code != "INVALID_REQUEST" {
		t.Fatalf("code = %s", code)
	}
}

func TestComposeUploadRejectsOverUserQuota(t *testing.T) {
	env := newUploadEnv(t)
	if _, err := env.repo.CreateComposeUpload(context.Background(), env.users["alice"], repository.NewComposeUpload{
		Filename: "old.bin", ContentType: "application/octet-stream", SizeBytes: handlers.MaxComposeUploadTotal,
		Path: filepath.Join(env.dir, "missing.bin")}); err != nil {
		t.Fatalf("seed: %v", err)
	}
	rec := env.do(uploadRequest(t, "a.txt", "text/plain", strings.NewReader("a")), "alice", true, "")
	if code := backupErrorCode(t, rec, http.StatusRequestEntityTooLarge); code != handlers.ErrCodeUploadQuotaExceeded {
		t.Fatalf("code = %s", code)
	}
	if files := filesUnder(t, env.dir); len(files) != 0 {
		t.Fatalf("over-quota upload left files: %v", files)
	}
	decodeUpload(t, env.do(uploadRequest(t, "b.txt", "text/plain", strings.NewReader("b")), "bob", true, ""))
}

type zeroReader struct{}

func (zeroReader) Read(p []byte) (int, error) {
	clear(p)
	return len(p), nil
}
