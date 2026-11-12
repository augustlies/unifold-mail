package imapengine

import (
	"context"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// TestReviewMoveDeadActionSettlesPlaceholder covers a move whose COPY already
// landed but whose EXPUNGE kept failing until the action turned 'dead': the
// target folder then stores the message under its real UID while the local row
// still carries the negative placeholder. A dead action is never claimed again,
// so the placeholder must be settled by the next sync of the target folder
// instead of staying forever next to the real row (a permanent duplicate).
func TestReviewMoveDeadActionSettlesPlaceholder(t *testing.T) {
	ctx := context.Background()
	f := newMoveFixture(t, noCopyUID)
	f.seedMailbox(t, 1)
	folders := f.syncFolders(t)
	inbox, archive := folders["INBOX"], folders["Archive"]
	ids := f.messageIDs(t, inbox.ID)
	if len(ids) != 1 {
		t.Fatalf("INBOX holds %d local messages, want 1", len(ids))
	}
	moved := ids[0]
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{moved}, repository.ActionArchive, archive.ID); err != nil {
		t.Fatalf("ApplyBatchAction ARCHIVE: %v", err)
	}
	// The remote move landed (the message is in Archive now) but the action
	// never completed: it exhausted its retries and turned dead.
	if _, err := f.sqlDB.Exec(`UPDATE sync_actions SET status = ?, retry_count = ? WHERE user_id = ? AND message_id = ?`,
		repository.SyncActionDead, repository.SyncActionMaxRetries, f.userID, moved); err != nil {
		t.Fatalf("mark action dead: %v", err)
	}
	f.syncFolders(t)
	f.assertMirrors(t, archive.ID, "Archive")
	if left := f.pendingActions(t); len(left) != 0 {
		t.Fatalf("actions left in queue: %+v", left)
	}
}

// TestReviewMoveDeadActionWithoutMessageIDDropsPlaceholder covers the same dead
// move for a message without a Message-ID: the placeholder cannot be matched to
// the arrival, so it is dropped and the server copy stays under its real UID.
func TestReviewMoveDeadActionWithoutMessageIDDropsPlaceholder(t *testing.T) {
	ctx := context.Background()
	f := newMoveFixture(t, noCopyUID)
	f.seedMailbox(t, 1)
	folders := f.syncFolders(t)
	inbox, archive := folders["INBOX"], folders["Archive"]
	moved := f.messageIDs(t, inbox.ID)[0]
	if _, err := f.sqlDB.Exec(`UPDATE messages SET message_id = '' WHERE user_id = ? AND id = ?`,
		f.userID, moved); err != nil {
		t.Fatalf("clear message id: %v", err)
	}
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{moved}, repository.ActionArchive, archive.ID); err != nil {
		t.Fatalf("ApplyBatchAction ARCHIVE: %v", err)
	}
	if _, err := f.sqlDB.Exec(`UPDATE sync_actions SET status = ?, retry_count = ? WHERE user_id = ? AND message_id = ?`,
		repository.SyncActionDead, repository.SyncActionMaxRetries, f.userID, moved); err != nil {
		t.Fatalf("mark action dead: %v", err)
	}
	f.syncFolders(t)
	f.assertMirrors(t, archive.ID, "Archive")
	if left := f.pendingActions(t); len(left) != 0 {
		t.Fatalf("actions left in queue: %+v", left)
	}
}

// TestReviewMoveQueuedActionKeepsPlaceholder is the guard of the fix: while the
// move is still queued (pending or failed, so a Worker will replay it), the
// placeholder must stay untouched, because the server has not moved the
// message yet and the arrival of the target folder is a different message.
func TestReviewMoveQueuedActionKeepsPlaceholder(t *testing.T) {
	ctx := context.Background()
	f := newMoveFixture(t, noCopyUID)
	f.seedMailbox(t, 1)
	folders := f.syncFolders(t)
	inbox, archive := folders["INBOX"], folders["Archive"]
	moved := f.messageIDs(t, inbox.ID)[0]
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{moved}, repository.ActionArchive, archive.ID); err != nil {
		t.Fatalf("ApplyBatchAction ARCHIVE: %v", err)
	}
	if _, err := f.sqlDB.Exec(`UPDATE sync_actions SET status = ? WHERE user_id = ? AND message_id = ?`,
		repository.SyncActionFailed, f.userID, moved); err != nil {
		t.Fatalf("mark action failed: %v", err)
	}
	f.syncFolders(t)
	folderID, uid := f.localUID(t, moved)
	if folderID != archive.ID || uid >= 0 {
		t.Fatalf("queued move: message is in %s with uid %d, want the placeholder in Archive", folderID, uid)
	}
	if left := f.pendingActions(t); len(left) != 1 {
		t.Fatalf("queued actions = %+v, want the failed move kept", left)
	}
}

// TestReviewMoveDeadActionSettlesOnIncrementalSync repeats the dead-move case on
// an already initialised folder, where the settlement runs with the previous
// UIDNext as the arrival floor.
func TestReviewMoveDeadActionSettlesOnIncrementalSync(t *testing.T) {
	ctx := context.Background()
	f := newMoveFixture(t, fakemail.Config{NoMove: true, NoUIDPlus: true})
	f.seedMailbox(t, 1)
	folders := f.syncFolders(t)
	inbox, archive := folders["INBOX"], folders["Archive"]
	moved := f.messageIDs(t, inbox.ID)[0]
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{moved}, repository.ActionArchive, archive.ID); err != nil {
		t.Fatalf("ApplyBatchAction ARCHIVE: %v", err)
	}
	if _, err := f.sqlDB.Exec(`UPDATE sync_actions SET status = ?, retry_count = ? WHERE user_id = ? AND message_id = ?`,
		repository.SyncActionDead, repository.SyncActionMaxRetries, f.userID, moved); err != nil {
		t.Fatalf("mark action dead: %v", err)
	}
	// The remote copy landed without the local side knowing: the fake server
	// files the message into Archive itself.
	f.addRemote("Archive", "invoice")
	f.syncFolders(t)
	f.assertMirrors(t, archive.ID, "Archive")
	if left := f.pendingActions(t); len(left) != 0 {
		t.Fatalf("actions left in queue: %+v", left)
	}
}
