package repository

import (
	"context"
	"errors"
	"testing"
)

func TestSenderRuleCRUDAndMatching(t *testing.T) {
	repo := newTestRepo(t)
	ctx := context.Background()
	seedReclassifyUserAndFolders(t, repo, "u1")
	seedReclassifyUserAndFolders(t, repo, "u2")

	// No rule -> nil, nil
	got, err := repo.MatchSenderRule(ctx, "u1", "nobody@example.com")
	if err != nil || got != nil {
		t.Fatalf("MatchSenderRule empty: got (%v, %v), want (nil, nil)", got, err)
	}

	// Upsert with mixed case and whitespace
	r1, err := repo.UpsertSenderRule(ctx, "u1", "  News@Example.COM ", "promo")
	if err != nil {
		t.Fatalf("UpsertSenderRule: %v", err)
	}
	if r1.FromAddress != "news@example.com" || r1.Target != "promo" {
		t.Fatalf("unexpected rule: %+v", r1)
	}

	// Upsert same normalized address updates instead of inserting
	r2, err := repo.UpsertSenderRule(ctx, "u1", "NEWS@example.com", SenderRuleJunk)
	if err != nil {
		t.Fatalf("UpsertSenderRule update: %v", err)
	}
	if r2.ID != r1.ID || r2.Target != SenderRuleJunk {
		t.Fatalf("expected same ID %s with target junk, got %+v", r1.ID, r2)
	}

	list, err := repo.ListSenderRules(ctx, "u1")
	if err != nil || len(list) != 1 {
		t.Fatalf("ListSenderRules: len=%d err=%v", len(list), err)
	}

	// Match with different casing/whitespace
	matched, err := repo.MatchSenderRule(ctx, "u1", " news@EXAMPLE.com\t")
	if err != nil || matched == nil || matched.Target != SenderRuleJunk {
		t.Fatalf("MatchSenderRule: got (%+v, %v)", matched, err)
	}

	// Cross-user isolation
	u2List, err := repo.ListSenderRules(ctx, "u2")
	if err != nil || len(u2List) != 0 {
		t.Fatalf("u2 ListSenderRules: len=%d err=%v", len(u2List), err)
	}
	if _, err := repo.DeleteSenderRule(ctx, "u2", r1.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cross-user DeleteSenderRule: got %v, want ErrNotFound", err)
	}

	// Own delete succeeds and returns target
	target, err := repo.DeleteSenderRule(ctx, "u1", r1.ID)
	if err != nil || target != SenderRuleJunk {
		t.Fatalf("DeleteSenderRule: target=%q err=%v", target, err)
	}
	if _, err := repo.DeleteSenderRule(ctx, "u1", r1.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("second DeleteSenderRule: got %v, want ErrNotFound", err)
	}
}

func TestFolderByRole(t *testing.T) {
	repo := newTestRepo(t)
	ctx := context.Background()
	seedReclassifyUserAndFolders(t, repo, "u1")

	// None -> ErrNotFound
	if _, err := repo.FolderByRole(ctx, "u1", "acc-u1", "archive"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("FolderByRole empty: got %v, want ErrNotFound", err)
	}

	// Disabled folder created earlier, enabled folder created later -> enabled wins
	_, err := repo.db.ExecContext(ctx, `
		INSERT INTO folders (id, user_id, account_id, remote_name, display_name, role, sync_enabled, created_at, updated_at)
		VALUES
			('f-disabled', 'u1', 'acc-u1', 'ArchOld', 'ArchOld', 'archive', 0, 100, 100),
			('f-enabled-2', 'u1', 'acc-u1', 'Arch2', 'Arch2', 'archive', 1, 300, 300),
			('f-enabled-1', 'u1', 'acc-u1', 'Arch1', 'Arch1', 'archive', 1, 200, 200)`)
	if err != nil {
		t.Fatalf("seed folders: %v", err)
	}

	f, err := repo.FolderByRole(ctx, "u1", "acc-u1", "archive")
	if err != nil {
		t.Fatalf("FolderByRole: %v", err)
	}
	if f.ID != "f-enabled-1" {
		t.Fatalf("FolderByRole = %s, want f-enabled-1 (sync_enabled=1, earliest created_at)", f.ID)
	}
}
