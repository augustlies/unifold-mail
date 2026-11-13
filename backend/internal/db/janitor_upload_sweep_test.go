package db

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// upload stores one compose_uploads row created at `at` with a file on disk.
func (e *janitorEnv) upload(t *testing.T, userID, id string, at time.Time) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), id+".bin")
	if err := os.WriteFile(path, []byte("附件内容"), 0o600); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	_, err := e.d.SQLDB().ExecContext(context.Background(), `INSERT INTO compose_uploads
		(id, user_id, filename, content_type, size_bytes, path, created_at)
		VALUES (?, ?, 'a.txt', 'text/plain', 12, ?, ?)`, id, userID, path, at.UnixMilli())
	if err != nil {
		t.Fatalf("insert compose upload: %v", err)
	}
	return path
}

func TestJanitorDeletesExpiredComposeUploads(t *testing.T) {
	e := newJanitorEnv(t)
	alice, bob := e.user(t, "alice"), e.user(t, "bob")
	now := e.clock.Now()
	oldA := e.upload(t, alice, "old-a", now.Add(-25*time.Hour))
	oldB := e.upload(t, bob, "old-b", now.Add(-48*time.Hour))
	fresh := e.upload(t, alice, "fresh", now.Add(-23*time.Hour))
	missing := e.upload(t, bob, "gone", now.Add(-30*time.Hour))
	if err := os.Remove(missing); err != nil { // file already gone: the row still goes
		t.Fatalf("Remove: %v", err)
	}

	report := e.runOnce(t)
	if report.UploadsDeleted != 3 {
		t.Fatalf("UploadsDeleted = %d, want 3", report.UploadsDeleted)
	}
	for _, id := range []string{"old-a", "old-b", "gone"} {
		if e.exists(t, `SELECT COUNT(*) FROM compose_uploads WHERE id = ?`, id) {
			t.Fatalf("expired upload %s still in the table", id)
		}
	}
	for _, path := range []string{oldA, oldB} {
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Fatalf("expired upload file %s still on disk (err %v)", path, err)
		}
	}
	if !e.exists(t, `SELECT COUNT(*) FROM compose_uploads WHERE id = 'fresh'`) {
		t.Fatal("upload younger than 24h was deleted")
	}
	if _, err := os.Stat(fresh); err != nil {
		t.Fatalf("fresh upload file removed: %v", err)
	}
	if again := e.runOnce(t); again.UploadsDeleted != 0 {
		t.Fatalf("second pass UploadsDeleted = %d, want 0", again.UploadsDeleted)
	}
}

// A store without DeleteComposeUpload (or no *sql.DB) skips the sweep.
func TestJanitorSkipsUploadSweepWithoutDeleter(t *testing.T) {
	e := newJanitorEnv(t)
	alice := e.user(t, "alice")
	path := e.upload(t, alice, "old", e.clock.Now().Add(-72*time.Hour))
	e.j.Store = failingStore{MaintenanceStore: e.repo}
	if report := e.runOnce(t); report.UploadsDeleted != 0 {
		t.Fatalf("UploadsDeleted = %d, want 0", report.UploadsDeleted)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("file removed without a deleter: %v", err)
	}
}
