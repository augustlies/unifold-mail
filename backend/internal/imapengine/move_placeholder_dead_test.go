package imapengine

import (
	"context"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// archiveAndStar seeds INBOX with one message carrying Message-ID
// <invoice@example.com>, archives it locally and stars it while it still
// carries the move placeholder. It returns the local id and the folders.
func archiveAndStar(t *testing.T, f *moveFixture) (string, repository.Folder, repository.Folder) {
	t.Helper()
	ctx := context.Background()
	f.server.AddMailbox("INBOX", nil, 1)
	f.server.AddMailbox("Archive", []string{`\Archive`}, 1)
	f.server.AddMailbox("Trash", []string{`\Trash`}, 1)
	f.addRemote("INBOX", "invoice")
	folders := f.syncFolders(t)
	inbox, archive := folders["INBOX"], folders["Archive"]
	ids := f.messageIDs(t, inbox.ID)
	if len(ids) != 1 {
		t.Fatalf("INBOX holds %d local messages, want 1", len(ids))
	}
	if err := f.repo.ApplyBatchAction(ctx, f.userID, ids, repository.ActionArchive, archive.ID); err != nil {
		t.Fatalf("ApplyBatchAction ARCHIVE: %v", err)
	}
	if err := f.repo.ApplyBatchAction(ctx, f.userID, ids, repository.ActionStar, ""); err != nil {
		t.Fatalf("ApplyBatchAction STAR: %v", err)
	}
	return ids[0], inbox, archive
}

// TestReviewMoveDeadCopyFailureRestoresSource drives a move whose COPY the
// server rejects until the action turns 'dead'. The remote message never left
// INBOX, so the local row must go back to INBOX under its original UID: it may
// neither be deleted (data loss) nor adopt the UID of another message that
// happens to arrive in Archive with the same Message-ID. The star queued on the
// placeholder must follow the message back and still be delivered.
func TestReviewMoveDeadCopyFailureRestoresSource(t *testing.T) {
	for _, tc := range []struct {
		name    string
		foreign bool // another client files a message with the same Message-ID into Archive
	}{
		{name: "no arrival"},
		{name: "foreign copy in Archive", foreign: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newMoveFixture(t, noCopyUID)
			moved, inbox, archive := archiveAndStar(t, f)
			f.server.FailNextCopies(repository.SyncActionMaxRetries)
			for i := 0; i < repository.SyncActionMaxRetries; i++ {
				if done := f.runActions(t); done != 0 {
					t.Fatalf("pass %d delivered %d actions, want 0 (COPY rejected)", i+1, done)
				}
			}
			var dead int
			for _, action := range f.pendingActions(t) {
				if action.ActionType == repository.ActionArchive && action.Status == repository.SyncActionDead {
					dead++
				}
			}
			if dead != 1 {
				t.Fatalf("queue = %+v, want the archive action dead", f.pendingActions(t))
			}
			if got := f.remoteSubjects(t, "INBOX"); len(got) != 1 || got[1] != "invoice" {
				t.Fatalf("remote INBOX = %v, want the message untouched at uid 1", got)
			}
			if tc.foreign {
				f.addRaw("Archive", "other client", "Message-ID: <invoice@example.com>\r\n")
			}
			f.syncFolders(t)
			if folderID, uid := f.localUID(t, moved); folderID != inbox.ID || uid != 1 {
				t.Fatalf("message stored as folder=%s uid=%d, want INBOX uid 1", folderID, uid)
			}
			if got := f.subjectOf(t, moved); got != "invoice" {
				t.Fatalf("local message subject = %q, want invoice", got)
			}
			f.assertMirrors(t, inbox.ID, "INBOX")
			f.assertMirrors(t, archive.ID, "Archive")
			if done := f.runActions(t); done != 1 {
				t.Fatalf("delivered %d actions after the rollback, want the star", done)
			}
			if !f.hasRemoteFlag(t, "INBOX", 1, `\Flagged`) {
				t.Fatalf("star was not delivered to the INBOX message")
			}
			left := f.pendingActions(t)
			if len(left) != 1 || left[0].ActionType != repository.ActionArchive || left[0].Status != repository.SyncActionDead {
				t.Fatalf("queue = %+v, want only the dead archive action", left)
			}
		})
	}
}

