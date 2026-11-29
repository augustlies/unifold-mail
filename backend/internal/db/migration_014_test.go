package db

import (
	"context"
	"io/fs"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

func TestMigration014AddsRebuildStagingWithoutChangingLiveMail(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	d, err := Open(ctx, filepath.Join(t.TempDir(), "upgrade.db"))
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer func() { _ = d.Close() }()
	if _, err := d.SQLDB().ExecContext(ctx, `CREATE TABLE schema_migrations (
		version TEXT PRIMARY KEY, applied_at INTEGER NOT NULL
	)`); err != nil {
		t.Fatalf("create schema_migrations: %v", err)
	}
	entries, err := fs.ReadDir(embeddedMigrations, "migrations")
	if err != nil {
		t.Fatalf("ReadDir: %v", err)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	for _, entry := range entries {
		name := entry.Name()
		if !strings.HasSuffix(name, ".sql") || strings.HasPrefix(name, "014_") {
			continue
		}
		raw, err := fs.ReadFile(embeddedMigrations, "migrations/"+name)
		if err != nil {
			t.Fatalf("read %s: %v", name, err)
		}
		if _, err := d.SQLDB().ExecContext(ctx, string(raw)); err != nil {
			t.Fatalf("apply %s: %v", name, err)
		}
		if _, err := d.SQLDB().ExecContext(ctx,
			`INSERT INTO schema_migrations (version, applied_at) VALUES (?, 1)`, name); err != nil {
			t.Fatalf("record %s: %v", name, err)
		}
	}
	for _, query := range []string{
		`INSERT INTO users (id, username, password_hash, role, created_at, updated_at) VALUES ('u1', 'alice', 'h', 'admin', 1, 1)`,
		`INSERT INTO email_accounts (id, user_id, email_address, display_name, imap_host, imap_port, imap_security, imap_username, smtp_host, smtp_port, smtp_security, auth_type, encrypted_credential, encrypted_dek, created_at, updated_at) VALUES ('a1', 'u1', 'a@b.c', 'A', 'imap.b.c', 993, 'tls', 'a@b.c', 'smtp.b.c', 465, 'tls', 'password', X'01', X'02', 1, 1)`,
		`INSERT INTO folders (id, user_id, account_id, remote_name, display_name, role, created_at, updated_at) VALUES ('f1', 'u1', 'a1', 'INBOX', 'INBOX', 'inbox', 1, 1)`,
		`INSERT INTO messages (id, user_id, account_id, folder_id, remote_uid, thread_id, subject, from_name, from_address, to_json, cc_json, snippet, received_at, sent_at, created_at, updated_at) VALUES ('m1', 'u1', 'a1', 'f1', 1, 't1', 'hi', 'Bob', 'b@c.d', '[]', '[]', 'snip', 100, 100, 100, 100)`,
	} {
		if _, err := d.SQLDB().ExecContext(ctx, query); err != nil {
			t.Fatalf("seed pre-014 data: %v", err)
		}
	}
	if err := d.Migrate(ctx); err != nil {
		t.Fatalf("Migrate after 013: %v", err)
	}
	var subject string
	if err := d.SQLDB().QueryRowContext(ctx,
		`SELECT subject FROM messages WHERE user_id = 'u1' AND id = 'm1'`).Scan(&subject); err != nil || subject != "hi" {
		t.Fatalf("live message after migration = %q, %v", subject, err)
	}
	for _, table := range []string{"folder_message_rebuilds", "folder_message_rebuild_messages"} {
		var count int
		if err := d.SQLDB().QueryRowContext(ctx,
			`SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?`, table).Scan(&count); err != nil || count != 1 {
			t.Fatalf("staging table %s: count=%d err=%v", table, count, err)
		}
	}
}
