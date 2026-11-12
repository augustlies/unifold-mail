package repository

import (
	"bytes"
	"context"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/crypto"
)

// ftsHits counts the messages_fts rows that match term. messages_fts is a
// contentless FTS5 table, so a stale row is only observable through MATCH.
func ftsHits(t *testing.T, repo *Repository, term string) int {
	t.Helper()
	var hits int
	if err := repo.db.QueryRowContext(context.Background(),
		`SELECT COUNT(*) FROM messages_fts WHERE messages_fts MATCH ?`, term).Scan(&hits); err != nil {
		t.Fatalf("query messages_fts for %q: %v", term, err)
	}
	return hits
}

// mustIndexedMessage creates a mailbox with one INBOX message whose body is
// indexed in messages_fts, and returns the account, folder and message ids.
func mustIndexedMessage(t *testing.T, repo *Repository, userID, email, term string) (string, string, string) {
	t.Helper()
	ctx := context.Background()
	kek := bytes.Repeat([]byte{9}, crypto.KeySize)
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
		ThreadID: "t-" + email, Subject: "hello", FromAddress: "a@b.c",
	})
	if err != nil {
		t.Fatalf("InsertMessage: %v", err)
	}
	if err := repo.SaveMessageBody(ctx, userID, msg.ID, term, "<p>"+term+"</p>"); err != nil {
		t.Fatalf("SaveMessageBody: %v", err)
	}
	if hits := ftsHits(t, repo, term); hits != 1 {
		t.Fatalf("messages_fts hits before delete = %d, want 1", hits)
	}
	return account.ID, folders[0].ID, msg.ID
}

// TestReviewDeleteMessageClearsFTSIndex reproduces REVIEW-P2-03: deleting a
// message must also drop its messages_fts row, otherwise the contentless index
// keeps the text forever and a reused messages.rowid would match stale text.
func TestReviewDeleteMessageClearsFTSIndex(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	_, _, msgID := mustIndexedMessage(t, repo, alice.ID, "alice@163.com", "invoice")

	if err := repo.ApplyBatchAction(ctx, alice.ID, []string{msgID}, ActionDeletePermanently, ""); err != nil {
		t.Fatalf("ApplyBatchAction(DELETE_PERMANENTLY): %v", err)
	}
	if hits := ftsHits(t, repo, "invoice"); hits != 0 {
		t.Fatalf("messages_fts hits after deleting the message = %d, want 0", hits)
	}
}

// TestReviewDeleteFolderMessagesClearsFTSIndex covers the UIDVALIDITY recovery
// path, which drops every message of a folder in one statement.
func TestReviewDeleteFolderMessagesClearsFTSIndex(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	_, folderID, _ := mustIndexedMessage(t, repo, alice.ID, "alice@163.com", "contract")

	if err := repo.DeleteMessagesByFolder(ctx, alice.ID, folderID); err != nil {
		t.Fatalf("DeleteMessagesByFolder: %v", err)
	}
	if hits := ftsHits(t, repo, "contract"); hits != 0 {
		t.Fatalf("messages_fts hits after deleting the folder messages = %d, want 0", hits)
	}
}

// TestReviewDeleteAccountClearsFTSIndex covers deleting a whole mailbox, whose
// messages disappear through ON DELETE CASCADE.
func TestReviewDeleteAccountClearsFTSIndex(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	accountID, _, _ := mustIndexedMessage(t, repo, alice.ID, "alice@163.com", "receipt")

	if err := repo.DeleteAccount(ctx, alice.ID, accountID); err != nil {
		t.Fatalf("DeleteAccount: %v", err)
	}
	if hits := ftsHits(t, repo, "receipt"); hits != 0 {
		t.Fatalf("messages_fts hits after deleting the account = %d, want 0", hits)
	}
}

// TestReviewFTSDeclaresContentlessDelete guards the trigger's precondition:
// DELETE by rowid on a contentless FTS5 table is only legal when the table is
// declared with contentless_delete=1 (SQLite >= 3.43).
func TestReviewFTSDeclaresContentlessDelete(t *testing.T) {
	repo := newTestRepo(t)
	var ddl string
	if err := repo.db.QueryRowContext(context.Background(),
		`SELECT sql FROM sqlite_master WHERE name = 'messages_fts'`).Scan(&ddl); err != nil {
		t.Fatalf("read messages_fts DDL: %v", err)
	}
	if !bytes.Contains([]byte(ddl), []byte("contentless_delete=1")) {
		t.Fatalf("messages_fts must be declared with contentless_delete=1: %s", ddl)
	}
}
