package handlers

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
)

// SnapshotDB is the narrow database surface the whole-database snapshot
// needs; *db.DB satisfies it.
type SnapshotDB interface {
	VacuumInto(ctx context.Context, dest string) error
	Path() string
	InMemory() bool
}

// backupSnapshotRequest re-asks for the login password: a snapshot is the whole
// database, so a hijacked session alone must not be enough to pull it.
type backupSnapshotRequest struct {
	CurrentPassword string `json:"current_password"`
}

// DownloadSnapshot streams a consistent VACUUM INTO copy of the whole SQLite file.
// POST (with the CSRF header) plus the current login password, so a top-level
// navigation, an <img> or a cross-site <a href> cannot fetch the database.
// The copy still holds credentials sealed by the master key, which is never
// part of it (docs/BLUEPRINT.md 2.9).
func (h *BackupHandler) DownloadSnapshot(w http.ResponseWriter, r *http.Request) *apiError {
	if !middleware.IsAdmin(r) {
		return fail(http.StatusForbidden, "FORBIDDEN", "only an administrator can download a snapshot")
	}
	var req backupSnapshotRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	user, err := h.Repo.GetUserByID(r.Context(), middleware.UserID(r))
	if err != nil {
		return fail(http.StatusUnauthorized, "UNAUTHORIZED", "unknown user")
	}
	if ok, err := crypto.VerifyPassword(req.CurrentPassword, user.PasswordHash); err != nil || !ok {
		return fail(http.StatusUnauthorized, "INVALID_CREDENTIALS", "invalid password")
	}
	if h.Snapshot == nil || h.Snapshot.InMemory() {
		return fail(http.StatusServiceUnavailable, "ERR_SNAPSHOT_UNAVAILABLE",
			"a database snapshot is not available on this server")
	}
	release, apiErr := h.acquire()
	if apiErr != nil {
		return apiErr
	}
	defer release()

	tmp, err := snapshotTempPath(h.Snapshot.Path())
	if err != nil {
		return snapshotFailed()
	}
	// Removed on every path, including a client that disconnects mid-stream.
	defer func() { _ = os.Remove(tmp) }()
	if err := h.Snapshot.VacuumInto(r.Context(), tmp); err != nil {
		slog.Warn("backup snapshot failed", "error", err)
		return snapshotFailed()
	}
	file, err := os.Open(tmp)
	if err != nil {
		return snapshotFailed()
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return snapshotFailed()
	}

	name := "unifold-snapshot-" + time.Now().UTC().Format("20060102-150405") + ".db"
	header := w.Header()
	header.Set("Content-Type", "application/vnd.sqlite3")
	header.Set("Content-Disposition", `attachment; filename="`+name+`"`)
	header.Set("Cache-Control", "no-store")
	header.Set("Content-Length", strconv.FormatInt(info.Size(), 10))
	w.WriteHeader(http.StatusOK)
	// io.Copy streams through a 32KB buffer; the file is never read whole.
	written, err := io.Copy(w, file)
	if err != nil {
		slog.Warn("backup snapshot stream interrupted", "written", written, "error", err)
		return nil
	}
	h.audit(r, "backup.snapshot", map[string]int{"bytes": int(written)})
	return nil
}

// snapshotTempPath picks .snapshot-<random>.db.tmp next to the database so
// VACUUM INTO stays on the same volume.
func snapshotTempPath(dbPath string) (string, error) {
	var buf [12]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", err
	}
	return filepath.Join(filepath.Dir(dbPath), ".snapshot-"+hex.EncodeToString(buf[:])+".db.tmp"), nil
}

func snapshotFailed() *apiError {
	return fail(http.StatusInternalServerError, "ERR_SNAPSHOT_FAILED", "could not create the database snapshot")
}
