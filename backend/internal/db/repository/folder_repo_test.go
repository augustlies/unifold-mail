package repository

import (
	"bytes"
	"context"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/crypto"
)

func TestFolderUpsertSyncStateAndIsolation(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice, bob := mustUser(t, repo, "alice"), mustUser(t, repo, "bob")
	kek := bytes.Repeat([]byte{9}, crypto.KeySize)
	account, err := repo.CreateAccount(ctx, alice.ID, sampleAccount(t, kek, "alice@gmail.com"))
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}

	// Gmail discovery: All Mail / Important arrive with sync disabled.
	folders, err := repo.UpsertFolders(ctx, alice.ID, account.ID, []NewFolder{
		{RemoteName: "INBOX", DisplayName: "INBOX", Role: "inbox", SyncEnabled: true},
		{RemoteName: "[Gmail]/All Mail", DisplayName: "All Mail", Role: "all", SyncEnabled: false},
		{RemoteName: "[Gmail]/Important", DisplayName: "Important", Role: "important", SyncEnabled: false},
		{RemoteName: "[Gmail]/Sent Mail", DisplayName: "Sent Mail", Role: "sent", SyncEnabled: true},
	})
	if err != nil {
		t.Fatalf("UpsertFolders: %v", err)
	}
	if len(folders) != 4 {
		t.Fatalf("got %d folders, want 4: %+v", len(folders), folders)
	}
	byName := make(map[string]Folder, len(folders))
	for _, folder := range folders {
		if folder.UserID != alice.ID || folder.AccountID != account.ID || folder.ID == "" {
			t.Fatalf("unexpected folder row: %+v", folder)
		}
		byName[folder.RemoteName] = folder
	}
	if byName["[Gmail]/All Mail"].SyncEnabled || byName["[Gmail]/Important"].SyncEnabled {
		t.Fatalf("Gmail duplicate labels must persist sync_enabled = 0: %+v", folders)
	}
	if !byName["INBOX"].SyncEnabled || !byName["[Gmail]/Sent Mail"].SyncEnabled {
		t.Fatalf("regular folders must stay enabled: %+v", folders)
	}

	// A second discovery run must not duplicate rows nor reset sync cursors.
	inbox := byName["INBOX"]
	if err := repo.UpdateFolderSyncState(ctx, alice.ID, inbox.ID, 1234, 99, 777); err != nil {
		t.Fatalf("UpdateFolderSyncState: %v", err)
	}
	again, err := repo.UpsertFolders(ctx, alice.ID, account.ID, []NewFolder{
		{RemoteName: "INBOX", DisplayName: "收件箱", Role: "inbox", SyncEnabled: true},
		{RemoteName: "[Gmail]/All Mail", DisplayName: "所有邮件", Role: "all", SyncEnabled: false},
	})
	if err != nil {
		t.Fatalf("second UpsertFolders: %v", err)
	}
	if len(again) != 4 {
		t.Fatalf("upsert must not duplicate folders: %+v", again)
	}
	for _, folder := range again {
		if folder.RemoteName != "INBOX" {
			continue
		}
		if folder.DisplayName != "收件箱" || folder.UIDValidity != 1234 ||
			folder.UIDNext != 99 || folder.HighestModSeq != 777 {
			t.Fatalf("upsert must refresh names but keep sync state: %+v", folder)
		}
	}

	// A user who re-enables a folder keeps it enabled across rediscovery, and a
	// folder first stored as disabled stays disabled.
	if _, err := repo.UpsertFolders(ctx, alice.ID, account.ID, []NewFolder{
		{RemoteName: "[Gmail]/All Mail", DisplayName: "All Mail", Role: "all", SyncEnabled: true},
	}); err != nil {
		t.Fatalf("re-enable UpsertFolders: %v", err)
	}
	reenabled, err := repo.UpsertFolders(ctx, alice.ID, account.ID, []NewFolder{
		{RemoteName: "[Gmail]/All Mail", DisplayName: "All Mail", Role: "all", SyncEnabled: false},
		{RemoteName: "[Gmail]/Important", DisplayName: "Important", Role: "important", SyncEnabled: false},
	})
	if err != nil {
		t.Fatalf("rediscovery UpsertFolders: %v", err)
	}
	for _, folder := range reenabled {
		switch folder.RemoteName {
		case "[Gmail]/All Mail":
			if !folder.SyncEnabled {
				t.Fatalf("upsert must not reset a user-enabled folder: %+v", folder)
			}
		case "[Gmail]/Important":
			if folder.SyncEnabled {
				t.Fatalf("upsert must not enable a disabled folder: %+v", folder)
			}
		}
	}

	// Another user can neither read nor write these folders.
	if listed, err := repo.ListFoldersByAccount(ctx, bob.ID, account.ID); err != nil || len(listed) != 0 {
		t.Fatalf("ListFoldersByAccount(bob) = %+v, %v", listed, err)
	}
	wantErr(t, repo.UpdateFolderSyncState(ctx, bob.ID, inbox.ID, 1, 1, 1), ErrNotFound)
	_, err = repo.UpsertFolders(ctx, bob.ID, account.ID, []NewFolder{{RemoteName: "INBOX"}})
	wantErr(t, err, ErrNotFound)

	// Argument validation.
	_, err = repo.UpsertFolders(ctx, alice.ID, account.ID, []NewFolder{{RemoteName: "  "}})
	wantErr(t, err, ErrInvalidArgument)
	_, err = repo.UpsertFolders(ctx, "", account.ID, nil)
	wantErr(t, err, ErrInvalidArgument)
	_, err = repo.ListFoldersByAccount(ctx, alice.ID, "")
	wantErr(t, err, ErrInvalidArgument)
	wantErr(t, repo.UpdateFolderSyncState(ctx, alice.ID, inbox.ID, -1, 0, 0), ErrInvalidArgument)
	wantErr(t, repo.UpdateFolderSyncState(ctx, alice.ID, "missing", 1, 1, 1), ErrNotFound)

	// Deleting the mailbox cascades to its folders.
	if err := repo.DeleteAccount(ctx, alice.ID, account.ID); err != nil {
		t.Fatalf("DeleteAccount: %v", err)
	}
	if listed, err := repo.ListFoldersByAccount(ctx, alice.ID, account.ID); err != nil || len(listed) != 0 {
		t.Fatalf("folders survived account deletion: %+v, %v", listed, err)
	}
}
