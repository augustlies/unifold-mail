package db

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"testing"
	"time"
)

var sqliteHeader = []byte("SQLite format 3\x00")

// insertSnapshotUsers writes n user rows whose usernames start with prefix.
func insertSnapshotUsers(t *testing.T, d *DB, prefix string, n int) {
	t.Helper()
	ctx := context.Background()
	now := time.Now().UnixMilli()
	for i := 0; i < n; i++ {
		_, err := d.SQLDB().ExecContext(ctx,
			`INSERT INTO users (id, username, password_hash, created_at, updated_at)
			 VALUES (?, ?, 'x', ?, ?)`,
			fmt.Sprintf("%s-id-%d", prefix, i), fmt.Sprintf("%s-%d", prefix, i), now, now)
		if err != nil {
			t.Fatalf("insert user %d: %v", i, err)
		}
	}
}

func listUsernames(t *testing.T, d *DB) []string {
	t.Helper()
	rows, err := d.SQLDB().QueryContext(context.Background(),
		`SELECT username FROM users ORDER BY username`)
	if err != nil {
		t.Fatalf("query users: %v", err)
	}
	defer rows.Close()
	var names []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			t.Fatalf("scan user: %v", err)
		}
		names = append(names, name)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate users: %v", err)
	}
	return names
}

func sortedVersions(t *testing.T, d *DB) []string {
	t.Helper()
	applied, err := d.appliedVersions(context.Background())
	if err != nil {
		t.Fatalf("appliedVersions: %v", err)
	}
	out := make([]string, 0, len(applied))
	for v := range applied {
		out = append(out, v)
	}
	sort.Strings(out)
	return out
}

func TestVacuumIntoProducesConsistentCopy(t *testing.T) {
	ctx := context.Background()
	src := openTestDB(t)
	insertSnapshotUsers(t, src, "alice", 3)

	dest := filepath.Join(t.TempDir(), "snapshot.db")
	if err := src.VacuumInto(ctx, dest); err != nil {
		t.Fatalf("VacuumInto: %v", err)
	}

	raw, err := os.ReadFile(dest)
	if err != nil {
		t.Fatalf("read snapshot: %v", err)
	}
	if !bytes.HasPrefix(raw, sqliteHeader) {
		t.Fatalf("snapshot header = %q, want %q", raw[:min(len(raw), 16)], sqliteHeader)
	}

	snap, err := Open(ctx, dest)
	if err != nil {
		t.Fatalf("Open snapshot: %v", err)
	}
	t.Cleanup(func() { _ = snap.Close() })

	if got, want := listUsernames(t, snap), listUsernames(t, src); fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("snapshot users = %v, want %v", got, want)
	}
	srcMode, err := src.JournalMode(ctx)
	if err != nil {
		t.Fatalf("source journal mode: %v", err)
	}
	snapMode, err := snap.JournalMode(ctx)
	if err != nil {
		t.Fatalf("snapshot journal mode: %v", err)
	}
	if srcMode != snapMode {
		t.Fatalf("snapshot journal_mode = %q, want %q", snapMode, srcMode)
	}
	if got, want := sortedVersions(t, snap), sortedVersions(t, src); fmt.Sprint(got) != fmt.Sprint(want) || len(got) == 0 {
		t.Fatalf("snapshot migrations = %v, want %v", got, want)
	}
	// Re-running Migrate on the snapshot must be a no-op.
	if err := snap.Migrate(ctx); err != nil {
		t.Fatalf("Migrate snapshot: %v", err)
	}
}

func TestVacuumIntoInMemoryUnsupported(t *testing.T) {
	ctx := context.Background()
	mem, err := Open(ctx, ":memory:")
	if err != nil {
		t.Fatalf("Open memory: %v", err)
	}
	t.Cleanup(func() { _ = mem.Close() })

	dest := filepath.Join(t.TempDir(), "snapshot.db")
	if err := mem.VacuumInto(ctx, dest); !errors.Is(err, ErrSnapshotUnsupported) {
		t.Fatalf("VacuumInto memory err = %v, want ErrSnapshotUnsupported", err)
	}
	if _, err := os.Stat(dest); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("memory snapshot left a file behind: %v", err)
	}
}

func TestVacuumIntoRejectsExistingDest(t *testing.T) {
	ctx := context.Background()
	src := openTestDB(t)

	dest := filepath.Join(t.TempDir(), "snapshot.db")
	original := []byte("keep me")
	if err := os.WriteFile(dest, original, 0o600); err != nil {
		t.Fatalf("seed dest: %v", err)
	}
	if err := src.VacuumInto(ctx, dest); err == nil {
		t.Fatal("VacuumInto over existing file succeeded, want error")
	}
	got, err := os.ReadFile(dest)
	if err != nil {
		t.Fatalf("read dest: %v", err)
	}
	if !bytes.Equal(got, original) {
		t.Fatalf("existing dest was modified: %q", got)
	}
}

func TestVacuumIntoRequiresExistingDir(t *testing.T) {
	ctx := context.Background()
	src := openTestDB(t)

	missingDir := filepath.Join(t.TempDir(), "missing")
	dest := filepath.Join(missingDir, "snapshot.db")
	if err := src.VacuumInto(ctx, dest); err == nil {
		t.Fatal("VacuumInto into missing directory succeeded, want error")
	}
	if _, err := os.Stat(missingDir); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("VacuumInto created the directory: %v", err)
	}
	if err := src.VacuumInto(ctx, "  "); err == nil {
		t.Fatal("VacuumInto with empty dest succeeded, want error")
	}
}

func TestVacuumIntoFailureLeavesNoResidue(t *testing.T) {
	src := openTestDB(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	dir := t.TempDir()
	dest := filepath.Join(dir, "snapshot.db")
	if err := src.VacuumInto(ctx, dest); err == nil {
		t.Fatal("VacuumInto with cancelled context succeeded, want error")
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("read dir: %v", err)
	}
	if len(entries) != 0 {
		t.Fatalf("failed snapshot left %d file(s) behind", len(entries))
	}
}

func TestVacuumIntoConcurrentWrites(t *testing.T) {
	ctx := context.Background()
	src := openTestDB(t)
	insertSnapshotUsers(t, src, "seed", 50)

	stop := make(chan struct{})
	writeErr := make(chan error, 1)
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		now := time.Now().UnixMilli()
		for i := 0; ; i++ {
			select {
			case <-stop:
				return
			default:
			}
			_, err := src.SQLDB().ExecContext(ctx,
				`INSERT INTO users (id, username, password_hash, created_at, updated_at)
				 VALUES (?, ?, 'x', ?, ?)`,
				fmt.Sprintf("live-id-%d", i), fmt.Sprintf("live-%d", i), now, now)
			if err != nil {
				writeErr <- err
				return
			}
		}
	}()

	dir := t.TempDir()
	for i := 0; i < 3; i++ {
		dest := filepath.Join(dir, fmt.Sprintf("snapshot-%d.db", i))
		if err := src.VacuumInto(ctx, dest); err != nil {
			close(stop)
			wg.Wait()
			t.Fatalf("VacuumInto during writes: %v", err)
		}
		snap, err := Open(ctx, dest)
		if err != nil {
			close(stop)
			wg.Wait()
			t.Fatalf("Open snapshot %d: %v", i, err)
		}
		if n := len(listUsernames(t, snap)); n < 50 {
			t.Errorf("snapshot %d has %d users, want >= 50", i, n)
		}
		_ = snap.Close()
	}
	close(stop)
	wg.Wait()

	select {
	case err := <-writeErr:
		t.Fatalf("concurrent write failed: %v", err)
	default:
	}
}
