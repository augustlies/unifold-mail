package db

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"sync"
	"time"
)

const (
	// DefaultJanitorInterval is how often Run repeats the maintenance pass.
	DefaultJanitorInterval = time.Hour
	// DefaultAuditRetention is how long audit_logs rows are kept.
	DefaultAuditRetention = 90 * 24 * time.Hour

	// optimizeMinGap keeps the weekly checkpoint + optimize to one run per
	// Sunday window even though Run fires every hour.
	optimizeMinGap = 6 * 24 * time.Hour
	// optimizeStartHour/optimizeEndHour bound the local low-traffic window
	// [02:00, 05:00) on Sundays.
	optimizeStartHour = 2
	optimizeEndHour   = 5
)

// MaintenanceStore is the slice of the repository the janitor needs;
// *repository.Repository satisfies it (M5-T05a).
type MaintenanceStore interface {
	ListUserIDs(ctx context.Context) ([]string, error)
	DeleteExpiredSessions(ctx context.Context, userID string, nowMs int64) (int64, error)
	DeleteAuditLogsBefore(ctx context.Context, userID string, cutoffMs int64) (int64, error)
	DeleteOrphanMessageBodies(ctx context.Context, userID string) (int64, error)
	RepairEmptySnippets(ctx context.Context, userID string, limit int) (int64, error)
}

// snippetRepairLimit is how many empty previews one pass rebuilds per user.
const snippetRepairLimit = 200

// CacheTrimmer shrinks the on-disk attachment cache back under its limit.
type CacheTrimmer interface {
	Trim(ctx context.Context) error
}

// JanitorReport carries only counts; no user data or ids are reported.
type JanitorReport struct {
	Users                int
	UserErrors           int
	SessionsDeleted      int64
	AuditDeleted         int64
	BodiesDeleted        int64
	UploadsDeleted       int64
	RebuildStagesDeleted int64
	// SnippetsRepaired counts empty list previews rebuilt from stored bodies.
	SnippetsRepaired int64
	// SnippetRepairErrors counts users whose snippet repair failed; it does
	// not count towards UserErrors because the deletes still ran.
	SnippetRepairErrors int
	CacheTrimmed        bool
	Optimized           bool
}

// Janitor runs the periodic maintenance pass. Store is required; Cache and
// DB may be nil, which skips the cache trim and the weekly PRAGMAs.
type Janitor struct {
	Store          MaintenanceStore
	Cache          CacheTrimmer
	DB             *sql.DB
	Now            func() time.Time
	Interval       time.Duration
	AuditRetention time.Duration

	mu            sync.Mutex // serialises passes and guards lastOptimized
	lastOptimized time.Time
}

// RunOnce performs one maintenance pass. A failure for one user is logged
// and counted, then the next user is processed. Listing users, trimming the
// cache or running the PRAGMAs fail the pass with a returned error, but the
// remaining steps still run.
func (j *Janitor) RunOnce(ctx context.Context) (JanitorReport, error) {
	j.mu.Lock()
	defer j.mu.Unlock()

	var report JanitorReport
	if j.Store == nil {
		return report, errors.New("db: janitor store is nil")
	}
	now := j.now()
	var errs []error

	ids, err := j.Store.ListUserIDs(ctx)
	if err != nil {
		errs = append(errs, fmt.Errorf("db: janitor list users: %w", err))
	}
	report.Users = len(ids)
	nowMs := now.UnixMilli()
	cutoffMs := now.Add(-j.retention()).UnixMilli()
	for _, userID := range ids {
		if ctx.Err() != nil {
			return report, ctx.Err()
		}
		if err := j.cleanUser(ctx, userID, nowMs, cutoffMs, &report); err != nil {
			report.UserErrors++
			// Logs carry counts only: the raw error may embed SQL or user ids.
			slog.Warn("janitor user cleanup failed", "user_errors", report.UserErrors)
		}
	}

	if d, ok := j.Store.(interface {
		DeleteComposeUpload(context.Context, string, string) error
	}); ok && j.DB != nil {
		errs = append(errs, j.sweepUploads(ctx, d.DeleteComposeUpload, now.Add(-24*time.Hour).UnixMilli(), &report))
	}
	if d, ok := j.Store.(interface {
		DeleteStaleFolderMessageRebuilds(context.Context, int64) (int64, error)
	}); ok {
		n, err := d.DeleteStaleFolderMessageRebuilds(ctx, now.Add(-24*time.Hour).UnixMilli())
		report.RebuildStagesDeleted += n
		if err != nil {
			errs = append(errs, fmt.Errorf("db: janitor delete stale folder rebuilds: %w", err))
		}
	}
	if j.Cache != nil {
		if err := j.Cache.Trim(ctx); err != nil {
			errs = append(errs, fmt.Errorf("db: janitor trim attachment cache: %w", err))
		} else {
			report.CacheTrimmed = true
		}
	}

	if j.DB != nil && j.optimizeDue(now) {
		if err := j.optimize(ctx); err != nil {
			errs = append(errs, err)
		} else {
			report.Optimized = true
			j.lastOptimized = now
		}
	}

	slog.Info("janitor pass finished",
		"users", report.Users, "user_errors", report.UserErrors,
		"sessions_deleted", report.SessionsDeleted, "audit_deleted", report.AuditDeleted,
		"bodies_deleted", report.BodiesDeleted, "uploads_deleted", report.UploadsDeleted,
		"rebuild_stages_deleted", report.RebuildStagesDeleted, "snippets_repaired", report.SnippetsRepaired)
	return report, errors.Join(errs...)
}

