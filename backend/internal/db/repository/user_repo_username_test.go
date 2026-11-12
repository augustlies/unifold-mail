package repository

import (
	"context"
	"errors"
	"testing"
)

func TestUpdateUsername(t *testing.T) {
	repo := newTestRepo(t)
	ctx := context.Background()

	u1, err := repo.CreateUser(ctx, "alice", "hash-1", RoleMember)
	if err != nil {
		t.Fatalf("create u1: %v", err)
	}
	if _, err := repo.CreateUser(ctx, "bob", "hash-2", RoleMember); err != nil {
		t.Fatalf("create u2: %v", err)
	}

	if err := repo.UpdateUsername(ctx, "", "alice2"); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("empty userID: got %v, want ErrInvalidArgument", err)
	}
	if err := repo.UpdateUsername(ctx, u1.ID, "   "); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("blank username: got %v, want ErrInvalidArgument", err)
	}
	if err := repo.UpdateUsername(ctx, "missing-id", "alice2"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing user: got %v, want ErrNotFound", err)
	}
	if err := repo.UpdateUsername(ctx, u1.ID, "bob"); !errors.Is(err, ErrConflict) {
		t.Fatalf("duplicate username: got %v, want ErrConflict", err)
	}

	if err := repo.UpdateUsername(ctx, u1.ID, "  alice_new  "); err != nil {
		t.Fatalf("update username: %v", err)
	}
	got, err := repo.GetUserByID(ctx, u1.ID)
	if err != nil {
		t.Fatalf("get user: %v", err)
	}
	if got.Username != "alice_new" {
		t.Fatalf("username = %q, want %q", got.Username, "alice_new")
	}
}

func TestUpdateUsernameSurvivesEnsureAdmin(t *testing.T) {
	repo := newTestRepo(t)
	ctx := context.Background()

	admin, created, err := repo.EnsureAdmin(ctx, "admin", "hash-admin")
	if err != nil || !created {
		t.Fatalf("EnsureAdmin initial: created=%v err=%v", created, err)
	}
	if err := repo.UpdateUsername(ctx, admin.ID, "boss"); err != nil {
		t.Fatalf("UpdateUsername: %v", err)
	}
	_, createdAgain, err := repo.EnsureAdmin(ctx, "admin", "hash-admin")
	if err != nil || createdAgain {
		t.Fatalf("EnsureAdmin restart: created=%v err=%v, want created=false", createdAgain, err)
	}
	hasUsers, err := repo.HasUsers(ctx)
	if err != nil || !hasUsers {
		t.Fatalf("HasUsers = %v, err = %v", hasUsers, err)
	}
	got, err := repo.GetUserByID(ctx, admin.ID)
	if err != nil {
		t.Fatalf("GetUserByID: %v", err)
	}
	if got.Username != "boss" {
		t.Fatalf("username = %q, want %q", got.Username, "boss")
	}
}
