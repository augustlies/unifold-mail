package imapengine

import (
	"context"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

func TestSyncInboxFallsBackToFullDiscovery(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	if err := f.worker.SyncInbox(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncInbox: %v", err)
	}
	folder, err := f.repo.FolderByRole(ctx, f.userID, f.accountID, "inbox")
	if err != nil {
		t.Fatalf("inbox after fallback sync: %v", err)
	}
	if folder.TotalCount != 1 {
		t.Fatalf("inbox total_count = %d, want 1", folder.TotalCount)
	}
}

func TestSyncInboxLeavesOtherFoldersForPeriodicSync(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	f.server.AddMailbox("Projects", nil, 1)
	f.server.AddMessage("Projects", fakemail.Message{
		Raw:     []byte("Message-ID: <project-old@example.com>\r\nSubject: old\r\n\r\n"),
		Subject: "old", From: "Bob <bob@example.com>", To: "alice@gmail.com",
	})
	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("initial SyncAccount: %v", err)
	}

	f.server.AddMessage("INBOX", fakemail.Message{
		Raw:     []byte("Message-ID: <inbox-new@example.com>\r\nSubject: inbox new\r\n\r\n"),
		Subject: "inbox new", From: "Bob <bob@example.com>", To: "alice@gmail.com",
	})
	f.server.AddMessage("Projects", fakemail.Message{
		Raw:     []byte("Message-ID: <project-new@example.com>\r\nSubject: project new\r\n\r\n"),
		Subject: "project new", From: "Bob <bob@example.com>", To: "alice@gmail.com",
	})
	if err := f.worker.SyncInbox(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncInbox: %v", err)
	}

	folders, err := f.repo.ListFoldersByAccount(ctx, f.userID, f.accountID)
	if err != nil {
		t.Fatalf("ListFoldersByAccount: %v", err)
	}
	byName := make(map[string]repository.Folder, len(folders))
	for _, folder := range folders {
		byName[folder.RemoteName] = folder
	}
	if got := byName["INBOX"].TotalCount; got != 2 {
		t.Fatalf("INBOX total_count = %d, want 2", got)
	}
	if got := byName["Projects"].TotalCount; got != 1 {
		t.Fatalf("Projects total_count = %d, want 1 until full sync", got)
	}
}
