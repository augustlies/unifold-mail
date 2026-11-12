// Package db owns the SQLite connection, its WAL tuning and the additive
// migration engine described in docs/BLUEPRINT.md §5.1.
//
// The driver is modernc.org/sqlite (BSD-3-Clause, pure Go, CGO_ENABLED=0),
// which keeps the final binary a single static executable for the
// 1 vCPU / 1GB RAM target (AGENTS.md 铁律 2, docs/DECISIONS.md D-03).
package db

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	_ "modernc.org/sqlite" // registers the "sqlite" driver
)

const (
	driverName = "sqlite"

	// memoryNamePrefix keeps every in-memory database of this process
	// distinct while still allowing the pool to share one instance.
	memoryNamePrefix = "file:unifold-mem-"

	maxOpenConns    = 4
	maxIdleConns    = 4
	connMaxIdleTime = 5 * time.Minute

	dbDirMode = 0o750
)

// memorySeq labels shared-cache in-memory databases.
var memorySeq atomic.Int64

// sessionPragma is applied to every pooled connection through the DSN.
// PRAGMA foreign_keys is a per-connection switch, so sending it only once
// after Open would leave later pool connections unguarded.
type sessionPragma struct {
	name  string
	value string
}

var sessionPragmas = []sessionPragma{
	{"foreign_keys", "1"},
	{"busy_timeout", "5000"},
	{"synchronous", "NORMAL"},
	{"cache_size", "-16000"},
}

// DB wraps the SQLite pool with the Unifold connection policy.
type DB struct {
	sqlDB  *sql.DB
	path   string
	memory bool
}

// Open connects to path, applies the WAL policy and verifies it.
//
// path may be a filesystem path or ":memory:" for tests. Journal mode WAL is
// persistent per database file, so it is switched on once here instead of in
// the DSN: enabling it on every new pool connection would fight with other
// writers while the pool grows.
func Open(ctx context.Context, path string) (*DB, error) {
	if strings.TrimSpace(path) == "" {
		return nil, errors.New("db: database path is empty")
	}

	memory := isMemoryPath(path)
	dsn, err := buildDSN(path, memory)
	if err != nil {
		return nil, err
	}
	if !memory {
		if dir := filepath.Dir(path); dir != "" && dir != "." {
			if err := os.MkdirAll(dir, dbDirMode); err != nil {
				return nil, fmt.Errorf("db: create database directory %q: %w", dir, err)
			}
		}
	}

	sqlDB, err := sql.Open(driverName, dsn)
	if err != nil {
		return nil, fmt.Errorf("db: open %q: %w", path, err)
	}
	// A shared-cache in-memory database disappears when its last connection
	// closes, so it is pinned to a single connection.
	sqlDB.SetMaxOpenConns(maxOpenConns)
	sqlDB.SetMaxIdleConns(maxIdleConns)
	sqlDB.SetConnMaxIdleTime(connMaxIdleTime)
	if memory {
		sqlDB.SetMaxOpenConns(1)
	}

	if err := sqlDB.PingContext(ctx); err != nil {
		sqlDB.Close()
		return nil, fmt.Errorf("db: connect %q: %w", path, err)
	}

	d := &DB{sqlDB: sqlDB, path: path, memory: memory}
	if !memory {
		var mode string
		if err := sqlDB.QueryRowContext(ctx, "PRAGMA journal_mode = WAL").Scan(&mode); err != nil {
			sqlDB.Close()
			return nil, fmt.Errorf("db: enable WAL on %q: %w", path, err)
		}
		if !strings.EqualFold(mode, "wal") {
			sqlDB.Close()
			return nil, fmt.Errorf("db: journal_mode on %q is %q, want wal", path, mode)
		}
	}
	if err := d.verifyPragmas(ctx); err != nil {
		sqlDB.Close()
		return nil, err
	}
	return d, nil
}

// SQLDB exposes the underlying pool for the repository layer.
func (d *DB) SQLDB() *sql.DB { return d.sqlDB }

// Path reports the location passed to Open.
func (d *DB) Path() string { return d.path }

// InMemory reports whether this database lives in RAM.
func (d *DB) InMemory() bool { return d.memory }

// Close releases every pooled connection.
func (d *DB) Close() error {
	if d == nil || d.sqlDB == nil {
		return nil
	}
	return d.sqlDB.Close()
}

// Ping checks that the database still answers queries.
func (d *DB) Ping(ctx context.Context) error {
	return d.sqlDB.PingContext(ctx)
}

// JournalMode reports the journal mode in effect for this database.
func (d *DB) JournalMode(ctx context.Context) (string, error) {
	var mode string
	if err := d.sqlDB.QueryRowContext(ctx, "PRAGMA journal_mode").Scan(&mode); err != nil {
		return "", fmt.Errorf("db: read journal_mode: %w", err)
	}
	return strings.ToLower(mode), nil
}

// verifyPragmas reads back every connection setting so a misconfigured
// build fails at startup instead of silently degrading safety.
func (d *DB) verifyPragmas(ctx context.Context) error {
	conn, err := d.sqlDB.Conn(ctx)
	if err != nil {
		return fmt.Errorf("db: acquire verification connection: %w", err)
	}
	defer conn.Close()

	checks := []struct {
		name string
		want int64
	}{
		{"foreign_keys", 1},
		{"synchronous", 1}, // 1 == NORMAL
		{"busy_timeout", 5000},
		{"cache_size", -16000},
	}
	for _, check := range checks {
		var got int64
		if err := conn.QueryRowContext(ctx, "PRAGMA "+check.name).Scan(&got); err != nil {
			return fmt.Errorf("db: read pragma %s: %w", check.name, err)
		}
		if got != check.want {
			return fmt.Errorf("db: pragma %s = %d, want %d", check.name, got, check.want)
		}
	}
	return nil
}

// isMemoryPath recognises the in-memory spellings accepted by Open.
func isMemoryPath(path string) bool {
	return path == ":memory:" ||
		strings.HasPrefix(path, "file::memory:") ||
		strings.Contains(path, "mode=memory")
}

// buildDSN renders a modernc.org/sqlite URI carrying the session pragmas.
func buildDSN(path string, memory bool) (string, error) {
	var base string
	if memory {
		base = memoryNamePrefix + strconv.FormatInt(memorySeq.Add(1), 10) +
			"?mode=memory&cache=shared"
	} else {
		clean := filepath.Clean(path)
		if strings.ContainsAny(clean, "?#") {
			return "", fmt.Errorf("db: database path %q must not contain '?' or '#'", path)
		}
		base = "file:" + clean
	}

	sep := "?"
	if strings.Contains(base, "?") {
		sep = "&"
	}
	var b strings.Builder
	b.WriteString(base)
	// Every transaction of this process reads before it writes (claim a queued
	// action, look up a message, then update it). A DEFERRED transaction takes
	// its write lock only at the first write, and SQLite refuses that upgrade
	// with SQLITE_BUSY without consulting busy_timeout, so two pooled
	// connections would fail instead of waiting for each other. BEGIN IMMEDIATE
	// takes the write lock up front, where busy_timeout does apply.
	b.WriteString(sep)
	sep = "&"
	b.WriteString("_txlock=immediate")
	for _, p := range sessionPragmas {
		b.WriteString(sep)
		sep = "&"
		b.WriteString("_pragma=")
		b.WriteString(p.name)
		b.WriteString("(")
		b.WriteString(p.value)
		b.WriteString(")")
	}
	return b.String(), nil
}
