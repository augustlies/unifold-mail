package handlers_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// draftFixture is one migrated database with two tenants, each with a mailbox,
// and the production router wired to the real draft repository.
type draftFixture struct {
	t        *testing.T
	handler  http.Handler
	repo     *repository.Repository
	userID   string
	otherID  string
	account  *repository.Account
	otherAcc *repository.Account
	other    *repository.User
	message  *repository.MessageHeader
	cookies  map[string]string
}

// newDraftFixture builds the two-tenant fixture. The router is built with the
// repository as the draft store, so the HTTP tests exercise the real SQL.
func newDraftFixture(t *testing.T) *draftFixture {
	t.Helper()
	f := &draftFixture{t: t, cookies: map[string]string{}}
	// Reuse the mail fixture's database, users and accounts: it already builds
	// two tenants with sealed credentials and a migrated schema.
	mail := newMailFixture(t)
	f.handler = mail.handler
	f.repo = mail.repo
	f.userID = mail.userID
	f.otherID = mail.otherID
	f.account = mail.account
	f.message = mail.message
	f.cookies = mail.cookies
	// The other tenant's mailbox, for the cross-user tests.
	accounts, err := mail.repo.ListAccounts(context.Background(), mail.otherID)
	if err != nil || len(accounts) != 1 {
		t.Fatalf("ListAccounts(bob) = %d rows, err %v", len(accounts), err)
	}
	f.otherAcc = &accounts[0]
	return f
}

// call sends one request with the fixture's cookies and CSRF header.
func (f *draftFixture) call(method, path string, body []byte) *httptest.ResponseRecorder {
	f.t.Helper()
	return f.callAs(method, path, body, f.cookies)
}

