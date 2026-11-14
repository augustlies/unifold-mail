package repository

import (
	"context"
	"errors"
	"math"
	"sync/atomic"
	"testing"
)

var repoTestUID atomic.Int64

func seedReclassifyMessage(t *testing.T, repo *Repository, userID, folderID, msgID, aiCat string, receivedAt int64) {
	t.Helper()
	ctx := context.Background()
	uid := repoTestUID.Add(1)
	_, err := repo.db.ExecContext(ctx, `
		INSERT INTO messages (
			id, user_id, account_id, folder_id, remote_uid, thread_id, subject,
			from_name, from_address, to_json, cc_json, sent_at, received_at,
			size_bytes, snippet, body_fetched, ai_category, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, 'thr-1', 'subj', 'Sender', 's@example.com', '[]', '[]', ?, ?, 100, 'snip', 0, ?, 1000, 1000)`,
		msgID, userID, "acc-"+userID, folderID, uid, receivedAt, receivedAt, aiCat,
	)
	if err != nil {
		t.Fatalf("seed message %s: %v", msgID, err)
	}
}

func seedReclassifyUserAndFolders(t *testing.T, repo *Repository, userID string) {
	t.Helper()
	ctx := context.Background()
	_, err := repo.db.ExecContext(ctx, `
		INSERT INTO users (id, username, password_hash, role, created_at, updated_at)
		VALUES (?, ?, 'hash', 'user', 1000, 1000)`, userID, userID)
	if err != nil {
		t.Fatalf("seed user %s: %v", userID, err)
	}
	_, err = repo.db.ExecContext(ctx, `
		INSERT INTO email_accounts (
			id, user_id, email_address, display_name,
			imap_host, imap_port, imap_username, smtp_host, smtp_port, auth_type,
			encrypted_credential, encrypted_dek, created_at, updated_at
		) VALUES (?, ?, 'u@example.com', 'U', 'imap.e.com', 993, 'u@example.com', 'smtp.e.com', 465, 'password', 'c', 'd', 1000, 1000)`,
		"acc-"+userID, userID,
	)
	if err != nil {
		t.Fatalf("seed account %s: %v", userID, err)
	}
	for _, f := range []struct{ id, role string }{
		{"f-inbox-" + userID, "inbox"},
		{"f-sent-" + userID, "sent"},
		{"f-drafts-" + userID, "drafts"},
		{"f-trash-" + userID, "trash"},
		{"f-junk-" + userID, "junk"},
	} {
		_, err = repo.db.ExecContext(ctx, `
			INSERT INTO folders (id, user_id, account_id, remote_name, display_name, role, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, 1000, 1000)`,
			f.id, userID, "acc-"+userID, f.role, f.role, f.role,
		)
		if err != nil {
			t.Fatalf("seed folder %s: %v", f.id, err)
		}
	}
}

func TestReclassifyRepoCountAndPagination(t *testing.T) {
	repo := newTestRepo(t)
	ctx := context.Background()
	seedReclassifyUserAndFolders(t, repo, "u1")
	seedReclassifyUserAndFolders(t, repo, "u2")

	// u1: 3 inbox messages (with existing ai_category), 1 old, plus sent/drafts/trash/junk
	seedReclassifyMessage(t, repo, "u1", "f-inbox-u1", "m1", "work", 3000)
	seedReclassifyMessage(t, repo, "u1", "f-inbox-u1", "m2", "", 2000)
	seedReclassifyMessage(t, repo, "u1", "f-inbox-u1", "m3", "spam", 2000)
	seedReclassifyMessage(t, repo, "u1", "f-inbox-u1", "m-old", "work", 500)
	seedReclassifyMessage(t, repo, "u1", "f-sent-u1", "m-sent", "", 3000)
	seedReclassifyMessage(t, repo, "u1", "f-drafts-u1", "m-drafts", "", 3000)
	seedReclassifyMessage(t, repo, "u1", "f-trash-u1", "m-trash", "", 3000)
	seedReclassifyMessage(t, repo, "u1", "f-junk-u1", "m-junk", "", 3000)

	// u2: 1 inbox message
	seedReclassifyMessage(t, repo, "u2", "f-inbox-u2", "m-u2", "", 3000)

	cnt, err := repo.CountReclassifyCandidates(ctx, "u1", 1000)
	if err != nil || cnt != 3 {
		t.Fatalf("CountReclassifyCandidates(u1, 1000) = %d, %v; want 3", cnt, err)
	}
	cntAll, err := repo.CountReclassifyCandidates(ctx, "u1", 0)
	if err != nil || cntAll != 4 {
		t.Fatalf("CountReclassifyCandidates(u1, 0) = %d, %v; want 4", cntAll, err)
	}

	// Keyset pagination without duplicates
	p1, err := repo.ListReclassifyCandidates(ctx, "u1", 1000, math.MaxInt64, "", 2)
	if err != nil || len(p1) != 2 {
		t.Fatalf("page 1 = %d, %v; want 2", len(p1), err)
	}
	p2, err := repo.ListReclassifyCandidates(ctx, "u1", 1000, p1[1].ReceivedAt, p1[1].ID, 2)
	if err != nil || len(p2) != 1 {
		t.Fatalf("page 2 = %d, %v; want 1", len(p2), err)
	}
	seen := map[string]bool{}
	for _, m := range append(p1, p2...) {
		if seen[m.ID] {
			t.Fatalf("duplicate message %s in pagination", m.ID)
		}
		seen[m.ID] = true
	}
}

