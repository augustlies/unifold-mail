package repository

import (
	"bytes"
	"context"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/crypto"
)

// syncFixture is one user with one mailbox holding an INBOX, an Archive and a
// Trash folder, plus three stored messages in INBOX.
type syncFixture struct {
	repo    *Repository
	userID  string
	account string
	inbox   string
	archive string
	trash   string
	msgs    []*MessageHeader
}

func newSyncFixture(t *testing.T, username string) *syncFixture {
	t.Helper()
	ctx := context.Background()
	repo := newTestRepo(t)
	user := mustUser(t, repo, username)
	kek := bytes.Repeat([]byte{5}, crypto.KeySize)
	account, err := repo.CreateAccount(ctx, user.ID, sampleAccount(t, kek, username+"@163.com"))
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	folders, err := repo.UpsertFolders(ctx, user.ID, account.ID, []NewFolder{
		{RemoteName: "INBOX", DisplayName: "收件箱", Role: "inbox", SyncEnabled: true},
		{RemoteName: "Archive", DisplayName: "归档", Role: "archive", SyncEnabled: true},
		{RemoteName: "Trash", DisplayName: "废纸篓", Role: "trash", SyncEnabled: true},
	})
	if err != nil {
		t.Fatalf("UpsertFolders: %v", err)
	}
	fixture := &syncFixture{repo: repo, userID: user.ID, account: account.ID}
	byName := make(map[string]string, len(folders))
	for _, folder := range folders {
		byName[folder.RemoteName] = folder.ID
	}
	fixture.inbox, fixture.archive, fixture.trash = byName["INBOX"], byName["Archive"], byName["Trash"]
	for i := 1; i <= 3; i++ {
		msg, err := repo.InsertMessage(ctx, user.ID, MessageHeader{
			AccountID: account.ID, FolderID: fixture.inbox, RemoteUID: int64(i),
			ThreadID: "thread-" + username, Subject: "hello", FromAddress: "a@b.c",
		})
		if err != nil {
			t.Fatalf("InsertMessage(%d): %v", i, err)
		}
		fixture.msgs = append(fixture.msgs, msg)
	}
	// InsertMessage stores envelopes only; the folder counters are the sync
	// engine's job, so seed them here to observe the recomputation.
	tx, err := repo.db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatalf("BeginTx: %v", err)
	}
	defer func() { _ = tx.Rollback() }()
	if err := refreshFolderCounts(ctx, tx, user.ID, fixture.inbox); err != nil {
		t.Fatalf("refreshFolderCounts: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}
	return fixture
}

func (f *syncFixture) folder(t *testing.T, folderID string) Folder {
	t.Helper()
	folders, err := f.repo.ListFoldersByAccount(context.Background(), f.userID, f.account)
	if err != nil {
		t.Fatalf("ListFoldersByAccount: %v", err)
	}
	for _, folder := range folders {
		if folder.ID == folderID {
			return folder
		}
	}
	t.Fatalf("folder %s not found", folderID)
	return Folder{}
}

func (f *syncFixture) counts(t *testing.T, folderID string) (unread, total int) {
	t.Helper()
	folder := f.folder(t, folderID)
	return folder.UnreadCount, folder.TotalCount
}

func (f *syncFixture) message(t *testing.T, messageID string) *MessageHeader {
	t.Helper()
	msg, err := f.repo.GetMessage(context.Background(), f.userID, messageID)
	if err != nil {
		t.Fatalf("GetMessage(%s): %v", messageID, err)
	}
	return msg
}

func (f *syncFixture) actions(t *testing.T) []SyncAction {
	t.Helper()
	actions, err := f.repo.ListSyncActions(context.Background(), f.userID, f.account, 0)
	if err != nil {
		t.Fatalf("ListSyncActions: %v", err)
	}
	return actions
}

func TestSyncActionBatchOptimisticUpdateAndCounts(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "alice")
	if unread, total := f.counts(t, f.inbox); unread != 3 || total != 3 {
		t.Fatalf("initial INBOX counters = %d/%d, want 3/3", unread, total)
	}

	// The REST spelling is normalised to the stored enum.
	if err := f.repo.ApplyBatchAction(ctx, f.userID,
		[]string{f.msgs[0].ID, f.msgs[1].ID}, "mark_read", ""); err != nil {
		t.Fatalf("ApplyBatchAction(mark_read): %v", err)
	}
	if msg := f.message(t, f.msgs[0].ID); !msg.IsRead {
		t.Fatalf("message not marked read: %+v", msg)
	}
	if unread, total := f.counts(t, f.inbox); unread != 1 || total != 3 {
		t.Fatalf("INBOX counters after mark_read = %d/%d, want 1/3", unread, total)
	}
	actions := f.actions(t)
	if len(actions) != 2 {
		t.Fatalf("queued %d actions, want 2: %+v", len(actions), actions)
	}
	for _, action := range actions {
		if action.ActionType != ActionMarkRead || action.Status != SyncActionPending ||
			action.RemoteFolder != "INBOX" || action.RemoteUID <= 0 ||
			action.UserID != f.userID || action.AccountID != f.account {
			t.Fatalf("unexpected queued action: %+v", action)
		}
	}

	// Starring is a flag action too and must not disturb the unread counter.
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{f.msgs[2].ID}, "STAR", ""); err != nil {
		t.Fatalf("ApplyBatchAction(STAR): %v", err)
	}
	if msg := f.message(t, f.msgs[2].ID); !msg.IsStarred || msg.IsRead {
		t.Fatalf("STAR touched the wrong flags: %+v", msg)
	}
	if unread, _ := f.counts(t, f.inbox); unread != 1 {
		t.Fatalf("STAR changed unread_count to %d, want 1", unread)
	}

	// Archiving moves the message and rebalances both folders' counters.
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{f.msgs[0].ID}, "archive", f.archive); err != nil {
		t.Fatalf("ApplyBatchAction(archive): %v", err)
	}
	if msg := f.message(t, f.msgs[0].ID); msg.FolderID != f.archive {
		t.Fatalf("message not archived: %+v", msg)
	}
	if unread, total := f.counts(t, f.inbox); unread != 1 || total != 2 {
		t.Fatalf("INBOX counters after archive = %d/%d, want 1/2", unread, total)
	}
	if unread, total := f.counts(t, f.archive); unread != 0 || total != 1 {
		t.Fatalf("Archive counters = %d/%d, want 0/1", unread, total)
	}
	var moveAction *SyncAction
	for _, action := range f.actions(t) {
		if action.ActionType == ActionArchive {
			moveAction = &action
		}
	}
	if moveAction == nil || moveAction.TargetRemoteFolder != "Archive" ||
		moveAction.RemoteFolder != "INBOX" {
		t.Fatalf("archive action not queued with both mailboxes: %+v", moveAction)
	}

	// A permanent delete drops the row and the counters with it.
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{f.msgs[1].ID}, "delete_permanently", ""); err != nil {
		t.Fatalf("ApplyBatchAction(delete_permanently): %v", err)
	}
	if _, err := f.repo.GetMessage(ctx, f.userID, f.msgs[1].ID); err == nil {
		t.Fatal("permanently deleted message is still stored")
	}
	if unread, total := f.counts(t, f.inbox); unread != 1 || total != 1 {
		t.Fatalf("INBOX counters after delete = %d/%d, want 1/1", unread, total)
	}
}

