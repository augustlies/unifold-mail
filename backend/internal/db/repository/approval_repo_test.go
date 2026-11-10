package repository

import (
	"bytes"
	"context"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/crypto"
)

func sampleApproval(accountID string) NewApproval {
	return NewApproval{
		FromAccountID: accountID,
		To:            []string{" boss@example.com ", "team@example.com"},
		CC:            []string{"cc@example.com"},
		BCC:           []string{"", "bcc@example.com"},
		Subject:       "Weekly report",
		BodyText:      "Here is the report.",
		BodyHTML:      "<p>Here is the report.</p>",
	}
}

// mustApprovalAccount creates one mailbox for userID and returns its id.
func mustApprovalAccount(t *testing.T, repo *Repository, userID, email string) string {
	t.Helper()
	kek := bytes.Repeat([]byte{5}, crypto.KeySize)
	account, err := repo.CreateAccount(context.Background(), userID, sampleAccount(t, kek, email))
	if err != nil {
		t.Fatalf("CreateAccount(%s): %v", email, err)
	}
	return account.ID
}

func mustApproval(t *testing.T, repo *Repository, userID string, in NewApproval) *Approval {
	t.Helper()
	approval, err := repo.CreateApproval(context.Background(), userID, in)
	if err != nil {
		t.Fatalf("CreateApproval: %v", err)
	}
	return approval
}

func TestCreateApprovalRoundTrip(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	accountID := mustApprovalAccount(t, repo, alice.ID, "alice@163.com")
	token := mustAgentToken(t, repo, alice.ID, "Claude Desktop")

	in := sampleApproval(accountID)
	in.TokenID = token.Token.ID
	in.InReplyToMessageID = "msg-1"
	created := mustApproval(t, repo, alice.ID, in)

	if created.ID == "" || created.UserID != alice.ID || created.TokenID != token.Token.ID ||
		created.FromAccountID != accountID || created.Status != ApprovalStatusPending ||
		created.CreatedAt == 0 || created.ReviewedAt != 0 || created.SentAt != 0 ||
		created.ErrorMessage != "" || created.InReplyToMessageID != "msg-1" {
		t.Fatalf("unexpected created approval: %+v", created)
	}
	if len(created.To) != 2 || created.To[0] != "boss@example.com" ||
		len(created.CC) != 1 || len(created.BCC) != 1 || created.BCC[0] != "bcc@example.com" {
		t.Fatalf("recipients not normalised: %+v", created)
	}

	loaded, err := repo.GetApproval(ctx, alice.ID, created.ID)
	if err != nil {
		t.Fatalf("GetApproval: %v", err)
	}
	if loaded.ID != created.ID || loaded.UserID != alice.ID || loaded.TokenID != token.Token.ID ||
		loaded.FromAccountID != accountID || loaded.Subject != in.Subject ||
		loaded.BodyText != in.BodyText || loaded.BodyHTML != in.BodyHTML ||
		loaded.Status != ApprovalStatusPending || loaded.InReplyToMessageID != "msg-1" ||
		loaded.CreatedAt != created.CreatedAt {
		t.Fatalf("round trip mismatch: %+v vs %+v", loaded, created)
	}
	if len(loaded.To) != 2 || loaded.To[1] != "team@example.com" || len(loaded.CC) != 1 {
		t.Fatalf("round trip recipients = %+v", loaded)
	}

	// A human send has no token and no reply target.
	human := mustApproval(t, repo, alice.ID, sampleApproval(accountID))
	if human.TokenID != "" || human.InReplyToMessageID != "" {
		t.Fatalf("human approval must have empty token/reply: %+v", human)
	}
	reloaded, err := repo.GetApproval(ctx, alice.ID, human.ID)
	if err != nil || reloaded.TokenID != "" || reloaded.InReplyToMessageID != "" {
		t.Fatalf("human approval round trip = %+v, %v", reloaded, err)
	}
}