// callAs sends one request with an explicit cookie set.
func (f *draftFixture) callAs(method, path string, body []byte, cookies map[string]string) *httptest.ResponseRecorder {
	f.t.Helper()
	req := httptest.NewRequest(method, path, bytes.NewReader(body))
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

// login creates a web session for the user and keeps its cookies.
func (f *draftFixture) login(user *repository.User, cookies map[string]string) {
	f.t.Helper()
	raw := "session-token-for-" + user.Username
	sum := sha256.Sum256([]byte(raw))
	if _, err := f.repo.CreateSession(context.Background(), user.ID, repository.NewSession{
		TokenHash: hex.EncodeToString(sum[:]), ClientType: repository.ClientWeb,
		ExpiresAt: time.Now().Add(time.Hour).UnixMilli(),
	}); err != nil {
		f.t.Fatalf("CreateSession: %v", err)
	}
	cookies[middleware.SessionCookieName] = raw
	cookies[middleware.CSRFCookieName] = "csrf-token"
}

// data decodes the success envelope and asserts the status code.
func (f *draftFixture) data(rec *httptest.ResponseRecorder, want int) map[string]any {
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
func (f *draftFixture) errorCode(rec *httptest.ResponseRecorder, want int) string {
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

// saveDraft posts one draft and returns the stored row.
func (f *draftFixture) saveDraft(body map[string]any, want int) map[string]any {
	f.t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		f.t.Fatalf("marshal request: %v", err)
	}
	data := f.data(f.call(http.MethodPost, "/api/v1/drafts", raw), want)
	draft, ok := data["draft"].(map[string]any)
	if !ok {
		f.t.Fatalf("draft payload = %v", data)
	}
	return draft
}

// TestDraftCreateAndList proves a new draft is stored and listed.
func TestDraftCreateAndList(t *testing.T) {
	f := newDraftFixture(t)
	created := f.saveDraft(map[string]any{
		"account_id": f.account.ID,
		"to":         []string{"zhangsan@163.com"},
		"subject":    "年度报销单",
		"body_text":  "请查收附件",
		"body_html":  "<p>请查收附件</p>",
	}, http.StatusCreated)

	if created["id"] == nil || created["id"] == "" {
		t.Fatalf("created draft has no id: %v", created)
	}
	if created["subject"] != "年度报销单" || created["body_text"] != "请查收附件" {
		t.Fatalf("created draft = %v", created)
	}
	if created["account_id"] != f.account.ID {
		t.Fatalf("created draft account = %v", created["account_id"])
	}

	data := f.data(f.call(http.MethodGet, "/api/v1/drafts", nil), http.StatusOK)
	if data["total"] != float64(1) {
		t.Fatalf("list total = %v, want 1", data["total"])
	}
	listed := data["drafts"].([]any)
	if len(listed) != 1 || listed[0].(map[string]any)["id"] != created["id"] {
		t.Fatalf("listed drafts = %v", listed)
	}
}

// TestDraftAutosaveIsIdempotent proves repeated saves with the same id update
// the same row instead of creating duplicates.
func TestDraftAutosaveIsIdempotent(t *testing.T) {
	f := newDraftFixture(t)
	created := f.saveDraft(map[string]any{
		"account_id": f.account.ID,
		"to":         []string{"zhangsan@163.com"},
		"subject":    "草稿",
		"body_text":  "第一版",
	}, http.StatusCreated)

	updated := f.saveDraft(map[string]any{
		"id":                     created["id"],
		"account_id":             f.account.ID,
		"to":                     []string{"lisi@163.com"},
		"subject":                "草稿（已修改）",
		"body_text":              "第二版",
		"body_html":              "<p>第二版</p>",
		"in_reply_to_message_id": f.message.ID,
	}, http.StatusOK)

	if updated["id"] != created["id"] {
		t.Fatalf("autosave created a new draft: %v vs %v", updated["id"], created["id"])
	}
	if updated["subject"] != "草稿（已修改）" || updated["body_text"] != "第二版" {
		t.Fatalf("updated draft = %v", updated)
	}
	if updated["in_reply_to_message_id"] != f.message.ID {
		t.Fatalf("reply link = %v", updated["in_reply_to_message_id"])
	}
	if updated["created_at"] != created["created_at"] {
		t.Fatalf("created_at moved: %v vs %v", updated["created_at"], created["created_at"])
	}

	data := f.data(f.call(http.MethodGet, "/api/v1/drafts", nil), http.StatusOK)
	if data["total"] != float64(1) {
		t.Fatalf("autosave left %v drafts, want 1", data["total"])
	}
}

// TestDraftDelete proves a draft can be removed and then is gone.
func TestDraftDelete(t *testing.T) {
	f := newDraftFixture(t)
	created := f.saveDraft(map[string]any{
		"account_id": f.account.ID,
		"subject":    "待删除",
	}, http.StatusCreated)

	data := f.data(f.call(http.MethodDelete, "/api/v1/drafts/"+created["id"].(string), nil),
		http.StatusOK)
	if data["deleted"] != true {
		t.Fatalf("delete payload = %v", data)
	}
	list := f.data(f.call(http.MethodGet, "/api/v1/drafts", nil), http.StatusOK)
	if list["total"] != float64(0) {
		t.Fatalf("list after delete = %v", list)
	}
	if code := f.errorCode(f.call(http.MethodDelete, "/api/v1/drafts/"+created["id"].(string), nil),
		http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("second delete code = %s", code)
	}
}

// TestDraftRejectsForeignMailbox proves a draft cannot be saved onto a mailbox
// or a message of another user.
func TestDraftRejectsForeignMailbox(t *testing.T) {
	f := newDraftFixture(t)
	if code := f.errorCode(f.call(http.MethodPost, "/api/v1/drafts",
		[]byte(`{"account_id":"no-such-account","subject":"x"}`)), http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("foreign mailbox code = %s", code)
	}
	if code := f.errorCode(f.call(http.MethodPost, "/api/v1/drafts",
		[]byte(`{"account_id":"`+f.account.ID+`","in_reply_to_message_id":"no-such-message"}`)),
		http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("foreign message code = %s", code)
	}
	if code := f.errorCode(f.call(http.MethodPost, "/api/v1/drafts",
		[]byte(`{"subject":"x"}`)), http.StatusBadRequest); code != "INVALID_REQUEST" {
		t.Fatalf("missing mailbox code = %s", code)
	}
	if code := f.errorCode(f.call(http.MethodPost, "/api/v1/drafts",
		[]byte(`{not json`)), http.StatusBadRequest); code != "INVALID_REQUEST" {
		t.Fatalf("broken body code = %s", code)
	}
	oversized := `{"account_id":"` + f.account.ID + `","body_text":"` + strings.Repeat("a", (1<<20)+64) + `"}`
	if code := f.errorCode(f.call(http.MethodPost, "/api/v1/drafts",
		[]byte(oversized)), http.StatusBadRequest); code != "INVALID_REQUEST" {
		t.Fatalf("oversized body code = %s", code)
	}
}

// TestDraftIsolatesUsers proves user B can neither read, update nor delete
// user A's draft.
func TestDraftIsolatesUsers(t *testing.T) {
	f := newDraftFixture(t)
	created := f.saveDraft(map[string]any{
		"account_id": f.account.ID,
		"to":         []string{"zhangsan@163.com"},
		"subject":    "alice 的草稿",
		"body_text":  "保密内容",
	}, http.StatusCreated)
	id := created["id"].(string)

	// The repository view: missing and foreign drafts both return ErrNotFound.
	if _, err := f.repo.GetDraft(context.Background(), f.userID, "no-such-draft"); !errors.Is(err, repository.ErrNotFound) {
		t.Fatalf("GetDraft(no-such-draft) err = %v, want ErrNotFound", err)
	}
	if _, err := f.repo.GetDraft(context.Background(), f.otherID, id); !errors.Is(err, repository.ErrNotFound) {
		t.Fatalf("bob GetDraft(alice) err = %v, want ErrNotFound", err)
	}
	if drafts, err := f.repo.ListDrafts(context.Background(), f.otherID); err != nil || len(drafts) != 0 {
		t.Fatalf("bob's drafts = %d, err %v", len(drafts), err)
	}
	if err := f.repo.DeleteDraft(context.Background(), f.otherID, id); !errors.Is(err, repository.ErrNotFound) {
		t.Fatalf("bob DeleteDraft(alice) err = %v, want ErrNotFound", err)
	}
	// Bob cannot update alice's draft either, even when supplying his own mailbox:
	// the UPDATE WHERE user_id = ? AND id = ? matches no row of his.
	if _, err := f.repo.CreateOrUpdateDraft(context.Background(), f.otherID, repository.Draft{
		ID: id, AccountID: f.otherAcc.ID, Subject: "篡改",
	}); !errors.Is(err, repository.ErrNotFound) {
		t.Fatalf("bob CreateOrUpdateDraft(alice) err = %v, want ErrNotFound", err)
	}

	// Alice's draft is untouched.
	stored, err := f.repo.GetDraft(context.Background(), f.userID, id)
	if err != nil {
		t.Fatalf("GetDraft: %v", err)
	}
	if stored.Subject != "alice 的草稿" || stored.BodyText != "保密内容" || stored.AccountID != f.account.ID {
		t.Fatalf("alice's draft changed: %+v", stored)
	}
	// And bob's own list over HTTP stays empty, and HTTP update/delete return 404.
	bob, err := f.repo.GetUserByID(context.Background(), f.otherID)
	if err != nil {
		t.Fatalf("GetUserByID: %v", err)
	}
	bobCookies := map[string]string{}
	f.login(bob, bobCookies)
	list := f.data(f.callAs(http.MethodGet, "/api/v1/drafts", nil, bobCookies), http.StatusOK)
	if list["total"] != float64(0) {
		t.Fatalf("bob's HTTP list = %v", list)
	}
	if code := f.errorCode(f.callAs(http.MethodPost, "/api/v1/drafts",
		[]byte(`{"id":"`+id+`","account_id":"`+f.otherAcc.ID+`","subject":"篡改"}`), bobCookies),
		http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("bob's update code = %s", code)
	}
	if code := f.errorCode(f.callAs(http.MethodDelete, "/api/v1/drafts/"+id, nil, bobCookies),
		http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("bob's delete code = %s", code)
	}
}
