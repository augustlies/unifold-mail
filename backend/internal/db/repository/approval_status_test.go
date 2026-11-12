package repository

import (
	"context"
	"testing"
)

// mustPendingApproval queues one approval for userID and returns it.
func mustPendingApproval(t *testing.T, repo *Repository, userID, accountID string) *Approval {
	t.Helper()
	return mustApproval(t, repo, userID, sampleApproval(accountID))
}

func TestUpdateApprovalStatusPendingToApprovedSent(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	accountID := mustApprovalAccount(t, repo, alice.ID, "alice@163.com")
	approval := mustPendingApproval(t, repo, alice.ID, accountID)

	changed, err := repo.UpdateApprovalStatus(ctx, alice.ID, approval.ID,
		ApprovalStatusPending, ApprovalStatusApprovedSent, "")
	if err != nil {
		t.Fatalf("UpdateApprovalStatus: %v", err)
	}
	if !changed {
		t.Fatal("pending -> approved_sent reported no change")
	}

	loaded, err := repo.GetApproval(ctx, alice.ID, approval.ID)
	if err != nil {
		t.Fatalf("GetApproval: %v", err)
	}
	if loaded.Status != ApprovalStatusApprovedSent {
		t.Fatalf("status = %q, want %q", loaded.Status, ApprovalStatusApprovedSent)
	}
	if loaded.ReviewedAt == 0 {
		t.Fatal("reviewed_at not stamped on a human approval")
	}
	if loaded.SentAt != 0 {
		t.Fatalf("sent_at = %d before MarkApprovalSent, want 0", loaded.SentAt)
	}
	if loaded.ErrorMessage != "" {
		t.Fatalf("error_message = %q, want empty", loaded.ErrorMessage)
	}
	if err := repo.MarkApprovalSent(ctx, alice.ID, approval.ID, loaded.ReviewedAt+10); err != nil {
		t.Fatalf("MarkApprovalSent: %v", err)
	}
	loaded, err = repo.GetApproval(ctx, alice.ID, approval.ID)
	if err != nil {
		t.Fatalf("GetApproval after MarkApprovalSent: %v", err)
	}
	if loaded.SentAt != loaded.ReviewedAt+10 {
		t.Fatalf("sent_at = %d, want %d", loaded.SentAt, loaded.ReviewedAt+10)
	}
}

func TestUpdateApprovalStatusSecondTransitionIsNoop(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	accountID := mustApprovalAccount(t, repo, alice.ID, "alice@163.com")
	approval := mustPendingApproval(t, repo, alice.ID, accountID)

	first, err := repo.UpdateApprovalStatus(ctx, alice.ID, approval.ID,
		ApprovalStatusPending, ApprovalStatusApprovedSent, "")
	if err != nil || !first {
		t.Fatalf("first transition = %v, %v; want true, nil", first, err)
	}
	// A concurrent second approver replays the same compare-and-swap: the row
	// is no longer pending, so nothing changes and no second send happens.
	second, err := repo.UpdateApprovalStatus(ctx, alice.ID, approval.ID,
		ApprovalStatusPending, ApprovalStatusApprovedSent, "")
	if err != nil {
		t.Fatalf("second transition: %v", err)
	}
	if second {
		t.Fatal("second pending -> approved_sent changed the row, want no-op")
	}

	loaded, err := repo.GetApproval(ctx, alice.ID, approval.ID)
	if err != nil {
		t.Fatalf("GetApproval: %v", err)
	}
	if loaded.Status != ApprovalStatusApprovedSent || loaded.SentAt != 0 {
		t.Fatalf("approval mutated by the losing racer: %+v", loaded)
	}
}

func TestUpdateApprovalStatusPendingToRejected(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	accountID := mustApprovalAccount(t, repo, alice.ID, "alice@163.com")
	approval := mustPendingApproval(t, repo, alice.ID, accountID)

	changed, err := repo.UpdateApprovalStatus(ctx, alice.ID, approval.ID,
		ApprovalStatusPending, ApprovalStatusRejected, "")
	if err != nil || !changed {
		t.Fatalf("pending -> rejected = %v, %v; want true, nil", changed, err)
	}
	loaded, err := repo.GetApproval(ctx, alice.ID, approval.ID)
	if err != nil {
		t.Fatalf("GetApproval: %v", err)
	}
	if loaded.Status != ApprovalStatusRejected || loaded.ReviewedAt == 0 {
		t.Fatalf("rejected approval = %+v", loaded)
	}
	if loaded.SentAt != 0 {
		t.Fatalf("rejected approval has sent_at = %d, want 0", loaded.SentAt)
	}
}