func TestCreateApprovalValidation(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice, bob := mustUser(t, repo, "alice"), mustUser(t, repo, "bob")
	accountID := mustApprovalAccount(t, repo, alice.ID, "alice@163.com")

	noRecipients := sampleApproval(accountID)
	noRecipients.To = []string{"  "}
	badStatus := sampleApproval(accountID)
	badStatus.Status = "sent"
	noAccount := sampleApproval(accountID)
	noAccount.FromAccountID = ""

	for name, in := range map[string]NewApproval{
		"no recipients": noRecipients,
		"bad status":    badStatus,
		"no account":    noAccount,
	} {
		if _, err := repo.CreateApproval(ctx, alice.ID, in); err == nil {
			t.Fatalf("%s: CreateApproval must fail", name)
		} else {
			wantErr(t, err, ErrInvalidArgument)
		}
	}
	_, err := repo.CreateApproval(ctx, "", sampleApproval(accountID))
	wantErr(t, err, ErrInvalidArgument)

	// Another user's mailbox is indistinguishable from a missing one.
	_, err = repo.CreateApproval(ctx, bob.ID, sampleApproval(accountID))
	wantErr(t, err, ErrNotFound)

	// An explicit auto_sent status is accepted for the no-approval send mode.
	auto := sampleApproval(accountID)
	auto.Status = ApprovalStatusAutoSent
	created := mustApproval(t, repo, alice.ID, auto)
	if created.Status != ApprovalStatusAutoSent {
		t.Fatalf("status = %q, want auto_sent", created.Status)
	}
}

func TestGetApprovalIsolation(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice, bob := mustUser(t, repo, "alice"), mustUser(t, repo, "bob")
	accountID := mustApprovalAccount(t, repo, alice.ID, "alice@163.com")
	created := mustApproval(t, repo, alice.ID, sampleApproval(accountID))

	_, err := repo.GetApproval(ctx, bob.ID, created.ID)
	wantErr(t, err, ErrNotFound)
	_, err = repo.GetApproval(ctx, alice.ID, "missing")
	wantErr(t, err, ErrNotFound)
	_, err = repo.GetApproval(ctx, "", created.ID)
	wantErr(t, err, ErrInvalidArgument)
	_, err = repo.GetApproval(ctx, alice.ID, "")
	wantErr(t, err, ErrInvalidArgument)

	if list, err := repo.ListApprovals(ctx, bob.ID, "", 10, 0); err != nil || len(list) != 0 {
		t.Fatalf("bob must not see alice approvals: %+v, %v", list, err)
	}
}

