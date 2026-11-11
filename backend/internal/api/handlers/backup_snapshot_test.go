package handlers_test

import (
	"bytes"
	"context"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api"
	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const snapshotPath = "/api/v1/system/backup/snapshot"

// snapshotBody is the POST body: the snapshot re-asks for the login password.
func snapshotBody(password string) map[string]string {
	return map[string]string{"current_password": password}
}

// newSnapshotHost builds a backup host whose database lives in dir. wrap
// decides what the router sees as Options.Database.
func newSnapshotHost(t *testing.T, dbPath string, wrap func(*db.DB) handlers.HealthDB) *backupHost {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, dbPath)
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	admin := backupCreateUser(t, repo, "admin", adminPassword, repository.RoleAdmin)
	backupCreateUser(t, repo, "member", backupMemberPass, repository.RoleMember)
	kek := bytes.Repeat([]byte{0x5A}, crypto.KeySize)
	handler, err := api.New(api.Options{
		Repo: repo, KEK: kek, SigningKey: bytes.Repeat([]byte{0x42}, 32),
		Database: wrap(database), MasterKeyPath: filepath.Join(t.TempDir(), "master.key"),
	})
	if err != nil {
		t.Fatalf("api.New: %v", err)
	}
	return &backupHost{t: t, handler: handler, repo: repo, kek: kek, userID: admin}
}

func asIs(d *db.DB) handlers.HealthDB { return d }

// hideSnapshot hides *db.DB behind the health interface so the router cannot
// inject a snapshot source.
func hideSnapshot(d *db.DB) handlers.HealthDB { return struct{ handlers.HealthDB }{d} }

func TestBackupSnapshotAdminDownload(t *testing.T) {
	dir := t.TempDir()
	host := newSnapshotHost(t, filepath.Join(dir, "unifold.db"), asIs)
	accounts := host.seedAccounts()
	cookies := host.login("admin", adminPassword)

	rec := host.send(http.MethodPost, snapshotPath, snapshotBody(adminPassword), cookies, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("snapshot = %d (%s)", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/vnd.sqlite3" {
		t.Fatalf("Content-Type = %q", ct)
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Fatalf("Cache-Control = %q", cc)
	}
	disposition := rec.Header().Get("Content-Disposition")
	if !regexp.MustCompile(`^attachment; filename="unifold-snapshot-\d{8}-\d{6}\.db"$`).MatchString(disposition) {
		t.Fatalf("Content-Disposition = %q", disposition)
	}
	body := rec.Body.Bytes()
	if !bytes.HasPrefix(body, []byte("SQLite format 3\x00")) {
		t.Fatalf("snapshot does not start with the SQLite header")
	}

	// The downloaded bytes are a working database holding the same rows.
	out := filepath.Join(t.TempDir(), "restored.db")
	if err := os.WriteFile(out, body, 0o600); err != nil {
		t.Fatalf("write snapshot: %v", err)
	}
	restored, err := db.Open(context.Background(), out)
	if err != nil {
		t.Fatalf("open snapshot: %v", err)
	}
	defer restored.Close()
	got, err := repository.New(restored.SQLDB()).ListAccounts(context.Background(), host.userID)
	if err != nil || len(got) != len(accounts) {
		t.Fatalf("snapshot accounts = %d (%v), want %d", len(got), err, len(accounts))
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("ReadDir: %v", err)
	}
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".tmp") || strings.HasPrefix(e.Name(), ".snapshot-") {
			t.Fatalf("temporary snapshot left behind: %s", e.Name())
		}
	}

	detail := host.backupAuditDetail("backup.snapshot", adminPassword, backupAuthCode(1))
	if want := `{"bytes":` + strconv.Itoa(len(body)) + `}`; detail != want {
		t.Fatalf("audit detail = %s, want %s", detail, want)
	}
}

func TestBackupSnapshotRejectsNonAdminAndAgent(t *testing.T) {
	dir := t.TempDir()
	host := newSnapshotHost(t, filepath.Join(dir, "unifold.db"), asIs)
	accounts := host.seedAccounts()
	member := host.login("member", backupMemberPass)
	if code := backupErrorCode(t, host.send(http.MethodPost, snapshotPath, snapshotBody(backupMemberPass), member, ""),
		http.StatusForbidden); code != "FORBIDDEN" {
		t.Fatalf("member code = %s", code)
	}
	token, err := host.repo.CreateAgentToken(context.Background(), host.userID, repository.NewAgentToken{
		Name: "agent", PermissionLevel: "send", AllowedAccountIDs: []string{accounts[0].ID},
		RequireSendApproval: true, DailySendLimit: 20,
	})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	if rec := host.send(http.MethodPost, snapshotPath, snapshotBody(adminPassword), nil, token.Plaintext); rec.Code != http.StatusUnauthorized {
		t.Fatalf("gy_pat_ snapshot = %d, want 401", rec.Code)
	}
	if rec := host.send(http.MethodPost, snapshotPath, snapshotBody(adminPassword), nil, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous snapshot = %d, want 401", rec.Code)
	}
	entries, err := host.repo.ListAuditLogs(context.Background(), host.userID, 100, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	for _, e := range entries {
		if e.Action == "backup.snapshot" {
			t.Fatalf("rejected snapshot was audited: %+v", e)
		}
	}
}

func TestBackupSnapshotUnavailable(t *testing.T) {
	cases := map[string]*backupHost{
		"nil snapshot": newSnapshotHost(t, filepath.Join(t.TempDir(), "unifold.db"), hideSnapshot),
		"in-memory":    newSnapshotHost(t, ":memory:", asIs),
	}
	for name, host := range cases {
		cookies := host.login("admin", adminPassword)
		code := backupErrorCode(t, host.send(http.MethodPost, snapshotPath, snapshotBody(adminPassword), cookies, ""),
			http.StatusServiceUnavailable)
		if code != "ERR_SNAPSHOT_UNAVAILABLE" {
			t.Fatalf("%s code = %s", name, code)
		}
	}
}
