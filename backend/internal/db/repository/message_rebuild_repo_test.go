package repository

import (
	"context"
	"strings"
	"testing"
)

func TestFolderMessageRebuildKeepsOldSnapshotUntilAtomicCommit(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "alice")
	old := f.msgs[0]
	if err := f.repo.SaveMessageBody(ctx, f.userID, old.ID, "oldgenerationtoken", ""); err != nil {
		t.Fatalf("SaveMessageBody: %v", err)
	}
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{old.ID}, ActionMarkRead, ""); err != nil {
		t.Fatalf("ApplyBatchAction: %v", err)
	}
	oldHits := ftsHits(t, f.repo, "oldgenerationtoken")
	if oldHits == 0 {
		t.Fatal("old envelope/body must be indexed before rebuild")
	}

	rebuildID, err := f.repo.BeginFolderMessageRebuild(ctx, f.userID, f.inbox)
	if err != nil {
		t.Fatalf("BeginFolderMessageRebuild: %v", err)
	}
	newMessages := []MessageHeader{
		{AccountID: f.account, FolderID: f.inbox, RemoteUID: 1, ThreadID: "new-thread-1",
			Subject: "newgenerationtoken", Snippet: "newgenerationtoken", FromAddress: "new@example.com"},
		{AccountID: f.account, FolderID: f.inbox, RemoteUID: 4, ThreadID: "new-thread-2",
			Subject: "secondgenerationtoken", Snippet: "secondgenerationtoken", FromAddress: "other@example.com"},
	}
	for i, message := range newMessages {
		attachments := []AttachmentRecord(nil)
		if i == 0 {
			attachments = []AttachmentRecord{{PartID: "2", Filename: "new.pdf", ContentType: "application/pdf"}}
		}
		if _, err := f.repo.InsertFolderMessageRebuildMessage(ctx, f.userID, rebuildID, message, attachments); err != nil {
			t.Fatalf("InsertFolderMessageRebuildMessage(%d): %v", i, err)
		}
	}
	if _, err := f.repo.GetMessage(ctx, f.userID, old.ID); err != nil {
		t.Fatalf("old live message disappeared before commit: %v", err)
	}
	if ftsHits(t, f.repo, "newgenerationtoken") != 0 {
		t.Fatal("staged content must not be searchable before commit")
	}
	if err := f.repo.UpdateFolderMessageRebuildState(ctx, f.userID, rebuildID, 99, 5, 10); err != nil {
		t.Fatalf("UpdateFolderMessageRebuildState: %v", err)
	}
	count, err := f.repo.CommitFolderMessageRebuild(ctx, f.userID, rebuildID)
	if err != nil {
		t.Fatalf("CommitFolderMessageRebuild: %v", err)
	}
	if count != 2 {
		t.Fatalf("committed %d messages, want 2", count)
	}
	if _, err := f.repo.GetMessage(ctx, f.userID, old.ID); err == nil {
		t.Fatal("old message id remained after commit")
	}
	if _, err := f.repo.GetMessage(ctx, f.userID, f.msgs[1].ID); err == nil {
		t.Fatal("old second-generation message id remained after commit")
	}
	if ftsHits(t, f.repo, "oldgenerationtoken") != 0 || ftsHits(t, f.repo, "newgenerationtoken") == 0 {
		t.Fatal("FTS rows do not match the committed UID generation")
	}
	if _, _, found, err := f.repo.GetMessageBody(ctx, f.userID, old.ID); err != nil || found {
		t.Fatalf("old body after commit = found %v, err %v", found, err)
	}
	folder := f.folder(t, f.inbox)
	if folder.UIDValidity != 99 || folder.UIDNext != 5 || folder.TotalCount != 2 {
		t.Fatalf("folder after rebuild = %+v, want validity=99 next=5 count=2", folder)
	}
	if folder.UnreadCount != 2 {
		t.Fatalf("folder unread_count = %d, want 2", folder.UnreadCount)
	}
	newMessage, err := f.repo.GetMessageByFolderUID(ctx, f.userID, f.inbox, 1)
	if err != nil || newMessage.Subject != "newgenerationtoken" {
		t.Fatalf("rebuilt UID 1 = %+v, %v", newMessage, err)
	}
	attachments, err := f.repo.ListAttachmentsByMessage(ctx, f.userID, newMessage.ID)
	if err != nil || len(attachments) != 1 || attachments[0].Filename != "new.pdf" {
		t.Fatalf("rebuilt attachments = %+v, %v", attachments, err)
	}
	actions := f.actions(t)
	if len(actions) != 1 || actions[0].Status != SyncActionDead {
		t.Fatalf("old-generation actions = %+v, want one dead action", actions)
	}
	var staged int
	if err := f.repo.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM folder_message_rebuilds WHERE user_id = ? AND folder_id = ?`,
		f.userID, f.inbox).Scan(&staged); err != nil || staged != 0 {
		t.Fatalf("staging runs after commit = %d, err %v", staged, err)
	}
}

func TestFolderMessageRebuildRetiresOldUIDActions(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "alice")
	old := f.msgs[0]
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{old.ID}, ActionMarkRead, ""); err != nil {
		t.Fatalf("ApplyBatchAction: %v", err)
	}
	rebuildID, err := f.repo.BeginFolderMessageRebuild(ctx, f.userID, f.inbox)
	if err != nil {
		t.Fatalf("BeginFolderMessageRebuild: %v", err)
	}
	if _, err := f.repo.InsertFolderMessageRebuildMessage(ctx, f.userID, rebuildID,
		MessageHeader{AccountID: f.account, FolderID: f.inbox, RemoteUID: old.RemoteUID, ThreadID: "new-thread", Subject: "new"}, nil); err != nil {
		t.Fatalf("InsertFolderMessageRebuildMessage: %v", err)
	}
	if err := f.repo.UpdateFolderMessageRebuildState(ctx, f.userID, rebuildID, 22, 2, 1); err != nil {
		t.Fatalf("UpdateFolderMessageRebuildState: %v", err)
	}
	if _, err := f.repo.CommitFolderMessageRebuild(ctx, f.userID, rebuildID); err != nil {
		t.Fatalf("CommitFolderMessageRebuild: %v", err)
	}
	actions := f.actions(t)
	if len(actions) != 1 || actions[0].Status != SyncActionDead ||
		!strings.Contains(actions[0].LastError, "UIDVALIDITY changed") {
		t.Fatalf("old UID action = %+v, want dead with reset reason", actions)
	}
}

func TestAbortFolderMessageRebuildLeavesLiveSnapshotUntouched(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "alice")
	rebuildID, err := f.repo.BeginFolderMessageRebuild(ctx, f.userID, f.inbox)
	if err != nil {
		t.Fatalf("BeginFolderMessageRebuild: %v", err)
	}
	if _, err := f.repo.InsertFolderMessageRebuildMessage(ctx, f.userID, rebuildID,
		MessageHeader{AccountID: f.account, FolderID: f.inbox, RemoteUID: 1, ThreadID: "new-thread", Subject: "partial"}, nil); err != nil {
		t.Fatalf("InsertFolderMessageRebuildMessage: %v", err)
	}
	if err := f.repo.AbortFolderMessageRebuild(ctx, f.userID, rebuildID); err != nil {
		t.Fatalf("AbortFolderMessageRebuild: %v", err)
	}
	for _, old := range f.msgs {
		if _, err := f.repo.GetMessage(ctx, f.userID, old.ID); err != nil {
			t.Fatalf("old message %s disappeared after abort: %v", old.ID, err)
		}
	}
	if ftsHits(t, f.repo, "hello") == 0 {
		t.Fatal("old FTS rows disappeared after abort")
	}
	if ftsHits(t, f.repo, "partial") != 0 {
		t.Fatal("aborted staging row became searchable")
	}
}

func TestDeleteStaleFolderMessageRebuildsOnlyPastCutoff(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "alice")
	oldID, err := f.repo.BeginFolderMessageRebuild(ctx, f.userID, f.inbox)
	if err != nil {
		t.Fatalf("BeginFolderMessageRebuild(old): %v", err)
	}
	if _, err := f.repo.db.ExecContext(ctx,
		`UPDATE folder_message_rebuilds SET created_at = 1 WHERE user_id = ? AND id = ?`,
		f.userID, oldID); err != nil {
		t.Fatalf("age old staging run: %v", err)
	}
	if _, err := f.repo.BeginFolderMessageRebuild(ctx, f.userID, f.inbox+"-other"); err == nil {
		t.Fatal("BeginFolderMessageRebuild accepted a missing folder")
	}
	folders, err := f.repo.UpsertFolders(ctx, f.userID, f.account,
		[]NewFolder{{RemoteName: "Archive", Role: "archive", SyncEnabled: true}})
	if err != nil {
		t.Fatalf("UpsertFolders: %v", err)
	}
	var archiveID string
	for _, folder := range folders {
		if folder.RemoteName == "Archive" {
			archiveID = folder.ID
		}
	}
	newID, err := f.repo.BeginFolderMessageRebuild(ctx, f.userID, archiveID)
	if err != nil {
		t.Fatalf("BeginFolderMessageRebuild(new): %v", err)
	}
	deleted, err := f.repo.DeleteStaleFolderMessageRebuilds(ctx, 2)
	if err != nil || deleted != 1 {
		t.Fatalf("DeleteStaleFolderMessageRebuilds = %d, %v; want 1", deleted, err)
	}
	var count int
	if err := f.repo.db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM folder_message_rebuilds WHERE user_id = ? AND id = ?`,
		f.userID, newID).Scan(&count); err != nil || count != 1 {
		t.Fatalf("new staging run count = %d, err %v; want 1", count, err)
	}
}

