package repository

import (
	"context"
	"testing"
)

func TestAISettingsCRUDAndDefaults(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")

	_, err := repo.GetAISettings(ctx, alice.ID)
	wantErr(t, err, ErrNotFound)

	if err := repo.UpsertAISettings(ctx, alice.ID, &AISettings{}); err != nil {
		t.Fatalf("UpsertAISettings defaults: %v", err)
	}
	got, err := repo.GetAISettings(ctx, alice.ID)
	if err != nil {
		t.Fatalf("GetAISettings: %v", err)
	}
	if got.Classify.Provider != "jev" || got.Translate.Provider != "openai" || got.KeyVersion != 1 || got.DailyLimit != 500 {
		t.Fatalf("unexpected defaults: %+v", got)
	}

	got.Classify = AIGroupSettings{
		Provider: "openai", Preset: "deepseek", BaseURL: "https://api.deepseek.com/v1",
		Model: "deepseek-chat", EncryptedKey: "enc-c", EncryptedDEK: "dek-c", Configured: true,
	}
	got.ClassifyEnabled = true
	if err := repo.UpsertAISettings(ctx, alice.ID, got); err != nil {
		t.Fatalf("UpsertAISettings update classify: %v", err)
	}
	after, err := repo.GetAISettings(ctx, alice.ID)
	if err != nil {
		t.Fatalf("GetAISettings after update: %v", err)
	}
	if after.Classify.Model != "deepseek-chat" || !after.Classify.Configured || !after.ClassifyEnabled {
		t.Fatalf("classify not updated: %+v", after.Classify)
	}
	if after.Translate.Provider != "openai" || after.Translate.Configured {
		t.Fatalf("translate should remain unchanged: %+v", after.Translate)
	}

	if err := repo.DeleteAISettings(ctx, alice.ID); err != nil {
		t.Fatalf("DeleteAISettings: %v", err)
	}
	_, err = repo.GetAISettings(ctx, alice.ID)
	wantErr(t, err, ErrNotFound)
}

func TestAISettingsUsageAndIsolation(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")

	if err := repo.UpsertAISettings(ctx, alice.ID, &AISettings{ClassifyEnabled: true}); err != nil {
		t.Fatalf("UpsertAISettings alice: %v", err)
	}
	_, err := repo.GetAISettings(ctx, bob.ID)
	wantErr(t, err, ErrNotFound)

	n, err := repo.AIUsageToday(ctx, alice.ID, "2026-11-13")
	if err != nil || n != 0 {
		t.Fatalf("AIUsageToday = %d, %v; want 0", n, err)
	}
	for want := 1; want <= 3; want++ {
		got, err := repo.IncrementAIUsage(ctx, alice.ID, "2026-11-13")
		if err != nil || got != want {
			t.Fatalf("IncrementAIUsage = %d, %v; want %d", got, err, want)
		}
	}
	if got, err := repo.IncrementAIUsage(ctx, alice.ID, "2026-11-14"); err != nil || got != 1 {
		t.Fatalf("next day IncrementAIUsage = %d, %v; want 1", got, err)
	}
	if got, err := repo.AIUsageToday(ctx, bob.ID, "2026-11-13"); err != nil || got != 0 {
		t.Fatalf("bob AIUsageToday = %d, %v; want 0", got, err)
	}
}

func TestAISettingsClassifyQueueAndCategories(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")

	if err := repo.UpsertAISettings(ctx, alice.ID, &AISettings{
		Classify:        AIGroupSettings{Provider: "jev", Configured: true},
		ClassifyEnabled: true,
	}); err != nil {
		t.Fatalf("UpsertAISettings alice: %v", err)
	}
	if err := repo.UpsertAISettings(ctx, bob.ID, &AISettings{
		Classify:        AIGroupSettings{Provider: "jev", Configured: true},
		ClassifyEnabled: false,
	}); err != nil {
		t.Fatalf("UpsertAISettings bob: %v", err)
	}

	users, err := repo.ListAIClassifyUsers(ctx)
	if err != nil || len(users) != 1 || users[0] != alice.ID {
		t.Fatalf("ListAIClassifyUsers = %v, %v; want [%s]", users, err, alice.ID)
	}

	acc, err := repo.CreateAccount(ctx, alice.ID, sampleAccount(t, make([]byte, 32), "a@163.com"))
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	folders := []NewFolder{
		{RemoteName: "INBOX", DisplayName: "INBOX", Role: "inbox"},
		{RemoteName: "Sent", DisplayName: "Sent", Role: "sent"},
		{RemoteName: "Trash", DisplayName: "Trash", Role: "trash"},
	}
	fList, err := repo.UpsertFolders(ctx, alice.ID, acc.ID, folders)
	if err != nil {
		t.Fatalf("UpsertFolders: %v", err)
	}
	fmap := make(map[string]string, len(fList))
	for _, f := range fList {
		fmap[f.RemoteName] = f.ID
	}

	msgs := []MessageHeader{
		{AccountID: acc.ID, FolderID: fmap["INBOX"], ThreadID: "t-1", RemoteUID: 1, Subject: "Hello", ReceivedAt: 2000},
		{AccountID: acc.ID, FolderID: fmap["INBOX"], ThreadID: "t-2", RemoteUID: 2, Subject: "Old", ReceivedAt: 500},
		{AccountID: acc.ID, FolderID: fmap["Sent"], ThreadID: "t-3", RemoteUID: 3, Subject: "Sent", ReceivedAt: 3000},
		{AccountID: acc.ID, FolderID: fmap["Trash"], ThreadID: "t-4", RemoteUID: 4, Subject: "Trash", ReceivedAt: 3000},
	}
	var firstID string
	for i, m := range msgs {
		ins, err := repo.InsertMessage(ctx, alice.ID, m)
		if err != nil {
			t.Fatalf("InsertMessage %d: %v", i, err)
		}
		if i == 0 {
			firstID = ins.ID
		}
	}

	cands, err := repo.ListUnclassifiedMessages(ctx, alice.ID, 1000, 10)
	if err != nil || len(cands) != 1 || cands[0].ID != firstID {
		t.Fatalf("ListUnclassifiedMessages = %+v, %v; want [%s]", cands, err, firstID)
	}

	wantErr(t, repo.SetMessageAICategory(ctx, alice.ID, firstID, "bogus"), ErrInvalidArgument)
	wantErr(t, repo.SetMessageAICategory(ctx, bob.ID, firstID, AICategoryImportant), ErrNotFound)

	if err := repo.SetMessageAICategory(ctx, alice.ID, firstID, AICategoryOTP); err != nil {
		t.Fatalf("SetMessageAICategory: %v", err)
	}
	cands, err = repo.ListUnclassifiedMessages(ctx, alice.ID, 1000, 10)
	if err != nil || len(cands) != 0 {
		t.Fatalf("ListUnclassifiedMessages after classify = %+v, %v; want []", cands, err)
	}
}