func TestSyncActionBatchMergesMutuallyExclusiveActions(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "alice")
	id := f.msgs[0].ID

	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{id}, "mark_read", ""); err != nil {
		t.Fatalf("ApplyBatchAction(mark_read): %v", err)
	}
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{id}, "mark_unread", ""); err != nil {
		t.Fatalf("ApplyBatchAction(mark_unread): %v", err)
	}
	actions := f.actions(t)
	if len(actions) != 1 {
		t.Fatalf("read/unread pair left %d rows, want 1: %+v", len(actions), actions)
	}
	if actions[0].ActionType != ActionMarkUnread || actions[0].Status != SyncActionPending {
		t.Fatalf("merged action = %+v, want a single pending MARK_UNREAD", actions[0])
	}
	if msg := f.message(t, id); msg.IsRead {
		t.Fatalf("local state must follow the latest action: %+v", msg)
	}
	if unread, _ := f.counts(t, f.inbox); unread != 3 {
		t.Fatalf("unread_count = %d, want 3 after the merge", unread)
	}

	// Star/unstar merges the same way, and a move replaces a queued move.
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{id}, "star", ""); err != nil {
		t.Fatalf("ApplyBatchAction(star): %v", err)
	}
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{id}, "unstar", ""); err != nil {
		t.Fatalf("ApplyBatchAction(unstar): %v", err)
	}
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{id}, "trash", f.trash); err != nil {
		t.Fatalf("ApplyBatchAction(trash): %v", err)
	}
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{id}, "move", f.archive); err != nil {
		t.Fatalf("ApplyBatchAction(move): %v", err)
	}
	actions = f.actions(t)
	if len(actions) != 3 {
		t.Fatalf("got %d queued rows, want 3 (unread, unstar, move): %+v", len(actions), actions)
	}
	if actions[0].ActionType != ActionMove || actions[0].TargetRemoteFolder != "Archive" {
		t.Fatalf("latest move action = %+v, want MOVE to Archive", actions[0])
	}
	if msg := f.message(t, id); msg.FolderID != f.archive || msg.IsStarred {
		t.Fatalf("local state after move = %+v", msg)
	}
}

