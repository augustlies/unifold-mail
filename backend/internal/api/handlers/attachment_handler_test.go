package handlers_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// createMailAccount stores one mailbox with a sealed credential.
func createMailAccount(t *testing.T, repo *repository.Repository, userID string, kek []byte, email string) *repository.Account {
	t.Helper()
	cred, dek, _, err := crypto.SealCredential(kek, 1, []byte("app-password"))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	account, err := repo.CreateAccount(context.Background(), userID, repository.NewAccount{
		EmailAddress: email, DisplayName: "Gmail", ProviderCode: "gmail",
		IMAPHost: "imap.gmail.com", IMAPUsername: email, SendIMAPID: true,
		SMTPHost: "smtp.gmail.com", SMTPUsername: email, SyncDays: -1,
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	return account
}

// insertMailMessage stores one message of a conversation.
func insertMailMessage(t *testing.T, repo *repository.Repository, userID, accountID, folderID, messageID, subject string) *repository.MessageHeader {
	t.Helper()
	msg, err := repo.InsertMessage(context.Background(), userID, repository.MessageHeader{
		AccountID: accountID, FolderID: folderID, RemoteUID: 1,
		MessageID: messageID, Subject: subject, FromName: "张三",
		FromAddress: "zhangsan@163.com", ThreadID: "thread-invoice",
		ReceivedAt: time.Now().UnixMilli(),
	})
	if err != nil {
		t.Fatalf("InsertMessage: %v", err)
	}
	return msg
}

// login creates a web session for the user and keeps its cookies.
func (f *mailFixture) login(user *repository.User) {
	f.t.Helper()
	raw := "session-token-for-" + user.Username
	sum := sha256.Sum256([]byte(raw))
	if _, err := f.repo.CreateSession(context.Background(), user.ID, repository.NewSession{
		TokenHash: hex.EncodeToString(sum[:]), ClientType: repository.ClientWeb,
		ExpiresAt: time.Now().Add(time.Hour).UnixMilli(),
	}); err != nil {
		f.t.Fatalf("CreateSession: %v", err)
	}
	f.cookies[middleware.SessionCookieName] = raw
	f.cookies[middleware.CSRFCookieName] = "csrf-token"
}

// call sends one request with the fixture's cookies and CSRF header.
func (f *mailFixture) call(method, path string, cookies map[string]string) *httptest.ResponseRecorder {
	f.t.Helper()
	if cookies == nil {
		cookies = f.cookies
	}
	req := httptest.NewRequest(method, path, bytes.NewReader(nil))
	for name, value := range cookies {
		req.AddCookie(&http.Cookie{Name: name, Value: value})
	}
	if method != http.MethodGet {
		req.Header.Set("X-CSRF-Token", cookies[middleware.CSRFCookieName])
	}
	rec := httptest.NewRecorder()
	f.handler.ServeHTTP(rec, req)
	return rec
}

// data decodes the envelope and asserts the status code.
func (f *mailFixture) data(rec *httptest.ResponseRecorder, want int) map[string]any {
	f.t.Helper()
	if rec.Code != want {
		f.t.Fatalf("status = %d, want %d (body %s)", rec.Code, want, rec.Body.String())
	}
	var env struct {
		Data  map[string]any `json:"data"`
		Error *struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		f.t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	if env.Error != nil {
		f.t.Fatalf("unexpected error envelope: %+v", env.Error)
	}
	return env.Data
}

// errorCode asserts an error envelope and returns its code.
func (f *mailFixture) errorCode(rec *httptest.ResponseRecorder, want int) string {
	f.t.Helper()
	if rec.Code != want {
		f.t.Fatalf("status = %d, want %d (body %s)", rec.Code, want, rec.Body.String())
	}
	var env struct {
		Error *struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil || env.Error == nil {
		f.t.Fatalf("decode error envelope %q: %v", rec.Body.String(), err)
	}
	return env.Error.Code
}

// TestFoldersAndManualSync proves the folder list and the sync trigger are
// scoped to the caller's mailbox.
func TestFoldersAndManualSync(t *testing.T) {
	f := newMailFixture(t)
	data := f.data(f.call(http.MethodGet, "/api/v1/accounts/"+f.account.ID+"/folders", nil), http.StatusOK)
	folders := data["folders"].([]any)
	if len(folders) != 2 || data["total"] != float64(2) {
		t.Fatalf("folders = %v", data)
	}
	roles := make(map[string]map[string]any, len(folders))
	for _, item := range folders {
		folder := item.(map[string]any)
		roles[folder["role"].(string)] = folder
	}
	if roles["inbox"] == nil || roles["custom"] == nil {
		t.Fatalf("folder roles = %v", roles)
	}
	if roles["inbox"]["sync_enabled"] != true || roles["inbox"]["remote_name"] != "INBOX" {
		t.Fatalf("inbox folder = %v", roles["inbox"])
	}

	sync := f.data(f.call(http.MethodPost, "/api/v1/accounts/"+f.account.ID+"/sync", nil), http.StatusOK)
	if sync["status"] != "ok" || sync["synced"] != true || sync["account_id"] != f.account.ID {
		t.Fatalf("sync summary = %v", sync)
	}
	if len(f.syncer.calls) != 1 || f.syncer.calls[0] != f.account.ID {
		t.Fatalf("sync calls = %v", f.syncer.calls)
	}
}

// TestAttachmentDownloadHeaders proves the download streams the bytes with a
// safe content type, an attachment disposition and nosniff.
func TestAttachmentDownloadHeaders(t *testing.T) {
	f := newMailFixture(t)
	rec := f.call(http.MethodGet, "/api/v1/attachments/"+f.attach.ID+"/download", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s)", rec.Code, rec.Body.String())
	}
	if got := rec.Body.String(); got != string(f.streamer.payload) {
		t.Fatalf("body = %q, want the streamed bytes", got)
	}
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("nosniff header = %q", rec.Header().Get("X-Content-Type-Options"))
	}
	if rec.Header().Get("Content-Type") != "application/pdf" {
		t.Fatalf("content type = %q", rec.Header().Get("Content-Type"))
	}
	disposition := rec.Header().Get("Content-Disposition")
	if !strings.HasPrefix(disposition, "attachment;") || !strings.Contains(disposition, "filename*=utf-8''") {
		t.Fatalf("disposition = %q", disposition)
	}
	if len(f.streamer.calls) != 1 || f.streamer.calls[0] != f.attach.ID {
		t.Fatalf("stream calls = %v", f.streamer.calls)
	}

	// An inline request for a non-image part stays an attachment.
	rec = f.call(http.MethodGet, "/api/v1/attachments/"+f.attach.ID+"/download?inline=1", nil)
	if !strings.HasPrefix(rec.Header().Get("Content-Disposition"), "attachment;") {
		t.Fatalf("inline pdf disposition = %q", rec.Header().Get("Content-Disposition"))
	}
	// A base64-encoded attachment must not advertise the pre-decoded SizeBytes
	// as Content-Length, because the streamed bytes are the decoded payload.
	if got := rec.Header().Get("Content-Length"); got != "" {
		t.Fatalf("base64 attachment Content-Length = %q, want empty", got)
	}
}

// TestSearchForwardsFolderIDAndRawAttachmentContentLength proves FolderID is
// forwarded to the search engine and a raw 8bit attachment sets Content-Length.
func TestSearchForwardsFolderIDAndRawAttachmentContentLength(t *testing.T) {
	f := newMailFixture(t)
	f.data(f.call(http.MethodGet,
		"/api/v1/messages?q=%E5%8F%91%E7%A5%A8&folder_id="+f.work.ID, nil), http.StatusOK)
	req := f.searcher.requests[len(f.searcher.requests)-1]
	if req.FolderID != f.work.ID {
		t.Fatalf("search FolderID = %q, want %q", req.FolderID, f.work.ID)
	}

	if err := f.repo.ReplaceMessageAttachments(context.Background(), f.userID, f.message.ID, []repository.AttachmentRecord{{
		PartID: "2", Filename: "plain.txt", ContentType: "text/plain",
		Encoding: "8bit", SizeBytes: int64(len(f.streamer.payload)),
	}}); err != nil {
		t.Fatalf("ReplaceMessageAttachments: %v", err)
	}
	stored, err := f.repo.ListAttachmentsByMessage(context.Background(), f.userID, f.message.ID)
	if err != nil || len(stored) != 1 {
		t.Fatalf("ListAttachmentsByMessage = %d, %v", len(stored), err)
	}
	rec := f.call(http.MethodGet, "/api/v1/attachments/"+stored[0].ID+"/download", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	if got := rec.Header().Get("Content-Length"); got == "" {
		t.Fatal("8bit attachment must keep Content-Length")
	}
}

// TestMailRoutesIsolateTenants proves another user's ids look missing.
func TestMailRoutesIsolateTenants(t *testing.T) {
	f := newMailFixture(t)
	other := &mailFixture{t: t, repo: f.repo, userID: f.otherID, cookies: map[string]string{}}
	user, err := f.repo.GetUserByID(context.Background(), f.otherID)
	if err != nil {
		t.Fatalf("GetUserByID: %v", err)
	}
	other.login(user)
	other.handler = f.handler

	// The message and attachment routes are answered by the fake reader and
	// streamer, which do not know the tenant; the folder and sync routes read
	// the real repository, so those are the ones that prove the isolation.
	for _, path := range []string{
		"/api/v1/accounts/" + f.account.ID + "/folders",
	} {
		if code := other.errorCode(other.call(http.MethodGet, path, nil), http.StatusNotFound); code != "NOT_FOUND" {
			t.Fatalf("%s: code = %s, want NOT_FOUND", path, code)
		}
	}
	if code := other.errorCode(other.call(http.MethodPost,
		"/api/v1/accounts/"+f.account.ID+"/sync", nil), http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("foreign sync code = %s", code)
	}
	if len(f.syncer.calls) != 0 || len(f.streamer.calls) != 0 {
		t.Fatalf("a foreign request reached the services: %v %v", f.syncer.calls, f.streamer.calls)
	}
}

// patchFolder sends one folder-options PATCH with a JSON body.
func (f *mailFixture) patchFolder(accountID, folderID, body string, cookies map[string]string) *httptest.ResponseRecorder {
	f.t.Helper()
	if cookies == nil {
		cookies = f.cookies
	}
	req := httptest.NewRequest(http.MethodPatch,
		"/api/v1/accounts/"+accountID+"/folders/"+folderID, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	for name, value := range cookies {
		req.AddCookie(&http.Cookie{Name: name, Value: value})
	}
	req.Header.Set("X-CSRF-Token", cookies[middleware.CSRFCookieName])
	rec := httptest.NewRecorder()
	f.handler.ServeHTTP(rec, req)
	return rec
}

// TestUpdateFolderOptions proves the settings screen can retag a folder and
// switch its sync off, and that another tenant cannot.
func TestUpdateFolderOptions(t *testing.T) {
	f := newMailFixture(t)

	// Retag the custom folder as the sent folder.
	data := f.data(f.patchFolder(f.account.ID, f.work.ID, `{"role":"sent"}`, nil), http.StatusOK)
	folder := data["folder"].(map[string]any)
	if folder["role"] != "sent" || folder["sync_enabled"] != true || folder["id"] != f.work.ID {
		t.Fatalf("role patch = %v", folder)
	}

	// Switch the sync off without touching the role.
	data = f.data(f.patchFolder(f.account.ID, f.work.ID, `{"sync_enabled":false}`, nil), http.StatusOK)
	folder = data["folder"].(map[string]any)
	if folder["role"] != "sent" || folder["sync_enabled"] != false {
		t.Fatalf("sync patch = %v", folder)
	}

	// The list route reflects the stored overrides.
	data = f.data(f.call(http.MethodGet, "/api/v1/accounts/"+f.account.ID+"/folders", nil), http.StatusOK)
	for _, item := range data["folders"].([]any) {
		stored := item.(map[string]any)
		if stored["id"] == f.work.ID && (stored["role"] != "sent" || stored["sync_enabled"] != false) {
			t.Fatalf("stored folder = %v", stored)
		}
	}

	// Bad input is refused before it reaches the repository.
	if code := f.errorCode(f.patchFolder(f.account.ID, f.work.ID, `{"role":"starred"}`, nil),
		http.StatusBadRequest); code != "INVALID_REQUEST" {
		t.Fatalf("unknown role code = %s", code)
	}
	if code := f.errorCode(f.patchFolder(f.account.ID, f.work.ID, `{}`, nil),
		http.StatusBadRequest); code != "INVALID_REQUEST" {
		t.Fatalf("empty patch code = %s", code)
	}
	if code := f.errorCode(f.patchFolder(f.account.ID, f.work.ID, `not json`, nil),
		http.StatusBadRequest); code != "INVALID_REQUEST" {
		t.Fatalf("broken body code = %s", code)
	}
	if code := f.errorCode(f.patchFolder(f.account.ID, "missing-folder", `{"role":"trash"}`, nil),
		http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("missing folder code = %s", code)
	}

	// Another tenant cannot reach the folder, and the row is unchanged.
	other := &mailFixture{t: t, repo: f.repo, userID: f.otherID, cookies: map[string]string{}}
	user, err := f.repo.GetUserByID(context.Background(), f.otherID)
	if err != nil {
		t.Fatalf("GetUserByID: %v", err)
	}
	other.login(user)
	other.handler = f.handler
	if code := other.errorCode(other.patchFolder(f.account.ID, f.work.ID, `{"role":"trash"}`, nil),
		http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("foreign patch code = %s", code)
	}
	data = f.data(f.call(http.MethodGet, "/api/v1/accounts/"+f.account.ID+"/folders", nil), http.StatusOK)
	for _, item := range data["folders"].([]any) {
		stored := item.(map[string]any)
		if stored["id"] == f.work.ID && stored["role"] != "sent" {
			t.Fatalf("a foreign patch changed the folder: %v", stored)
		}
	}
}
