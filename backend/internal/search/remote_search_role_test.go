package search

import (
	"context"
	"strings"
	"testing"

	"github.com/emersion/go-imap/v2"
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
	server.AddMailbox("[Gmail]/Sent Mail", nil, 1)
	for _, mailbox := range []string{"INBOX", "Work", "[Gmail]/Trash", "[Gmail]/Junk"} {
		server.AddMailbox(mailbox, nil, 1)
		flags := []string(nil)
		if mailbox == "INBOX" {
			flags = []string{string(imap.FlagSeen)}
		}
		server.AddMessage(mailbox, fakemail.Message{
			Raw:     []byte("Message-ID: <role-" + mailboxID(mailbox) + "@example.com>\r\nSubject: " + remoteRoleSubject + "\r\n\r\n"),
			Subject: remoteRoleSubject, From: "Bob <bob@example.com>", To: "alice@gmail.com",
			XGMMsgID: "gm-" + mailboxID(mailbox), Flags: flags,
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

// TestRemoteSearchRoleSkipsTrashAndJunk proves a remote pass includes ordinary
// folders by default while hiding Trash and Junk.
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
	if len(result.Messages) != 2 {
		t.Fatalf("remote hits = %v, want INBOX and Work only", subjects(result.Messages))
	}
	if !hitIn(result.Messages, f.inboxID, "inbox") || !hitIn(result.Messages, f.workID, "custom") {
		t.Fatalf("remote hits = %+v, want INBOX and Work locations", result.Messages)
	}
	for _, hit := range result.Messages {
		for _, loc := range hit.Locations {
			if loc.FolderRole == "trash" || loc.FolderRole == "junk" {
				t.Fatalf("remote pass surfaced a hidden folder: %+v", hit.Locations)
			}
		}
	}
}

func TestRemoteSearchRoleExplicitInbox(t *testing.T) {
	ctx := context.Background()
	f := newRemoteRoleFixture(t)
	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: remoteRoleSubject, Remote: true, AccountID: f.gmailID, FolderRole: "inbox",
	})
	if err != nil {
		t.Fatalf("SearchMessages(remote, inbox): %v", err)
	}
	if len(result.Messages) != 1 || !hitIn(result.Messages, f.inboxID, "inbox") {
		t.Fatalf("remote inbox hits = %+v, want only INBOX", result.Messages)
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
	if len(result.Messages) != 1 || !hitIn(result.Messages, f.trashID, "trash") {
		t.Fatalf("remote trash hits = %+v, want only the Trash copy", result.Messages)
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
	if len(result.Messages) != 1 || !hitIn(result.Messages, f.junkID, "junk") {
		t.Fatalf("remote folder-id hits = %+v, want only the Junk copy", result.Messages)
	}

	mismatched, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: remoteRoleSubject, Remote: true, AccountID: f.gmailID,
		FolderID: f.junkID, FolderRole: "trash",
	})
	if err != nil {
		t.Fatalf("SearchMessages(remote, mismatched folder filters): %v", err)
	}
	if len(mismatched.Messages) != 0 {
		t.Fatalf("mismatched folder filters returned %v, want no results", subjects(mismatched.Messages))
	}
}

func TestRemoteSearchRoleInboxUnreadOnlySkipsSeen(t *testing.T) {
	ctx := context.Background()
	f := newRemoteRoleFixture(t)
	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: remoteRoleSubject, Remote: true, AccountID: f.gmailID,
		FolderRole: "inbox", UnreadOnly: true,
	})
	if err != nil {
		t.Fatalf("SearchMessages(remote, inbox unread): %v", err)
	}
	if len(result.Messages) != 0 {
		t.Fatalf("remote unread inbox hits = %+v, want none for Seen INBOX message", result.Messages)
	}
}

func TestRemoteSearchCategorySkipsUncategorizedHits(t *testing.T) {
	ctx := context.Background()
	f := newRemoteRoleFixture(t)
	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: remoteRoleSubject, Remote: true, AccountID: f.gmailID, Category: "billing",
	})
	if err != nil {
		t.Fatalf("SearchMessages(remote, billing): %v", err)
	}
	if len(result.Messages) != 0 {
		t.Fatalf("remote billing hits = %+v, want none for uncategorized messages", result.Messages)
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
