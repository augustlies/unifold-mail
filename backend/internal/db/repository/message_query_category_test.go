package repository

import (
	"context"
	"errors"
	"testing"
)

func seedFolder(t *testing.T, repo *Repository, userID, accountID, remoteName, role string, syncEnabled bool) string {
	t.Helper()
	folders, err := repo.UpsertFolders(context.Background(), userID, accountID,
		[]NewFolder{{RemoteName: remoteName, Role: role, SyncEnabled: syncEnabled}})
	if err != nil {
		t.Fatalf("UpsertFolders(%s): %v", remoteName, err)
	}
	for _, f := range folders {
		if f.RemoteName == remoteName {
			return f.ID
		}
	}
	t.Fatalf("UpsertFolders(%s): folder not returned", remoteName)
	return ""
}

func seedMsg(t *testing.T, repo *Repository, userID, accountID, folderID string, uid int64, msgID string, starred bool, receivedAt int64) string {
	t.Helper()
	m, err := repo.InsertMessage(context.Background(), userID, MessageHeader{
		AccountID:  accountID,
		FolderID:   folderID,
		RemoteUID:  uid,
		ThreadID:   "thr-" + msgID,
		MessageID:  msgID,
		Subject:    msgID,
		IsStarred:  starred,
		ReceivedAt: receivedAt,
	})
	if err != nil {
		t.Fatalf("InsertMessage(%s): %v", msgID, err)
	}
	return m.ID
}

func TestListMessagesCategoryFilter(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	user := mustUser(t, repo, "alice")
	kek := make([]byte, 32)
	acc, err := repo.CreateAccount(ctx, user.ID, sampleAccount(t, kek, "alice@example.com"))
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	inboxID := seedFolder(t, repo, user.ID, acc.ID, "INBOX", "inbox", true)

	mImp := seedMsg(t, repo, user.ID, acc.ID, inboxID, 1, "<imp@ex>", false, 100)
	mPromo := seedMsg(t, repo, user.ID, acc.ID, inboxID, 2, "<promo@ex>", false, 200)
	mOther := seedMsg(t, repo, user.ID, acc.ID, inboxID, 3, "<other@ex>", false, 300)

	if err := repo.SetMessageAICategory(ctx, user.ID, mImp, AICategoryImportant); err != nil {
		t.Fatalf("SetMessageAICategory: %v", err)
	}
	if err := repo.SetMessageAICategory(ctx, user.ID, mPromo, AICategoryPromo); err != nil {
		t.Fatalf("SetMessageAICategory: %v", err)
	}
	if err := repo.SetMessageAICategory(ctx, user.ID, mOther, AICategoryOther); err != nil {
		t.Fatalf("SetMessageAICategory: %v", err)
	}

	res, err := repo.ListMessages(ctx, user.ID, MessageFilter{Category: "important"})
	if err != nil {
		t.Fatalf("ListMessages(important): %v", err)
	}
	if len(res.Messages) != 1 || res.Messages[0].ID != mImp {
		t.Fatalf("got %v, want [%s]", res.Messages, mImp)
	}

	otherRes, err := repo.ListMessages(ctx, user.ID, MessageFilter{Category: "other"})
	if err != nil {
		t.Fatalf("ListMessages(other): %v", err)
	}
	if len(otherRes.Messages) != 1 || otherRes.Messages[0].ID != mOther {
		t.Fatalf("category=other got %v, want [%s]", otherRes.Messages, mOther)
	}
	if otherRes.Messages[0].AICategory != AICategoryOther {
		t.Fatalf("category=other returned ai_category=%q, want %q", otherRes.Messages[0].AICategory, AICategoryOther)
	}
	if _, err := repo.ListMessages(ctx, user.ID, MessageFilter{Category: "bogus"}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("category=bogus: got err=%v, want ErrInvalidArgument", err)
	}
}

