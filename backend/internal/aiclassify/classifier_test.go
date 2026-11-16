package aiclassify

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
)

type testEnv struct {
	repo  *repository.Repository
	sqlDB *sql.DB
	kek   []byte
	hub   *events.Hub
	now   time.Time
}

func newTestEnv(t *testing.T) *testEnv {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("db.Migrate: %v", err)
	}
	kek := make([]byte, 32)
	for i := range kek {
		kek[i] = byte(i + 1)
	}
	return &testEnv{
		repo:  repository.New(database.SQLDB()),
		sqlDB: database.SQLDB(),
		kek:   kek,
		hub:   events.NewHub(),
		now:   time.Date(2026, 11, 13, 12, 0, 0, 0, beijingZone),
	}
}

func (e *testEnv) seedUserAndFolder(t *testing.T, username, role string) (string, string, string) {
	t.Helper()
	ctx := context.Background()
	u, err := e.repo.GetUserByUsername(ctx, username)
	if err != nil {
		u, err = e.repo.CreateUser(ctx, username, "hash", "member")
		if err != nil {
			t.Fatalf("CreateUser(%s): %v", username, err)
		}
	}
	accs, _ := e.repo.ListAccounts(ctx, u.ID)
	var accID string
	if len(accs) > 0 {
		accID = accs[0].ID
	} else {
		acc, err := e.repo.CreateAccount(ctx, u.ID, repository.NewAccount{
			DisplayName:         "Test",
			EmailAddress:        username + "@example.com",
			IMAPHost:            "imap.example.com",
			IMAPPort:            993,
			SMTPHost:            "smtp.example.com",
			SMTPPort:            465,
			AuthType:            "password",
			EncryptedCredential: "enc",
			EncryptedDEK:        "dek",
			Color:               "#000000",
		})
		if err != nil {
			t.Fatalf("CreateAccount: %v", err)
		}
		accID = acc.ID
	}
	folders, err := e.repo.UpsertFolders(ctx, u.ID, accID, []repository.NewFolder{
		{RemoteName: role, DisplayName: role, Role: role, SyncEnabled: true},
	})
	if err != nil || len(folders) == 0 {
		t.Fatalf("UpsertFolders: %v", err)
	}
	return u.ID, accID, folders[0].ID
}

func (e *testEnv) addMessage(t *testing.T, userID, accountID, folderID, subject string, uid int64) string {
	t.Helper()
	ctx := context.Background()
	m, err := e.repo.InsertMessage(ctx, userID, repository.MessageHeader{
		AccountID:   accountID,
		FolderID:    folderID,
		RemoteUID:   uid,
		ThreadID:    "thr-" + subject,
		Subject:     subject,
		FromName:    "Sender",
		FromAddress: "sender@example.com",
		Snippet:     "snippet " + subject,
		ReceivedAt:  e.now.Add(-time.Duration(uid) * time.Hour).UnixMilli(),
	})
	if err != nil {
		t.Fatalf("InsertMessage(%s): %v", subject, err)
	}
	return m.ID
}

func (e *testEnv) aiCategory(t *testing.T, msgID string) string {
	t.Helper()
	var cat string
	if err := e.sqlDB.QueryRow(`SELECT ai_category FROM messages WHERE id = ?`, msgID).Scan(&cat); err != nil {
		t.Fatalf("QueryRow(%s): %v", msgID, err)
	}
	return cat
}

func (e *testEnv) sealKey(t *testing.T, plain string) (string, string) {
	t.Helper()
	ek, edek, _, err := crypto.SealCredential(e.kek, 1, []byte(plain))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	return ek, edek
}

func TestClassifierOpenAIAndEvents(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	u1, acc1, inboxID := env.seedUserAndFolder(t, "u1", "inbox")
	_, _, sentID := env.seedUserAndFolder(t, "u1", "sent")
	_, _, trashID := env.seedUserAndFolder(t, "u1", "trash")

	m1ID := env.addMessage(t, u1, acc1, inboxID, "Your invoice #1001", 1)
	m2ID := env.addMessage(t, u1, acc1, inboxID, "Garbled output", 2)
	msID := env.addMessage(t, u1, acc1, sentID, "Sent invoice", 3)
	mtID := env.addMessage(t, u1, acc1, trashID, "Deleted invoice", 4)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer classify-key" {
			http.Error(w, "wrong key", http.StatusUnauthorized)
			return
		}
		var req struct {
			Messages []struct {
				Content string `json:"content"`
			} `json:"messages"`
		}
		_ = json.NewDecoder(r.Body).Decode(&req)
		content := ""
		if len(req.Messages) > 1 {
			content = req.Messages[1].Content
		}
		reply := "not-a-json"
		if strings.Contains(content, "invoice #1001") {
			reply = `{"category":"billing","confidence":0.95}`
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]any{"content": reply}}},
		})
	}))
	defer srv.Close()

	ck, cdek := env.sealKey(t, "classify-key")
	tk, tdek := env.sealKey(t, "translate-key")
	if err := env.repo.UpsertAISettings(ctx, u1, &repository.AISettings{
		Classify:        repository.AIGroupSettings{Provider: "openai", BaseURL: srv.URL, Model: "gpt-4o-mini", EncryptedKey: ck, EncryptedDEK: cdek, Configured: true},
		Translate:       repository.AIGroupSettings{Provider: "openai", BaseURL: srv.URL, Model: "gpt-4o-mini", EncryptedKey: tk, EncryptedDEK: tdek, Configured: true},
		ClassifyEnabled: true,
		DailyLimit:      10,
	}); err != nil {
		t.Fatalf("UpsertAISettings: %v", err)
	}

	subCtx, cancelSub := context.WithCancel(ctx)
	defer cancelSub()
	evCh := env.hub.Subscribe(subCtx, u1)

	clf := &Classifier{Repo: env.repo, KEK: env.kek, Events: env.hub, Now: func() time.Time { return env.now }}
	clf.RunOnce(ctx)

	if got := env.aiCategory(t, m1ID); got != "billing" {
		t.Fatalf("m1 AICategory = %q, want billing", got)
	}
	if got := env.aiCategory(t, m2ID); got != "other" {
		t.Fatalf("m2 AICategory = %q, want other", got)
	}
	if gotS, gotT := env.aiCategory(t, msID), env.aiCategory(t, mtID); gotS != "other" || gotT != "other" {
		t.Fatalf("sent/trash should not be classified: sent=%q trash=%q", gotS, gotT)
	}

	select {
	case frame := <-evCh.Frames:
		s := string(frame)
		if !strings.Contains(s, events.TypeMessageUpdated) {
			t.Fatalf("event frame = %s, want %s", s, events.TypeMessageUpdated)
		}
		if strings.Contains(s, "invoice") || strings.Contains(s, "snippet") {
			t.Fatalf("event data leaked subject/body: %s", s)
		}
	case <-time.After(time.Second):
		t.Fatal("expected message.updated event")
	}
}

