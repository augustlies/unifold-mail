package repository

import (
	"bytes"
	"context"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/crypto"
)

// recoveryAction inserts one raw sync_actions row for the fixture's mailbox.
func recoveryAction(t *testing.T, repo *Repository, userID, accountID, messageID, status string, retries int, updatedAt int64) int64 {
	t.Helper()
	res, err := repo.db.ExecContext(context.Background(), `
		INSERT INTO sync_actions (user_id, account_id, message_id, remote_folder,
			remote_uid, action_type, status, retry_count, created_at, updated_at)
		VALUES (?, ?, ?, 'INBOX', 1, ?, ?, ?, ?, ?)`,
		userID, accountID, messageID, ActionMarkRead, status, retries, updatedAt, updatedAt)
	if err != nil {
		t.Fatalf("insert sync action: %v", err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		t.Fatalf("LastInsertId: %v", err)
	}
	return id
}

func setActionUpdatedAt(t *testing.T, repo *Repository, id int64, ago time.Duration) {
	t.Helper()
	at := nowMillis() - ago.Milliseconds()
	if _, err := repo.db.ExecContext(context.Background(),
		`UPDATE sync_actions SET updated_at = ? WHERE id = ?`, at, id); err != nil {
		t.Fatalf("set updated_at: %v", err)
	}
}

func actionByID(t *testing.T, f *syncFixture, id int64) *SyncAction {
	t.Helper()
	for _, action := range f.actions(t) {
		if action.ID == id {
			a := action
			return &a
		}
	}
	return nil
}

func TestSyncActionRecoveryStaleProcessingIsReclaimed(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "stale")
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{f.msgs[0].ID}, "mark_read", ""); err != nil {
		t.Fatalf("ApplyBatchAction: %v", err)
	}
	claimed, err := f.repo.ClaimPendingActions(ctx, f.userID, f.account, 10)
	if err != nil || len(claimed) != 1 {
		t.Fatalf("first claim = %+v, %v; want one action", claimed, err)
	}
	id := claimed[0].ID
	setActionUpdatedAt(t, f.repo, id, 11*time.Minute)

	again, err := f.repo.ClaimPendingActions(ctx, f.userID, f.account, 10)
	if err != nil {
		t.Fatalf("second claim: %v", err)
	}
	if len(again) != 1 || again[0].ID != id || again[0].Status != SyncActionProcessing {
		t.Fatalf("second claim = %+v, want the stale action back as processing", again)
	}
	if got := actionByID(t, f, id); got == nil || got.Status != SyncActionProcessing {
		t.Fatalf("stored action = %+v, want processing", got)
	}
	if err := f.repo.MarkActionDone(ctx, f.userID, id); err != nil {
		t.Fatalf("MarkActionDone: %v", err)
	}
	if left := f.actions(t); len(left) != 0 {
		t.Fatalf("queue after done = %+v, want empty", left)
	}
}

func TestSyncActionRecoveryFreshProcessingIsNotReclaimed(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "fresh")
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{f.msgs[0].ID}, "mark_read", ""); err != nil {
		t.Fatalf("ApplyBatchAction: %v", err)
	}
	claimed, err := f.repo.ClaimPendingActions(ctx, f.userID, f.account, 10)
	if err != nil || len(claimed) != 1 {
		t.Fatalf("first claim = %+v, %v; want one action", claimed, err)
	}
	setActionUpdatedAt(t, f.repo, claimed[0].ID, time.Minute)

	again, err := f.repo.ClaimPendingActions(ctx, f.userID, f.account, 10)
	if err != nil {
		t.Fatalf("second claim: %v", err)
	}
	if len(again) != 0 {
		t.Fatalf("second claim = %+v, want nothing (row still in flight)", again)
	}
	if got := actionByID(t, f, claimed[0].ID); got == nil || got.Status != SyncActionProcessing {
		t.Fatalf("stored action = %+v, want processing", got)
	}
}