func TestListApprovalsStatusFilterAndOrder(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	accountID := mustApprovalAccount(t, repo, alice.ID, "alice@163.com")

	// created_at is millisecond based, so force distinct, increasing values to
	// make the newest-first order deterministic.
	statuses := []string{
		ApprovalStatusPending, ApprovalStatusRejected, ApprovalStatusPending,
		ApprovalStatusAutoSent, ApprovalStatusFailed,
	}
	ids := make([]string, 0, len(statuses))
	for i, status := range statuses {
		in := sampleApproval(accountID)
		in.Status = status
		in.Subject = status
		created := mustApproval(t, repo, alice.ID, in)
		if _, err := repo.db.ExecContext(ctx,
			`UPDATE outbound_approvals SET created_at = ? WHERE user_id = ? AND id = ?`,
			1_700_000_000_000+int64(i)*1000, alice.ID, created.ID); err != nil {
			t.Fatalf("pin created_at: %v", err)
		}
		ids = append(ids, created.ID)
	}

	all, err := repo.ListApprovals(ctx, alice.ID, "", 10, 0)
	if err != nil || len(all) != len(statuses) {
		t.Fatalf("ListApprovals = %d, %v", len(all), err)
	}
	for i, approval := range all {
		want := ids[len(ids)-1-i]
		if approval.ID != want {
			t.Fatalf("position %d = %s, want %s (newest first)", i, approval.ID, want)
		}
	}

	pending, err := repo.ListApprovals(ctx, alice.ID, ApprovalStatusPending, 10, 0)
	if err != nil || len(pending) != 2 {
		t.Fatalf("pending filter = %d, %v", len(pending), err)
	}
	for _, approval := range pending {
		if approval.Status != ApprovalStatusPending {
			t.Fatalf("status filter leaked %q", approval.Status)
		}
	}
	if pending[0].ID != ids[2] || pending[1].ID != ids[0] {
		t.Fatalf("pending order = %s, %s", pending[0].ID, pending[1].ID)
	}

	rejected, err := repo.ListApprovals(ctx, alice.ID, ApprovalStatusRejected, 10, 0)
	if err != nil || len(rejected) != 1 || rejected[0].ID != ids[1] {
		t.Fatalf("rejected filter = %+v, %v", rejected, err)
	}
	if empty, err := repo.ListApprovals(ctx, alice.ID, ApprovalStatusApprovedSent, 10, 0); err != nil || len(empty) != 0 {
		t.Fatalf("approved_sent filter = %+v, %v", empty, err)
	}
	_, err = repo.ListApprovals(ctx, alice.ID, "bogus", 10, 0)
	wantErr(t, err, ErrInvalidArgument)
	_, err = repo.ListApprovals(ctx, "", "", 10, 0)
	wantErr(t, err, ErrInvalidArgument)
}

func TestListApprovalsPaginationBounds(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	accountID := mustApprovalAccount(t, repo, alice.ID, "alice@163.com")

	const total = 5
	for i := 0; i < total; i++ {
		created := mustApproval(t, repo, alice.ID, sampleApproval(accountID))
		if _, err := repo.db.ExecContext(ctx,
			`UPDATE outbound_approvals SET created_at = ? WHERE user_id = ? AND id = ?`,
			1_700_000_000_000+int64(i)*1000, alice.ID, created.ID); err != nil {
			t.Fatalf("pin created_at: %v", err)
		}
	}

	firstPage, err := repo.ListApprovals(ctx, alice.ID, "", 2, 0)
	if err != nil || len(firstPage) != 2 {
		t.Fatalf("first page = %d, %v", len(firstPage), err)
	}
	secondPage, err := repo.ListApprovals(ctx, alice.ID, "", 2, 2)
	if err != nil || len(secondPage) != 2 {
		t.Fatalf("second page = %d, %v", len(secondPage), err)
	}
	if firstPage[0].ID == secondPage[0].ID || firstPage[1].ID == secondPage[1].ID {
		t.Fatal("pages overlap")
	}
	lastPage, err := repo.ListApprovals(ctx, alice.ID, "", 2, 4)
	if err != nil || len(lastPage) != 1 {
		t.Fatalf("last page = %d, %v", len(lastPage), err)
	}
	if beyond, err := repo.ListApprovals(ctx, alice.ID, "", 2, total); err != nil || len(beyond) != 0 {
		t.Fatalf("offset past the end = %+v, %v", beyond, err)
	}
	if negative, err := repo.ListApprovals(ctx, alice.ID, "", 2, -7); err != nil || len(negative) != 2 {
		t.Fatalf("negative offset must behave like 0: %d, %v", len(negative), err)
	}

	// limit <= 0 falls back to the default, which is larger than the fixture.
	for _, limit := range []int{0, -3} {
		page, err := repo.ListApprovals(ctx, alice.ID, "", limit, 0)
		if err != nil || len(page) != total {
			t.Fatalf("limit %d = %d, %v; want the default limit", limit, len(page), err)
		}
	}
	// An oversized limit is capped, not rejected.
	if page, err := repo.ListApprovals(ctx, alice.ID, "", MaxApprovalLimit+500, 0); err != nil || len(page) != total {
		t.Fatalf("oversized limit = %d, %v", len(page), err)
	}
}
