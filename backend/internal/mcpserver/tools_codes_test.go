package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
)

func seedCodeMailbox(t *testing.T, env *mcpTestEnv, email string) (string, string) {
	t.Helper()
	acc := env.seedAccount(email, email, false, []repository.NewFolder{
		{RemoteName: "INBOX", DisplayName: "Inbox", Role: "inbox", SyncEnabled: true},
	})
	folders, err := env.repo.ListFoldersByAccount(context.Background(), env.userID, acc.ID)
	if err != nil || len(folders) == 0 {
		t.Fatalf("ListFoldersByAccount %s: %v", email, err)
	}
	return acc.ID, folders[0].ID
}

var seedUIDCounter int64 = 100

func seedCodeMessage(t *testing.T, env *mcpTestEnv, accID, folderID, uid, fromName, fromAddr, subject, snippet, aiCat string, receivedAt int64) string {
	t.Helper()
	ctx := context.Background()
	seedUIDCounter++
	msg, err := env.repo.InsertMessage(ctx, env.userID, repository.MessageHeader{
		AccountID:   accID,
		FolderID:    folderID,
		RemoteUID:   seedUIDCounter,
		MessageID:   "<" + uid + "@example.com>",
		ThreadID:    "thr-" + uid,
		Subject:     subject,
		FromName:    fromName,
		FromAddress: fromAddr,
		Snippet:     snippet,
		ReceivedAt:  receivedAt,
		SizeBytes:   128,
	})
	if err != nil {
		t.Fatalf("InsertMessage %s: %v", uid, err)
	}
	if aiCat != "" {
		if err := env.repo.SetMessageAICategory(ctx, env.userID, msg.ID, aiCat); err != nil {
			t.Fatalf("SetMessageAICategory %s: %v", uid, err)
		}
	}
	return msg.ID
}

func callWaitTool(t *testing.T, env *mcpTestEnv, token, session string, args map[string]any) (bool, string) {
	t.Helper()
	rawArgs, _ := json.Marshal(args)
	res := env.callTool(token, session, ToolWaitForVerificationCode, string(rawArgs))
	isErr, _ := res["isError"].(bool)
	content, _ := res["content"].([]any)
	if len(content) == 0 {
		t.Fatalf("empty content: %+v", res)
	}
	first, _ := content[0].(map[string]any)
	text, _ := first["text"].(string)
	return isErr, text
}

func TestWaitForVerificationCode_ScopeAndTimeout(t *testing.T) {
	origPoll, origKeep := codePollInterval, codeKeepAliveInterval
	codePollInterval = 25 * time.Millisecond
	codeKeepAliveInterval = 200 * time.Millisecond
	t.Cleanup(func() {
		codePollInterval = origPoll
		codeKeepAliveInterval = origKeep
	})

	if got := normalizeWaitTimeoutSeconds(999); got != 180 {
		t.Fatalf("normalizeWaitTimeoutSeconds(999) = %d, want 180", got)
	}
	if got := normalizeWaitTimeoutSeconds(0); got != 1 {
		t.Fatalf("normalizeWaitTimeoutSeconds(0) = %d, want 1", got)
	}

	env := newMCPTestEnv(t)
	accA, _ := seedCodeMailbox(t, env, "a@example.com")
	accB, fldB := seedCodeMailbox(t, env, "b@example.com")
	seedCodeMessage(t, env, accB, fldB, "b1", "Acme", "noreply@acme.com", "Code", "Your code is 654321", "otp", time.Now().UnixMilli())

	tok := env.token(repository.NewAgentToken{
		AllowedAccountIDs: []string{accA},
	})
	session, _ := env.initialize(tok.Plaintext)

	isErr, text := callWaitTool(t, env, tok.Plaintext, session, map[string]any{
		"email_address":   "b@example.com",
		"timeout_seconds": 1,
	})
	if !isErr || !strings.Contains(text, "mailbox not accessible") {
		t.Fatalf("expected mailbox not accessible error, got isErr=%v text=%s", isErr, text)
	}

	start := time.Now()
	isErr, text = callWaitTool(t, env, tok.Plaintext, session, map[string]any{
		"timeout_seconds": 1,
	})
	elapsed := time.Since(start)
	if isErr {
		t.Fatalf("unexpected error: %s", text)
	}
	var none waitCodeNoneResult
	if err := json.Unmarshal([]byte(text), &none); err != nil {
		t.Fatalf("unmarshal none: %v", err)
	}
	if none.Status != "none" || elapsed < 800*time.Millisecond {
		t.Fatalf("expected none after ~1s, got %+v elapsed=%v", none, elapsed)
	}
}

