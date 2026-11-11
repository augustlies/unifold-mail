package db

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const day = 24 * time.Hour

// fakeTrimmer counts Trim calls.
type fakeTrimmer struct{ calls atomic.Int32 }

func (f *fakeTrimmer) Trim(context.Context) error { f.calls.Add(1); return nil }

// fakeClock is a settable clock safe for concurrent reads.
type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *fakeClock) Now() time.Time  { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *fakeClock) Set(t time.Time) { c.mu.Lock(); c.t = t; c.mu.Unlock() }

// failingStore fails the session delete for one user id.
type failingStore struct {
	MaintenanceStore
	failUser string
}

func (f failingStore) DeleteExpiredSessions(ctx context.Context, userID string, nowMs int64) (int64, error) {
	if userID == f.failUser {
		return 0, errors.New("boom")
	}
	return f.MaintenanceStore.DeleteExpiredSessions(ctx, userID, nowMs)
}

type janitorEnv struct {
	d     *DB
	repo  *repository.Repository
	clock *fakeClock
	trim  *fakeTrimmer
	j     *Janitor
}

// newJanitorEnv opens a real on-disk database; the clock starts on Wednesday
// 2026-11-11 10:00 local time (outside the optimize window).
func newJanitorEnv(t *testing.T) *janitorEnv {
	t.Helper()
	d := openTestDB(t)
	repo := repository.New(d.SQLDB())
	clock := &fakeClock{t: time.Date(2026, 11, 11, 10, 0, 0, 0, time.Local)}
	trim := &fakeTrimmer{}
	j := &Janitor{Store: repo, Cache: trim, DB: d.SQLDB(), Now: clock.Now}
	return &janitorEnv{d: d, repo: repo, clock: clock, trim: trim, j: j}
}

func (e *janitorEnv) user(t *testing.T, name string) string {
	t.Helper()
	u, err := e.repo.CreateUser(context.Background(), name, "hash", repository.RoleAdmin)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	return u.ID
}

func (e *janitorEnv) session(t *testing.T, userID, id string, expiresAt time.Time) {
	t.Helper()
	_, err := e.d.SQLDB().ExecContext(context.Background(), `INSERT INTO user_sessions
		(id, user_id, token_hash, client_type, expires_at, created_at, last_used_at)
		VALUES (?, ?, ?, 'web', ?, 1, 1)`, id, userID, "hash-"+id, expiresAt.UnixMilli())
	if err != nil {
		t.Fatalf("insert session: %v", err)
	}
}

func (e *janitorEnv) audit(t *testing.T, userID, action string, at time.Time) {
	t.Helper()
	_, err := e.d.SQLDB().ExecContext(context.Background(), `INSERT INTO audit_logs
		(user_id, actor_type, actor_id, action, created_at) VALUES (?, 'user', ?, ?, ?)`,
		userID, userID, action, at.UnixMilli())
	if err != nil {
		t.Fatalf("insert audit: %v", err)
	}
}

func (e *janitorEnv) exists(t *testing.T, query string, args ...any) bool {
	t.Helper()
	var n int
	if err := e.d.SQLDB().QueryRowContext(context.Background(), query, args...).Scan(&n); err != nil {
		t.Fatalf("query: %v", err)
	}
	return n > 0
}

func (e *janitorEnv) runOnce(t *testing.T) JanitorReport {
	t.Helper()
	r, err := e.j.RunOnce(context.Background())
	if err != nil {
		t.Fatalf("RunOnce: %v", err)
	}
	return r
}

