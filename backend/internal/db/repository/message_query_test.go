package repository

import (
	"context"
	"testing"
)

// queryFixture is one migrated database with two mailboxes of one user, which is
// what the unified-inbox dedup tests need: a Gmail label layout inside one
// account and a forwarded copy in a second account.
type queryFixture struct {
	repo      *Repository
	userID    string
	gmailID   string
	schoolID  string
	inboxID   string
	workID    string
	allMailID string
	sentID    string
	trashID   string
}

func newQueryFixture(t *testing.T) *queryFixture {
	t.Helper()
	ctx := context.Background()
	repo := newTestRepo(t)
	user := mustUser(t, repo, "alice")
	kek := make([]byte, 32)
	gmail, err := repo.CreateAccount(ctx, user.ID, sampleAccount(t, kek, "alice@gmail.com"))
	if err != nil {
		t.Fatalf("CreateAccount(gmail): %v", err)
	}
	school, err := repo.CreateAccount(ctx, user.ID, sampleAccount(t, kek, "alice@school.edu.cn"))
	if err != nil {
		t.Fatalf("CreateAccount(school): %v", err)
	}
	f := &queryFixture{repo: repo, userID: user.ID, gmailID: gmail.ID, schoolID: school.ID}
	f.inboxID = f.addFolder(t, gmail.ID, "INBOX", "inbox")
	f.workID = f.addFolder(t, gmail.ID, "Work", "custom")
	f.allMailID = f.addFolder(t, gmail.ID, "[Gmail]/All Mail", "all")
	f.sentID = f.addFolder(t, gmail.ID, "[Gmail]/Sent Mail", "sent")
	f.trashID = f.addFolder(t, gmail.ID, "[Gmail]/Trash", "trash")
	return f
}

// addFolder upserts one folder and returns its id.
func (f *queryFixture) addFolder(t *testing.T, accountID, remoteName, role string) string {
	t.Helper()
	folders, err := f.repo.UpsertFolders(context.Background(), f.userID, accountID,
		[]NewFolder{{RemoteName: remoteName, Role: role, SyncEnabled: true}})
	if err != nil {
		t.Fatalf("UpsertFolders(%s): %v", remoteName, err)
	}
	for _, folder := range folders {
		if folder.RemoteName == remoteName {
			return folder.ID
		}
	}
	t.Fatalf("folder %s was not stored", remoteName)
	return ""
}

// insert stores one message and returns the stored row.
func (f *queryFixture) insert(t *testing.T, msg MessageHeader) *MessageHeader {
	t.Helper()
	if msg.ThreadID == "" {
		msg.ThreadID = "thread-" + msg.Subject
	}
	stored, err := f.repo.InsertMessage(context.Background(), f.userID, msg)
	if err != nil {
		t.Fatalf("InsertMessage(%s): %v", msg.Subject, err)
	}
	return stored
}