func TestSyncActionBatchIsAtomicAndUserScoped(t *testing.T) {
	ctx := context.Background()
	alice := newSyncFixture(t, "alice")
	bob := newSyncFixture(t, "bob")

	// One foreign id in the batch rolls the whole transaction back.
	err := alice.repo.ApplyBatchAction(ctx, alice.userID,
		[]string{alice.msgs[0].ID, bob.msgs[0].ID}, "mark_read", "")
	wantErr(t, err, ErrNotFound)
	if msg := alice.message(t, alice.msgs[0].ID); msg.IsRead {
		t.Fatalf("partial batch was applied: %+v", msg)
	}
	if actions := alice.actions(t); len(actions) != 0 {
		t.Fatalf("rolled back batch left %d queued actions", len(actions))
	}
	if unread, _ := alice.counts(t, alice.inbox); unread != 3 {
		t.Fatalf("rolled back batch changed unread_count to %d", unread)
	}

	// Bob cannot act on Alice's messages, nor move into Alice's folders.
	wantErr(t, bob.repo.ApplyBatchAction(ctx, bob.userID,
		[]string{alice.msgs[1].ID}, "mark_read", ""), ErrNotFound)
	wantErr(t, bob.repo.ApplyBatchAction(ctx, bob.userID,
		[]string{bob.msgs[0].ID}, "move", alice.archive), ErrNotFound)
	if msg := bob.message(t, bob.msgs[0].ID); msg.FolderID != bob.inbox {
		t.Fatalf("cross-tenant move changed bob's message: %+v", msg)
	}

	// Argument validation.
	for _, tc := range []struct {
		userID string
		ids    []string
		action string
		target string
	}{
		{"", []string{alice.msgs[0].ID}, "mark_read", ""},
		{alice.userID, nil, "mark_read", ""},
		{alice.userID, []string{"  "}, "mark_read", ""},
		{alice.userID, []string{alice.msgs[0].ID}, "explode", ""},
		{alice.userID, []string{alice.msgs[0].ID}, "move", ""},
	} {
		wantErr(t, alice.repo.ApplyBatchAction(ctx, tc.userID, tc.ids, tc.action, tc.target),
			ErrInvalidArgument)
	}
}

func TestSyncActionQueueClaimAndRetry(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "alice")
	ids := []string{f.msgs[0].ID, f.msgs[1].ID, f.msgs[2].ID}
	if err := f.repo.ApplyBatchAction(ctx, f.userID, ids, "mark_read", ""); err != nil {
		t.Fatalf("ApplyBatchAction: %v", err)
	}

	claimed, err := f.repo.ClaimPendingActions(ctx, f.userID, f.account, 2)
	if err != nil {
		t.Fatalf("ClaimPendingActions: %v", err)
	}
	if len(claimed) != 2 || claimed[0].Status != SyncActionProcessing {
		t.Fatalf("claimed = %+v, want 2 processing rows", claimed)
	}
	// A second claim must not hand out the rows already in flight.
	rest, err := f.repo.ClaimPendingActions(ctx, f.userID, f.account, 10)
	if err != nil || len(rest) != 1 {
		t.Fatalf("second claim = %+v, %v, want 1 row", rest, err)
	}

	if err := f.repo.MarkActionDone(ctx, f.userID, claimed[0].ID); err != nil {
		t.Fatalf("MarkActionDone: %v", err)
	}
	if err := f.repo.MarkActionFailed(ctx, f.userID, claimed[1].ID, "imap: mailbox busy"); err != nil {
		t.Fatalf("MarkActionFailed: %v", err)
	}
	actions := f.actions(t)
	if len(actions) != 2 {
		t.Fatalf("queue holds %d rows after done+failed, want 2: %+v", len(actions), actions)
	}
	var failed *SyncAction
	for _, action := range actions {
		if action.ID == claimed[1].ID {
			failed = &action
		}
	}
	if failed == nil || failed.Status != SyncActionFailed || failed.RetryCount != 1 ||
		failed.LastError != "imap: mailbox busy" {
		t.Fatalf("failed action = %+v", failed)
	}

	// A failed row is retried by the next claim, with its retry_count kept. The
	// row claimed above is still 'processing', so only the failed one returns.
	retried, err := f.repo.ClaimPendingActions(ctx, f.userID, f.account, 10)
	if err != nil || len(retried) != 1 || retried[0].ID != claimed[1].ID {
		t.Fatalf("retry claim = %+v, %v, want the failed row only", retried, err)
	}
	if retried[0].RetryCount != 1 {
		t.Fatalf("retry lost the retry_count: %+v", retried[0])
	}

	// Another tenant can neither claim nor close Alice's actions.
	if other, err := f.repo.ClaimPendingActions(ctx, "someone-else", f.account, 10); err != nil || len(other) != 0 {
		t.Fatalf("foreign claim = %+v, %v, want none", other, err)
	}
	wantErr(t, f.repo.MarkActionDone(ctx, "someone-else", claimed[1].ID), ErrNotFound)
	wantErr(t, f.repo.MarkActionFailed(ctx, "someone-else", claimed[1].ID, "x"), ErrNotFound)
	wantErr(t, f.repo.MarkActionDone(ctx, f.userID, 0), ErrInvalidArgument)
	wantErr(t, f.repo.MarkActionFailed(ctx, "", claimed[1].ID, "x"), ErrInvalidArgument)
	_, err = f.repo.ClaimPendingActions(ctx, "", f.account, 1)
	wantErr(t, err, ErrInvalidArgument)
}