func TestJanitorDeletesExpiredSessionsAndOldAudits(t *testing.T) {
	e := newJanitorEnv(t)
	now := e.clock.Now()
	uid := e.user(t, "alice")
	e.session(t, uid, "s-expired", now.Add(-time.Minute))
	e.session(t, uid, "s-live", now.Add(time.Hour))
	e.audit(t, uid, "old.91", now.Add(-91*day))
	e.audit(t, uid, "recent.89", now.Add(-89*day))

	r := e.runOnce(t)
	if r.Users != 1 || r.SessionsDeleted != 1 || r.AuditDeleted != 1 || r.UserErrors != 0 {
		t.Fatalf("report = %+v", r)
	}
	if e.exists(t, `SELECT COUNT(*) FROM user_sessions WHERE id = 's-expired'`) {
		t.Fatal("expired session survived")
	}
	if !e.exists(t, `SELECT COUNT(*) FROM user_sessions WHERE id = 's-live'`) {
		t.Fatal("live session deleted")
	}
	if e.exists(t, `SELECT COUNT(*) FROM audit_logs WHERE action = 'old.91'`) {
		t.Fatal("91-day-old audit survived")
	}
	if !e.exists(t, `SELECT COUNT(*) FROM audit_logs WHERE action = 'recent.89'`) {
		t.Fatal("89-day-old audit deleted")
	}
	if !r.CacheTrimmed || e.trim.calls.Load() != 1 {
		t.Fatalf("Trim calls = %d, report = %+v", e.trim.calls.Load(), r)
	}
	if r.Optimized {
		t.Fatal("PRAGMAs ran on a Wednesday")
	}
}

func TestJanitorContinuesAfterUserError(t *testing.T) {
	e := newJanitorEnv(t)
	now := e.clock.Now()
	bad := e.user(t, "bad")
	good := e.user(t, "good")
	e.session(t, bad, "s-bad", now.Add(-time.Minute))
	e.session(t, good, "s-good", now.Add(-time.Minute))
	e.j.Store = failingStore{MaintenanceStore: e.repo, failUser: bad}

	r := e.runOnce(t)
	if r.Users != 2 || r.UserErrors != 1 || r.SessionsDeleted != 1 {
		t.Fatalf("report = %+v", r)
	}
	if e.exists(t, `SELECT COUNT(*) FROM user_sessions WHERE id = 's-good'`) {
		t.Fatal("second user was not cleaned after the first failed")
	}
	if e.trim.calls.Load() != 1 {
		t.Fatal("Trim skipped after a user error")
	}
}

func TestJanitorWeeklyOptimizeWindow(t *testing.T) {
	e := newJanitorEnv(t)
	sunday3 := time.Date(2026, 11, 15, 3, 0, 0, 0, time.Local)
	if sunday3.Weekday() != time.Sunday {
		t.Fatalf("fixture date is %s", sunday3.Weekday())
	}
	// Leave something in the WAL so TRUNCATE has visible work to do.
	e.user(t, "wal-writer")
	walPath := e.d.Path() + "-wal"

	e.clock.Set(sunday3.Add(day)) // Monday 03:00
	if e.runOnce(t).Optimized {
		t.Fatal("PRAGMAs ran on Monday")
	}
	e.clock.Set(sunday3.Add(-2 * time.Hour)) // Sunday 01:00, before the window
	if e.runOnce(t).Optimized {
		t.Fatal("PRAGMAs ran before 02:00")
	}
	e.clock.Set(sunday3.Add(2 * time.Hour)) // Sunday 05:00, window closed
	if e.runOnce(t).Optimized {
		t.Fatal("PRAGMAs ran at 05:00")
	}

	e.clock.Set(sunday3)
	var walBefore int64
	if fi, err := os.Stat(walPath); err == nil {
		walBefore = fi.Size()
	}
	if walBefore == 0 {
		t.Fatal("expected a non-empty WAL before the checkpoint")
	}
	if !e.runOnce(t).Optimized {
		t.Fatal("PRAGMAs did not run on Sunday 03:00")
	}
	// PRAGMA optimize may append fresh statistics after the truncate, so
	// the WAL is only required to be smaller than before the checkpoint.
	if fi, err := os.Stat(walPath); err == nil && fi.Size() >= walBefore {
		t.Fatalf("WAL size after TRUNCATE checkpoint = %d, before = %d", fi.Size(), walBefore)
	}

	e.clock.Set(sunday3.Add(time.Hour)) // same Sunday, 04:00
	if e.runOnce(t).Optimized {
		t.Fatal("PRAGMAs ran twice in the same week")
	}
	e.clock.Set(sunday3.Add(7 * day)) // next Sunday 03:00
	if !e.runOnce(t).Optimized {
		t.Fatal("PRAGMAs did not run the following Sunday")
	}
}

