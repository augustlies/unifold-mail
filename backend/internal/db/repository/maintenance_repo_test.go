package repository

import (
	"bytes"
	"context"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/crypto"
)

// insertSessionAt writes a session row directly, because CreateSession refuses
// an expiry in the past.
func insertSessionAt(t *testing.T, repo *Repository, userID, id string, expiresAt int64) {
	t.Helper()
	_, err := repo.db.ExecContext(context.Background(), `INSERT INTO user_sessions
		(id, user_id, token_hash, client_type, expires_at, created_at, last_used_at)
		VALUES (?, ?, ?, 'web', ?, 1, 1)`, id, userID, "hash-"+id, expiresAt)
	if err != nil {
		t.Fatalf("insert session %s: %v", id, err)
	}
}

// insertAuditAt writes an audit row with an explicit created_at.
func insertAuditAt(t *testing.T, repo *Repository, userID, action string, createdAt int64) {
	t.Helper()
	_, err := repo.db.ExecContext(context.Background(), `INSERT INTO audit_logs
		(user_id, actor_type, actor_id, action, created_at) VALUES (?, 'user', ?, ?, ?)`,
		userID, userID, action, createdAt)
	if err != nil {
		t.Fatalf("insert audit %s: %v", action, err)
	}
}

// countRows counts rows of table owned by userID.
func countRows(t *testing.T, repo *Repository, table, userID string) int {
	t.Helper()
	var n int
	if err := repo.db.QueryRowContext(context.Background(),
		`SELECT COUNT(*) FROM `+table+` WHERE user_id = ?`, userID).Scan(&n); err != nil {
		t.Fatalf("count %s: %v", table, err)
	}
	return n
}

// insertOrphanBody stores a message_bodies row whose message_id points at no
// message of userID. Foreign keys are switched off on one pinned connection
// (and back on before it returns to the pool) to simulate leftover rows.
func insertOrphanBody(t *testing.T, repo *Repository, userID, messageID string) {
	t.Helper()
	ctx := context.Background()
	conn, err := repo.db.Conn(ctx)
	if err != nil {
		t.Fatalf("Conn: %v", err)
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, `PRAGMA foreign_keys = OFF`); err != nil {
		t.Fatalf("foreign_keys off: %v", err)
	}
	defer func() { _, _ = conn.ExecContext(ctx, `PRAGMA foreign_keys = ON`) }()
	if _, err := conn.ExecContext(ctx, `INSERT INTO message_bodies
		(message_id, user_id, compression, fetched_at) VALUES (?, ?, 'none', 1)`,
		messageID, userID); err != nil {
		t.Fatalf("insert orphan body: %v", err)
	}
}

// mustMessageWithBody creates a mailbox, an INBOX, one message and its body.
func mustMessageWithBody(t *testing.T, repo *Repository, userID, email string) string {
	t.Helper()
	ctx := context.Background()
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	account, err := repo.CreateAccount(ctx, userID, sampleAccount(t, kek, email))
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	folders, err := repo.UpsertFolders(ctx, userID, account.ID,
		[]NewFolder{{RemoteName: "INBOX", Role: "inbox", SyncEnabled: true}})
	if err != nil || len(folders) == 0 {
		t.Fatalf("UpsertFolders: %v", err)
	}
	msg, err := repo.InsertMessage(ctx, userID, MessageHeader{
		AccountID: account.ID, FolderID: folders[0].ID, RemoteUID: 1,
		ThreadID: "t-" + email, Subject: "你好", FromAddress: "a@b.c",
	})
	if err != nil {
		t.Fatalf("InsertMessage: %v", err)
	}
	if err := repo.SaveMessageBody(ctx, userID, msg.ID, "正文", "<p>正文</p>"); err != nil {
		t.Fatalf("SaveMessageBody: %v", err)
	}
	return msg.ID
}

func TestMaintenanceListUserIDs(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	ids, err := repo.ListUserIDs(ctx)
	if err != nil || len(ids) != 0 {
		t.Fatalf("empty ListUserIDs = %v, %v", ids, err)
	}
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")
	ids, err = repo.ListUserIDs(ctx)
	if err != nil {
		t.Fatalf("ListUserIDs: %v", err)
	}
	got := map[string]bool{}
	for _, id := range ids {
		got[id] = true
	}
	if len(ids) != 2 || !got[alice.ID] || !got[bob.ID] {
		t.Fatalf("ListUserIDs = %v, want alice and bob", ids)
	}
}

func TestMaintenanceDeleteExpiredSessions(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")
	const now = int64(1_000_000)
	insertSessionAt(t, repo, alice.ID, "a-old1", now-1)
	insertSessionAt(t, repo, alice.ID, "a-old2", 10)
	insertSessionAt(t, repo, alice.ID, "a-edge", now) // not strictly before now
	insertSessionAt(t, repo, alice.ID, "a-live", now+1)
	insertSessionAt(t, repo, bob.ID, "b-old", now-1)

	n, err := repo.DeleteExpiredSessions(ctx, alice.ID, now)
	if err != nil || n != 2 {
		t.Fatalf("DeleteExpiredSessions = %d, %v; want 2", n, err)
	}
	if c := countRows(t, repo, "user_sessions", alice.ID); c != 2 {
		t.Fatalf("alice sessions left = %d, want 2", c)
	}
	if c := countRows(t, repo, "user_sessions", bob.ID); c != 1 {
		t.Fatalf("bob sessions left = %d, want 1 (other user untouched)", c)
	}
	if n, err := repo.DeleteExpiredSessions(ctx, alice.ID, now); err != nil || n != 0 {
		t.Fatalf("second DeleteExpiredSessions = %d, %v; want 0", n, err)
	}
}