// TestListMessagesDedupsGmailLabels proves one Gmail message stored in INBOX and
// two label folders is listed once, with all three locations, and that the INBOX
// copy is the representative row.
func TestListMessagesDedupsGmailLabels(t *testing.T) {
	ctx := context.Background()
	f := newQueryFixture(t)
	base := MessageHeader{
		AccountID: f.gmailID, RemoteUID: 1, MessageID: "invoice@example.com",
		XGMMsgID: "1800000000000000001", Subject: "增值税电子普通发票通知",
		FromName: "张三", FromAddress: "zhangsan@163.com", ReceivedAt: 1_700_000_000_000,
	}
	for _, folderID := range []string{f.inboxID, f.workID, f.allMailID} {
		msg := base
		msg.FolderID = folderID
		f.insert(t, msg)
	}

	result, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{AccountID: AccountFilterAll, FolderRole: "inbox"})
	if err != nil {
		t.Fatalf("ListMessages: %v", err)
	}
	if len(result.Messages) != 1 {
		t.Fatalf("got %d rows, want 1 deduplicated message: %+v", len(result.Messages), result.Messages)
	}
	row := result.Messages[0]
	if row.FolderID != f.inboxID {
		t.Fatalf("representative folder = %s, want the INBOX copy %s", row.FolderID, f.inboxID)
	}
	if len(row.Locations) != 3 {
		t.Fatalf("got %d locations, want 3: %+v", len(row.Locations), row.Locations)
	}
	roles := map[string]bool{}
	for _, location := range row.Locations {
		if location.AccountID != f.gmailID {
			t.Fatalf("location account = %s, want %s", location.AccountID, f.gmailID)
		}
		roles[location.FolderRole] = true
	}
	for _, role := range []string{"inbox", "custom", "all"} {
		if !roles[role] {
			t.Fatalf("location role %q missing from %+v", role, row.Locations)
		}
	}
	if row.ThreadCount != 3 {
		t.Fatalf("thread count = %d, want the 3 stored copies", row.ThreadCount)
	}
	if result.NextCursor != "" {
		t.Fatalf("a single page must not return a cursor, got %q", result.NextCursor)
	}
}

// TestListMessagesDedupsForwardedMail proves the same Message-ID stored in two
// mailboxes is listed once in the unified inbox, and that the tenant filter still
// hides another user's mail.
func TestListMessagesDedupsForwardedMail(t *testing.T) {
	ctx := context.Background()
	f := newQueryFixture(t)
	schoolInbox := f.addFolder(t, f.schoolID, "INBOX", "inbox")
	f.insert(t, MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 1,
		MessageID: "contract@example.com", Subject: "劳务合同", ReceivedAt: 1_700_000_100_000,
	})
	f.insert(t, MessageHeader{
		AccountID: f.schoolID, FolderID: schoolInbox, RemoteUID: 7,
		MessageID: "contract@example.com", Subject: "劳务合同", ReceivedAt: 1_700_000_050_000,
	})

	result, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{AccountID: AccountFilterAll, FolderRole: "inbox"})
	if err != nil {
		t.Fatalf("ListMessages: %v", err)
	}
	if len(result.Messages) != 1 {
		t.Fatalf("got %d rows, want 1 forwarded message: %+v", len(result.Messages), result.Messages)
	}
	row := result.Messages[0]
	if len(row.Locations) != 2 {
		t.Fatalf("got %d locations, want 2: %+v", len(row.Locations), row.Locations)
	}
	accounts := map[string]bool{}
	for _, location := range row.Locations {
		accounts[location.AccountID] = true
	}
	if !accounts[f.gmailID] || !accounts[f.schoolID] {
		t.Fatalf("locations must span both mailboxes: %+v", row.Locations)
	}

	other := mustUser(t, f.repo, "bob")
	foreign, err := f.repo.ListMessages(ctx, other.ID, MessageFilter{AccountID: AccountFilterAll})
	if err != nil {
		t.Fatalf("ListMessages(bob): %v", err)
	}
	if len(foreign.Messages) != 0 {
		t.Fatalf("another user must see nothing, got %+v", foreign.Messages)
	}
}