func TestListMessagesVirtualFolderAllAndImportant(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	user := mustUser(t, repo, "alice")
	kek := make([]byte, 32)
	gmail, err := repo.CreateAccount(ctx, user.ID, sampleAccount(t, kek, "alice@gmail.com"))
	if err != nil {
		t.Fatalf("CreateAccount(gmail): %v", err)
	}
	otherAcc, err := repo.CreateAccount(ctx, user.ID, sampleAccount(t, kek, "alice@work.com"))
	if err != nil {
		t.Fatalf("CreateAccount(other): %v", err)
	}

	inboxID := seedFolder(t, repo, user.ID, gmail.ID, "INBOX", "inbox", true)
	sentID := seedFolder(t, repo, user.ID, gmail.ID, "[Gmail]/Sent Mail", "sent", true)
	archiveID := seedFolder(t, repo, user.ID, gmail.ID, "Archive", "archive", true)
	trashID := seedFolder(t, repo, user.ID, gmail.ID, "[Gmail]/Trash", "trash", true)
	junkID := seedFolder(t, repo, user.ID, gmail.ID, "[Gmail]/Spam", "junk", true)
	virtAllID := seedFolder(t, repo, user.ID, gmail.ID, "[Gmail]/All Mail", "all", false)
	virtImpID := seedFolder(t, repo, user.ID, gmail.ID, "[Gmail]/Important", "important", false)
	otherInboxID := seedFolder(t, repo, user.ID, otherAcc.ID, "INBOX", "inbox", true)

	mInbox := seedMsg(t, repo, user.ID, gmail.ID, inboxID, 1, "<inbox@gm>", true, 100)
	mSent := seedMsg(t, repo, user.ID, gmail.ID, sentID, 2, "<sent@gm>", false, 200)
	mArchive := seedMsg(t, repo, user.ID, gmail.ID, archiveID, 3, "<arch@gm>", false, 300)
	_ = seedMsg(t, repo, user.ID, gmail.ID, trashID, 4, "<trash@gm>", true, 400)
	_ = seedMsg(t, repo, user.ID, gmail.ID, junkID, 5, "<junk@gm>", false, 500)
	_ = seedMsg(t, repo, user.ID, otherAcc.ID, otherInboxID, 6, "<other@wk>", true, 600)

	if err := repo.SetMessageAICategory(ctx, user.ID, mArchive, AICategoryImportant); err != nil {
		t.Fatalf("SetMessageAICategory: %v", err)
	}

	allRes, err := repo.ListMessages(ctx, user.ID, MessageFilter{FolderID: virtAllID})
	if err != nil {
		t.Fatalf("ListMessages(virtAll): %v", err)
	}
	if len(allRes.Messages) != 3 {
		t.Fatalf("virtAll got %d messages, want 3 (inbox+sent+archive)", len(allRes.Messages))
	}

	impRes, err := repo.ListMessages(ctx, user.ID, MessageFilter{FolderID: virtImpID})
	if err != nil {
		t.Fatalf("ListMessages(virtImp): %v", err)
	}
	if len(impRes.Messages) != 2 {
		t.Fatalf("virtImp got %d messages, want 2 (starred + ai important)", len(impRes.Messages))
	}
	gotIDs := map[string]bool{impRes.Messages[0].ID: true, impRes.Messages[1].ID: true}
	if !gotIDs[mInbox] || !gotIDs[mArchive] || gotIDs[mSent] {
		t.Fatalf("virtImp got unexpected IDs: %v", gotIDs)
	}
}

func TestListMessagesSyncEnabledFolderAndCrossUserIsolation(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")
	kek := make([]byte, 32)
	acc, err := repo.CreateAccount(ctx, alice.ID, sampleAccount(t, kek, "alice@gmail.com"))
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	inboxID := seedFolder(t, repo, alice.ID, acc.ID, "INBOX", "inbox", true)
	syncAllID := seedFolder(t, repo, alice.ID, acc.ID, "[Gmail]/All Mail", "all", true)
	virtAllID := seedFolder(t, repo, alice.ID, acc.ID, "[Gmail]/All", "all", false)

	_ = seedMsg(t, repo, alice.ID, acc.ID, inboxID, 1, "<in@gm>", false, 100)

	// sync_enabled=true folder still filters by folder_id, so it returns 0 here.
	res, err := repo.ListMessages(ctx, alice.ID, MessageFilter{FolderID: syncAllID})
	if err != nil {
		t.Fatalf("ListMessages(syncAll): %v", err)
	}
	if len(res.Messages) != 0 {
		t.Fatalf("syncAll got %d messages, want 0", len(res.Messages))
	}

	// Cross-user isolation: bob passing alice's virtual folder ID sees nothing.
	bobRes, err := repo.ListMessages(ctx, bob.ID, MessageFilter{FolderID: virtAllID})
	if err != nil {
		t.Fatalf("ListMessages(bob): %v", err)
	}
	if len(bobRes.Messages) != 0 {
		t.Fatalf("bob got %d messages, want 0", len(bobRes.Messages))
	}
}

