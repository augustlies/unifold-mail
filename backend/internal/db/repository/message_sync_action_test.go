package repository

import (
	"context"
	"testing"
)

func TestSyncActionProtectsOptimisticFlagsDuringReconciliation(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "alice")
	message := f.msgs[0]
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{message.ID}, ActionMarkRead, ""); err != nil {
		t.Fatalf("ApplyBatchAction(mark read): %v", err)
	}

	if err := f.repo.UpdateMessageFlagsBatch(ctx, f.userID, f.inbox, []UIDFlagUpdate{{
		UID: message.RemoteUID, IsRead: false, IsStarred: true,
	}}); err != nil {
		t.Fatalf("UpdateMessageFlagsBatch with pending action: %v", err)
	}
	got := f.message(t, message.ID)
	if !got.IsRead || got.IsStarred {
		t.Fatalf("pending action flags were overwritten: read=%v starred=%v", got.IsRead, got.IsStarred)
	}

	actions := f.actions(t)
	if len(actions) != 1 {
		t.Fatalf("actions = %d, want 1", len(actions))
	}
	if err := f.repo.MarkActionDone(ctx, f.userID, actions[0].ID); err != nil {
		t.Fatalf("MarkActionDone: %v", err)
	}
	if err := f.repo.UpdateMessageFlagsBatch(ctx, f.userID, f.inbox, []UIDFlagUpdate{{
		UID: message.RemoteUID, IsRead: true, IsStarred: true,
	}}); err != nil {
		t.Fatalf("UpdateMessageFlagsBatch after action: %v", err)
	}
	got = f.message(t, message.ID)
	if !got.IsRead || !got.IsStarred {
		t.Fatalf("reconciliation after action = read %v starred %v, want true/true", got.IsRead, got.IsStarred)
	}
}
