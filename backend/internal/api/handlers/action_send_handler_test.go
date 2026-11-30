package handlers_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
	"github.com/unifold-project/unifold/backend/internal/smtpengine"
)

// fakeSender records every send and answers with a canned result, so the
// handler tests never touch a real SMTP server.
type fakeSender struct {
	requests []smtpengine.SendRequest
	users    []string
	result   *smtpengine.SendResult
	err      error
}

func (f *fakeSender) SendEmail(_ context.Context, userID string, req smtpengine.SendRequest) (*smtpengine.SendResult, error) {
	f.users = append(f.users, userID)
	f.requests = append(f.requests, req)
	if f.err != nil {
		return nil, f.err
	}
	if f.result != nil {
		return f.result, nil
	}
	return &smtpengine.SendResult{MessageID: "<sent@unifold.local>", Raw: []byte("Subject: hi\r\n\r\nhi\r\n")}, nil
}

// fakeSentCopy records the sent copies the handler hands over.
type fakeSentCopy struct {
	accounts []string
	raws     [][]byte
	err      error
}

func (f *fakeSentCopy) HandleSentCopy(_ context.Context, _ string, account *repository.Account, raw []byte) error {
	f.accounts = append(f.accounts, account.ID)
	f.raws = append(f.raws, raw)
	return f.err
}

// actionSendFixture is the production router of the mail fixture with the send
// engine and the sent-copy handler replaced by recorders.
type actionSendFixture struct {
	*mailFixture
	sender   *fakeSender
	sentCopy *fakeSentCopy
}

// newActionSendFixture rebuilds the router over the mail fixture's database so
// the batch action and send routes run against the real repository.
func newActionSendFixture(t *testing.T) *actionSendFixture {
	t.Helper()
	mail := newMailFixture(t)
	f := &actionSendFixture{mailFixture: mail, sender: &fakeSender{}, sentCopy: &fakeSentCopy{}}
	handler, err := api.New(api.Options{
		Repo: mail.repo, KEK: bytes32(), SigningKey: mail.signingKey,
		Database: mailDatabase(t), MasterKeyPath: filepath.Join(t.TempDir(), "master.key"),
		MailReader: mail.reader, Searcher: mail.searcher, FolderLister: mail.repo,
		Syncer: mail.syncer, AttachmentStreamer: mail.streamer, Events: mail.hub,
		Sender: f.sender, SentCopy: f.sentCopy,
	})
	if err != nil {
		t.Fatalf("api.New: %v", err)
	}
	mail.handler = handler
	mail.server = httptest.NewServer(handler)
	t.Cleanup(mail.server.Close)
	return f
}

// bytes32 is the KEK the fixture's accounts were sealed with.
func bytes32() []byte {
	kek := make([]byte, crypto.KeySize)
	for i := range kek {
		kek[i] = 0x11
	}
	return kek
}

// mailDatabase opens a migrated database for the rebuilt router's health probe.
func mailDatabase(t *testing.T) *db.DB {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "probe.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	return database
}

// post sends one JSON body through the fixture's authenticated session.
func (f *actionSendFixture) post(path string, body map[string]any, want int) map[string]any {
	f.t.Helper()
	return f.data(f.postRaw(path, body, f.cookies), want)
}

