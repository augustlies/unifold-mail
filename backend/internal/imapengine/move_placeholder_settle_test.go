package imapengine

import (
	"context"
	"database/sql"
	"fmt"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// noCopyUID is the server profile without MOVE and UIDPLUS: COPY answers
// without a COPYUID, so the target UID of a moved message stays unknown.
var noCopyUID = fakemail.Config{NoMove: true, NoUIDPlus: true}

func (f *moveFixture) remoteSubjects(t *testing.T, mailbox string) map[uint32]string {
	t.Helper()
	box := f.server.Mailbox(mailbox)
	if box == nil {
		t.Fatalf("mailbox %q not found", mailbox)
	}
	out := make(map[uint32]string, len(box.Messages))
	for _, msg := range box.Messages {
		out[msg.UID] = msg.Subject
	}
	return out
}

func (f *moveFixture) localSubjects(t *testing.T, folderID string) map[int64]string {
	t.Helper()
	rows, err := f.sqlDB.Query(`SELECT remote_uid, subject FROM messages WHERE user_id = ? AND folder_id = ?`,
		f.userID, folderID)
	if err != nil {
		t.Fatalf("query messages: %v", err)
	}
	defer rows.Close()
	out := map[int64]string{}
	for rows.Next() {
		var uid int64
		var subject string
		if err := rows.Scan(&uid, &subject); err != nil {
			t.Fatalf("scan message: %v", err)
		}
		out[uid] = subject
	}
	return out
}

// assertMirrors checks that the local folder holds exactly the remote mailbox:
// same UIDs, and each UID carries the subject of the remote message.
func (f *moveFixture) assertMirrors(t *testing.T, folderID, mailbox string) {
	t.Helper()
	local, remote := f.localSubjects(t, folderID), f.remoteSubjects(t, mailbox)
	if len(local) != len(remote) {
		t.Fatalf("local %s = %v, remote = %v", mailbox, local, remote)
	}
	for uid, subject := range remote {
		if local[int64(uid)] != subject {
			t.Fatalf("local %s uid %d = %q, remote = %q (local %v)", mailbox, uid, local[int64(uid)], subject, local)
		}
	}
}

func (f *moveFixture) subjectOf(t *testing.T, id string) string {
	t.Helper()
	var subject string
	if err := f.sqlDB.QueryRow(`SELECT subject FROM messages WHERE user_id = ? AND id = ?`,
		f.userID, id).Scan(&subject); err != nil {
		t.Fatalf("read message %s: %v", id, err)
	}
	return subject
}

func (f *moveFixture) addRaw(mailbox, subject, header string) {
	raw := fmt.Sprintf("%sSubject: %s\r\n\r\nbody %s\r\n", header, subject, subject)
	f.server.AddMessage(mailbox, fakemail.Message{
		Subject: subject, From: "billing@example.com", To: "alice@example.com", Raw: []byte(raw),
	})
}

// TestReviewMoveWithoutCopyUIDOrMessageIDNoDuplicate moves a message without a
// Message-ID on a server that sends no COPYUID: the next sync must not keep it
// twice. The star queued on the placeholder can no longer be addressed; it must
// not stay stuck forever, nor vanish as if delivered: it is kept as 'dead' with
// the reason.
func TestReviewMoveWithoutCopyUIDOrMessageIDNoDuplicate(t *testing.T) {
	ctx := context.Background()
	f := newMoveFixture(t, noCopyUID)
	f.seedMailbox(t, 2)
	folders := f.syncFolders(t)
	inbox, archive := folders["INBOX"], folders["Archive"]
	moved := f.messageIDs(t, inbox.ID)[1]
	if _, err := f.sqlDB.Exec(`UPDATE messages SET message_id = '' WHERE user_id = ? AND id = ?`,
		f.userID, moved); err != nil {
		t.Fatalf("clear message id: %v", err)
	}
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{moved}, repository.ActionArchive, archive.ID); err != nil {
		t.Fatalf("ApplyBatchAction ARCHIVE: %v", err)
	}
	if done := f.runActions(t); done != 1 {
		t.Fatalf("delivered %d actions, want 1", done)
	}
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{moved}, repository.ActionStar, ""); err != nil {
		t.Fatalf("ApplyBatchAction STAR: %v", err)
	}
	f.syncFolders(t)
	f.assertMirrors(t, archive.ID, "Archive")
	f.assertMirrors(t, inbox.ID, "INBOX")
	left := f.pendingActions(t)
	if len(left) != 1 || left[0].ActionType != repository.ActionStar ||
		left[0].Status != repository.SyncActionDead || left[0].LastError == "" {
		t.Fatalf("queue = %+v, want the star kept as dead with a reason", left)
	}
}

// TestReviewMoveSameMessageIDNotMismatched covers Message-IDs that do not name
// one message: two moved messages sharing one, and a moved message whose
// Message-ID another client also filed into the target. No local row may end
// up with the UID of a different remote message.
func TestReviewMoveSameMessageIDNotMismatched(t *testing.T) {
	cases := []struct {
		name  string
		inbox []string // subjects, all with Message-ID <dup@example.com>
		other bool     // another client files a <dup@example.com> into Archive
	}{
		{name: "two moved", inbox: []string{"first", "second"}},
		{name: "foreign copy", inbox: []string{"mine"}, other: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			f := newMoveFixture(t, noCopyUID)
			f.server.AddMailbox("INBOX", nil, 1)
			f.server.AddMailbox("Archive", []string{`\Archive`}, 1)
			f.server.AddMailbox("Trash", []string{`\Trash`}, 1)
			for _, subject := range tc.inbox {
				f.addRaw("INBOX", subject, "Message-ID: <dup@example.com>\r\n")
			}
			folders := f.syncFolders(t)
			inbox, archive := folders["INBOX"], folders["Archive"]
			ids := f.messageIDs(t, inbox.ID)
			original := map[string]string{}
			for _, id := range ids {
				original[id] = f.subjectOf(t, id)
			}
			// Archive the later INBOX message first, so its placeholder is the
			// older one while it lands on the higher Archive UID.
			for i := len(ids) - 1; i >= 0; i-- {
				if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{ids[i]}, repository.ActionArchive, archive.ID); err != nil {
					t.Fatalf("ApplyBatchAction ARCHIVE: %v", err)
				}
				time.Sleep(5 * time.Millisecond)
			}
			if tc.other {
				f.addRaw("Archive", "other client", "Message-ID: <dup@example.com>\r\n")
			}
			if done := f.runActions(t); done != len(ids) {
				t.Fatalf("delivered %d actions, want %d", done, len(ids))
			}
			f.syncFolders(t)
			f.assertMirrors(t, archive.ID, "Archive")
			remote := f.remoteSubjects(t, "Archive")
			for id, subject := range original {
				var uid int64
				err := f.sqlDB.QueryRow(`SELECT remote_uid FROM messages WHERE user_id = ? AND id = ? AND folder_id = ?`,
					f.userID, id, archive.ID).Scan(&uid)
				if err == sql.ErrNoRows {
					continue // dropped placeholder: the server copy is stored under its own row
				}
				if err != nil {
					t.Fatalf("read message %s: %v", id, err)
				}
				if remote[uint32(uid)] != subject {
					t.Fatalf("local %q (id %s) adopted Archive uid %d, which is %q", subject, id, uid, remote[uint32(uid)])
				}
			}
			if left := f.pendingActions(t); len(left) != 0 {
				t.Fatalf("actions left in queue: %+v", left)
			}
		})
	}
}