// TestReviewMoveDeliveredCopySettlesPlaceholder is the counterpart: the move is
// delivered (COPY without COPYUID), so the next sync of Archive adopts the
// arrival by Message-ID, and the star queued on the placeholder is replayed on
// the real Archive UID.
func TestReviewMoveDeliveredCopySettlesPlaceholder(t *testing.T) {
	f := newMoveFixture(t, noCopyUID)
	moved, inbox, archive := archiveAndStar(t, f)
	if done := f.runActions(t); done != 1 {
		t.Fatalf("delivered %d actions, want the archive", done)
	}
	if got := f.remoteSubjects(t, "INBOX"); len(got) != 0 {
		t.Fatalf("remote INBOX = %v, want empty after the move", got)
	}
	f.syncFolders(t)
	remote := f.remoteUIDs(t, "Archive")
	if len(remote) != 1 {
		t.Fatalf("remote Archive = %v, want the moved message", remote)
	}
	if folderID, uid := f.localUID(t, moved); folderID != archive.ID || uid != int64(remote[0]) {
		t.Fatalf("message stored as folder=%s uid=%d, want Archive uid %d", folderID, uid, remote[0])
	}
	f.assertMirrors(t, inbox.ID, "INBOX")
	f.assertMirrors(t, archive.ID, "Archive")
	if done := f.runActions(t); done != 1 {
		t.Fatalf("delivered %d actions after the settlement, want the star", done)
	}
	if !f.hasRemoteFlag(t, "Archive", remote[0], `\Flagged`) {
		t.Fatalf("star was not delivered to the Archive message")
	}
	if left := f.pendingActions(t); len(left) != 0 {
		t.Fatalf("actions left in queue: %+v", left)
	}
}

// TestReviewMoveQueuedActionKeepsPlaceholder is the guard of the settlement:
// while the move is still queued (pending or failed, so a Worker will replay
// it), the placeholder must stay untouched, because the server has not moved
// the message yet and the arrival of the target folder is a different message.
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

// TestReviewMoveDeadThenLaterMoveStartsFromSource trashes a message whose
// archive is still failing. When the archive turns dead, the later trash must
// be replayed from the INBOX UID the server still holds, and the message ends
// up in Trash exactly once.
func TestReviewMoveDeadThenLaterMoveStartsFromSource(t *testing.T) {
	ctx := context.Background()
	f := newMoveFixture(t, noCopyUID)
	moved, inbox, _ := archiveAndStar(t, f)
	folders := f.syncFolders(t)
	trash := folders["Trash"]
	f.server.FailNextCopies(repository.SyncActionMaxRetries)
	if done := f.runActions(t); done != 0 {
		t.Fatalf("first pass delivered %d actions, want 0", done)
	}
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{moved}, repository.ActionTrash, trash.ID); err != nil {
		t.Fatalf("ApplyBatchAction TRASH: %v", err)
	}
	for i := 1; i < repository.SyncActionMaxRetries; i++ {
		if done := f.runActions(t); done != 0 {
			t.Fatalf("pass %d delivered %d actions, want 0", i+1, done)
		}
	}
	if done := f.runActions(t); done != 2 {
		t.Fatalf("delivered %d actions after the rollback, want the star and the trash", done)
	}
	f.syncFolders(t)
	remote := f.remoteUIDs(t, "Trash")
	if len(remote) != 1 || len(f.remoteUIDs(t, "INBOX")) != 0 {
		t.Fatalf("remote Trash = %v INBOX = %v, want the message in Trash only", remote, f.remoteUIDs(t, "INBOX"))
	}
	if folderID, uid := f.localUID(t, moved); folderID != trash.ID || uid != int64(remote[0]) {
		t.Fatalf("message stored as folder=%s uid=%d, want Trash uid %d", folderID, uid, remote[0])
	}
	f.assertMirrors(t, inbox.ID, "INBOX")
	f.assertMirrors(t, trash.ID, "Trash")
}
