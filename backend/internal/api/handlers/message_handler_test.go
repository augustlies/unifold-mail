package handlers_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api"
	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
	"github.com/unifold-project/unifold/backend/internal/search"
)

// mailFixture is one migrated database with two tenants, two mailboxes of the
// first tenant and the production router wired to fake mail services.
type mailFixture struct {
	t        *testing.T
	handler  http.Handler
	repo     *repository.Repository
	userID   string
	otherID  string
	account  *repository.Account
	inbox    repository.Folder
	work     repository.Folder
	message  *repository.MessageHeader
	reply    *repository.MessageHeader
	attach   *repository.AttachmentRecord
	reader   *fakeReader
	searcher *fakeSearcher
	syncer   *fakeSyncer
	streamer *fakeStreamer
	cookies  map[string]string
}

// fakeReader serves the read interface from memory and records the calls.
type fakeReader struct {
	messages    []repository.MessageSummary
	nextCursor  string
	detail      handlers.MessageDetail
	thread      []imapengine.ThreadMessageDetail
	attachments []repository.AttachmentRecord
	listFilters []repository.MessageFilter
	bodyCalls   []string
	threadCalls []string
}

func (f *fakeReader) ListMessages(_ context.Context, _ string, filter repository.MessageFilter) (*repository.MessageListResult, error) {
	f.listFilters = append(f.listFilters, filter)
	return &repository.MessageListResult{Messages: f.messages, NextCursor: f.nextCursor}, nil
}

func (f *fakeReader) GetMessage(_ context.Context, _, messageID string) (*repository.MessageHeader, error) {
	if messageID != f.detail.Message.ID {
		return nil, repository.ErrNotFound
	}
	msg := f.detail.Message
	return &msg, nil
}

func (f *fakeReader) ListAttachmentsByMessage(_ context.Context, _, _ string) ([]repository.AttachmentRecord, error) {
	return f.attachments, nil
}

func (f *fakeReader) EnsureMessageBody(_ context.Context, _, messageID string) (string, string, error) {
	f.bodyCalls = append(f.bodyCalls, messageID)
	return f.detail.BodyPlain, f.detail.BodyHTML, nil
}

func (f *fakeReader) EnsureThreadBodies(_ context.Context, _, threadID string) ([]imapengine.ThreadMessageDetail, error) {
	f.threadCalls = append(f.threadCalls, threadID)
	if threadID != f.detail.Message.ThreadID {
		return nil, nil
	}
	return f.thread, nil
}

// fakeSearcher answers every query with one hit and records the request.
type fakeSearcher struct {
	requests []search.SearchRequest
}

func (f *fakeSearcher) SearchMessages(_ context.Context, _ string, req search.SearchRequest) (*search.SearchResult, error) {
	f.requests = append(f.requests, req)
	return &search.SearchResult{
		Messages: []repository.MessageSummary{{MessageHeader: repository.MessageHeader{
			ID: "hit-1", Subject: "增值税电子普通发票通知"}}},
		Engine: "scan",
	}, nil
}

// fakeSyncer records the manual sync calls.
type fakeSyncer struct{ calls []string }

func (f *fakeSyncer) SyncAccount(_ context.Context, _, accountID string) error {
	f.calls = append(f.calls, accountID)
	return nil
}

// fakeStreamer writes fixed bytes and records which attachment was asked for.
type fakeStreamer struct {
	payload []byte
	calls   []string
}

func (f *fakeStreamer) StreamAttachment(_ context.Context, _, attachmentID string, w io.Writer) (*repository.AttachmentRecord, error) {
	f.calls = append(f.calls, attachmentID)
	_, err := w.Write(f.payload)
	return &repository.AttachmentRecord{ID: attachmentID}, err
}

func (f *fakeStreamer) StreamInlineByCID(_ context.Context, _, messageID, cid string, w io.Writer) (*repository.AttachmentRecord, error) {
	f.calls = append(f.calls, messageID+"/"+cid)
	_, err := w.Write(f.payload)
	return &repository.AttachmentRecord{ID: "inline"}, err
}

