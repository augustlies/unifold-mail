package db

import (
	"context"
	"path/filepath"
	"testing"
)

func TestMigration012AdditiveAndCompatible(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d, err := Open(ctx, filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer func() { _ = d.Close() }()

	if err := d.Migrate(ctx); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	var version string
	if err := d.SQLDB().QueryRowContext(ctx,
		`SELECT version FROM schema_migrations WHERE version = '012_message_body_fetch_state.sql'`,
	).Scan(&version); err != nil {
		t.Fatalf("012 not recorded in schema_migrations: %v", err)
	}

	var count int
	if err := d.SQLDB().QueryRowContext(ctx,
		`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='message_body_fetch_state'`,
	).Scan(&count); err != nil || count != 1 {
		t.Fatalf("message_body_fetch_state table missing: count=%d err=%v", count, err)
	}

	// Verify old queries on messages and message_bodies still work unchanged.
	if _, err := d.SQLDB().ExecContext(ctx, `SELECT id, body_fetched, snippet FROM messages LIMIT 1`); err != nil {
		t.Fatalf("old messages query failed: %v", err)
	}
	if _, err := d.SQLDB().ExecContext(ctx, `SELECT message_id, body_plain_zstd, body_html_zstd FROM message_bodies LIMIT 1`); err != nil {
		t.Fatalf("old message_bodies query failed: %v", err)
	}
}
