package handlers_test

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api"
	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
	"github.com/unifold-project/unifold/backend/internal/search"
)

// mailFixture is one migrated database with two tenants, two mailboxes of the
// first tenant and the production router wired to fake mail services.
type mailFixture struct {
	t          *testing.T
	handler    http.Handler
	server     *httptest.Server
	hub        *events.Hub
	auth       *middleware.Authenticator
	signingKey []byte
	repo       *repository.Repository
	userID     string
	otherID    string
	account    *repository.Account
	inbox      repository.Folder
	work       repository.Folder
	message    *repository.MessageHeader
	reply      *repository.MessageHeader
	attach     *repository.AttachmentRecord
	reader     *fakeReader
	searcher   *fakeSearcher
	syncer     *fakeSyncer
	streamer   *fakeStreamer
	cookies    map[string]string
}

// fakeReader serves the read interface from memory and records the calls.
type fakeReader struct {
	messages    []repository.MessageSummary
	nextCursor  string
	total       int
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

func (f *fakeReader) CountMessages(_ context.Context, _ string, _ repository.MessageFilter) (int, error) {
	if f.total > 0 {
		return f.total, nil
	}
	return len(f.messages), nil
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
	requests   []search.SearchRequest
	hits       []repository.MessageSummary
	exactTotal int
}

func (f *fakeSearcher) SearchMessages(_ context.Context, _ string, req search.SearchRequest) (*search.SearchResult, error) {
	f.requests = append(f.requests, req)
	hits := f.hits
	if hits == nil {
		hits = []repository.MessageSummary{{MessageHeader: repository.MessageHeader{
			ID: "hit-1", Subject: "增值税电子普通发票通知"}}}
	}
	if f.exactTotal > 0 {
		return &search.SearchResult{Messages: hits, Engine: "fts", Total: f.exactTotal, TotalExact: true, HasMore: f.exactTotal > len(hits)}, nil
	}
	return &search.SearchResult{Messages: hits, Engine: "scan", Total: len(hits)}, nil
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

	f.hub = events.NewHub()
	t.Cleanup(f.hub.Close)
	f.signingKey = bytes.Repeat([]byte{0x42}, 32)
	issuer, err := middleware.NewTokenIssuer(f.signingKey)
	if err != nil {
		t.Fatalf("NewTokenIssuer: %v", err)
	}
	f.auth = middleware.NewAuthenticator(repo, issuer)
	handler, err := api.New(api.Options{
		Repo: repo, KEK: kek, SigningKey: f.signingKey,
		Database: database, MasterKeyPath: filepath.Join(t.TempDir(), "master.key"),
		MailReader: f.reader, Searcher: f.searcher, FolderLister: repo,
		Syncer: f.syncer, AttachmentStreamer: f.streamer, Events: f.hub,
	})
	if err != nil {
		t.Fatalf("api.New: %v", err)
	}
	f.handler = handler
	f.login(user)
	return f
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
		"/api/v1/messages?q=%E5%8F%91%E7%A5%A8&remote=true&folder_role=inbox&category=billing", nil), http.StatusOK)
	if data["engine"] != "scan" || data["total"] != float64(1) || data["total_exact"] != false || data["has_more"] != false {
		t.Fatalf("search envelope = %v", data)
	}
	req := f.searcher.requests[len(f.searcher.requests)-1]
	if req.Query != "发票" || !req.Remote || req.FolderRole != "inbox" || req.Category != "billing" {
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
	if first["body_plain"] != "您的增值税电子普通发票已开具" {
		t.Fatalf("first message = %v", first)
	}
	if code := f.errorCode(f.call(http.MethodGet, "/api/v1/threads/unknown", nil),
		http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("unknown thread code = %s", code)
	}
}