// TestListMessagesFiltersAndPagination proves the role filters, the unread
// filter, the page size cap and the keyset cursor.
func TestListMessagesFiltersAndPagination(t *testing.T) {
	ctx := context.Background()
	f := newQueryFixture(t)
	for i := 0; i < 5; i++ {
		f.insert(t, MessageHeader{
			AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: int64(i + 1),
			MessageID: "m" + string(rune('a'+i)) + "@example.com",
			Subject:   "message", ReceivedAt: int64(1_700_000_000_000 + i*1000),
			IsRead: i%2 == 0,
		})
	}
	f.insert(t, MessageHeader{
		AccountID: f.gmailID, FolderID: f.trashID, RemoteUID: 1,
		MessageID: "trash@example.com", Subject: "deleted", ReceivedAt: 1_700_000_900_000,
	})
	f.insert(t, MessageHeader{
		AccountID: f.gmailID, FolderID: f.sentID, RemoteUID: 1,
		MessageID: "sent@example.com", Subject: "sent", ReceivedAt: 1_700_000_800_000,
		IsStarred: true,
	})

	all, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{AccountID: AccountFilterAll})
	if err != nil {
		t.Fatalf("ListMessages: %v", err)
	}
	if len(all.Messages) != 6 {
		t.Fatalf("got %d rows, want 6 (trash excluded): %+v", len(all.Messages), all.Messages)
	}
	for _, msg := range all.Messages {
		if msg.FolderID == f.trashID {
			t.Fatal("the unified inbox must exclude the trash folder")
		}
	}

	unread, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{AccountID: AccountFilterAll, UnreadOnly: true})
	if err != nil {
		t.Fatalf("ListMessages(unread): %v", err)
	}
	if len(unread.Messages) != 3 {
		t.Fatalf("got %d unread rows, want 3: %+v", len(unread.Messages), unread.Messages)
	}

	starred, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{AccountID: AccountFilterAll, FolderRole: RoleStarred})
	if err != nil {
		t.Fatalf("ListMessages(starred): %v", err)
	}
	if len(starred.Messages) != 1 || starred.Messages[0].Subject != "sent" {
		t.Fatalf("starred view = %+v, want the one starred message", starred.Messages)
	}

	page, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{AccountID: AccountFilterAll, Limit: 2})
	if err != nil {
		t.Fatalf("ListMessages(page 1): %v", err)
	}
	if len(page.Messages) != 2 || page.NextCursor == "" {
		t.Fatalf("page 1 = %d rows, cursor %q", len(page.Messages), page.NextCursor)
	}
	next, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{AccountID: AccountFilterAll, Limit: 2, Cursor: page.NextCursor})
	if err != nil {
		t.Fatalf("ListMessages(page 2): %v", err)
	}
	if len(next.Messages) != 2 {
		t.Fatalf("page 2 = %d rows, want 2", len(next.Messages))
	}
	if next.Messages[0].ID == page.Messages[0].ID || next.Messages[0].ID == page.Messages[1].ID {
		t.Fatalf("page 2 repeats page 1: %+v", next.Messages)
	}
	if next.Messages[0].ReceivedAt > page.Messages[1].ReceivedAt {
		t.Fatalf("pages are not ordered newest first: %d then %d",
			page.Messages[1].ReceivedAt, next.Messages[0].ReceivedAt)
	}

	capped, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{AccountID: AccountFilterAll, Limit: 500})
	if err != nil {
		t.Fatalf("ListMessages(capped): %v", err)
	}
	if len(capped.Messages) != 6 {
		t.Fatalf("got %d rows, want all 6", len(capped.Messages))
	}
}

// TestListMessagesRejectsBadInput proves the argument validation and the
// malformed cursor handling.
func TestListMessagesRejectsBadInput(t *testing.T) {
	ctx := context.Background()
	f := newQueryFixture(t)
	if _, err := f.repo.ListMessages(ctx, "", MessageFilter{}); err == nil {
		t.Fatal("an empty user id must be rejected")
	}
	if _, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{FolderRole: "nonsense"}); err == nil {
		t.Fatal("an unknown folder role must be rejected")
	}
	if _, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{Cursor: "not-a-cursor"}); err == nil {
		t.Fatal("a malformed cursor must be rejected")
	}
	if _, err := f.repo.GetThreadMessages(ctx, f.userID, ""); err == nil {
		t.Fatal("an empty thread id must be rejected")
	}
}

