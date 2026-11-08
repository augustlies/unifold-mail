package db

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"sort"
	"strings"
	"time"
)

// migrationsDir is the directory inside the binary that holds the ordered
// additive SQL migrations (AGENTS.md 铁律 4).
const migrationsDir = "migrations"

// embeddedMigrations ships the SQL files inside the single binary.
//
//go:embed migrations/*.sql
var embeddedMigrations embed.FS

const createSchemaMigrations = `
CREATE TABLE IF NOT EXISTS schema_migrations (
    version    TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL
)`

// Migrate applies every embedded migration that has not run yet.
func (d *DB) Migrate(ctx context.Context) error {
	return d.migrate(ctx, embeddedMigrations, migrationsDir)
}

// migrate applies the *.sql files of fsys/dir in filename order.
//
// Each file runs inside its own transaction together with the bookkeeping
// insert, so a failing migration leaves no half-built schema behind and is
// retried on the next start. Applied versions are never re-executed.
func (d *DB) migrate(ctx context.Context, fsys fs.FS, dir string) error {
	names, err := migrationNames(fsys, dir)
	if err != nil {
		return err
	}

	if _, err := d.sqlDB.ExecContext(ctx, createSchemaMigrations); err != nil {
		return fmt.Errorf("db: create schema_migrations: %w", err)
	}

	applied, err := d.appliedVersions(ctx)
	if err != nil {
		return err
	}

	for _, name := range names {
		if applied[name] {
			continue
		}
		body, err := fs.ReadFile(fsys, dir+"/"+name)
		if err != nil {
			return fmt.Errorf("db: read migration %s: %w", name, err)
		}
		if err := d.applyMigration(ctx, name, string(body)); err != nil {
			return err
		}
	}
	return nil
}

// applyMigration runs one migration body and records it atomically.
func (d *DB) applyMigration(ctx context.Context, name, body string) error {
	tx, err := d.sqlDB.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("db: begin migration %s: %w", name, err)
	}
	defer func() { _ = tx.Rollback() }()

	if strings.TrimSpace(body) != "" {
		if _, err := tx.ExecContext(ctx, body); err != nil {
			return fmt.Errorf("db: apply migration %s: %w", name, err)
		}
	}
	_, err = tx.ExecContext(ctx,
		`INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)`,
		name, time.Now().UnixMilli())
	if err != nil {
		return fmt.Errorf("db: record migration %s: %w", name, err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("db: commit migration %s: %w", name, err)
	}
	return nil
}

// appliedVersions loads the set of migrations already recorded.
func (d *DB) appliedVersions(ctx context.Context) (map[string]bool, error) {
	rows, err := d.sqlDB.QueryContext(ctx, `SELECT version FROM schema_migrations`)
	if err != nil {
		return nil, fmt.Errorf("db: list applied migrations: %w", err)
	}
	defer rows.Close()

	applied := make(map[string]bool)
	for rows.Next() {
		var version string
		if err := rows.Scan(&version); err != nil {
			return nil, fmt.Errorf("db: scan applied migration: %w", err)
		}
		applied[version] = true
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("db: list applied migrations: %w", err)
	}
	return applied, nil
}

// migrationNames returns the .sql files of dir sorted by filename, which is
// why every file is prefixed with a zero-padded number.
func migrationNames(fsys fs.FS, dir string) ([]string, error) {
	entries, err := fs.ReadDir(fsys, dir)
	if err != nil {
		return nil, fmt.Errorf("db: read migrations directory %q: %w", dir, err)
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") {
			continue
		}
		names = append(names, entry.Name())
	}
	if len(names) == 0 {
		return nil, fmt.Errorf("db: no .sql migrations found in %q", dir)
	}
	sort.Strings(names)
	return names, nil
}
