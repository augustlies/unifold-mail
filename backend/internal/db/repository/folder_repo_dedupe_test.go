package repository

import (
	"bytes"
	"context"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/crypto"
)

func TestUpsertFoldersDemoted(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	kek := bytes.Repeat([]byte{6}, crypto.KeySize)
	account, err := repo.CreateAccount(ctx, alice.ID, sampleAccount(t, kek, "alice@gmail.com"))
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}

	// Simulate legacy data where two folders both had role=sent, plus a third
	// folder that the user manually reassigned to archive.
	initial, err := repo.UpsertFolders(ctx, alice.ID, account.ID, []NewFolder{
		{RemoteName: "[Gmail]/已发邮件", DisplayName: "已发邮件", Role: "sent", SyncEnabled: true},
		{RemoteName: "Sent", DisplayName: "Sent", Role: "sent", SyncEnabled: true},
		{RemoteName: "Sent Items", DisplayName: "Sent Items", Role: "archive", SyncEnabled: true},
	})
	if err != nil {
		t.Fatalf("initial UpsertFolders: %v", err)
	}
	if len(initial) != 3 {
		t.Fatalf("len(initial) = %d, want 3", len(initial))
	}

	// Rediscovery demotes "Sent" and "Sent Items" from "sent" to "custom".
	// "Sent" had role=sent so it becomes custom; "Sent Items" was manually set
	// to archive so it stays archive.
	updated, err := repo.UpsertFolders(ctx, alice.ID, account.ID, []NewFolder{
		{RemoteName: "[Gmail]/已发邮件", DisplayName: "已发邮件", Role: "sent", SyncEnabled: true},
		{RemoteName: "Sent", DisplayName: "Sent", Role: "custom", SyncEnabled: true, DemotedFrom: "sent"},
		{RemoteName: "Sent Items", DisplayName: "Sent Items", Role: "custom", SyncEnabled: true, DemotedFrom: "sent"},
	})
	if err != nil {
		t.Fatalf("rediscovery UpsertFolders: %v", err)
	}

	roles := make(map[string]string, len(updated))
	for _, f := range updated {
		roles[f.RemoteName] = f.Role
	}
	if roles["[Gmail]/已发邮件"] != "sent" {
		t.Fatalf("[Gmail]/已发邮件 role = %q, want sent", roles["[Gmail]/已发邮件"])
	}
	if roles["Sent"] != "custom" {
		t.Fatalf("Sent role = %q, want custom", roles["Sent"])
	}
	if roles["Sent Items"] != "archive" {
		t.Fatalf("Sent Items role = %q, want archive (user-assigned)", roles["Sent Items"])
	}
}