func TestMaintenanceDeleteAuditLogsBefore(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")
	const cutoff = int64(5_000)
	insertAuditAt(t, repo, alice.ID, "old.1", 1)
	insertAuditAt(t, repo, alice.ID, "old.2", cutoff-1)
	insertAuditAt(t, repo, alice.ID, "old.3", cutoff-2)
	insertAuditAt(t, repo, alice.ID, "edge", cutoff)
	insertAuditAt(t, repo, alice.ID, "new", cutoff+100)
	insertAuditAt(t, repo, bob.ID, "bob.old", 1)

	n, err := repo.DeleteAuditLogsBefore(ctx, alice.ID, cutoff)
	if err != nil || n != 3 {
		t.Fatalf("DeleteAuditLogsBefore = %d, %v; want 3", n, err)
	}
	if c := countRows(t, repo, "audit_logs", alice.ID); c != 2 {
		t.Fatalf("alice audit rows left = %d, want 2", c)
	}
	if c := countRows(t, repo, "audit_logs", bob.ID); c != 1 {
		t.Fatalf("bob audit rows left = %d, want 1 (other user untouched)", c)
	}
}

func TestMaintenanceDeleteOrphanMessageBodies(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")
	aliceMsg := mustMessageWithBody(t, repo, alice.ID, "alice@163.com")
	mustMessageWithBody(t, repo, bob.ID, "bob@163.com")

	// With foreign keys on, nothing is orphaned.
	if n, err := repo.DeleteOrphanMessageBodies(ctx, alice.ID); err != nil || n != 0 {
		t.Fatalf("clean DeleteOrphanMessageBodies = %d, %v; want 0", n, err)
	}

	insertOrphanBody(t, repo, alice.ID, "ghost-alice")
	insertOrphanBody(t, repo, bob.ID, "ghost-bob")

	n, err := repo.DeleteOrphanMessageBodies(ctx, alice.ID)
	if err != nil || n != 1 {
		t.Fatalf("DeleteOrphanMessageBodies(alice) = %d, %v; want 1", n, err)
	}
	if c := countRows(t, repo, "message_bodies", alice.ID); c != 1 {
		t.Fatalf("alice bodies left = %d, want 1 (real body kept)", c)
	}
	if plain, _, found, err := repo.GetMessageBody(ctx, alice.ID, aliceMsg); err != nil || !found || plain != "正文" {
		t.Fatalf("alice real body lost: %q found=%v err=%v", plain, found, err)
	}
	if c := countRows(t, repo, "message_bodies", bob.ID); c != 2 {
		t.Fatalf("bob bodies = %d, want 2 (other user untouched)", c)
	}
	if n, err := repo.DeleteOrphanMessageBodies(ctx, bob.ID); err != nil || n != 1 {
		t.Fatalf("DeleteOrphanMessageBodies(bob) = %d, %v; want 1", n, err)
	}
	var fk int
	if err := repo.db.QueryRowContext(ctx, `PRAGMA foreign_keys`).Scan(&fk); err != nil || fk != 1 {
		t.Fatalf("foreign_keys = %d, %v; want 1 after test helper", fk, err)
	}
}

func TestMaintenanceCrossUserMessageIsOrphan(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")
	aliceMsg := mustMessageWithBody(t, repo, alice.ID, "alice@163.com")
	// Drop alice's own body, then give bob a body row pointing at alice's real
	// message id. The message exists, but not among bob's messages, so the row
	// is an orphan for bob and must go, while alice's message is untouched.
	if _, err := repo.db.ExecContext(ctx, `DELETE FROM message_bodies
		WHERE user_id = ? AND message_id = ?`, alice.ID, aliceMsg); err != nil {
		t.Fatalf("delete alice body: %v", err)
	}
	insertOrphanBody(t, repo, bob.ID, aliceMsg)
	if n, err := repo.DeleteOrphanMessageBodies(ctx, alice.ID); err != nil || n != 0 {
		t.Fatalf("DeleteOrphanMessageBodies(alice) = %d, %v; want 0", n, err)
	}
	if n, err := repo.DeleteOrphanMessageBodies(ctx, bob.ID); err != nil || n != 1 {
		t.Fatalf("DeleteOrphanMessageBodies(bob) = %d, %v; want 1", n, err)
	}
	if _, err := repo.GetMessage(ctx, alice.ID, aliceMsg); err != nil {
		t.Fatalf("alice message lost: %v", err)
	}
}

func TestMaintenanceRejectsEmptyUserID(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	for _, userID := range []string{"", "   "} {
		_, err := repo.DeleteExpiredSessions(ctx, userID, 1)
		wantErr(t, err, ErrInvalidArgument)
		_, err = repo.DeleteAuditLogsBefore(ctx, userID, 1)
		wantErr(t, err, ErrInvalidArgument)
		_, err = repo.DeleteOrphanMessageBodies(ctx, userID)
		wantErr(t, err, ErrInvalidArgument)
	}
}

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
