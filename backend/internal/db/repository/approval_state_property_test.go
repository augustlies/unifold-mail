package repository

import (
	"context"
	"errors"
	"fmt"
	"math/rand"
	"testing"
	"testing/quick"
)

// Model-based property tests for the outbound approval state machine. Random
// sequences of operations run against the real SQLite repository and a
// four-line in-test model; after every step the stored rows must equal the
// model. All inputs derive from a seed, so a failure prints a reproducible
// seed. Runs are deterministic (fixed quick.Config Rand).

const pbtSeed = 20260131

func pbtCheck(t *testing.T, name string, maxCount int, prop any) {
	t.Helper()
	cfg := &quick.Config{MaxCount: maxCount, Rand: rand.New(rand.NewSource(pbtSeed))}
	if err := quick.Check(prop, cfg); err != nil {
		t.Errorf("%s: %v", name, err)
	}
}

var allApprovalStatuses = []string{
	ApprovalStatusPending, ApprovalStatusApprovedSent, ApprovalStatusAutoSent,
	ApprovalStatusRejected, ApprovalStatusFailed,
}

// legalApprovalMoves restates the documented transition table independently
// of approvalTransitions: a decided approval is final, except that an
// approved one may later be marked failed when SMTP refuses it.
var legalApprovalMoves = map[[2]string]bool{
	{ApprovalStatusPending, ApprovalStatusApprovedSent}: true,
	{ApprovalStatusPending, ApprovalStatusAutoSent}:     true,
	{ApprovalStatusPending, ApprovalStatusRejected}:     true,
	{ApprovalStatusPending, ApprovalStatusFailed}:       true,
	{ApprovalStatusApprovedSent, ApprovalStatusFailed}:  true,
}

// P-APPR-1: CanTransitionApproval equals the documented table for every pair
// of statuses, and a status string outside the five states is never a
// legal source or target.
func TestPropertyApprovalTransitionTable(t *testing.T) {
	for _, from := range allApprovalStatuses {
		for _, to := range allApprovalStatuses {
			if got, want := CanTransitionApproval(from, to), legalApprovalMoves[[2]string{from, to}]; got != want {
				t.Errorf("CanTransitionApproval(%q, %q) = %v, want %v", from, to, got, want)
			}
		}
	}
	pbtCheck(t, "unknown statuses", 200, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		junk := fmt.Sprintf("%x", r.Int63())
		return !CanTransitionApproval(junk, pick(r, allApprovalStatuses)) &&
			!CanTransitionApproval(pick(r, allApprovalStatuses), junk) && !ValidApprovalStatus(junk)
	})
}

func pick[T any](r *rand.Rand, items []T) T { return items[r.Intn(len(items))] }

type approvalModel struct {
	id, owner string
	status    string
}

// P-APPR-2: for random sequences of UpdateApprovalStatus / MarkApprovalSent
// calls (legal, illegal, replayed, cross-tenant, with and without error
// text), the database always agrees with the model, and:
//   - an update succeeds only from the expected status of the owner's row
//     (compare-and-swap), so replays and races report "no change";
//   - illegal or malformed transitions are ErrInvalidArgument and change nothing;
//   - decided states never return to pending and rejected/auto_sent/failed are final;
//   - timestamps and error text match the status;
//   - sent_at can only be stamped on an approved_sent row.
func TestPropertyApprovalStateMachineMatchesModel(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice, bob := mustUser(t, repo, "alice"), mustUser(t, repo, "bob")
	accounts := map[string]string{
		alice.ID: mustApprovalAccount(t, repo, alice.ID, "alice@163.com"),
		bob.ID:   mustApprovalAccount(t, repo, bob.ID, "bob@163.com"),
	}
	users := []string{alice.ID, bob.ID}

	pbtCheck(t, "state machine", 12, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		var items []*approvalModel
		for i, n := 0, 2+r.Intn(4); i < n; i++ {
			owner := pick(r, users)
			a := mustApproval(t, repo, owner, sampleApproval(accounts[owner]))
			items = append(items, &approvalModel{id: a.ID, owner: owner, status: ApprovalStatusPending})
		}
		fail := func(step int, format string, args ...any) bool {
			t.Logf("seed %d step %d: %s", seed, step, fmt.Sprintf(format, args...))
			return false
		}

		for step := 0; step < 30; step++ {
			it := pick(r, items)
			caller := it.owner
			if r.Intn(6) == 0 { // another tenant tries to decide this approval
				caller = pick(r, users)
			}

			if r.Intn(5) == 0 { // MarkApprovalSent
				before, _ := repo.GetApproval(ctx, it.owner, it.id)
				err := repo.MarkApprovalSent(ctx, caller, it.id, 1700000000000+int64(step))
				shouldWork := caller == it.owner && it.status == ApprovalStatusApprovedSent
				if shouldWork != (err == nil) {
					return fail(step, "MarkApprovalSent on %s by owner=%v: err=%v", it.status, caller == it.owner, err)
				}
				after, _ := repo.GetApproval(ctx, it.owner, it.id)
				if !shouldWork && after.SentAt != before.SentAt {
					return fail(step, "sent_at changed on a %s approval", it.status)
				}
			} else {
				from, to := pick(r, allApprovalStatuses), pick(r, allApprovalStatuses)
				if r.Intn(10) == 0 {
					to = "sent" // not a status
				}
				if r.Intn(2) == 0 && it.status != "" { // bias towards the real current state
					from = it.status
				}
				errMsg := pick(r, []string{"", "  ", "550 mailbox unavailable"})
				changed, err := repo.UpdateApprovalStatus(ctx, caller, it.id, from, to, errMsg)

				valid := ValidApprovalStatus(from) && ValidApprovalStatus(to)
				legal := valid && legalApprovalMoves[[2]string{from, to}]
				needsMessage := to == ApprovalStatusFailed && errMsg == "" || to == ApprovalStatusFailed && errMsg == "  "
				switch {
				case !legal || (legal && needsMessage):
					if !errors.Is(err, ErrInvalidArgument) || changed {
						return fail(step, "%s->%s msg=%q: changed=%v err=%v, want ErrInvalidArgument", from, to, errMsg, changed, err)
					}
				case err != nil:
					return fail(step, "%s->%s: unexpected error %v", from, to, err)
				default:
					want := caller == it.owner && it.status == from
					if changed != want {
						return fail(step, "%s->%s on %s (owner=%v): changed=%v, want %v",
							from, to, it.status, caller == it.owner, changed, want)
					}
					if changed {
						it.status = to
					}
				}
			}

			for _, m := range items {
				got, err := repo.GetApproval(ctx, m.owner, m.id)
				if err != nil {
					return fail(step, "GetApproval: %v", err)
				}
				if got.Status != m.status {
					return fail(step, "stored status %s, model %s", got.Status, m.status)
				}
				if problem := approvalFieldProblem(got); problem != "" {
					return fail(step, "%s: %+v", problem, got)
				}
				// Tenant isolation: the other user can never even read the row.
				other := alice.ID
				if m.owner == alice.ID {
					other = bob.ID
				}
				if _, err := repo.GetApproval(ctx, other, m.id); !errors.Is(err, ErrNotFound) {
					return fail(step, "foreign GetApproval err = %v, want ErrNotFound", err)
				}
			}
		}
		return true
	})
}