func TestClassifierJevIgnoresOldLimitAndErrors(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	u1, acc1, inbox1 := env.seedUserAndFolder(t, "u1", "inbox")
	u2, acc2, inbox2 := env.seedUserAndFolder(t, "u2", "inbox")
	m1ID := env.addMessage(t, u1, acc1, inbox1, "Security code 123456", 1)
	m2ID := env.addMessage(t, u1, acc1, inbox1, "Second mail", 2)
	m3ID := env.addMessage(t, u2, acc2, inbox2, "Disabled user mail", 1)

	failNext := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if failNext {
			http.Error(w, "boom", http.StatusInternalServerError)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"answers": map[string]any{
				"cat": map[string]any{"choice": "验证码", "confidence": 0.99},
			},
		})
	}))
	defer srv.Close()

	ck, cdek := env.sealKey(t, "jev-key")
	_ = env.repo.UpsertAISettings(ctx, u1, &repository.AISettings{
		Classify:        repository.AIGroupSettings{Provider: "jev", BaseURL: srv.URL, EncryptedKey: ck, EncryptedDEK: cdek, Configured: true},
		ClassifyEnabled: true,
		DailyLimit:      1,
	})
	_ = env.repo.UpsertAISettings(ctx, u2, &repository.AISettings{
		Classify:        repository.AIGroupSettings{Provider: "jev", BaseURL: srv.URL, EncryptedKey: ck, EncryptedDEK: cdek, Configured: true},
		ClassifyEnabled: false,
		DailyLimit:      10,
	})
	day := env.now.In(beijingZone).Format("2006-01-02")
	if _, err := env.sqlDB.ExecContext(ctx, `INSERT INTO ai_usage (user_id, day, calls) VALUES (?, ?, 6000)`, u1, day); err != nil {
		t.Fatalf("seed ai_usage: %v", err)
	}

	clf := &Classifier{Repo: env.repo, KEK: env.kek, Now: func() time.Time { return env.now }}
	clf.RunOnce(ctx)

	// The stored daily_limit=1 and 6000 calls used today no longer stop classification.
	if got1, got2 := env.aiCategory(t, m1ID), env.aiCategory(t, m2ID); got1 != "otp" || got2 != "otp" {
		t.Fatalf("m1=%q m2=%q, want both otp", got1, got2)
	}
	if got := env.aiCategory(t, m3ID); got != "" {
		t.Fatalf("u2 disabled should not be classified, got %q", got)
	}
	if used, _ := env.repo.AIUsageToday(ctx, u1, day); used != 6002 {
		t.Fatalf("used today = %d, want 6002", used)
	}

	// Upstream 500 -> a new message stays unclassified.
	m4ID := env.addMessage(t, u1, acc1, inbox1, "Third mail", 3)
	failNext = true
	clf.RunOnce(ctx)
	if got := env.aiCategory(t, m4ID); got != "" {
		t.Fatalf("m4 should remain empty on upstream 500, got %q", got)
	}
}

func TestClassifierRuleOverridesAIMisclassification(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	u1, acc1, inboxID := env.seedUserAndFolder(t, "u1", "inbox")
	mID := env.addMessage(t, u1, acc1, inboxID, "934509 — your weeny code", 1)
	if _, err := env.sqlDB.ExecContext(ctx, `UPDATE messages SET snippet = ? WHERE id = ?`,
		"Your code: 934509 Expires in 10 minutes", mID); err != nil {
		t.Fatalf("update snippet: %v", err)
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]any{
				"content": `{"category":"important","confidence":0.9}`,
			}}},
		})
	}))
	defer srv.Close()

	ck, cdek := env.sealKey(t, "classify-key")
	if err := env.repo.UpsertAISettings(ctx, u1, &repository.AISettings{
		Classify:        repository.AIGroupSettings{Provider: "openai", BaseURL: srv.URL, Model: "gpt-4o-mini", EncryptedKey: ck, EncryptedDEK: cdek, Configured: true},
		ClassifyEnabled: true,
	}); err != nil {
		t.Fatalf("UpsertAISettings: %v", err)
	}

	clf := &Classifier{Repo: env.repo, KEK: env.kek, Now: func() time.Time { return env.now }}
	clf.RunOnce(ctx)

	if got := env.aiCategory(t, mID); got != "otp" {
		t.Fatalf("AICategory = %q, want otp (rule override)", got)
	}
}
