package db

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
)

// coreTables is the full §5.1 schema; messages_fts is a virtual table.
var coreTables = []string{
	"users",
	"user_sessions",
	"email_accounts",
	"folders",
	"messages",
	"message_bodies",
	"messages_fts",
	"attachments",
	"sync_actions",
	"drafts",
	"agent_tokens",
	"outbound_approvals",
	"audit_logs",
	"compose_uploads",
	"folder_message_rebuilds",
	"folder_message_rebuild_messages",
}

var coreIndexes = []string{
	"idx_user_sessions_user",
	"idx_email_accounts_user",
	"idx_folders_user_account",
	"idx_messages_user_received",
	"idx_messages_account_folder",
	"idx_messages_thread",
	"idx_messages_dedup_msgid",
	"idx_messages_dedup_gm",
	"idx_message_bodies_user",
	"idx_attachments_user_msg",
	"idx_sync_actions_user_account",
	"idx_sync_actions_user_message_status",
	"idx_folder_message_rebuilds_created",
	"idx_drafts_user",
	"idx_agent_tokens_user",
	"idx_outbound_approvals_user_status",
	"idx_audit_logs_user_time",
	"idx_compose_uploads_user",
}

// openTestDB creates an isolated on-disk database and applies the schema.
func openTestDB(t *testing.T) *DB {
	t.Helper()
	ctx := context.Background()
	d, err := Open(ctx, filepath.Join(t.TempDir(), "unifold.db"))
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { _ = d.Close() })
	if err := d.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	return d
}

func schemaExists(t *testing.T, d *DB, typ, name string) bool {
	t.Helper()
	var n int
	err := d.SQLDB().QueryRowContext(context.Background(),
		`SELECT COUNT(*) FROM sqlite_master WHERE type = ? AND name = ?`, typ, name).Scan(&n)
	if err != nil {
		t.Fatalf("query sqlite_master for %s: %v", name, err)
	}
	return n > 0
}

func appliedCount(t *testing.T, d *DB) int {
	t.Helper()
	var n int
	if err := d.SQLDB().QueryRowContext(context.Background(),
		`SELECT COUNT(*) FROM schema_migrations`).Scan(&n); err != nil {
		t.Fatalf("count schema_migrations: %v", err)
	}
	return n
}

func TestOpenFileDatabaseAppliesWALPolicy(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "nested", "unifold.db")

	d, err := Open(ctx, path)
	if err != nil {
		t.Fatalf("Open(%q): %v", path, err)
	}
	defer d.Close()

	if d.InMemory() {
		t.Fatal("file database reported as in-memory")
	}
	mode, err := d.JournalMode(ctx)
	if err != nil {
		t.Fatalf("JournalMode: %v", err)
	}
	if mode != "wal" {
		t.Fatalf("journal_mode = %q, want wal", mode)
	}
	// Open itself verifies busy_timeout/cache_size/synchronous; re-check the
	// foreign key switch from the public pool.
	var fk int
	if err := d.SQLDB().QueryRowContext(ctx, "PRAGMA foreign_keys").Scan(&fk); err != nil {
		t.Fatalf("read foreign_keys: %v", err)
	}
	if fk != 1 {
		t.Fatalf("foreign_keys = %d, want 1", fk)
	}
}

func TestOpenMemoryDatabase(t *testing.T) {
	ctx := context.Background()
	d, err := Open(ctx, ":memory:")
	if err != nil {
		t.Fatalf("Open(:memory:): %v", err)
	}
	defer d.Close()

	if !d.InMemory() {
		t.Fatal("in-memory database not detected")
	}
	if err := d.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	if !schemaExists(t, d, "table", "messages") {
		t.Fatal("messages table missing in in-memory database")
	}
	if mode, err := d.JournalMode(ctx); err != nil {
		t.Fatalf("JournalMode: %v", err)
	} else if mode != "memory" {
		t.Fatalf("journal_mode = %q, want memory", mode)
	}
}

func TestOpenRejectsEmptyPath(t *testing.T) {
	if _, err := Open(context.Background(), "   "); err == nil {
		t.Fatal("Open with blank path succeeded, want error")
	}
}