func TestUpdateApprovalStatusPendingToFailedStoresError(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	accountID := mustApprovalAccount(t, repo, alice.ID, "alice@163.com")
	approval := mustPendingApproval(t, repo, alice.ID, accountID)

	if _, err := repo.UpdateApprovalStatus(ctx, alice.ID, approval.ID,
		ApprovalStatusPending, ApprovalStatusFailed, "   "); err == nil {
		t.Fatal("failed transition without an error message succeeded, want error")
	}

	changed, err := repo.UpdateApprovalStatus(ctx, alice.ID, approval.ID,
		ApprovalStatusPending, ApprovalStatusFailed, " 550 mailbox unavailable ")
	if err != nil || !changed {
		t.Fatalf("pending -> failed = %v, %v; want true, nil", changed, err)
	}
	loaded, err := repo.GetApproval(ctx, alice.ID, approval.ID)
	if err != nil {
		t.Fatalf("GetApproval: %v", err)
	}
	if loaded.Status != ApprovalStatusFailed || loaded.ErrorMessage != "550 mailbox unavailable" {
		t.Fatalf("failed approval = %+v", loaded)
	}
	if loaded.SentAt != 0 {
		t.Fatalf("failed approval has sent_at = %d, want 0", loaded.SentAt)
	}
}

func TestUpdateApprovalStatusPendingToAutoSent(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	accountID := mustApprovalAccount(t, repo, alice.ID, "alice@163.com")
	approval := mustPendingApproval(t, repo, alice.ID, accountID)

	changed, err := repo.UpdateApprovalStatus(ctx, alice.ID, approval.ID,
		ApprovalStatusPending, ApprovalStatusAutoSent, "")
	if err != nil || !changed {
		t.Fatalf("pending -> auto_sent = %v, %v; want true, nil", changed, err)
	}
	loaded, err := repo.GetApproval(ctx, alice.ID, approval.ID)
	if err != nil {
		t.Fatalf("GetApproval: %v", err)
	}
	if loaded.Status != ApprovalStatusAutoSent || loaded.SentAt == 0 {
		t.Fatalf("auto_sent approval = %+v", loaded)
	}
	if loaded.ReviewedAt != 0 {
		t.Fatalf("auto_sent approval has reviewed_at = %d, want 0", loaded.ReviewedAt)
	}
}

func TestUpdateApprovalStatusRejectsIllegalTransitions(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	accountID := mustApprovalAccount(t, repo, alice.ID, "alice@163.com")
	approval := mustPendingApproval(t, repo, alice.ID, accountID)

	if _, err := repo.UpdateApprovalStatus(ctx, alice.ID, approval.ID,
		ApprovalStatusPending, ApprovalStatusApprovedSent, ""); err != nil {
		t.Fatalf("pending -> approved_sent: %v", err)
	}

	for _, tc := range []struct{ from, to string }{
		{ApprovalStatusApprovedSent, ApprovalStatusPending},
		{ApprovalStatusApprovedSent, ApprovalStatusApprovedSent},
		{ApprovalStatusRejected, ApprovalStatusApprovedSent},
		{ApprovalStatusPending, ApprovalStatusPending},
		{ApprovalStatusPending, "bogus"},
		{"bogus", ApprovalStatusPending},
	} {
		changed, err := repo.UpdateApprovalStatus(ctx, alice.ID, approval.ID, tc.from, tc.to, "")
		if err == nil {
			t.Fatalf("%s -> %s accepted, want error", tc.from, tc.to)
		}
		if changed {
			t.Fatalf("%s -> %s reported a change", tc.from, tc.to)
		}
		wantErr(t, err, ErrInvalidArgument)
	}

	// A stale fromStatus is not an error, it simply matches no row.
	changed, err := repo.UpdateApprovalStatus(ctx, alice.ID, approval.ID,
		ApprovalStatusPending, ApprovalStatusRejected, "")
	if err != nil {
		t.Fatalf("stale pending -> rejected: %v", err)
	}
	if changed {
		t.Fatal("stale pending -> rejected changed an already sent approval")
	}

	loaded, err := repo.GetApproval(ctx, alice.ID, approval.ID)
	if err != nil {
		t.Fatalf("GetApproval: %v", err)
	}
	if loaded.Status != ApprovalStatusApprovedSent {
		t.Fatalf("status = %q after illegal transitions, want %q", loaded.Status, ApprovalStatusApprovedSent)
	}
}

