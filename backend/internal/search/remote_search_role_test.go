package search

import (
	"context"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// remoteRoleFixture is one mailbox whose fake IMAP server holds the same
// subject in INBOX, Trash and Junk, so a remote pass proves which folders it
// reached and which role it reported.
type remoteRoleFixture struct {
	*searchFixture
	trashID string
	junkID  string
}

const remoteRoleSubject = "Remote Role Report"

// mailboxID turns a mailbox name into a Message-ID fragment, so the copies in
// INBOX, Trash and Junk stay distinct messages instead of one deduplicated mail.
func mailboxID(mailbox string) string {
	return strings.NewReplacer("[", "", "]", "", "/", "-", " ", "-").Replace(mailbox)
}

func newRemoteRoleFixture(t *testing.T) *remoteRoleFixture {
	t.Helper()
	f := newSearchFixture(t)
	rf := &remoteRoleFixture{searchFixture: f}
	rf.trashID = f.addFolder(t, f.gmailID, "[Gmail]/Trash", "trash")
	rf.junkID = f.addFolder(t, f.gmailID, "[Gmail]/Junk", "junk")

	server, err := fakemail.New(fakemail.Config{Username: "alice@gmail.com", Password: "app-password"})
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	// Register the base fixture's other synced folders as empty mailboxes, so a
	// SELECT on them never falls back to the legacy counters of the fake server.
	server.AddMailbox("Work", nil, 1)
	server.AddMailbox("[Gmail]/Sent Mail", nil, 1)
	for _, mailbox := range []string{"INBOX", "[Gmail]/Trash", "[Gmail]/Junk"} {
		server.AddMailbox(mailbox, nil, 1)
		server.AddMessage(mailbox, fakemail.Message{
			Raw:     []byte("Message-ID: <role-" + mailboxID(mailbox) + "@example.com>\r\nSubject: " + remoteRoleSubject + "\r\n\r\n"),
			Subject: remoteRoleSubject, From: "Bob <bob@example.com>", To: "alice@gmail.com",
			XGMMsgID: "gm-" + mailboxID(mailbox),
		})
	}
	manager := newManager(t, server, f.userID, f.gmailID)
	f.engine.Remote = &WorkerRemoteSearcher{Repo: f.repo,
		Managers: map[string]*imapengine.AccountConnManager{f.gmailID: manager}}
	return rf
}

// hasLocation reports whether one location carries the folder id and role.
func hasLocation(locations []repository.MessageLocation, folderID, role string) bool {
	for _, loc := range locations {
		if loc.FolderID == folderID && loc.FolderRole == role {
			return true
		}
	}
	return false
}

// hitIn reports whether one hit carries the folder id and role.
func hitIn(messages []repository.MessageSummary, folderID, role string) bool {
	for _, msg := range messages {
		if hasLocation(msg.Locations, folderID, role) {
			return true
		}
	}
	return false
}

// roles returns the folder roles of the hits, in order.
func roles(messages []repository.MessageSummary) []string {
	out := make([]string, 0, len(messages))
	for _, msg := range messages {
		for _, loc := range msg.Locations {
			out = append(out, loc.FolderRole)
		}
	}
	return out
}

// TestRemoteSearchRoleSkipsTrashAndJunk proves a remote pass only reaches the
// INBOX by default and reports the real folder role of every hit.
func TestRemoteSearchRoleSkipsTrashAndJunk(t *testing.T) {
	ctx := context.Background()
	f := newRemoteRoleFixture(t)

	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: remoteRoleSubject, Remote: true, AccountID: f.gmailID,
	})
	if err != nil {
		t.Fatalf("SearchMessages(remote): %v", err)
	}
	if len(result.RemoteSkipped) != 0 {
		t.Fatalf("remote pass skipped the account: %v", result.RemoteSkipped)
	}
	if len(result.Messages) != 1 {
		t.Fatalf("remote hits = %v, want only the INBOX copy", subjects(result.Messages))
	}
	hit := result.Messages[0]
	if hit.Subject != remoteRoleSubject {
		t.Fatalf("hit subject = %q", hit.Subject)
	}
	if !hasLocation(hit.Locations, f.inboxID, "inbox") {
		t.Fatalf("hit locations = %+v, want the INBOX role", hit.Locations)
	}
	for _, loc := range hit.Locations {
		if loc.FolderRole == "trash" || loc.FolderRole == "junk" {
			t.Fatalf("remote pass surfaced a hidden folder: %+v", hit.Locations)
		}
	}
}

// TestRemoteSearchRoleExplicitTrash proves an explicit folder_role=trash reaches
// the Trash folder and reports the trash role instead of "inbox".
func TestRemoteSearchRoleExplicitTrash(t *testing.T) {
	ctx := context.Background()
	f := newRemoteRoleFixture(t)

	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: remoteRoleSubject, Remote: true, AccountID: f.gmailID, FolderRole: "trash",
	})
	if err != nil {
		t.Fatalf("SearchMessages(remote, trash): %v", err)
	}
	if !hitIn(result.Messages, f.trashID, "trash") {
		t.Fatalf("remote trash hits = %v roles=%v, want the Trash copy with the trash role", subjects(result.Messages), roles(result.Messages))
	}
	if hitIn(result.Messages, f.junkID, "junk") {
		t.Fatalf("folder_role=trash reached the Junk folder: roles=%v", roles(result.Messages))
	}
}

// TestRemoteSearchRoleExplicitFolderID proves naming the Junk folder reaches it
// even without asking for the junk role.
func TestRemoteSearchRoleExplicitFolderID(t *testing.T) {
	ctx := context.Background()
	f := newRemoteRoleFixture(t)

	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: remoteRoleSubject, Remote: true, AccountID: f.gmailID, FolderID: f.junkID,
	})
	if err != nil {
		t.Fatalf("SearchMessages(remote, folder id): %v", err)
	}
	if !hitIn(result.Messages, f.junkID, "junk") {
		t.Fatalf("remote junk hits = %v roles=%v, want the Junk copy with the junk role", subjects(result.Messages), roles(result.Messages))
	}
	if hitIn(result.Messages, f.trashID, "trash") {
		t.Fatalf("folder_id=junk reached the Trash folder: roles=%v", roles(result.Messages))
	}
}

// TestRemoteSearchRoleLocalHitsKeepTheirRole proves the local branch of a
// remote search still reports the stored role of a trash hit.
func TestRemoteSearchRoleLocalHitsKeepTheirRole(t *testing.T) {
	ctx := context.Background()
	f := newRemoteRoleFixture(t)
	f.insert(t, repository.MessageHeader{
		AccountID: f.gmailID, FolderID: f.trashID, RemoteUID: 9,
		MessageID: "local-trash@example.com", Subject: "已删除的季度报告",
	})

	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: "季度报告", Remote: true, AccountID: f.gmailID, FolderRole: "trash",
	})
	if err != nil {
		t.Fatalf("SearchMessages(local trash): %v", err)
	}
	if got := roles(result.Messages); len(got) != 1 || got[0] != "trash" {
		t.Fatalf("local trash roles = %v", got)
	}
}