func TestSyncActionRecoveryDeadAfterMaxRetries(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "dead")
	if err := f.repo.ApplyBatchAction(ctx, f.userID, []string{f.msgs[0].ID}, "mark_read", ""); err != nil {
		t.Fatalf("ApplyBatchAction: %v", err)
	}
	var id int64
	for i := 1; i <= SyncActionMaxRetries; i++ {
		claimed, err := f.repo.ClaimPendingActions(ctx, f.userID, f.account, 10)
		if err != nil || len(claimed) != 1 {
			t.Fatalf("claim #%d = %+v, %v; want one action", i, claimed, err)
		}
		id = claimed[0].ID
		if err := f.repo.MarkActionFailed(ctx, f.userID, id, "boom"); err != nil {
			t.Fatalf("MarkActionFailed #%d: %v", i, err)
		}
		got := actionByID(t, f, id)
		want := SyncActionFailed
		if i == SyncActionMaxRetries {
			want = SyncActionDead
		}
		if got == nil || got.Status != want || got.RetryCount != i || got.LastError != "boom" {
			t.Fatalf("after failure #%d action = %+v, want status %s retry %d", i, got, want, i)
		}
	}
	claimed, err := f.repo.ClaimPendingActions(ctx, f.userID, f.account, 10)
	if err != nil || len(claimed) != 0 {
		t.Fatalf("claim after dead = %+v, %v; want nothing", claimed, err)
	}
	// A dead row stays visible and untouched even after the stale window.
	setActionUpdatedAt(t, f.repo, id, time.Hour)
	if claimed, err := f.repo.ClaimPendingActions(ctx, f.userID, f.account, 0); err != nil || len(claimed) != 0 {
		t.Fatalf("claim of old dead row = %+v, %v; want nothing", claimed, err)
	}
	if got := actionByID(t, f, id); got == nil || got.Status != SyncActionDead || got.RetryCount != SyncActionMaxRetries {
		t.Fatalf("dead action = %+v, want dead with %d retries", got, SyncActionMaxRetries)
	}
}

func TestSyncActionRecoveryDeadRowsDoNotBlockQueue(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "blocked")
	now := nowMillis()
	for i := 0; i < 50; i++ {
		recoveryAction(t, f.repo, f.userID, f.account, f.msgs[0].ID, SyncActionDead, SyncActionMaxRetries, now)
	}
	fresh := recoveryAction(t, f.repo, f.userID, f.account, f.msgs[1].ID, SyncActionPending, 0, now)

	claimed, err := f.repo.ClaimPendingActions(ctx, f.userID, f.account, 50)
	if err != nil {
		t.Fatalf("ClaimPendingActions: %v", err)
	}
	if len(claimed) != 1 || claimed[0].ID != fresh {
		t.Fatalf("claimed = %+v, want only the fresh action %d", claimed, fresh)
	}
	if all := f.actions(t); len(all) != 51 {
		t.Fatalf("ListSyncActions returned %d rows, want 51 (dead rows kept)", len(all))
	}
}

func TestSyncActionRecoveryOtherUserUntouched(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t, "owner")
	other := mustUser(t, f.repo, "intruder")
	kek := bytes.Repeat([]byte{5}, crypto.KeySize)
	otherAccount, err := f.repo.CreateAccount(ctx, other.ID, sampleAccount(t, kek, "intruder@163.com"))
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	staleAt := nowMillis() - (11 * time.Minute).Milliseconds()
	otherID := recoveryAction(t, f.repo, other.ID, otherAccount.ID, "m-other", SyncActionProcessing, 0, staleAt)
	// Same account id under the wrong user must not reach the other row either.
	ownID := recoveryAction(t, f.repo, f.userID, f.account, f.msgs[0].ID, SyncActionProcessing, 0, staleAt)

	claimed, err := f.repo.ClaimPendingActions(ctx, f.userID, f.account, 10)
	if err != nil || len(claimed) != 1 || claimed[0].ID != ownID {
		t.Fatalf("owner claim = %+v, %v; want only own stale action %d", claimed, err, ownID)
	}
	if claimed, err := f.repo.ClaimPendingActions(ctx, f.userID, otherAccount.ID, 10); err != nil || len(claimed) != 0 {
		t.Fatalf("cross-user claim = %+v, %v; want nothing", claimed, err)
	}
	rows, err := f.repo.ListSyncActions(ctx, other.ID, otherAccount.ID, 0)
	if err != nil || len(rows) != 1 {
		t.Fatalf("other user's actions = %+v, %v", rows, err)
	}
	if rows[0].ID != otherID || rows[0].Status != SyncActionProcessing || rows[0].UpdatedAt != staleAt {
		t.Fatalf("other user's row changed: %+v", rows[0])
	}
}