// TestGetThreadMessagesDedupsAndOrders proves a conversation is returned oldest
// first with its duplicate copies collapsed.
func TestGetThreadMessagesDedupsAndOrders(t *testing.T) {
	ctx := context.Background()
	f := newQueryFixture(t)
	f.insert(t, MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 2, ThreadID: "thread-1",
		MessageID: "second@example.com", Subject: "Re: 合同", ReceivedAt: 1_700_000_200_000,
	})
	f.insert(t, MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 1, ThreadID: "thread-1",
		MessageID: "first@example.com", Subject: "合同", ReceivedAt: 1_700_000_100_000,
	})
	f.insert(t, MessageHeader{
		AccountID: f.gmailID, FolderID: f.workID, RemoteUID: 9, ThreadID: "thread-1",
		MessageID: "first@example.com", Subject: "合同", ReceivedAt: 1_700_000_100_000,
	})

	messages, err := f.repo.GetThreadMessages(ctx, f.userID, "thread-1")
	if err != nil {
		t.Fatalf("GetThreadMessages: %v", err)
	}
	if len(messages) != 2 {
		t.Fatalf("got %d messages, want 2 deduplicated: %+v", len(messages), messages)
	}
	if messages[0].MessageID != "first@example.com" || messages[1].MessageID != "second@example.com" {
		t.Fatalf("thread order = %s, %s; want oldest first", messages[0].MessageID, messages[1].MessageID)
	}
	if messages[0].FolderID != f.inboxID {
		t.Fatalf("representative folder = %s, want the INBOX copy", messages[0].FolderID)
	}
	if other, err := f.repo.GetThreadMessages(ctx, f.userID, "missing-thread"); err != nil || len(other) != 0 {
		t.Fatalf("unknown thread = %+v, %v", other, err)
	}
}

// TestListMessagesReordersWhenRepresentativeReplaced proves that when a newer
// non-inbox copy of a cross-account forwarded message is replaced by its older
// inbox copy in the origin mailbox as representative, the deduplicated list is
// re-sorted by (received_at DESC, id DESC) before cursor pagination.
func TestListMessagesReordersWhenRepresentativeReplaced(t *testing.T) {
	ctx := context.Background()
	f := newQueryFixture(t)
	schoolInbox := f.addFolder(t, f.schoolID, "INBOX", "inbox")
	// Forwarded Mail A has a newer copy in Gmail's Work folder (300) and an
	// older copy in the school mailbox INBOX (100) sharing the same Message-ID.
	f.insert(t, MessageHeader{
		AccountID: f.gmailID, FolderID: f.workID, RemoteUID: 10,
		MessageID: "dup-a@example.com", Subject: "Mail A", ReceivedAt: 1_700_000_300_000,
	})
	f.insert(t, MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: 11,
		MessageID: "mid-b@example.com", Subject: "Mail B", ReceivedAt: 1_700_000_200_000,
	})
	f.insert(t, MessageHeader{
		AccountID: f.schoolID, FolderID: schoolInbox, RemoteUID: 12,
		MessageID: "dup-a@example.com", Subject: "Mail A", ReceivedAt: 1_700_000_100_000,
	})

	page1, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{AccountID: AccountFilterAll, Limit: 1})
	if err != nil {
		t.Fatalf("ListMessages(page1): %v", err)
	}
	if len(page1.Messages) != 1 || page1.Messages[0].Subject != "Mail B" {
		t.Fatalf("page1 = %+v, want Mail B (received_at=200) first", page1.Messages)
	}
	page2, err := f.repo.ListMessages(ctx, f.userID, MessageFilter{
		AccountID: AccountFilterAll, Limit: 1, Cursor: page1.NextCursor,
	})
	if err != nil {
		t.Fatalf("ListMessages(page2): %v", err)
	}
	if len(page2.Messages) != 1 || page2.Messages[0].Subject != "Mail A" || page2.Messages[0].AccountID != f.schoolID || page2.Messages[0].FolderID != schoolInbox {
		t.Fatalf("page2 = %+v, want Mail A school INBOX representative (received_at=100)", page2.Messages)
	}
}
