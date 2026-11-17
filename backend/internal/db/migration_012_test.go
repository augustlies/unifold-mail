package db

import (
	"context"
	"io/fs"
	"path/filepath"
	"sort"
	"strings"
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

func TestMigration012UpgradeFrom011PreservesData(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d, err := Open(ctx, filepath.Join(t.TempDir(), "upgrade.db"))
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer func() { _ = d.Close() }()

	if _, err := d.SQLDB().ExecContext(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);`); err != nil {
		t.Fatalf("create schema_migrations: %v", err)
	}
	entries, err := fs.ReadDir(embeddedMigrations, "migrations")
	if err != nil {
		t.Fatalf("readdir: %v", err)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	for _, e := range entries {
		name := e.Name()
		if !strings.HasSuffix(name, ".sql") || strings.HasPrefix(name, "012_") {
			continue
		}
		raw, err := fs.ReadFile(embeddedMigrations, "migrations/"+name)
		if err != nil {
			t.Fatalf("read %s: %v", name, err)
		}
		if _, err := d.SQLDB().ExecContext(ctx, string(raw)); err != nil {
			t.Fatalf("exec %s: %v", name, err)
		}
		if _, err := d.SQLDB().ExecContext(ctx, `INSERT INTO schema_migrations (version, applied_at) VALUES (?, 1)`, name); err != nil {
			t.Fatalf("record %s: %v", name, err)
		}
	}

	// Insert a user, account, folder, and message before 012 runs.
	if _, err := d.SQLDB().ExecContext(ctx, `INSERT INTO users (id, username, password_hash, role, created_at, updated_at) VALUES ('u1', 'alice', 'h', 'admin', 1, 1)`); err != nil {
		t.Fatalf("insert user: %v", err)
	}
	if _, err := d.SQLDB().ExecContext(ctx, `INSERT INTO email_accounts (id, user_id, email_address, display_name, imap_host, imap_port, imap_security, imap_username, smtp_host, smtp_port, smtp_security, auth_type, encrypted_credential, encrypted_dek, created_at, updated_at) VALUES ('a1', 'u1', 'a@b.c', 'A', 'imap.b.c', 993, 'tls', 'a@b.c', 'smtp.b.c', 465, 'tls', 'password', X'01', X'02', 1, 1)`); err != nil {
		t.Fatalf("insert account: %v", err)
	}
	if _, err := d.SQLDB().ExecContext(ctx, `INSERT INTO folders (id, user_id, account_id, remote_name, display_name, role, created_at, updated_at) VALUES ('f1', 'u1', 'a1', 'INBOX', 'INBOX', 'inbox', 1, 1)`); err != nil {
		t.Fatalf("insert folder: %v", err)
	}
	if _, err := d.SQLDB().ExecContext(ctx, `INSERT INTO messages (id, user_id, account_id, folder_id, remote_uid, thread_id, subject, from_name, from_address, to_json, cc_json, snippet, received_at, sent_at, created_at, updated_at) VALUES ('m1', 'u1', 'a1', 'f1', 1, 't1', 'hi', 'Bob', 'b@c.d', '[]', '[]', 'snip', 100, 100, 100, 100)`); err != nil {
		t.Fatalf("insert message: %v", err)
	}

	// Now run Migrate() which applies 012.
	if err := d.Migrate(ctx); err != nil {
		t.Fatalf("migrate 012: %v", err)
	}

	var subj string
	if err := d.SQLDB().QueryRowContext(ctx, `SELECT subject FROM messages WHERE id = 'm1'`).Scan(&subj); err != nil || subj != "hi" {
		t.Fatalf("old message query after 012: subj=%q err=%v", subj, err)
	}
	var cnt int
	if err := d.SQLDB().QueryRowContext(ctx, `SELECT COUNT(*) FROM message_body_fetch_state`).Scan(&cnt); err != nil || cnt != 0 {
		t.Fatalf("new table query failed: cnt=%d err=%v", cnt, err)
	}
}