func TestListMessagesVirtualFolderWithRole(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	user := mustUser(t, repo, "alice")
	kek := make([]byte, 32)
	gmail, err := repo.CreateAccount(ctx, user.ID, sampleAccount(t, kek, "alice@gmail.com"))
	if err != nil {
		t.Fatalf("CreateAccount(gmail): %v", err)
	}
	otherAcc, err := repo.CreateAccount(ctx, user.ID, sampleAccount(t, kek, "alice@work.com"))
	if err != nil {
		t.Fatalf("CreateAccount(other): %v", err)
	}

	inboxID := seedFolder(t, repo, user.ID, gmail.ID, "INBOX", "inbox", true)
	sentID := seedFolder(t, repo, user.ID, gmail.ID, "[Gmail]/Sent Mail", "sent", true)
	archiveID := seedFolder(t, repo, user.ID, gmail.ID, "Archive", "archive", true)
	trashID := seedFolder(t, repo, user.ID, gmail.ID, "[Gmail]/Trash", "trash", true)
	junkID := seedFolder(t, repo, user.ID, gmail.ID, "[Gmail]/Spam", "junk", true)
	virtAllID := seedFolder(t, repo, user.ID, gmail.ID, "[Gmail]/All Mail", "all", false)
	virtImpID := seedFolder(t, repo, user.ID, gmail.ID, "[Gmail]/Important", "important", false)
	otherInboxID := seedFolder(t, repo, user.ID, otherAcc.ID, "INBOX", "inbox", true)

	mInbox := seedMsg(t, repo, user.ID, gmail.ID, inboxID, 1, "<inbox@gm>", true, 100)
	mSent := seedMsg(t, repo, user.ID, gmail.ID, sentID, 2, "<sent@gm>", false, 200)
	mArchive := seedMsg(t, repo, user.ID, gmail.ID, archiveID, 3, "<arch@gm>", false, 300)
	_ = seedMsg(t, repo, user.ID, gmail.ID, trashID, 4, "<trash@gm>", true, 400)
	_ = seedMsg(t, repo, user.ID, gmail.ID, junkID, 5, "<junk@gm>", false, 500)
	_ = seedMsg(t, repo, user.ID, otherAcc.ID, otherInboxID, 6, "<other@wk>", true, 600)

	if err := repo.SetMessageAICategory(ctx, user.ID, mArchive, AICategoryImportant); err != nil {
		t.Fatalf("SetMessageAICategory: %v", err)
	}

	allWithRole, err := repo.ListMessages(ctx, user.ID, MessageFilter{
		AccountID:  gmail.ID,
		FolderID:   virtAllID,
		FolderRole: "all",
	})
	if err != nil {
		t.Fatalf("ListMessages(virtAll+role): %v", err)
	}
	if len(allWithRole.Messages) != 3 {
		t.Fatalf("virtAll+role got %d messages, want 3 (inbox+sent+archive)", len(allWithRole.Messages))
	}

	impWithRole, err := repo.ListMessages(ctx, user.ID, MessageFilter{
		AccountID:  gmail.ID,
		FolderID:   virtImpID,
		FolderRole: "important",
	})
	if err != nil {
		t.Fatalf("ListMessages(virtImp+role): %v", err)
	}
	if len(impWithRole.Messages) != 2 {
		t.Fatalf("virtImp+role got %d messages, want 2 (starred + ai important)", len(impWithRole.Messages))
	}
	gotIDs := map[string]bool{impWithRole.Messages[0].ID: true, impWithRole.Messages[1].ID: true}
	if !gotIDs[mInbox] || !gotIDs[mArchive] || gotIDs[mSent] {
		t.Fatalf("virtImp+role got unexpected IDs: %v", gotIDs)
	}

	inboxWithRole, err := repo.ListMessages(ctx, user.ID, MessageFilter{
		AccountID:  gmail.ID,
		FolderID:   inboxID,
		FolderRole: "inbox",
	})
	if err != nil {
		t.Fatalf("ListMessages(inbox+role): %v", err)
	}
	if len(inboxWithRole.Messages) != 1 || inboxWithRole.Messages[0].ID != mInbox {
		t.Fatalf("inbox+role got %v, want [%s]", inboxWithRole.Messages, mInbox)
	}
}
