package repository

import (
	"context"
	"testing"
)

func seedContactsFixture(t *testing.T) (*Repository, string, string, string, string) {
	t.Helper()
	ctx := context.Background()
	repo := newTestRepo(t)
	user := mustUser(t, repo, "owner")
	acc, err := repo.CreateAccount(ctx, user.ID, NewAccount{
		EmailAddress:        "owner@example.com",
		DisplayName:         "Owner",
		IMAPHost:            "imap.example.com",
		IMAPUsername:        "owner@example.com",
		EncryptedCredential: "enc",
		EncryptedDEK:        "dek",
		KeyVersion:          1,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	folders, err := repo.UpsertFolders(ctx, user.ID, acc.ID, []NewFolder{
		{RemoteName: "INBOX", DisplayName: "Inbox", Role: "inbox", SyncEnabled: true},
		{RemoteName: "Sent", DisplayName: "Sent", Role: "sent", SyncEnabled: true},
	})
	if err != nil {
		t.Fatalf("UpsertFolders: %v", err)
	}
	var inboxID, sentID string
	for _, f := range folders {
		switch f.Role {
		case "inbox":
			inboxID = f.ID
		case "sent":
			sentID = f.ID
		}
	}
	return repo, user.ID, acc.ID, inboxID, sentID
}

func TestSuggestContactsPrefixAndNameMatch(t *testing.T) {
	ctx := context.Background()
	repo, userID, accountID, inboxID, sentID := seedContactsFixture(t)

	// Empty / whitespace prefix returns empty slice.
	empty, err := repo.SuggestContacts(ctx, userID, "   ", 10)
	if err != nil || len(empty) != 0 {
		t.Fatalf("blank prefix = %v, %v; want empty", empty, err)
	}

	// Insert inbox messages: alice (2x), bob (1x), self (owner@example.com).
	for i, msg := range []MessageHeader{
		{AccountID: accountID, FolderID: inboxID, RemoteUID: 101, ThreadID: "t1", FromName: "Alice", FromAddress: "ALICE@example.com"},
		{AccountID: accountID, FolderID: inboxID, RemoteUID: 102, ThreadID: "t2", FromName: "", FromAddress: "alice@example.com"},
		{AccountID: accountID, FolderID: inboxID, RemoteUID: 103, ThreadID: "t3", FromName: "Bob", FromAddress: "bob@example.com"},
		{AccountID: accountID, FolderID: inboxID, RemoteUID: 104, ThreadID: "t4", FromName: "Me", FromAddress: "owner@example.com"},
	} {
		if _, err := repo.InsertMessage(ctx, userID, msg); err != nil {
			t.Fatalf("InsertMessage %d: %v", i, err)
		}
	}

	// Sent message with To & Cc: carol@example.com (2x) and bob@example.com (2x, total 3x).
	_, err = repo.InsertMessage(ctx, userID, MessageHeader{
		AccountID: accountID, FolderID: sentID, RemoteUID: 201, ThreadID: "t5",
		FromName: "Me", FromAddress: "owner@example.com",
		ToJSON: `[{"name":"Carol","address":"carol@example.com"},{"name":"Bob","address":"bob@example.com"}]`,
		CcJSON: `[{"name":"Carol","address":"CAROL@example.com"},{"name":"Bob","address":"bob@example.com"}]`,
	})
	if err != nil {
		t.Fatalf("InsertMessage sent: %v", err)
	}

	// Own address must be excluded.
	own, err := repo.SuggestContacts(ctx, userID, "owner", 10)
	if err != nil || len(own) != 0 {
		t.Fatalf("own address = %v, %v; want empty", own, err)
	}

	// Match by name substring ("aro" -> Carol).
	byName, err := repo.SuggestContacts(ctx, userID, "aro", 10)
	if err != nil || len(byName) != 1 || byName[0].Address != "carol@example.com" || byName[0].Count != 2 {
		t.Fatalf("byName = %+v, err=%v", byName, err)
	}

	// Match by address prefix ("b" -> bob@example.com with count 3).
	byAddr, err := repo.SuggestContacts(ctx, userID, "b", 10)
	if err != nil || len(byAddr) != 1 || byAddr[0].Address != "bob@example.com" || byAddr[0].Count != 3 {
		t.Fatalf("byAddr = %+v, err=%v", byAddr, err)
	}

	al, err := repo.SuggestContacts(ctx, userID, "al", 10)
	if err != nil || len(al) != 1 || al[0].Address != "alice@example.com" || al[0].Name != "Alice" || al[0].Count != 2 {
		t.Fatalf("al = %+v, err=%v", al, err)
	}
}

func TestSuggestContactsLikeEscapeAndUserIsolation(t *testing.T) {
	ctx := context.Background()
	repo, userA, accountA, inboxA, _ := seedContactsFixture(t)
	userB := mustUser(t, repo, "bob-user")

	// User A has a contact with literal '%' and '_' in name.
	if _, err := repo.InsertMessage(ctx, userA, MessageHeader{
		AccountID: accountA, FolderID: inboxA, RemoteUID: 1, ThreadID: "t1",
		FromName: "100%_real", FromAddress: "pct@example.com",
	}); err != nil {
		t.Fatalf("InsertMessage A1: %v", err)
	}
	if _, err := repo.InsertMessage(ctx, userA, MessageHeader{
		AccountID: accountA, FolderID: inboxA, RemoteUID: 2, ThreadID: "t2",
		FromName: "normal", FromAddress: "other@example.com",
	}); err != nil {
		t.Fatalf("InsertMessage A2: %v", err)
	}

	// '%' must be escaped so it does not match "normal".
	got, err := repo.SuggestContacts(ctx, userA, "%", 10)
	if err != nil || len(got) != 1 || got[0].Address != "pct@example.com" {
		t.Fatalf("escape %% = %+v, err=%v", got, err)
	}

	// User B must not see User A's contacts.
	gotB, err := repo.SuggestContacts(ctx, userB.ID, "pct", 10)
	if err != nil || len(gotB) != 0 {
		t.Fatalf("user B isolation = %+v, err=%v", gotB, err)
	}
}
