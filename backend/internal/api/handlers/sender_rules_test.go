package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

type senderRuleFixture struct {
	repo      *repository.Repository
	auth      *middleware.Authenticator
	userID    string
	accountID string
	cookies   []*http.Cookie
}

func newSenderRuleFixture(t *testing.T) *senderRuleFixture {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "sr.db"))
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
	acc, err := repo.CreateAccount(ctx, user.ID, repository.NewAccount{
		EmailAddress: "alice@example.com",
		IMAPHost:     "imap.example.com", IMAPPort: 993, IMAPSecurity: "tls",
		SMTPHost: "smtp.example.com", SMTPPort: 465, SMTPSecurity: "tls",
		EncryptedCredential: "enc", EncryptedDEK: "dek",
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	issuer, err := middleware.NewTokenIssuer(bytes.Repeat([]byte{0x22}, 32))
	if err != nil {
		t.Fatalf("NewTokenIssuer: %v", err)
	}
	auth := middleware.NewAuthenticator(repo, issuer)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", nil)
	_, err = auth.StartSession(ctx, rec, req, user, "")
	if err != nil {
		t.Fatalf("StartSession: %v", err)
	}
	return &senderRuleFixture{
		repo:      repo,
		auth:      auth,
		userID:    user.ID,
		accountID: acc.ID,
		cookies:   rec.Result().Cookies(),
	}
}

func (f *senderRuleFixture) doAuthReq(t *testing.T, h http.Handler, method, path, body string, withCSRF bool) *httptest.ResponseRecorder {
	t.Helper()
	var req *http.Request
	if body != "" {
		req = httptest.NewRequest(method, path, bytes.NewBufferString(body))
		req.Header.Set("Content-Type", "application/json")
	} else {
		req = httptest.NewRequest(method, path, nil)
	}
	for _, c := range f.cookies {
		if !withCSRF && strings.Contains(c.Name, "csrf") {
			continue
		}
		req.AddCookie(c)
		if withCSRF && strings.Contains(c.Name, "csrf") {
			req.Header.Set("X-CSRF-Token", c.Value)
		}
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestSenderRulesEndpoints(t *testing.T) {
	f := newSenderRuleFixture(t)
	h := NewActionHandler(f.repo, f.auth, nil, nil)
	mux := http.NewServeMux()
	h.RegisterProtected(mux)

	ctx := context.Background()
	if _, err := f.repo.UpsertFolders(ctx, f.userID, f.accountID, []repository.NewFolder{
		{RemoteName: "INBOX", DisplayName: "INBOX", Role: "inbox", SyncEnabled: true},
		{RemoteName: "Junk", DisplayName: "Junk", Role: "junk", SyncEnabled: true},
		{RemoteName: "Sent", DisplayName: "Sent", Role: "sent", SyncEnabled: true},
	}); err != nil {
		t.Fatalf("UpsertFolders: %v", err)
	}
	folders, _ := f.repo.ListFoldersByAccount(ctx, f.userID, f.accountID)
	var inboxID, junkID, sentID string
	for _, fl := range folders {
		switch fl.Role {
		case "inbox":
			inboxID = fl.ID
		case "junk":
			junkID = fl.ID
		case "sent":
			sentID = fl.ID
		}
	}

	mInbox, err := f.repo.InsertMessage(ctx, f.userID, repository.MessageHeader{
		AccountID: f.accountID, FolderID: inboxID, RemoteUID: 101, ThreadID: "thr-1",
		Subject: "Secret Subject", FromAddress: "Spammer@Example.COM",
		ReceivedAt: 1000,
	})
	if err != nil {
		t.Fatalf("InsertMessage inbox: %v", err)
	}
	mJunk, err := f.repo.InsertMessage(ctx, f.userID, repository.MessageHeader{
		AccountID: f.accountID, FolderID: junkID, RemoteUID: 102, ThreadID: "thr-2",
		Subject: "VIP Subject", FromAddress: "vip@example.com",
		ReceivedAt: 1001,
	})
	if err != nil {
		t.Fatalf("InsertMessage junk: %v", err)
	}
	mSent, err := f.repo.InsertMessage(ctx, f.userID, repository.MessageHeader{
		AccountID: f.accountID, FolderID: sentID, RemoteUID: 103, ThreadID: "thr-3",
		Subject: "Sent Subject", FromAddress: "me@example.com",
		ReceivedAt: 1002,
	})
	if err != nil {
		t.Fatalf("InsertMessage sent: %v", err)
	}

	// 1. Inbox -> junk with remember=true
	rec := f.doAuthReq(t, mux, http.MethodPost, "/api/v1/messages/"+mInbox.ID+"/recategorize",
		`{"target":"junk","remember":true}`, true)
	if rec.Code != http.StatusOK {
		t.Fatalf("inbox->junk status=%d body=%s", rec.Code, rec.Body.String())
	}
	var env struct {
		Data RecategorizeResult `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("decode result: %v", err)
	}
	res := env.Data
	if !res.Moved || res.Target != "junk" || res.Rule == nil || res.Rule.FromAddress != "spammer@example.com" {
		t.Fatalf("unexpected result: %+v", res)
	}
	updatedInboxMsg, _ := f.repo.GetMessage(ctx, f.userID, mInbox.ID)
	if updatedInboxMsg.FolderID != junkID {
		t.Fatalf("message folder_id=%s, want junkID=%s", updatedInboxMsg.FolderID, junkID)
	}
	actions, _ := f.repo.ListSyncActions(ctx, f.userID, f.accountID, 10)
	if len(actions) == 0 || actions[0].ActionType != "MOVE" {
		t.Fatalf("expected MOVE sync_action, got %+v", actions)
	}

	// 2. Junk -> important moves back to inbox & sets ai_category
	rec = f.doAuthReq(t, mux, http.MethodPost, "/api/v1/messages/"+mJunk.ID+"/recategorize",
		`{"target":"important","remember":false}`, true)
	if rec.Code != http.StatusOK {
		t.Fatalf("junk->important status=%d body=%s", rec.Code, rec.Body.String())
	}
	updatedJunkMsg, _ := f.repo.GetMessage(ctx, f.userID, mJunk.ID)
	if updatedJunkMsg.FolderID != inboxID {
		t.Fatalf("unexpected junk->important msg: folder=%s", updatedJunkMsg.FolderID)
	}
	impList, err := f.repo.ListMessages(ctx, f.userID, repository.MessageFilter{Category: "important"})
	if err != nil || len(impList.Messages) != 1 || impList.Messages[0].ID != mJunk.ID {
		t.Fatalf("expected mJunk in important category, got err=%v messages=%+v", err, impList.Messages)
	}

	// 3. No junk folder -> 409 NO_JUNK_FOLDER, rule not written
	acc2, err := f.repo.CreateAccount(ctx, f.userID, repository.NewAccount{
		EmailAddress: "nojunk@example.com",
		IMAPHost:     "imap.example.com", IMAPPort: 993, IMAPSecurity: "tls",
		SMTPHost: "smtp.example.com", SMTPPort: 465, SMTPSecurity: "tls",
		EncryptedCredential: "enc", EncryptedDEK: "dek",
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	_, _ = f.repo.UpsertFolders(ctx, f.userID, acc2.ID, []repository.NewFolder{
		{RemoteName: "INBOX", DisplayName: "INBOX", Role: "inbox", SyncEnabled: true},
	})
	acc2Folders, _ := f.repo.ListFoldersByAccount(ctx, f.userID, acc2.ID)
	mNoJunk, _ := f.repo.InsertMessage(ctx, f.userID, repository.MessageHeader{
		AccountID: acc2.ID, FolderID: acc2Folders[0].ID, RemoteUID: 1, ThreadID: "thr-4",
		Subject: "Hi", FromAddress: "nojunk-sender@example.com", ReceivedAt: 1003,
	})
	rec = f.doAuthReq(t, mux, http.MethodPost, "/api/v1/messages/"+mNoJunk.ID+"/recategorize",
		`{"target":"junk","remember":true}`, true)
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "NO_JUNK_FOLDER") {
		t.Fatalf("no junk folder: status=%d body=%s", rec.Code, rec.Body.String())
	}
	if rule, _ := f.repo.MatchSenderRule(ctx, f.userID, "nojunk-sender@example.com"); rule != nil {
		t.Fatalf("rule should not be created on 409")
	}

	// 4. Other user's message -> 404
	bob, err := f.repo.CreateUser(ctx, "bob", "argon2-hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser bob: %v", err)
	}
	bobAcc, err := f.repo.CreateAccount(ctx, bob.ID, repository.NewAccount{
		EmailAddress: "bob@example.com",
		IMAPHost:     "imap.example.com", IMAPPort: 993, IMAPSecurity: "tls",
		SMTPHost: "smtp.example.com", SMTPPort: 465, SMTPSecurity: "tls",
		EncryptedCredential: "enc", EncryptedDEK: "dek",
	})
	if err != nil {
		t.Fatalf("CreateAccount bob: %v", err)
	}
	_, _ = f.repo.UpsertFolders(ctx, bob.ID, bobAcc.ID, []repository.NewFolder{
		{RemoteName: "INBOX", DisplayName: "INBOX", Role: "inbox", SyncEnabled: true},
	})
	bobFolders, _ := f.repo.ListFoldersByAccount(ctx, bob.ID, bobAcc.ID)
	mBob, err := f.repo.InsertMessage(ctx, bob.ID, repository.MessageHeader{
		AccountID: bobAcc.ID, FolderID: bobFolders[0].ID, RemoteUID: 1, ThreadID: "thr-bob",
		Subject: "Bob Subject", FromAddress: "bob-sender@example.com", ReceivedAt: 1004,
	})
	if err != nil {
		t.Fatalf("InsertMessage bob: %v", err)
	}
	rec = f.doAuthReq(t, mux, http.MethodPost, "/api/v1/messages/"+mBob.ID+"/recategorize",
		`{"target":"promo","remember":false}`, true)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("other user's message: status=%d, want 404", rec.Code)
	}

	// 5. Sent folder -> 400
	rec = f.doAuthReq(t, mux, http.MethodPost, "/api/v1/messages/"+mSent.ID+"/recategorize",
		`{"target":"promo","remember":false}`, true)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("sent message: status=%d, want 400", rec.Code)
	}

	// 6. Invalid target -> 400
	rec = f.doAuthReq(t, mux, http.MethodPost, "/api/v1/messages/"+mInbox.ID+"/recategorize",
		`{"target":"bogus","remember":false}`, true)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid target: status=%d, want 400", rec.Code)
	}

	// 7. Missing CSRF -> 403; Agent token -> 401
	rec = f.doAuthReq(t, mux, http.MethodPost, "/api/v1/messages/"+mInbox.ID+"/recategorize",
		`{"target":"promo","remember":false}`, false)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("missing CSRF: status=%d, want 403", rec.Code)
	}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/sender-rules", nil)
	req.Header.Set("Authorization", "Bearer gy_pat_fake")
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("agent token: status=%d, want 401", rec.Code)
	}

	// 8. List & Delete sender rules
	rec = f.doAuthReq(t, mux, http.MethodGet, "/api/v1/sender-rules", "", true)
	if rec.Code != http.StatusOK {
		t.Fatalf("list rules: status=%d body=%s", rec.Code, rec.Body.String())
	}
	var listEnv struct {
		Data struct {
			Rules []repository.SenderRule `json:"rules"`
		} `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &listEnv)
	listBody := listEnv.Data
	if len(listBody.Rules) != 1 {
		t.Fatalf("expected 1 rule, got %d", len(listBody.Rules))
	}
	rec = f.doAuthReq(t, mux, http.MethodDelete, "/api/v1/sender-rules/"+listBody.Rules[0].ID, "", true)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("delete rule: status=%d", rec.Code)
	}

	// 9. Audit detail must not contain sender address or subject
	logs, _ := f.repo.ListAuditLogs(ctx, f.userID, 20, 0)
	for _, l := range logs {
		if strings.Contains(strings.ToLower(l.DetailJSON), "spammer@example.com") || strings.Contains(l.DetailJSON, "Secret Subject") {
			t.Fatalf("audit log leaked address/subject: %s", l.DetailJSON)
		}
	}
}