func TestThreadCandidateLookupsCanExcludeRebuiltFolder(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "alice")
	if _, err := f.repo.db.ExecContext(ctx,
		`UPDATE messages SET message_id = ? WHERE user_id = ? AND id = ?`,
		"old@example.com", f.userID, f.msgs[0].ID); err != nil {
		t.Fatalf("set old Message-ID: %v", err)
	}
	folders, err := f.repo.UpsertFolders(ctx, f.userID, f.account, []NewFolder{
		{RemoteName: "Archive", Role: "archive", SyncEnabled: true},
	})
	if err != nil {
		t.Fatalf("UpsertFolders: %v", err)
	}
	var archiveID string
	for _, folder := range folders {
		if folder.RemoteName == "Archive" {
			archiveID = folder.ID
		}
	}
	if archiveID == "" {
		t.Fatal("Archive folder not found")
	}
	if _, err := f.repo.InsertMessage(ctx, f.userID, MessageHeader{
		AccountID: f.account, FolderID: archiveID, RemoteUID: 1, MessageID: "old@example.com",
		ThreadID: "archive-thread", Subject: "hello",
	}); err != nil {
		t.Fatalf("InsertMessage in Archive: %v", err)
	}
	all, err := f.repo.ListThreadCandidatesByMessageIDs(ctx, f.userID, []string{"old@example.com"})
	if err != nil || len(all) != 2 {
		t.Fatalf("all thread candidates = %+v, %v; want 2", all, err)
	}
	withoutInbox, err := f.repo.ListThreadCandidatesByMessageIDsExcludingFolder(ctx,
		f.userID, []string{"old@example.com"}, f.inbox)
	if err != nil || len(withoutInbox) != 1 || withoutInbox[0].ThreadID != "archive-thread" {
		t.Fatalf("thread candidates excluding INBOX = %+v, %v", withoutInbox, err)
	}
	inboxCandidates, err := f.repo.ListThreadCandidatesExcludingFolder(ctx, f.userID, f.account, f.inbox, 100)
	if err != nil {
		t.Fatalf("ListThreadCandidatesExcludingFolder: %v", err)
	}
	if len(inboxCandidates) != 1 || inboxCandidates[0].ThreadID != "archive-thread" {
		t.Fatalf("thread candidates excluding INBOX = %+v, want only Archive copy", inboxCandidates)
	}
}
