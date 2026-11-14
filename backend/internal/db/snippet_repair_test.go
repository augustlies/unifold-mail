package db

import (
	"context"
	"errors"
	"io/fs"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
)

// insertSnippetRow writes user/account/folder rows once and one message with
// the given snippet, bypassing the repository so any snippet can be stored.
func insertSnippetRow(t *testing.T, d *DB, id, snippet string) {
	t.Helper()
	ctx := context.Background()
	for _, q := range []string{
		`INSERT OR IGNORE INTO users (id, username, password_hash, created_at, updated_at)
		 VALUES ('u1', 'alice', 'h', 1, 1)`,
		`INSERT OR IGNORE INTO email_accounts (id, user_id, email_address, imap_host, imap_username,
		 encrypted_credential, encrypted_dek, created_at, updated_at)
		 VALUES ('a1', 'u1', 'a@163.com', 'imap.163.com', 'a@163.com', 'c', 'k', 1, 1)`,
		`INSERT OR IGNORE INTO folders (id, user_id, account_id, remote_name, display_name, created_at, updated_at)
		 VALUES ('f1', 'u1', 'a1', 'INBOX', 'INBOX', 1, 1)`,
	} {
		if _, err := d.SQLDB().ExecContext(ctx, q); err != nil {
			t.Fatalf("seed: %v", err)
		}
	}
	if _, err := d.SQLDB().ExecContext(ctx, `INSERT INTO messages (id, user_id, account_id, folder_id,
		remote_uid, thread_id, snippet, sent_at, received_at, created_at, updated_at)
		VALUES (?, 'u1', 'a1', 'f1', (SELECT COUNT(*) + 1 FROM messages), ?, ?, 1, 1, 1, 1)`,
		id, "t-"+id, snippet); err != nil {
		t.Fatalf("insert message %s: %v", id, err)
	}
}

func TestMigration011ClearsCodeSnippets(t *testing.T) {
	ctx := context.Background()
	d, err := Open(ctx, filepath.Join(t.TempDir(), "unifold.db"))
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { _ = d.Close() })

	// Apply 001–010 only, seed snippets, then run the full set.
	older := fstest.MapFS{}
	names, err := migrationNames(embeddedMigrations, migrationsDir)
	if err != nil {
		t.Fatalf("migrationNames: %v", err)
	}
	for _, name := range names {
		if name >= "011" {
			continue
		}
		body, err := fs.ReadFile(embeddedMigrations, migrationsDir+"/"+name)
		if err != nil {
			t.Fatalf("read %s: %v", name, err)
		}
		older[migrationsDir+"/"+name] = &fstest.MapFile{Data: body}
	}
	if err := d.migrate(ctx, older, migrationsDir); err != nil {
		t.Fatalf("migrate to 010: %v", err)
	}
	snippets := map[string]string{
		"css":      "/** * Google webfonts. Recommended",
		"media":    "@media screen { .a { color: red } }",
		"font":     "@font-face { font-family: X }",
		"import":   "@import url(x.css);",
		"comment":  "<!--[if mso]>",
		"brace":    "{ color: red }",
		"normal":   "您好，您的验证码是 123456",
		"englishy": "Meeting at 3pm {room 2}",
	}
	for id, s := range snippets {
		insertSnippetRow(t, d, id, s)
	}
	if err := d.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	for id, before := range snippets {
		var got string
		if err := d.SQLDB().QueryRowContext(ctx,
			`SELECT snippet FROM messages WHERE user_id = 'u1' AND id = ?`, id).Scan(&got); err != nil {
			t.Fatalf("read %s: %v", id, err)
		}
		wantEmpty := id != "normal" && id != "englishy"
		if wantEmpty && got != "" {
			t.Errorf("%s: snippet %q not cleared", id, got)
		}
		if !wantEmpty && got != before {
			t.Errorf("%s: snippet changed to %q, want %q", id, got, before)
		}
	}
}

// repairFailStore fails RepairEmptySnippets for every user.
type repairFailStore struct{ MaintenanceStore }

func (repairFailStore) RepairEmptySnippets(context.Context, string, int) (int64, error) {
	return 0, errors.New("boom")
}

func TestJanitorRepairsEmptySnippets(t *testing.T) {
	ctx := context.Background()
	e := newJanitorEnv(t)
	insertSnippetRow(t, e.d, "m1", "")
	if err := e.repo.SaveMessageBody(ctx, "u1", "m1", "", "<html><head><style>p{color:red}</style></head><p>真正的正文</p>"); err != nil {
		t.Fatalf("SaveMessageBody: %v", err)
	}
	if _, err := e.d.SQLDB().ExecContext(ctx, `UPDATE messages SET snippet = '' WHERE user_id = 'u1'`); err != nil {
		t.Fatalf("blank snippet: %v", err)
	}
	r := e.runOnce(t)
	if r.SnippetsRepaired != 1 || r.SnippetRepairErrors != 0 {
		t.Fatalf("report = %+v, want 1 snippet repaired", r)
	}
	var got string
	if err := e.d.SQLDB().QueryRowContext(ctx,
		`SELECT snippet FROM messages WHERE user_id = 'u1' AND id = 'm1'`).Scan(&got); err != nil {
		t.Fatalf("read snippet: %v", err)
	}
	if !strings.Contains(got, "真正的正文") || strings.Contains(got, "{") {
		t.Fatalf("snippet = %q", got)
	}

	// A failing repair is counted but does not fail the user's cleanup.
	e.j.Store = repairFailStore{MaintenanceStore: e.repo}
	r = e.runOnce(t)
	if r.SnippetRepairErrors != 1 || r.UserErrors != 0 {
		t.Fatalf("report = %+v, want 1 repair error and no user error", r)
	}
}