// postRaw sends one JSON body with an explicit cookie set, so the guard test
// can call the route without a session.
func (f *actionSendFixture) postRaw(path string, body map[string]any, cookies map[string]string) *httptest.ResponseRecorder {
	f.t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		f.t.Fatalf("marshal request: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(raw))
	for name, value := range cookies {
		req.AddCookie(&http.Cookie{Name: name, Value: value})
	}
	req.Header.Set("X-CSRF-Token", cookies[middleware.CSRFCookieName])
	rec := httptest.NewRecorder()
	f.handler.ServeHTTP(rec, req)
	return rec
}

// TestBatchActionQueuesAndPublishes proves a batch action updates the local
// state, queues the remote write and reaches the other devices over SSE.
func TestBatchActionQueuesAndPublishes(t *testing.T) {
	f := newActionSendFixture(t)
	stream := f.openEvents()
	waitSubscribers(t, f.hub, f.userID, 1)

	data := f.post("/api/v1/messages/batch-action", map[string]any{
		"message_ids": []string{f.message.ID},
		"action":      "mark_read",
	}, http.StatusOK)
	if data["applied"] != true || data["count"] != float64(1) || data["action"] != "mark_read" {
		t.Fatalf("batch action envelope = %v", data)
	}

	frame := stream.next()
	if frame.Name != events.TypeMessageUpdated {
		t.Fatalf("event = %q, want %q", frame.Name, events.TypeMessageUpdated)
	}
	payload, _ := frame.Data["data"].(map[string]any)
	if payload["action"] != "mark_read" {
		t.Fatalf("event payload = %v", frame.Data)
	}

	msg, err := f.repo.GetMessage(context.Background(), f.userID, f.message.ID)
	if err != nil {
		t.Fatalf("GetMessage: %v", err)
	}
	if !msg.IsRead {
		t.Fatalf("message is_read = false, want the optimistic update")
	}
	actions, err := f.repo.ClaimPendingActions(context.Background(), f.userID, f.account.ID, 10)
	if err != nil {
		t.Fatalf("ClaimPendingActions: %v", err)
	}
	if len(actions) != 1 || actions[0].ActionType != repository.ActionMarkRead {
		t.Fatalf("queued actions = %+v, want one MARK_READ", actions)
	}
}

// TestBatchActionRejectsBadRequests proves the action and target folder are
// validated before anything is written.
func TestBatchActionRejectsBadRequests(t *testing.T) {
	f := newActionSendFixture(t)
	cases := []struct {
		name string
		body map[string]any
	}{
		{"unknown action", map[string]any{"message_ids": []string{f.message.ID}, "action": "explode"}},
		{"move without target", map[string]any{"message_ids": []string{f.message.ID}, "action": "move"}},
		{"no message ids", map[string]any{"message_ids": []string{"  "}, "action": "star"}},
	}
	for _, tc := range cases {
		if code := f.errorCode(f.postRaw("/api/v1/messages/batch-action", tc.body, f.cookies),
			http.StatusBadRequest); code != "INVALID_REQUEST" {
			t.Fatalf("%s: code = %s, want INVALID_REQUEST", tc.name, code)
		}
	}
}

// TestBatchActionIsolatesTenants proves another tenant's message id is a 404
// and never leaks through the batch endpoint (AGENTS.md 铁律 3).
func TestBatchActionIsolatesTenants(t *testing.T) {
	f := newActionSendFixture(t)
	other := insertMailMessage(t, f.repo, f.otherID, f.otherAccountID(t), f.otherFolderID(t),
		"bob-inbox@example.com", "别人的邮件")
	rec := f.postRaw("/api/v1/messages/batch-action",
		map[string]any{"message_ids": []string{other.ID}, "action": "mark_read"}, f.cookies)
	if code := f.errorCode(rec, http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("code = %s, want NOT_FOUND", code)
	}
}

// otherAccountID returns the id of the second tenant's mailbox.
func (f *actionSendFixture) otherAccountID(t *testing.T) string {
	t.Helper()
	accounts, err := f.repo.ListAccounts(context.Background(), f.otherID)
	if err != nil || len(accounts) != 1 {
		t.Fatalf("ListAccounts(bob) = %d rows, err %v", len(accounts), err)
	}
	return accounts[0].ID
}

// otherFolderID returns the inbox of the second tenant's mailbox, creating it
// when the shared fixture left that mailbox without folders.
func (f *actionSendFixture) otherFolderID(t *testing.T) string {
	t.Helper()
	accountID := f.otherAccountID(t)
	folders, err := f.repo.ListFoldersByAccount(context.Background(), f.otherID, accountID)
	if err != nil {
		t.Fatalf("ListFoldersByAccount(bob): %v", err)
	}
	if len(folders) == 0 {
		folders, err = f.repo.UpsertFolders(context.Background(), f.otherID, accountID,
			[]repository.NewFolder{{RemoteName: "INBOX", Role: "inbox", SyncEnabled: true}})
		if err != nil || len(folders) == 0 {
			t.Fatalf("UpsertFolders(bob) = %d rows, err %v", len(folders), err)
		}
	}
	return folders[0].ID
}

// TestSendStoresCopyAndDeletesDraft proves a successful send stores the sent
// copy and removes the draft it was composed from.
func TestSendStoresCopyAndDeletesDraft(t *testing.T) {
	f := newActionSendFixture(t)
	draft, err := f.repo.CreateOrUpdateDraft(context.Background(), f.userID, repository.Draft{
		AccountID: f.account.ID, To: []string{"zhangsan@163.com"},
		Subject: "年度报销单", BodyText: "请查收附件",
	})
	if err != nil {
		t.Fatalf("CreateOrUpdateDraft: %v", err)
	}

	data := f.post("/api/v1/messages/send", map[string]any{
		"account_id": f.account.ID, "draft_id": draft.ID,
		"to": []string{"zhangsan@163.com"}, "subject": "年度报销单", "body_text": "请查收附件",
	}, http.StatusOK)
	if data["sent"] != true || data["message_id"] != "<sent@unifold.local>" {
		t.Fatalf("send envelope = %v", data)
	}
	if len(f.sender.requests) != 1 || f.sender.users[0] != f.userID {
		t.Fatalf("sender calls = %+v / %+v", f.sender.users, f.sender.requests)
	}
	if len(f.sentCopy.accounts) != 1 || f.sentCopy.accounts[0] != f.account.ID {
		t.Fatalf("sent copy accounts = %+v, want the sending mailbox", f.sentCopy.accounts)
	}
	if _, err := f.repo.GetDraft(context.Background(), f.userID, draft.ID); err == nil {
		t.Fatalf("draft %s still exists after the send", draft.ID)
	}
}

// TestSendRejectsReceiveOnlyAccount proves a receive-only mailbox is refused
// with the documented error code and nothing is sent.
func TestSendRejectsReceiveOnlyAccount(t *testing.T) {
	f := newActionSendFixture(t)
	f.sender.err = smtpengine.ErrAccountReceiveOnly
	rec := f.postRaw("/api/v1/messages/send", map[string]any{
		"account_id": f.account.ID, "to": []string{"zhangsan@163.com"},
		"subject": "只收不发", "body_text": "不该发出去",
	}, f.cookies)
	if code := f.errorCode(rec, http.StatusBadRequest); code != "ERR_ACCOUNT_RECEIVE_ONLY" {
		t.Fatalf("code = %s, want ERR_ACCOUNT_RECEIVE_ONLY", code)
	}
	if len(f.sentCopy.accounts) != 0 {
		t.Fatalf("sent copy stored for a refused send: %+v", f.sentCopy.accounts)
	}
}

// TestSendRoutesRequireAuthentication proves both new routes sit behind the
// session guard.
func TestSendRoutesRequireAuthentication(t *testing.T) {
	f := newActionSendFixture(t)
	for _, path := range []string{"/api/v1/messages/batch-action", "/api/v1/messages/send"} {
		rec := f.postRaw(path, map[string]any{}, map[string]string{})
		if code := f.errorCode(rec, http.StatusUnauthorized); code != "UNAUTHORIZED" {
			t.Fatalf("%s: code = %s, want UNAUTHORIZED", path, code)
		}
	}
}