func TestMigrateCreatesAllTablesAndIndexes(t *testing.T) {
	d := openTestDB(t)

	for _, name := range coreTables {
		if !schemaExists(t, d, "table", name) {
			t.Errorf("table %q missing", name)
		}
	}
	for _, name := range coreIndexes {
		if !schemaExists(t, d, "index", name) {
			t.Errorf("index %q missing", name)
		}
	}
	if got := appliedCount(t, d); got != 14 {
		t.Fatalf("applied migrations = %d, want 14", got)
	}
}

func TestMigrateIsIdempotent(t *testing.T) {
	ctx := context.Background()
	d := openTestDB(t)

	var before int
	if err := d.SQLDB().QueryRowContext(ctx,
		`SELECT COUNT(*) FROM sqlite_master`).Scan(&before); err != nil {
		t.Fatalf("count sqlite_master: %v", err)
	}

	if err := d.Migrate(ctx); err != nil {
		t.Fatalf("second Migrate: %v", err)
	}
	if err := d.Migrate(ctx); err != nil {
		t.Fatalf("third Migrate: %v", err)
	}

	if got := appliedCount(t, d); got != 14 {
		t.Fatalf("applied migrations = %d, want 14", got)
	}
	var after int
	if err := d.SQLDB().QueryRowContext(ctx,
		`SELECT COUNT(*) FROM sqlite_master`).Scan(&after); err != nil {
		t.Fatalf("count sqlite_master: %v", err)
	}
	if before != after {
		t.Fatalf("schema objects changed from %d to %d on re-migration", before, after)
	}
}

func TestMigrateRollsBackFailedMigration(t *testing.T) {
	ctx := context.Background()
	d := openTestDB(t)

	fsys := fstest.MapFS{
		"migrations/001_broken.sql": &fstest.MapFile{
			Data: []byte("CREATE TABLE half_built (id TEXT PRIMARY KEY);\n" +
				"INSERT INTO does_not_exist (id) VALUES ('x');\n"),
		},
	}
	if err := d.migrate(ctx, fsys, "migrations"); err == nil {
		t.Fatal("migrate with broken SQL succeeded, want error")
	}
	if schemaExists(t, d, "table", "half_built") {
		t.Fatal("half_built table survived a failed migration transaction")
	}
	if got := appliedCount(t, d); got != 14 {
		t.Fatalf("applied migrations = %d, want only the 001..014 rows", got)
	}
}

func TestMigrateRejectsMissingMigrations(t *testing.T) {
	d := openTestDB(t)
	if err := d.migrate(context.Background(), fstest.MapFS{}, "migrations"); err == nil {
		t.Fatal("migrate without .sql files succeeded, want error")
	}
}

func TestMessagesFTSIsSearchable(t *testing.T) {
	ctx := context.Background()
	d := openTestDB(t)

	if !schemaExists(t, d, "table", "messages_fts") {
		t.Fatal("messages_fts missing")
	}
	_, err := d.SQLDB().ExecContext(ctx, `
		INSERT INTO messages_fts
			(rowid, message_id, user_id, subject, from_text, to_text, body_plain, attachment_names)
		VALUES (1, 'msg-1', 'user-1', 'unifold invoice', 'a@example.com',
		        'b@example.com', 'please pay the invoice', '')`)
	if err != nil {
		t.Fatalf("insert into messages_fts: %v", err)
	}

	var rowid int64
	err = d.SQLDB().QueryRowContext(ctx,
		`SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?`, "invoice").Scan(&rowid)
	if err != nil {
		t.Fatalf("search messages_fts: %v", err)
	}
	if rowid != 1 {
		t.Fatalf("MATCH returned rowid %d, want 1", rowid)
	}

	var found int
	err = d.SQLDB().QueryRowContext(ctx,
		`SELECT COUNT(*) FROM messages_fts WHERE messages_fts MATCH ?`, "zzzznomatch").Scan(&found)
	if err != nil {
		t.Fatalf("search for absent term: %v", err)
	}
	if found != 0 {
		t.Fatalf("absent term matched %d rows, want 0", found)
	}
}