// Run executes a pass immediately and then every Interval until ctx is
// cancelled. It returns once ctx is done and leaves no goroutine behind.
func (j *Janitor) Run(ctx context.Context) {
	interval := j.Interval
	if interval <= 0 {
		interval = DefaultJanitorInterval
	}
	j.runLogged(ctx)
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			j.runLogged(ctx)
		}
	}
}

func (j *Janitor) runLogged(ctx context.Context) {
	// The error detail stays out of the log (counts only); RunOnce returns it
	// to callers that need it.
	if _, err := j.RunOnce(ctx); err != nil && ctx.Err() == nil {
		slog.Warn("janitor pass failed")
	}
}

// cleanUser runs the three per-user deletes and adds their counts, then
// repairs empty snippets; a repair failure is only counted and logged.
func (j *Janitor) cleanUser(ctx context.Context, userID string, nowMs, cutoffMs int64, r *JanitorReport) error {
	n, err := j.Store.DeleteExpiredSessions(ctx, userID, nowMs)
	if err != nil {
		return err
	}
	r.SessionsDeleted += n
	if n, err = j.Store.DeleteAuditLogsBefore(ctx, userID, cutoffMs); err != nil {
		return err
	}
	r.AuditDeleted += n
	if n, err = j.Store.DeleteOrphanMessageBodies(ctx, userID); err != nil {
		return err
	}
	r.BodiesDeleted += n
	n, err = j.Store.RepairEmptySnippets(ctx, userID, snippetRepairLimit)
	r.SnippetsRepaired += n
	if err != nil {
		r.SnippetRepairErrors++
		// Counts only: the error may carry ids, never log message bodies.
		slog.Warn("janitor snippet repair failed", "snippet_repair_errors", r.SnippetRepairErrors)
	}
	return nil
}

// sweepUploads: ≤200 compose uploads past 24h per pass, file before row (inline scan: db cannot import repository).
func (j *Janitor) sweepUploads(ctx context.Context, del func(context.Context, string, string) error, cutoffMs int64, r *JanitorReport) error {
	rows, err := j.DB.QueryContext(ctx, `SELECT id, user_id, path FROM compose_uploads WHERE created_at < ? LIMIT 200`, cutoffMs)
	if err != nil {
		return fmt.Errorf("db: janitor list expired uploads: %w", err)
	}
	var found [][3]string // id, user_id, path
	for e := [3]string{}; rows.Next() && rows.Scan(&e[0], &e[1], &e[2]) == nil; {
		found = append(found, e)
	}
	_ = rows.Close()
	for _, e := range found {
		if err := os.Remove(e[2]); (err == nil || errors.Is(err, os.ErrNotExist)) && del(ctx, e[1], e[0]) == nil {
			r.UploadsDeleted++
		}
	}
	return rows.Err()
}

// optimizeDue reports whether now is inside the local Sunday 02:00–05:00
// window and at least six days have passed since the last weekly run.
func (j *Janitor) optimizeDue(now time.Time) bool {
	local := now.Local()
	if local.Weekday() != time.Sunday {
		return false
	}
	if h := local.Hour(); h < optimizeStartHour || h >= optimizeEndHour {
		return false
	}
	return j.lastOptimized.IsZero() || now.Sub(j.lastOptimized) >= optimizeMinGap
}

// optimize truncates the WAL and refreshes the query planner statistics.
func (j *Janitor) optimize(ctx context.Context) error {
	// The checkpoint reports (busy, log frames, checkpointed frames); busy=1
	// means a reader blocked the truncate, which is surfaced as an error so
	// the next Sunday pass retries instead of being skipped for a week.
	var busy, logFrames, done int64
	if err := j.DB.QueryRowContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)").
		Scan(&busy, &logFrames, &done); err != nil {
		return fmt.Errorf("db: janitor wal checkpoint: %w", err)
	}
	if busy != 0 {
		return errors.New("db: janitor wal checkpoint: database busy")
	}
	if _, err := j.DB.ExecContext(ctx, "PRAGMA optimize"); err != nil {
		return fmt.Errorf("db: janitor optimize: %w", err)
	}
	return nil
}

func (j *Janitor) now() time.Time {
	if j.Now != nil {
		return j.Now()
	}
	return time.Now()
}

func (j *Janitor) retention() time.Duration {
	if j.AuditRetention > 0 {
		return j.AuditRetention
	}
	return DefaultAuditRetention
}