// approvalFieldProblem checks the timestamps and error text implied by status.
func approvalFieldProblem(a *Approval) string {
	switch a.Status {
	case ApprovalStatusPending:
		if a.ReviewedAt != 0 || a.SentAt != 0 || a.ErrorMessage != "" {
			return "pending approval carries review/send data"
		}
	case ApprovalStatusApprovedSent, ApprovalStatusRejected:
		if a.ReviewedAt == 0 {
			return a.Status + " without reviewed_at"
		}
		if a.Status == ApprovalStatusRejected && a.SentAt != 0 {
			return "rejected approval has sent_at"
		}
	case ApprovalStatusAutoSent:
		if a.SentAt == 0 {
			return "auto_sent without sent_at"
		}
	case ApprovalStatusFailed:
		if a.SentAt != 0 || a.ErrorMessage == "" {
			return "failed approval needs error text and no sent_at"
		}
	}
	return ""
}

// P-APPR-3: ListApprovals returns exactly the caller's approvals, newest
// first, filtered by status, with limit/offset clamped, for random mixes.
func TestPropertyApprovalListMatchesModel(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice, bob := mustUser(t, repo, "alice"), mustUser(t, repo, "bob")
	aliceAcc := mustApprovalAccount(t, repo, alice.ID, "alice@163.com")
	bobAcc := mustApprovalAccount(t, repo, bob.ID, "bob@163.com")
	want := map[string]map[string]string{alice.ID: {}, bob.ID: {}} // user -> id -> status

	pbtCheck(t, "list", 25, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		for i, n := 0, 1+r.Intn(4); i < n; i++ {
			userID, accountID := alice.ID, aliceAcc
			if r.Intn(2) == 0 {
				userID, accountID = bob.ID, bobAcc
			}
			in := sampleApproval(accountID)
			in.Status = pick(r, []string{"", ApprovalStatusPending, ApprovalStatusAutoSent, ApprovalStatusRejected})
			a := mustApproval(t, repo, userID, in)
			want[userID][a.ID] = a.Status
		}
		userID := pick(r, []string{alice.ID, bob.ID})
		filter := pick(r, append([]string{""}, allApprovalStatuses...))
		got, err := repo.ListApprovals(ctx, userID, filter, MaxApprovalLimit, 0)
		if err != nil {
			return false
		}
		expected := 0
		for _, status := range want[userID] {
			if filter == "" || status == filter {
				expected++
			}
		}
		if len(got) != expected {
			t.Logf("seed %d: list len %d, want %d", seed, len(got), expected)
			return false
		}
		for i, a := range got {
			if a.UserID != userID || want[userID][a.ID] != a.Status || (filter != "" && a.Status != filter) {
				return false
			}
			if i > 0 && got[i-1].CreatedAt < a.CreatedAt {
				return false // not newest first
			}
		}
		page, err := repo.ListApprovals(ctx, userID, filter, 1+r.Intn(3), r.Intn(4)-1)
		return err == nil && len(page) <= MaxApprovalLimit
	})
}
