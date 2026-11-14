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

func insertContactMsgs(t *testing.T, repo *Repository, userID string, msgs []MessageHeader) {
	t.Helper()
	for i, msg := range msgs {
		if _, err := repo.InsertMessage(context.Background(), userID, msg); err != nil {
			t.Fatalf("InsertMessage %d: %v", i, err)
		}
	}
}

func contactAddrs(list []ContactSuggestion) []string {
	out := make([]string, 0, len(list))
	for _, c := range list {
		out = append(out, c.Address)
	}
	return out
}

func sameAddrs(got []ContactSuggestion, want ...string) bool {
	addrs := contactAddrs(got)
	if len(addrs) != len(want) {
		return false
	}
	for i := range want {
		if addrs[i] != want[i] {
			return false
		}
	}
	return true
}

func TestSuggestContactsSentFirstAndRecent(t *testing.T) {
	ctx := context.Background()
	repo, userID, accountID, inboxID, sentID := seedContactsFixture(t)

	var msgs []MessageHeader
	uid := int64(1)
	next := func() int64 { uid++; return uid }
	// notifications@github.com wrote 30 times; it was replied to once, so it stays visible.
	for i := 0; i < 30; i++ {
		msgs = append(msgs, MessageHeader{AccountID: accountID, FolderID: inboxID, RemoteUID: next(),
			ThreadID: "gh", FromName: "GitHub", FromAddress: "notifications@github.com", ReceivedAt: int64(1000 + i)})
	}
	// Receive-only automated senders must never show up.
	for _, addr := range []string{"noreply@shop.com", "no-reply@bank.com", "mailer-daemon@mx.com", "bounces+x@list.com", "notification@app.com"} {
		msgs = append(msgs, MessageHeader{AccountID: accountID, FolderID: inboxID, RemoteUID: next(),
			ThreadID: addr, FromAddress: addr, ReceivedAt: 9000})
	}
	// Receive-only human sender.
	msgs = append(msgs, MessageHeader{AccountID: accountID, FolderID: inboxID, RemoteUID: next(),
		ThreadID: "z", FromName: "Zed", FromAddress: "zed@example.com", ReceivedAt: 9500})
	// Sent: hark x2 (old), carol x1 (newest), github notifications x1 (oldest).
	sent := func(to string, at int64) MessageHeader {
		return MessageHeader{AccountID: accountID, FolderID: sentID, RemoteUID: next(), ThreadID: "s" + to,
			FromAddress: "owner@example.com", ToJSON: `[{"name":"","address":"` + to + `"}]`, SentAt: at, ReceivedAt: at + 1}
	}
	msgs = append(msgs, sent("hark@harkmail.dev", 2000), sent("hark@harkmail.dev", 2100),
		sent("carol@example.com", 8000), sent("notifications@github.com", 500))
	insertContactMsgs(t, repo, userID, msgs)

	// ① sent-to beats received-only, even 30 received mails.
	all, err := repo.SuggestContacts(ctx, userID, "h", 10)
	if err != nil {
		t.Fatalf("SuggestContacts: %v", err)
	}
	if !sameAddrs(all, "hark@harkmail.dev", "notifications@github.com") {
		t.Fatalf("h = %v", contactAddrs(all))
	}

	// ② empty query: only sent-to contacts; same sent_cnt ordered by last exchange.
	recent, err := repo.SuggestContacts(ctx, userID, "", 10)
	if err != nil {
		t.Fatalf("empty query: %v", err)
	}
	if !sameAddrs(recent, "hark@harkmail.dev", "carol@example.com", "notifications@github.com") {
		t.Fatalf("empty = %v", contactAddrs(recent))
	}
	limited, err := repo.SuggestContacts(ctx, userID, "  ", 1)
	if err != nil || !sameAddrs(limited, "hark@harkmail.dev") {
		t.Fatalf("empty limit 1 = %v, %v", contactAddrs(limited), err)
	}

	// ③ receive-only automated senders hidden; human receive-only still appears.
	for _, q := range []string{"noreply", "no-reply", "mailer", "bounce", "notification@"} {
		got, err := repo.SuggestContacts(ctx, userID, q, 10)
		if err != nil || len(got) != 0 {
			t.Fatalf("%q = %v, %v; want none", q, contactAddrs(got), err)
		}
	}
	gh, err := repo.SuggestContacts(ctx, userID, "notifications", 10)
	if err != nil || !sameAddrs(gh, "notifications@github.com") || gh[0].Count != 31 {
		t.Fatalf("notifications = %+v, %v", gh, err)
	}
	zed, err := repo.SuggestContacts(ctx, userID, "zed", 10)
	if err != nil || !sameAddrs(zed, "zed@example.com") {
		t.Fatalf("zed = %v, %v", contactAddrs(zed), err)
	}

	// ④ local-part substring match.
	ark, err := repo.SuggestContacts(ctx, userID, "ark", 10)
	if err != nil || !sameAddrs(ark, "hark@harkmail.dev") {
		t.Fatalf("ark = %v, %v", contactAddrs(ark), err)
	}
	// Domain substring alone (not prefix, not in local part) does not match.
	dom, err := repo.SuggestContacts(ctx, userID, "harkmail", 10)
	if err != nil || len(dom) != 0 {
		t.Fatalf("harkmail = %v, %v", contactAddrs(dom), err)
	}

	// ⑤ own address excluded, also from the empty-query list.
	own, err := repo.SuggestContacts(ctx, userID, "owner", 10)
	if err != nil || len(own) != 0 {
		t.Fatalf("own = %v, %v", contactAddrs(own), err)
	}
}

func TestSuggestContactsEscapesUnderscore(t *testing.T) {
	ctx := context.Background()
	repo, userID, accountID, inboxID, _ := seedContactsFixture(t)
	insertContactMsgs(t, repo, userID, []MessageHeader{
		{AccountID: accountID, FolderID: inboxID, RemoteUID: 1, ThreadID: "a", FromAddress: "a_b@example.com"},
		{AccountID: accountID, FolderID: inboxID, RemoteUID: 2, ThreadID: "b", FromAddress: "axb@example.com"},
	})
	got, err := repo.SuggestContacts(ctx, userID, "a_", 10)
	if err != nil || !sameAddrs(got, "a_b@example.com") {
		t.Fatalf("a_ = %v, %v", contactAddrs(got), err)
	}
}