func TestMessagesFTSIsContentlessTrigram(t *testing.T) {
	d := openTestDB(t)
	var ddl string
	err := d.SQLDB().QueryRowContext(context.Background(),
		`SELECT sql FROM sqlite_master WHERE name = 'messages_fts'`).Scan(&ddl)
	if err != nil {
		t.Fatalf("read messages_fts DDL: %v", err)
	}
	for _, want := range []string{"content=''", "tokenize='trigram'"} {
		if !strings.Contains(ddl, want) {
			t.Errorf("messages_fts DDL missing %q: %s", want, ddl)
		}
	}
}

func TestForeignKeyCascadeDeletesChildren(t *testing.T) {
	ctx := context.Background()
	d := openTestDB(t)

	stmts := []string{
		`INSERT INTO users (id, username, password_hash, created_at, updated_at)
		 VALUES ('u1', 'admin', 'hash', 1, 1)`,
		`INSERT INTO email_accounts
			(id, user_id, email_address, imap_host, imap_username,
			 encrypted_credential, encrypted_dek, created_at, updated_at)
		 VALUES ('a1', 'u1', 'me@example.com', 'imap.example.com', 'me@example.com',
			 'v1:cred', 'v1:dek', 1, 1)`,
		`INSERT INTO folders
			(id, user_id, account_id, remote_name, display_name, created_at, updated_at)
		 VALUES ('f1', 'u1', 'a1', 'INBOX', 'Inbox', 1, 1)`,
		`INSERT INTO messages
			(id, user_id, account_id, folder_id, remote_uid, thread_id,
			 sent_at, received_at, created_at, updated_at)
		 VALUES ('m1', 'u1', 'a1', 'f1', 42, 't1', 1, 1, 1, 1)`,
		`INSERT INTO message_bodies (message_id, user_id, fetched_at) VALUES ('m1', 'u1', 1)`,
		`INSERT INTO attachments
			(id, user_id, message_id, imap_part_id, filename, content_type, created_at)
		 VALUES ('at1', 'u1', 'm1', '2', 'invoice.pdf', 'application/pdf', 1)`,
	}
	for _, stmt := range stmts {
		if _, err := d.SQLDB().ExecContext(ctx, stmt); err != nil {
			t.Fatalf("insert fixture: %v\nSQL: %s", err, stmt)
		}
	}

	if _, err := d.SQLDB().ExecContext(ctx, `DELETE FROM users WHERE id = 'u1'`); err != nil {
		t.Fatalf("delete user: %v", err)
	}

	for _, table := range []string{"email_accounts", "folders", "messages", "message_bodies", "attachments"} {
		var n int
		if err := d.SQLDB().QueryRowContext(ctx, `SELECT COUNT(*) FROM `+table).Scan(&n); err != nil {
			t.Fatalf("count %s: %v", table, err)
		}
		if n != 0 {
			t.Errorf("%s still has %d rows after user delete", table, n)
		}
	}
}

func TestForeignKeyConstraintIsEnforced(t *testing.T) {
	ctx := context.Background()
	d := openTestDB(t)

	_, err := d.SQLDB().ExecContext(ctx, `
		INSERT INTO folders (id, user_id, account_id, remote_name, display_name, created_at, updated_at)
		VALUES ('f1', 'missing-user', 'missing-account', 'INBOX', 'Inbox', 1, 1)`)
	if err == nil {
		t.Fatal("insert with dangling foreign keys succeeded, want error")
	}
}

func TestSchemaMigrationsTableShape(t *testing.T) {
	d := openTestDB(t)
	var n int
	err := d.SQLDB().QueryRowContext(context.Background(),
		`SELECT COUNT(*) FROM pragma_table_info('schema_migrations')
		 WHERE name IN ('version', 'applied_at')`).Scan(&n)
	if err != nil {
		t.Fatalf("inspect schema_migrations: %v", err)
	}
	if n != 2 {
		t.Fatalf("schema_migrations has %d of 2 expected columns", n)
	}
	var version string
	if err := d.SQLDB().QueryRowContext(context.Background(),
		`SELECT version FROM schema_migrations ORDER BY version LIMIT 1`).Scan(&version); err != nil {
		t.Fatalf("read first migration version: %v", err)
	}
	if version != "001_init.sql" {
		t.Fatalf("first version = %q, want 001_init.sql", version)
	}
}