func TestUpdateApprovalStatusIsolatesUsers(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")
	aliceAccount := mustApprovalAccount(t, repo, alice.ID, "alice@163.com")
	bobAccount := mustApprovalAccount(t, repo, bob.ID, "bob@163.com")
	aliceApproval := mustPendingApproval(t, repo, alice.ID, aliceAccount)

	changed, err := repo.UpdateApprovalStatus(ctx, bob.ID, aliceApproval.ID,
		ApprovalStatusPending, ApprovalStatusApprovedSent, "")
	if err != nil {
		t.Fatalf("cross-user transition: %v", err)
	}
	if changed {
		t.Fatal("bob changed alice's approval")
	}
	loaded, err := repo.GetApproval(ctx, alice.ID, aliceApproval.ID)
	if err != nil {
		t.Fatalf("GetApproval: %v", err)
	}
	if loaded.Status != ApprovalStatusPending {
		t.Fatalf("alice's approval status = %q, want pending", loaded.Status)
	}

	// Bob's own approval still flows, and alice cannot touch it either.
	bobApproval := mustPendingApproval(t, repo, bob.ID, bobAccount)
	if changed, err := repo.UpdateApprovalStatus(ctx, alice.ID, bobApproval.ID,
		ApprovalStatusPending, ApprovalStatusRejected, ""); err != nil || changed {
		t.Fatalf("alice rejected bob's approval = %v, %v; want false, nil", changed, err)
	}
	if changed, err := repo.UpdateApprovalStatus(ctx, bob.ID, bobApproval.ID,
		ApprovalStatusPending, ApprovalStatusRejected, ""); err != nil || !changed {
		t.Fatalf("bob rejected his own approval = %v, %v; want true, nil", changed, err)
	}

	if _, err := repo.UpdateApprovalStatus(ctx, "", aliceApproval.ID,
		ApprovalStatusPending, ApprovalStatusApprovedSent, ""); err == nil {
		t.Fatal("transition without a user id succeeded, want error")
	}
	if _, err := repo.UpdateApprovalStatus(ctx, alice.ID, "  ",
		ApprovalStatusPending, ApprovalStatusApprovedSent, ""); err == nil {
		t.Fatal("transition without an approval id succeeded, want error")
	}
}

func TestCanTransitionApproval(t *testing.T) {
	for _, to := range []string{ApprovalStatusApprovedSent, ApprovalStatusAutoSent,
		ApprovalStatusRejected, ApprovalStatusFailed} {
		if !CanTransitionApproval(ApprovalStatusPending, to) {
			t.Fatalf("pending -> %s rejected, want allowed", to)
		}
	}
	for _, from := range []string{ApprovalStatusApprovedSent, ApprovalStatusAutoSent,
		ApprovalStatusRejected, ApprovalStatusFailed} {
		for _, to := range []string{ApprovalStatusPending, ApprovalStatusApprovedSent,
			ApprovalStatusAutoSent, ApprovalStatusRejected, ApprovalStatusFailed} {
			if from == ApprovalStatusApprovedSent && to == ApprovalStatusFailed {
				if !CanTransitionApproval(from, to) {
					t.Fatal("approved_sent -> failed refused, want allowed for a failed send")
				}
				continue
			}
			if CanTransitionApproval(from, to) {
				t.Fatalf("%s -> %s allowed, want refused", from, to)
			}
		}
	}
}