func TestReclassifyRepoJobLifecycleAndIsolation(t *testing.T) {
	repo := newTestRepo(t)
	ctx := context.Background()
	seedReclassifyUserAndFolders(t, repo, "u1")
	seedReclassifyUserAndFolders(t, repo, "u2")

	if _, err := repo.GetReclassifyJob(ctx, "u1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound, got %v", err)
	}

	job, err := repo.StartReclassifyJob(ctx, "u1", 1000, 5, 100)
	if err != nil || job.Status != "running" || job.Total != 5 {
		t.Fatalf("StartReclassifyJob = %+v, %v", job, err)
	}
	if _, err := repo.StartReclassifyJob(ctx, "u1", 1000, 5, 200); !errors.Is(err, ErrConflict) {
		t.Fatalf("expected ErrConflict on duplicate start, got %v", err)
	}
	// u2 is isolated
	if _, err := repo.GetReclassifyJob(ctx, "u2"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound for u2, got %v", err)
	}

	active, err := repo.ListActiveReclassifyUsers(ctx)
	if err != nil || len(active) != 1 || active[0] != "u1" {
		t.Fatalf("ListActiveReclassifyUsers = %v, %v", active, err)
	}

	if err := repo.StopReclassifyJob(ctx, "u1", 300); err != nil {
		t.Fatalf("StopReclassifyJob: %v", err)
	}
	job, _ = repo.GetReclassifyJob(ctx, "u1")
	if job.Status != "stopped" {
		t.Fatalf("status = %s; want stopped", job.Status)
	}
	// Can start again after stopped
	if _, err := repo.StartReclassifyJob(ctx, "u1", 0, 10, 400); err != nil {
		t.Fatalf("restart after stop: %v", err)
	}
}

func TestReclassifySkipsSenderRules(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	seedReclassifyUserAndFolders(t, repo, "u1")

	seedReclassifyMessage(t, repo, "u1", "f-inbox-u1", "m-ruled", "other", 1000)
	seedReclassifyMessage(t, repo, "u1", "f-inbox-u1", "m-normal", "other", 2000)
	if _, err := repo.db.ExecContext(ctx, `UPDATE messages SET from_address = 'ruled@example.com' WHERE id = 'm-ruled'`); err != nil {
		t.Fatalf("update from_address m-ruled: %v", err)
	}
	if _, err := repo.db.ExecContext(ctx, `UPDATE messages SET from_address = 'normal@example.com' WHERE id = 'm-normal'`); err != nil {
		t.Fatalf("update from_address m-normal: %v", err)
	}

	if _, err := repo.UpsertSenderRule(ctx, "u1", "Ruled@Example.com", "billing"); err != nil {
		t.Fatalf("UpsertSenderRule: %v", err)
	}

	cnt, err := repo.CountReclassifyCandidates(ctx, "u1", 0)
	if err != nil {
		t.Fatalf("CountReclassifyCandidates: %v", err)
	}
	if cnt != 1 {
		t.Fatalf("count = %d; want 1", cnt)
	}

	list, err := repo.ListReclassifyCandidates(ctx, "u1", 0, math.MaxInt64, "", 10)
	if err != nil {
		t.Fatalf("ListReclassifyCandidates: %v", err)
	}
	if len(list) != 1 || list[0].FromAddress != "normal@example.com" {
		t.Fatalf("candidates = %+v; want only normal@example.com", list)
	}
}
