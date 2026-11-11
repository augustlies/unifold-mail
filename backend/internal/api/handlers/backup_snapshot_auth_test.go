package handlers_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
)

// snapshotTempFiles lists the leftover VACUUM INTO scratch files in dir.
func snapshotTempFiles(t *testing.T, dir string) []string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("ReadDir: %v", err)
	}
	var left []string
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".snapshot-") || strings.HasSuffix(e.Name(), ".tmp") {
			left = append(left, e.Name())
		}
	}
	return left
}

// snapshotAuditCount counts backup.snapshot rows, so a rejected call can be
// proven to leave no trace.
func snapshotAuditCount(t *testing.T, host *backupHost) int {
	t.Helper()
	entries, err := host.repo.ListAuditLogs(context.Background(), host.userID, 100, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	count := 0
	for _, e := range entries {
		if e.Action == "backup.snapshot" {
			count++
		}
	}
	return count
}

func TestBackupSnapshotRequiresPost(t *testing.T) {
	dir := t.TempDir()
	host := newSnapshotHost(t, filepath.Join(dir, "unifold.db"), asIs)
	host.seedAccounts()
	cookies := host.login("admin", adminPassword)

	// A top-level navigation, an <img> or a cross-site <a href> is a GET and
	// must not reach the handler at all.
	rec := host.send(http.MethodGet, snapshotPath, nil, cookies, "")
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET snapshot = %d, want 405 (%s)", rec.Code, rec.Body.String())
	}
	if body := rec.Body.Bytes(); bytes.HasPrefix(body, []byte("SQLite format 3\x00")) {
		t.Fatal("GET snapshot returned the database")
	}
	if left := snapshotTempFiles(t, dir); len(left) != 0 {
		t.Fatalf("GET snapshot left temporary files: %v", left)
	}
	if n := snapshotAuditCount(t, host); n != 0 {
		t.Fatalf("GET snapshot was audited %d times", n)
	}
}

func TestBackupSnapshotRequiresCSRF(t *testing.T) {
	dir := t.TempDir()
	host := newSnapshotHost(t, filepath.Join(dir, "unifold.db"), asIs)
	host.seedAccounts()
	cookies := host.login("admin", adminPassword)

	raw, err := json.Marshal(snapshotBody(adminPassword))
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, snapshotPath, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	for name, value := range cookies {
		req.AddCookie(&http.Cookie{Name: name, Value: value})
	}
	rec := httptest.NewRecorder()
	host.handler.ServeHTTP(rec, req)
	if code := backupErrorCode(t, rec, http.StatusForbidden); code != "CSRF_INVALID" {
		t.Fatalf("missing CSRF code = %s", code)
	}
	if left := snapshotTempFiles(t, dir); len(left) != 0 {
		t.Fatalf("CSRF rejection left temporary files: %v", left)
	}
	if n := snapshotAuditCount(t, host); n != 0 {
		t.Fatalf("CSRF rejection was audited %d times", n)
	}
}

func TestBackupSnapshotWrongPassword(t *testing.T) {
	dir := t.TempDir()
	host := newSnapshotHost(t, filepath.Join(dir, "unifold.db"), asIs)
	host.seedAccounts()
	cookies := host.login("admin", adminPassword)

	cases := map[string]any{
		"wrong password": snapshotBody("not-my-password"),
		"empty password": snapshotBody(""),
		"missing field":  map[string]string{},
	}
	for name, body := range cases {
		rec := host.send(http.MethodPost, snapshotPath, body, cookies, "")
		if code := backupErrorCode(t, rec, http.StatusUnauthorized); code != "INVALID_CREDENTIALS" {
			t.Fatalf("%s code = %s", name, code)
		}
		if bytes.HasPrefix(rec.Body.Bytes(), []byte("SQLite format 3\x00")) {
			t.Fatalf("%s returned the database", name)
		}
	}
	if left := snapshotTempFiles(t, dir); len(left) != 0 {
		t.Fatalf("wrong password left temporary files: %v", left)
	}
	if n := snapshotAuditCount(t, host); n != 0 {
		t.Fatalf("wrong password was audited %d times", n)
	}
}

func TestBackupSnapshotRejectsMalformedBody(t *testing.T) {
	dir := t.TempDir()
	host := newSnapshotHost(t, filepath.Join(dir, "unifold.db"), asIs)
	host.seedAccounts()
	cookies := host.login("admin", adminPassword)

	rec := host.send(http.MethodPost, snapshotPath, []byte("{nope"), cookies, "")
	if code := backupErrorCode(t, rec, http.StatusBadRequest); code != "INVALID_REQUEST" {
		t.Fatalf("malformed body code = %s", code)
	}
	if left := snapshotTempFiles(t, dir); len(left) != 0 {
		t.Fatalf("malformed body left temporary files: %v", left)
	}
}

func TestBackupSnapshotAuditOmitsPassword(t *testing.T) {
	dir := t.TempDir()
	host := newSnapshotHost(t, filepath.Join(dir, "unifold.db"), asIs)
	host.seedAccounts()
	cookies := host.login("admin", adminPassword)

	rec := host.send(http.MethodPost, snapshotPath, snapshotBody(adminPassword), cookies, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("snapshot = %d (%s)", rec.Code, rec.Body.String())
	}
	detail := host.backupAuditDetail("backup.snapshot", adminPassword, backupTestPassword)
	if strings.Contains(detail, "current_password") || strings.Contains(detail, "password") {
		t.Fatalf("audit detail mentions a password: %s", detail)
	}
	if !strings.HasPrefix(detail, `{"bytes":`) {
		t.Fatalf("audit detail = %s", detail)
	}
	if n := snapshotAuditCount(t, host); n != 1 {
		t.Fatalf("successful snapshot audited %d times, want 1", n)
	}
}

// The CSRF cookie name is part of the contract the frontend relies on.
func TestBackupSnapshotCSRFCookieName(t *testing.T) {
	if middleware.CSRFCookieName != "unifold_csrf" {
		t.Fatalf("CSRF cookie name = %q", middleware.CSRFCookieName)
	}
}