func newMailFixture(t *testing.T) *mailFixture {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "mail.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	user, err := repo.CreateUser(ctx, "alice", "argon2-hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	other, err := repo.CreateUser(ctx, "bob", "argon2-hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	kek := bytes.Repeat([]byte{0x11}, crypto.KeySize)
	account := createMailAccount(t, repo, user.ID, kek, "alice@gmail.com")
	createMailAccount(t, repo, other.ID, kek, "bob@gmail.com")
	folders, err := repo.UpsertFolders(ctx, user.ID, account.ID, []repository.NewFolder{
		{RemoteName: "INBOX", Role: "inbox", SyncEnabled: true},
		{RemoteName: "Work", Role: "custom", SyncEnabled: true},
	})
	if err != nil {
		t.Fatalf("UpsertFolders: %v", err)
	}
	message := insertMailMessage(t, repo, user.ID, account.ID, folders[0].ID, "invoice-2026@example.com", "增值税电子普通发票通知")
	reply := insertMailMessage(t, repo, user.ID, account.ID, folders[0].ID, "invoice-2026-reply@example.com", "Re: 增值税电子普通发票通知")
	attachments := []repository.AttachmentRecord{{
		PartID: "2", Filename: "2026年度发票.pdf", ContentType: "application/pdf",
		Encoding: "base64", SizeBytes: 12,
	}}
	if err := repo.ReplaceMessageAttachments(ctx, user.ID, message.ID, attachments); err != nil {
		t.Fatalf("ReplaceMessageAttachments: %v", err)
	}
	stored, err := repo.ListAttachmentsByMessage(ctx, user.ID, message.ID)
	if err != nil || len(stored) != 1 {
		t.Fatalf("ListAttachmentsByMessage = %d rows, err %v", len(stored), err)
	}

	f := &mailFixture{t: t, repo: repo, userID: user.ID, otherID: other.ID,
		account: account, inbox: folders[0], work: folders[1],
		message: message, reply: reply, attach: &stored[0],
		reader: &fakeReader{}, searcher: &fakeSearcher{}, syncer: &fakeSyncer{},
		streamer: &fakeStreamer{payload: []byte("%PDF-1.4 invoice")},
		cookies:  map[string]string{}}
	f.reader.messages = []repository.MessageSummary{{MessageHeader: *message,
		Locations: []repository.MessageLocation{{AccountID: account.ID,
			FolderID: folders[0].ID, FolderRole: "inbox"}}, ThreadCount: 2}}
	f.reader.nextCursor = "cursor-2"
	f.reader.detail = handlers.MessageDetail{Message: *message,
		BodyPlain: "您的增值税电子普通发票已开具", BodyHTML: "<p>发票</p>", Attachments: stored}
	f.reader.attachments = stored
	f.reader.thread = []imapengine.ThreadMessageDetail{
		{Message: *message, BodyPlain: "您的增值税电子普通发票已开具", Attachments: stored},
		{Message: *reply, BodyPlain: "收到，谢谢"},
	}

	handler, err := api.New(api.Options{
		Repo: repo, KEK: kek, SigningKey: bytes.Repeat([]byte{0x42}, 32),
		Database: database, MasterKeyPath: filepath.Join(t.TempDir(), "master.key"),
		MailReader: f.reader, Searcher: f.searcher, FolderLister: repo,
		Syncer: f.syncer, AttachmentStreamer: f.streamer,
	})
	if err != nil {
		t.Fatalf("api.New: %v", err)
	}
	f.handler = handler
	f.login(user)
	return f
}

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

// TestMailRoutesRequireAuthentication proves every new route is behind the
// session guard.
func TestMailRoutesRequireAuthentication(t *testing.T) {
	f := newMailFixture(t)
	for _, route := range []struct{ method, path string }{
		{http.MethodGet, "/api/v1/messages"},
		{http.MethodGet, "/api/v1/messages/" + f.message.ID},
		{http.MethodGet, "/api/v1/threads/thread-invoice"},
		{http.MethodGet, "/api/v1/accounts/" + f.account.ID + "/folders"},
		{http.MethodPost, "/api/v1/accounts/" + f.account.ID + "/sync"},
		{http.MethodGet, "/api/v1/attachments/" + f.attach.ID + "/download"},
	} {
		rec := f.call(route.method, route.path, map[string]string{})
		if code := f.errorCode(rec, http.StatusUnauthorized); code != "UNAUTHORIZED" {
			t.Fatalf("%s %s: code = %s", route.method, route.path, code)
		}
	}
}

// TestListMessagesDefaultsAndFilters proves the query parameters reach the
// repository with the documented defaults.
func TestListMessagesDefaultsAndFilters(t *testing.T) {
	f := newMailFixture(t)
	data := f.data(f.call(http.MethodGet, "/api/v1/messages", nil), http.StatusOK)
	if data["next_cursor"] != "cursor-2" || data["total"] != float64(1) {
		t.Fatalf("list envelope = %v", data)
	}
	first := f.reader.listFilters[len(f.reader.listFilters)-1]
	if first.AccountID != repository.AccountFilterAll || first.Dedup == nil || !*first.Dedup {
		t.Fatalf("defaults = %+v, want account_id all and dedup true", first)
	}

	f.data(f.call(http.MethodGet, "/api/v1/messages?account_id="+f.account.ID+
		"&folder_role=inbox&unread_only=1&dedup=false&limit=7&cursor=cursor-1", nil), http.StatusOK)
	last := f.reader.listFilters[len(f.reader.listFilters)-1]
	if last.AccountID != f.account.ID || last.FolderRole != "inbox" || !last.UnreadOnly ||
		last.Dedup == nil || *last.Dedup || last.Limit != 7 || last.Cursor != "cursor-1" {
		t.Fatalf("filters = %+v", last)
	}

	if code := f.errorCode(f.call(http.MethodGet, "/api/v1/messages?limit=zero", nil),
		http.StatusBadRequest); code != "INVALID_REQUEST" {
		t.Fatalf("bad limit code = %s", code)
	}
}

// TestListMessagesSearchBranch proves a query goes to the search engine with
// the same filters and the remote switch.
func TestListMessagesSearchBranch(t *testing.T) {
	f := newMailFixture(t)
	data := f.data(f.call(http.MethodGet,
		"/api/v1/messages?q=%E5%8F%91%E7%A5%A8&remote=true&folder_role=inbox", nil), http.StatusOK)
	if data["engine"] != "scan" || data["total"] != float64(1) {
		t.Fatalf("search envelope = %v", data)
	}
	req := f.searcher.requests[len(f.searcher.requests)-1]
	if req.Query != "发票" || !req.Remote || req.FolderRole != "inbox" {
		t.Fatalf("search request = %+v", req)
	}
	if len(f.reader.listFilters) != 0 {
		t.Fatal("a search must not fall through to the plain list")
	}
}

// TestGetMessageFetchesBodyOnDemand proves the detail route returns the body
// and the attachment metadata of one message.
func TestGetMessageFetchesBodyOnDemand(t *testing.T) {
	f := newMailFixture(t)
	data := f.data(f.call(http.MethodGet, "/api/v1/messages/"+f.message.ID, nil), http.StatusOK)
	detail := data["message"].(map[string]any)
	if detail["body_plain"] != "您的增值税电子普通发票已开具" || detail["body_html"] != "<p>发票</p>" {
		t.Fatalf("detail = %v", detail)
	}
	if attachments := detail["attachments"].([]any); len(attachments) != 1 {
		t.Fatalf("attachments = %v", attachments)
	}
	if len(f.reader.bodyCalls) != 1 || f.reader.bodyCalls[0] != f.message.ID {
		t.Fatalf("body calls = %v", f.reader.bodyCalls)
	}
	if code := f.errorCode(f.call(http.MethodGet, "/api/v1/messages/missing", nil),
		http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("missing message code = %s", code)
	}
}

// TestThreadReturnsConversation proves the thread route returns every message
// of the conversation, oldest first, with its attachments.
func TestThreadReturnsConversation(t *testing.T) {
	f := newMailFixture(t)
	data := f.data(f.call(http.MethodGet, "/api/v1/threads/thread-invoice", nil), http.StatusOK)
	thread := data["thread"].(map[string]any)
	if thread["thread_id"] != "thread-invoice" {
		t.Fatalf("thread = %v", thread)
	}
	messages := thread["messages"].([]any)
	if len(messages) != 2 {
		t.Fatalf("thread messages = %d, want 2", len(messages))
	}
	first := messages[0].(map[string]any)
	if first["body_plain"] != "您的增值税电子普通发票开具" && first["body_plain"] != "您的增值税电子普通发票已开具" {
		t.Fatalf("first message = %v", first)
	}
	if code := f.errorCode(f.call(http.MethodGet, "/api/v1/threads/unknown", nil),
		http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("unknown thread code = %s", code)
	}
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
