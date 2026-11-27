package repository

import (
	"context"
	"testing"
)

// blankSnippet clears a message's preview the way migration 011 does.
func blankSnippet(t *testing.T, repo *Repository, userID, messageID string) {
	t.Helper()
	if _, err := repo.db.ExecContext(context.Background(),
		`UPDATE messages SET snippet = '' WHERE user_id = ? AND id = ?`, userID, messageID); err != nil {
		t.Fatalf("blank snippet: %v", err)
	}
}

func snippetOf(t *testing.T, repo *Repository, userID, messageID string) string {
	t.Helper()
	msg, err := repo.GetMessage(context.Background(), userID, messageID)
	if err != nil {
		t.Fatalf("GetMessage: %v", err)
	}
	return msg.Snippet
}

func TestMaintenanceRepairEmptySnippets(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")
	good := mustMessageWithBody(t, repo, alice.ID, "alice@163.com")
	codeMsg := mustMessageWithBody(t, repo, alice.ID, "alice2@163.com")
	const css = "body{margin:0;} table{border:0;} td{font-size:14px;}"
	if err := repo.SaveMessageBody(ctx, alice.ID, codeMsg, css, ""); err != nil {
		t.Fatalf("SaveMessageBody: %v", err)
	}
	bobMsg := mustMessageWithBody(t, repo, bob.ID, "bob@163.com")
	for _, id := range []string{good, codeMsg} {
		blankSnippet(t, repo, alice.ID, id)
	}
	blankSnippet(t, repo, bob.ID, bobMsg)

	n, err := repo.RepairEmptySnippets(ctx, alice.ID, 0)
	if err != nil || n != 1 {
		t.Fatalf("RepairEmptySnippets = %d, %v; want 1", n, err)
	}
	if got := snippetOf(t, repo, alice.ID, good); got != "正文" {
		t.Fatalf("repaired snippet = %q, want 正文", got)
	}
	if got := snippetOf(t, repo, alice.ID, codeMsg); got != "" {
		t.Fatalf("code-like body gave snippet %q, want empty", got)
	}
	if got := snippetOf(t, repo, bob.ID, bobMsg); got != "" {
		t.Fatalf("other user's snippet changed to %q", got)
	}
	if n, err := repo.RepairEmptySnippets(ctx, alice.ID, 200); err != nil || n != 0 {
		t.Fatalf("second RepairEmptySnippets = %d, %v; want 0", n, err)
	}
	_, err = repo.RepairEmptySnippets(ctx, " ", 10)
	wantErr(t, err, ErrInvalidArgument)
}

func setSnippet(t *testing.T, repo *Repository, userID, messageID, snippet string) {
	t.Helper()
	if _, err := repo.db.ExecContext(context.Background(),
		`UPDATE messages SET snippet = ? WHERE user_id = ? AND id = ?`, snippet, userID, messageID); err != nil {
		t.Fatalf("set snippet: %v", err)
	}
}

func dropBody(t *testing.T, repo *Repository, userID, messageID string) {
	t.Helper()
	ctx := context.Background()
	if _, err := repo.db.ExecContext(ctx, `DELETE FROM message_bodies WHERE message_id = ?`, messageID); err != nil {
		t.Fatalf("drop body: %v", err)
	}
	if _, err := repo.db.ExecContext(ctx, `UPDATE messages SET body_fetched = 0 WHERE user_id = ? AND id = ?`, userID, messageID); err != nil {
		t.Fatalf("unset body_fetched: %v", err)
	}
}

func TestMaintenanceCodeSnippetsListAndRebuild(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")
	const css = "body { margin: 0; padding: 0; } @media only screen and (max-width: 600px)"
	withBody := mustMessageWithBody(t, repo, alice.ID, "alice@163.com")
	msg, err := repo.GetMessage(ctx, alice.ID, withBody)
	if err != nil {
		t.Fatalf("GetMessage: %v", err)
	}
	acct := msg.AccountID
	setSnippet(t, repo, alice.ID, withBody, css)
	bobMsg := mustMessageWithBody(t, repo, bob.ID, "bob@163.com")
	setSnippet(t, repo, bob.ID, bobMsg, css)

	ids, err := repo.ListCodeSnippetMessages(ctx, alice.ID, acct, 0)
	if err != nil || len(ids) != 1 || ids[0] != withBody {
		t.Fatalf("ListCodeSnippetMessages = %v, %v; want [%s]", ids, err, withBody)
	}
	if got, err := repo.RebuildSnippet(ctx, alice.ID, withBody); err != nil || got != "正文" {
		t.Fatalf("RebuildSnippet with body = %q, %v; want 正文", got, err)
	}
	if ids, _ := repo.ListCodeSnippetMessages(ctx, alice.ID, acct, 0); len(ids) != 0 {
		t.Fatalf("after rebuild still listed: %v", ids)
	}
	// no stored body: a code preview is cleared, a normal one is kept
	dropBody(t, repo, alice.ID, withBody)
	setSnippet(t, repo, alice.ID, withBody, "* {-webkit-font-smoothing: antialiased; text-rendering: optimizelegibility")
	if got, err := repo.RebuildSnippet(ctx, alice.ID, withBody); err != nil || got != "" || snippetOf(t, repo, alice.ID, withBody) != "" {
		t.Fatalf("RebuildSnippet without body = %q, %v; want cleared", got, err)
	}
	setSnippet(t, repo, alice.ID, withBody, "你好，这是正常摘要")
	if got, _ := repo.RebuildSnippet(ctx, alice.ID, withBody); got != "你好，这是正常摘要" {
		t.Fatalf("normal snippet changed to %q", got)
	}
	if got := snippetOf(t, repo, bob.ID, bobMsg); got != css {
		t.Fatalf("other user's snippet changed to %q", got)
	}
	_, err = repo.ListCodeSnippetMessages(ctx, alice.ID, " ", 1)
	wantErr(t, err, ErrInvalidArgument)
}

func TestMaintenanceListEmptySnippetMessages(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")
	id := mustMessageWithBody(t, repo, alice.ID, "alice@163.com")
	msg, err := repo.GetMessage(ctx, alice.ID, id)
	if err != nil {
		t.Fatalf("GetMessage: %v", err)
	}
	acct := msg.AccountID
	bobMsg := mustMessageWithBody(t, repo, bob.ID, "bob@163.com")
	dropBody(t, repo, bob.ID, bobMsg)
	blankSnippet(t, repo, bob.ID, bobMsg)

	// body stored: RepairEmptySnippets' job, not listed here
	blankSnippet(t, repo, alice.ID, id)
	if ids, err := repo.ListEmptySnippetMessages(ctx, alice.ID, acct, 0); err != nil || len(ids) != 0 {
		t.Fatalf("stored body listed: %v, %v", ids, err)
	}
	dropBody(t, repo, alice.ID, id)
	if ids, err := repo.ListEmptySnippetMessages(ctx, alice.ID, acct, 0); err != nil || len(ids) != 1 || ids[0] != id {
		t.Fatalf("ListEmptySnippetMessages = %v, %v; want [%s]", ids, err, id)
	}
	setSnippet(t, repo, alice.ID, id, "正常摘要")
	if ids, _ := repo.ListEmptySnippetMessages(ctx, alice.ID, acct, 0); len(ids) != 0 {
		t.Fatalf("non-empty snippet listed: %v", ids)
	}
	_, err = repo.ListEmptySnippetMessages(ctx, " ", acct, 1)
	wantErr(t, err, ErrInvalidArgument)
}