func TestWaitForVerificationCode_DynamicMailboxAndFiltering(t *testing.T) {
	origPoll, origKeep := codePollInterval, codeKeepAliveInterval
	codePollInterval = 25 * time.Millisecond
	codeKeepAliveInterval = 200 * time.Millisecond
	t.Cleanup(func() {
		codePollInterval = origPoll
		codeKeepAliveInterval = origKeep
	})

	env := newMCPTestEnv(t)
	tok := env.token(repository.NewAgentToken{AllowedAccountIDs: []string{"*"}})
	session, _ := env.initialize(tok.Plaintext)

	accA, fldA := seedCodeMailbox(t, env, "a@example.com")
	now := time.Now().UnixMilli()
	seedCodeMessage(t, env, accA, fldA, "promo", "Shop", "promo@shop.com", "Sale", "Promo 111222", "promo", now)
	seedCodeMessage(t, env, accA, fldA, "alert", "Sec", "sec@example.com", "New login from Chrome", "We noticed a new sign-in from Chrome.", "", now+1)

	go func() {
		time.Sleep(80 * time.Millisecond)
		accC, fldC := seedCodeMailbox(t, env, "c@example.com")
		seedCodeMessage(t, env, accC, fldC, "otp1", "Portal", "auth@portal.example", "Login code", "Your verification code is 987654", "otp", time.Now().UnixMilli())
	}()

	isErr, text := callWaitTool(t, env, tok.Plaintext, session, map[string]any{
		"timeout_seconds": 2,
	})
	if isErr {
		t.Fatalf("unexpected error: %s", text)
	}
	var found waitCodeFoundResult
	if err := json.Unmarshal([]byte(text), &found); err != nil {
		t.Fatalf("unmarshal found: %v", err)
	}
	if found.Status != "found" || found.Code != "987654" || found.AccountEmail != "c@example.com" || (found.Source != "ai" && found.Source != "rule") {
		t.Fatalf("unexpected found result: %+v", found)
	}

	for _, l := range env.audits() {
		if strings.Contains(l.DetailJSON, "987654") {
			t.Fatalf("audit log leaked code: %s", l.DetailJSON)
		}
	}
}

func TestWaitForVerificationCode_SenderSinceAndNewest(t *testing.T) {
	origPoll := codePollInterval
	codePollInterval = 25 * time.Millisecond
	t.Cleanup(func() { codePollInterval = origPoll })

	env := newMCPTestEnv(t)
	tok := env.token(repository.NewAgentToken{AllowedAccountIDs: []string{"*"}})
	session, _ := env.initialize(tok.Plaintext)
	acc, fld := seedCodeMailbox(t, env, "user@example.com")
	now := time.Now().UnixMilli()

	seedCodeMessage(t, env, acc, fld, "old", "Alpha", "no-reply@alpha.test", "Code", "Code: 111111", "otp", now-10000)
	seedCodeMessage(t, env, acc, fld, "mid", "Beta", "no-reply@beta.test", "Code", "Code: 222222", "otp", now-1000)
	seedCodeMessage(t, env, acc, fld, "new", "Alpha", "no-reply@alpha.test", "Code", "Code: 472915", "otp", now)

	isErr, text := callWaitTool(t, env, tok.Plaintext, session, map[string]any{
		"sender":          "alpha",
		"since":           float64(now - 5000),
		"timeout_seconds": 1,
	})
	if isErr {
		t.Fatalf("unexpected error: %s", text)
	}
	var found waitCodeFoundResult
	if err := json.Unmarshal([]byte(text), &found); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if found.Code != "472915" {
		t.Fatalf("expected newest alpha code 472915, got %+v", found)
	}
}

type failingCodeReader struct{}

func (failingCodeReader) EnsureMessageBody(_ context.Context, _, _ string) (string, string, error) {
	return "", "", errors.New("imap fetch failed")
}

func (failingCodeReader) EnsureThreadBodies(_ context.Context, _, _ string) ([]imapengine.ThreadMessageDetail, error) {
	return nil, errors.New("imap fetch failed")
}

func TestWaitForVerificationCode_SkipsBodyFetchErrorAndRespectsDeadline(t *testing.T) {
	// Keep default 3s codePollInterval to verify timeout_seconds=1 does not wait 3s.
	env := newMCPTestEnv(t)
	s, err := New(Deps{Repo: env.repo, Auth: env.auth, Searcher: env.search, Reader: failingCodeReader{}})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	env.srv.Config.Handler = s.StreamableHandler()
	tok := env.token(repository.NewAgentToken{AllowedAccountIDs: []string{"*"}})
	session, _ := env.initialize(tok.Plaintext)
	acc, fld := seedCodeMailbox(t, env, "user@example.com")

	// Snippet has a code, but BodyFetched is false and Reader fails -> must be skipped.
	seedCodeMessage(t, env, acc, fld, "fail1", "Acme", "noreply@acme.com", "Code", "Your code is 654321", "otp", time.Now().UnixMilli())

	start := time.Now()
	isErr, text := callWaitTool(t, env, tok.Plaintext, session, map[string]any{
		"timeout_seconds": 1,
	})
	elapsed := time.Since(start)
	if isErr {
		t.Fatalf("unexpected error: %s", text)
	}
	var none waitCodeNoneResult
	if err := json.Unmarshal([]byte(text), &none); err != nil {
		t.Fatalf("unmarshal none: %v", err)
	}
	if none.Status != "none" || none.WaitedSeconds < 1 {
		t.Fatalf("expected none with waited_seconds>=1, got %+v", none)
	}
	if elapsed >= 2*time.Second {
		t.Fatalf("expected timeout around 1s even with 3s poll interval, took %v", elapsed)
	}
}
