package search

import (
	"context"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

const remoteSnippetSubject = "Remote Snippet Report"

// TestReviewRemoteSearchKeepsStoredSnippet proves a remote pass that re-stores
// an already synced message keeps the list preview the sync worker wrote: the
// remote FETCH only pulls headers, so its row carries no snippet and must not
// overwrite the stored one with an empty string.
func TestReviewRemoteSearchKeepsStoredSnippet(t *testing.T) {
	ctx := context.Background()
	f := newSearchFixture(t)
	const storedSnippet = "本地已同步的摘要，远端搜索不得清空"

	server, err := fakemail.New(fakemail.Config{Username: "alice@gmail.com", Password: "app-password"})
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	server.AddMailbox("INBOX", nil, 1)
	server.AddMailbox("Work", nil, 1)
	server.AddMailbox("[Gmail]/Sent Mail", nil, 1)
	uid := server.AddMessage("INBOX", fakemail.Message{
		Raw:     []byte("Message-ID: <snippet-keep@example.com>\r\nSubject: " + remoteSnippetSubject + "\r\n\r\n"),
		Subject: remoteSnippetSubject, From: "Bob <bob@example.com>", To: "alice@gmail.com",
	})
	manager := newManager(t, server, f.userID, f.gmailID)
	f.engine.Remote = &WorkerRemoteSearcher{Repo: f.repo,
		Managers: map[string]*imapengine.AccountConnManager{f.gmailID: manager}}

	// The sync worker already stored this message with its preview.
	local := f.insert(t, repository.MessageHeader{
		AccountID: f.gmailID, FolderID: f.inboxID, RemoteUID: int64(uid),
		MessageID: "snippet-keep@example.com", Subject: remoteSnippetSubject,
		FromName: "Bob", FromAddress: "bob@example.com", Snippet: storedSnippet,
	})

	result, err := f.engine.SearchMessages(ctx, f.userID, SearchRequest{
		Query: remoteSnippetSubject, Remote: true, AccountID: f.gmailID,
	})
	if err != nil {
		t.Fatalf("SearchMessages(remote): %v", err)
	}
	if len(result.RemoteSkipped) != 0 {
		t.Fatalf("remote pass skipped the account: %v", result.RemoteSkipped)
	}
	if !contains(result.Messages, remoteSnippetSubject) {
		t.Fatalf("remote hits = %v, want the synced message", subjects(result.Messages))
	}
	stored, err := f.repo.GetMessage(ctx, f.userID, local.ID)
	if err != nil {
		t.Fatalf("GetMessage: %v", err)
	}
	if stored.Snippet != storedSnippet {
		t.Fatalf("stored snippet = %q, want %q kept after the remote pass", stored.Snippet, storedSnippet)
	}
}
