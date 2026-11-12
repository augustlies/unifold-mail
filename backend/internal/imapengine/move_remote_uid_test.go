package imapengine

import (
	"context"
	"fmt"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// addRemote stores one message with its own Message-ID in mailbox.
func (f *moveFixture) addRemote(mailbox, tag string) uint32 {
	raw := fmt.Sprintf("Message-ID: <%s@example.com>\r\nSubject: %s\r\n\r\nbody %s\r\n", tag, tag, tag)
	return f.server.AddMessage(mailbox, fakemail.Message{
		Subject: tag, From: "billing@example.com", To: "alice@example.com", Raw: []byte(raw),
	})
}

func (f *moveFixture) localUID(t *testing.T, messageID string) (string, int64) {
	t.Helper()
	var folderID string
	var uid int64
	if err := f.sqlDB.QueryRow(`SELECT folder_id, remote_uid FROM messages WHERE user_id = ? AND id = ?`,
		f.userID, messageID).Scan(&folderID, &uid); err != nil {
		t.Fatalf("read message %s: %v", messageID, err)
	}
	return folderID, uid
}

func containsUID(uids []uint32, want uint32) bool {
	for _, uid := range uids {
		if uid == want {
			return true
		}
	}
	return false
}

// TestReviewMoveIntoFolderWithSameUID moves a message into a folder that already
// stores another message with the same numeric UID: UIDs are folder-local, so
// the local move must not trip UNIQUE(folder_id, remote_uid).
func TestReviewMoveIntoFolderWithSameUID(t *testing.T) {
	f := newMoveFixture(t, fakemail.Config{})
	f.seedMailbox(t, 1)
	f.addRemote("Archive", "already-archived")
	folders := f.syncFolders(t)
	inbox, archive := folders["INBOX"], folders["Archive"]
	ids := f.messageIDs(t, inbox.ID)
	if len(ids) != 1 || len(f.messageIDs(t, archive.ID)) != 1 {
		t.Fatalf("INBOX=%v Archive=%v", ids, f.messageIDs(t, archive.ID))
	}
	if err := f.repo.ApplyBatchAction(context.Background(), f.userID, ids, repository.ActionArchive, archive.ID); err != nil {
		t.Fatalf("ApplyBatchAction ARCHIVE: %v", err)
	}
	if got := f.messageIDs(t, archive.ID); len(got) != 2 {
		t.Fatalf("Archive holds %d local messages, want 2", len(got))
	}
	if done := f.runActions(t); done != 1 {
		t.Fatalf("delivered %d actions, want 1", done)
	}
}

// TestReviewMoveAdoptsDestinationUID checks that, after the remote move, the
// local row carries the UID the message has in the target folder, so the next
// sync of that folder does not insert it a second time.
func TestReviewMoveAdoptsDestinationUID(t *testing.T) {
	for _, profile := range moveFallbackProfiles {
		t.Run(profile.name, func(t *testing.T) {
			f := newMoveFixture(t, profile.cfg)
			f.server.AddMailbox("INBOX", nil, 1)
			f.server.AddMailbox("Archive", []string{`\Archive`}, 1)
			f.server.AddMailbox("Trash", []string{`\Trash`}, 1)
			for i := 1; i <= 3; i++ {
				f.addRemote("INBOX", fmt.Sprintf("inbox-%d", i))
			}
			f.addRemote("Archive", "already-archived")
			folders := f.syncFolders(t)
			inbox, archive := folders["INBOX"], folders["Archive"]
			ids := f.messageIDs(t, inbox.ID)
			moved := ids[2]
			if err := f.repo.ApplyBatchAction(context.Background(), f.userID, []string{moved}, repository.ActionArchive, archive.ID); err != nil {
				t.Fatalf("ApplyBatchAction ARCHIVE: %v", err)
			}
			if done := f.runActions(t); done != 1 {
				t.Fatalf("delivered %d actions, want 1", done)
			}
			remote := f.remoteUIDs(t, "Archive")
			if len(remote) != 2 {
				t.Fatalf("remote Archive = %v, want 2 messages", remote)
			}
			f.syncFolders(t)
			if got := f.messageIDs(t, archive.ID); len(got) != len(remote) {
				t.Fatalf("Archive holds %d local messages after sync, remote holds %d", len(got), len(remote))
			}
			folderID, uid := f.localUID(t, moved)
			if folderID != archive.ID || uid != int64(remote[1]) {
				t.Fatalf("moved message stored as folder=%s uid=%d, want folder=%s uid=%d",
					folderID, uid, archive.ID, remote[1])
			}
		})
	}
}

// TestReviewDeleteAfterMoveSparesInnocentMail moves a message into a folder
// where, before the remote move lands, another client filed mail whose UID
// equals the moved message's old INBOX UID. Permanently deleting the moved
// message afterwards must never expunge that unrelated message.
func TestReviewDeleteAfterMoveSparesInnocentMail(t *testing.T) {
	for _, profile := range moveFallbackProfiles {
		t.Run(profile.name, func(t *testing.T) {
			ctx := context.Background()
			f := newMoveFixture(t, profile.cfg)
			f.server.AddMailbox("INBOX", nil, 1)
			f.server.AddMailbox("Archive", []string{`\Archive`}, 1)
			f.server.AddMailbox("Trash", []string{`\Trash`}, 1)
			for i := 1; i <= 3; i++ {
				f.addRemote("INBOX", fmt.Sprintf("inbox-%d", i))
			}
			folders := f.syncFolders(t)
			inbox, archive := folders["INBOX"], folders["Archive"]
			moved := f.messageIDs(t, inbox.ID)[2]
			_, oldUID := f.localUID(t, moved)
			if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{moved}, repository.ActionArchive, archive.ID); err != nil {
				t.Fatalf("ApplyBatchAction ARCHIVE: %v", err)
			}
			var innocent uint32
			for i := 1; i <= 3; i++ {
				uid := f.addRemote("Archive", fmt.Sprintf("other-client-%d", i))
				if int64(uid) == oldUID {
					innocent = uid
				}
			}
			if innocent == 0 {
				t.Fatalf("fixture: no Archive message took old uid %d", oldUID)
			}
			if done := f.runActions(t); done != 1 {
				t.Fatalf("delivered %d archive actions, want 1", done)
			}
			// Without COPYUID the moved row learns its Archive UID on this sync.
			f.syncFolders(t)
			if folderID, uid := f.localUID(t, moved); folderID != archive.ID || uid <= 0 {
				t.Fatalf("moved message stored as folder=%s uid=%d, want Archive with a real uid", folderID, uid)
			}
			if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{moved}, repository.ActionDeletePermanently, ""); err != nil {
				t.Fatalf("ApplyBatchAction DELETE_PERMANENTLY: %v", err)
			}
			if done := f.runActions(t); done != 1 {
				t.Fatalf("delivered %d delete actions, want 1", done)
			}
			if left := f.pendingActions(t); len(left) != 0 {
				t.Fatalf("actions left in queue: %+v", left)
			}
			remote := f.remoteUIDs(t, "Archive")
			if !containsUID(remote, innocent) {
				t.Fatalf("unrelated Archive uid %d was deleted; remote Archive = %v", innocent, remote)
			}
			got := f.remoteSubjects(t, "Archive")
			if len(got) != 3 {
				t.Fatalf("remote Archive = %v, want only the three other-client messages", got)
			}
			for uid, subject := range got {
				if subject == "inbox-3" {
					t.Fatalf("moved message (uid %d) was not deleted; remote Archive = %v", uid, got)
				}
			}
		})
	}
}
