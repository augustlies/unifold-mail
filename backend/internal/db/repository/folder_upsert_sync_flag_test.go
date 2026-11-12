package repository

import (
	"bytes"
	"context"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/crypto"
)

// TestReviewUpsertFoldersKeepsUserDisabledSync covers REVIEW-P2-02: a user who
// turns a folder's sync switch off in the settings screen must keep it off
// across rediscovery. The classifier reports SyncEnabled = true for ordinary
// folders, so a rediscovery run must not write the flag back to 1.
func TestReviewUpsertFoldersKeepsUserDisabledSync(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	kek := bytes.Repeat([]byte{5}, crypto.KeySize)
	account, err := repo.CreateAccount(ctx, alice.ID, sampleAccount(t, kek, "alice@163.com"))
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}

	// Discovery stores the ordinary folder as enabled, like the classifier does.
	folders, err := repo.UpsertFolders(ctx, alice.ID, account.ID, []NewFolder{
		{RemoteName: "INBOX", DisplayName: "INBOX", Role: "inbox", SyncEnabled: true},
		{RemoteName: "归档", DisplayName: "归档", Role: "archive", SyncEnabled: true},
	})
	if err != nil {
		t.Fatalf("UpsertFolders: %v", err)
	}
	var archiveID string
	for _, folder := range folders {
		if folder.RemoteName == "归档" {
			archiveID = folder.ID
		}
	}
	if archiveID == "" {
		t.Fatalf("archive folder missing: %+v", folders)
	}

	// The user turns the folder's sync switch off.
	disable := false
	updated, err := repo.UpdateFolderOptions(ctx, alice.ID, account.ID, archiveID, nil, &disable)
	if err != nil {
		t.Fatalf("UpdateFolderOptions: %v", err)
	}
	if updated.SyncEnabled {
		t.Fatalf("disable was not stored: %+v", updated)
	}

	// The next sync rediscovers the same folders with the classifier's flags.
	again, err := repo.UpsertFolders(ctx, alice.ID, account.ID, []NewFolder{
		{RemoteName: "INBOX", DisplayName: "INBOX", Role: "inbox", SyncEnabled: true},
		{RemoteName: "归档", DisplayName: "归档", Role: "archive", SyncEnabled: true},
	})
	if err != nil {
		t.Fatalf("rediscovery UpsertFolders: %v", err)
	}
	for _, folder := range again {
		if folder.RemoteName != "归档" {
			continue
		}
		if folder.SyncEnabled {
			t.Fatalf("rediscovery re-enabled a folder the user disabled: %+v", folder)
		}
	}
}
