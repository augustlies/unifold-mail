package imapengine

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func TestSyncAccountMarksLastSynced(t *testing.T) {
	f := newSyncFixture(t)
	ctx := context.Background()
	fixedNow := time.Date(2026, 11, 13, 8, 30, 0, 0, time.UTC)
	f.worker.Now = func() time.Time { return fixedNow }

	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}
	acc, err := f.repo.GetAccount(ctx, f.userID, f.accountID)
	if err != nil {
		t.Fatalf("GetAccount: %v", err)
	}
	if acc.LastSyncedAt != fixedNow.UnixMilli() {
		t.Fatalf("LastSyncedAt = %d, want %d", acc.LastSyncedAt, fixedNow.UnixMilli())
	}
}

func TestSyncAccountMarksLastSynced_SkippedOnFolderFailure(t *testing.T) {
	f := newSyncFixture(t)
	ctx := context.Background()
	f.server.DropNextSelects(10)

	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err == nil {
		t.Fatal("expected SyncAccount error when folder SELECT drops")
	}
	acc, err := f.repo.GetAccount(ctx, f.userID, f.accountID)
	if err != nil {
		t.Fatalf("GetAccount: %v", err)
	}
	if acc.LastSyncedAt != 0 {
		t.Fatalf("LastSyncedAt = %d, want 0 after failed sync", acc.LastSyncedAt)
	}
}

func TestSyncAccountMarksLastSynced_WrongUserNotFound(t *testing.T) {
	f := newSyncFixture(t)
	ctx := context.Background()
	err := f.repo.MarkAccountSynced(ctx, "other-user", f.accountID, time.Now().UnixMilli())
	if !errors.Is(err, repository.ErrNotFound) {
		t.Fatalf("MarkAccountSynced wrong user = %v, want ErrNotFound", err)
	}
}