func TestJanitorNilCacheAndDBAreSkipped(t *testing.T) {
	e := newJanitorEnv(t)
	e.j.Cache = nil
	e.j.DB = nil
	e.clock.Set(time.Date(2026, 11, 15, 3, 0, 0, 0, time.Local))
	r := e.runOnce(t)
	if r.CacheTrimmed || r.Optimized {
		t.Fatalf("report = %+v", r)
	}
	if _, err := (&Janitor{}).RunOnce(context.Background()); err == nil {
		t.Fatal("RunOnce without Store should fail")
	}
}

func TestJanitorRunStopsOnCancel(t *testing.T) {
	e := newJanitorEnv(t)
	e.j.Interval = 10 * time.Millisecond
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { e.j.Run(ctx); close(done) }()

	deadline := time.Now().Add(5 * time.Second)
	for e.trim.calls.Load() < 3 {
		if time.Now().After(deadline) {
			t.Fatalf("Run made only %d passes", e.trim.calls.Load())
		}
		time.Sleep(5 * time.Millisecond)
	}
	cancel()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("Run did not return after ctx cancel")
	}
	after := e.trim.calls.Load()
	time.Sleep(50 * time.Millisecond)
	if e.trim.calls.Load() != after {
		t.Fatal("passes continued after Run returned")
	}
}

func TestJanitorDefaults(t *testing.T) {
	j := &Janitor{}
	if j.retention() != 90*day || DefaultJanitorInterval != time.Hour {
		t.Fatalf("retention=%s interval=%s", j.retention(), DefaultJanitorInterval)
	}
}

// leakyStore fails the session delete with an error that embeds SQL and the
// user id, the kind of detail that must never reach the log.
type leakyStore struct{ MaintenanceStore }

func (l leakyStore) DeleteExpiredSessions(_ context.Context, userID string, _ int64) (int64, error) {
	return 0, errors.New("DELETE FROM user_sessions WHERE user_id = " + userID)
}

// failingTrimmer always fails, so the pass returns an error.
type failingTrimmer struct{}

func (failingTrimmer) Trim(context.Context) error { return errors.New("trim /secret/path") }

// captureLogs routes slog.Default into a JSON buffer for the test.
func captureLogs(t *testing.T) *bytes.Buffer {
	t.Helper()
	buf := &bytes.Buffer{}
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(buf, nil)))
	t.Cleanup(func() { slog.SetDefault(prev) })
	return buf
}

func TestJanitorLogsOnlyCounts(t *testing.T) {
	e := newJanitorEnv(t)
	// Sunday 03:00 so the optimize branch also runs.
	e.clock.Set(time.Date(2026, 11, 15, 3, 0, 0, 0, time.Local))
	uid := e.user(t, "leaky")
	e.j.Store = leakyStore{e.repo}
	e.j.Cache = failingTrimmer{}
	buf := captureLogs(t)

	if _, err := e.j.RunOnce(context.Background()); err == nil {
		t.Fatal("RunOnce returned nil error with a failing trimmer")
	}
	e.j.runLogged(context.Background())

	out := buf.String()
	for _, leak := range []string{uid, "DELETE", "user_sessions", "/secret/path", `"error"`} {
		if strings.Contains(out, leak) {
			t.Fatalf("log leaked %q:\n%s", leak, out)
		}
	}
	lines := strings.Split(strings.TrimSpace(out), "\n")
	if len(lines) < 4 {
		t.Fatalf("expected warn+info per pass plus pass-failed warn, got:\n%s", out)
	}
	for _, line := range lines {
		var rec map[string]any
		if err := json.Unmarshal([]byte(line), &rec); err != nil {
			t.Fatalf("bad log line %q: %v", line, err)
		}
		for k, v := range rec {
			if k == "time" || k == "level" || k == "msg" {
				continue
			}
			if _, ok := v.(float64); !ok {
				t.Fatalf("log attr %q = %v (%T) is not a count", k, v, v)
			}
		}
	}
	if !strings.Contains(out, "janitor pass failed") {
		t.Fatalf("pass failure not logged:\n%s", out)
	}
}
