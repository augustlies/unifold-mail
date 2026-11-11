package db

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// ErrSnapshotUnsupported is returned when the database lives in RAM and
// therefore has no file that a snapshot could stand in for.
var ErrSnapshotUnsupported = errors.New("db: snapshot of an in-memory database is not supported")

// VacuumInto writes a consistent online copy of the whole database to dest.
//
// VACUUM INTO runs as a read transaction, so in WAL mode concurrent writers
// keep working while the copy is produced. This is a whole-database
// maintenance statement, not repository business SQL, so it carries no
// user_id filter. dest must not exist yet (VACUUM INTO never overwrites) and
// its directory must already exist; a failed run removes any partial file.
func (d *DB) VacuumInto(ctx context.Context, dest string) error {
	if d.InMemory() {
		return ErrSnapshotUnsupported
	}
	if strings.TrimSpace(dest) == "" {
		return errors.New("db: snapshot destination is empty")
	}
	if _, err := os.Lstat(dest); err == nil {
		return fmt.Errorf("db: snapshot destination %q already exists", dest)
	} else if !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("db: inspect snapshot destination %q: %w", dest, err)
	}
	dir := filepath.Dir(dest)
	info, err := os.Stat(dir)
	if err != nil {
		return fmt.Errorf("db: snapshot directory %q: %w", dir, err)
	}
	if !info.IsDir() {
		return fmt.Errorf("db: snapshot directory %q is not a directory", dir)
	}

	if _, err := d.sqlDB.ExecContext(ctx, "VACUUM INTO ?", dest); err != nil {
		_ = os.Remove(dest)
		_ = os.Remove(dest + "-journal")
		return fmt.Errorf("db: vacuum into %q: %w", dest, err)
	}
	return nil
}
