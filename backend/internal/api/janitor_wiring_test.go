package api_test

import (
	"context"
	"io"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

type janitorWiringEnv struct {
	database  *db.DB
	repo      *repository.Repository
	userID    string
	sessionID string
}

// newJanitorWiringEnv opens a migrated on-disk database with one user that
// owns one already-expired session.
func newJanitorWiringEnv(t *testing.T) *janitorWiringEnv {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "unifold.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	hash, err := crypto.HashPassword("janitor-wiring-pass")
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}
	user, err := repo.CreateUser(ctx, "janitor-admin", hash, repository.RoleAdmin)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	sess, err := repo.CreateSession(ctx, user.ID, repository.NewSession{
		TokenHash: "janitor-wiring-expired-hash",
		ExpiresAt: time.Now().Add(time.Hour).UnixMilli(),
	})
	if err != nil {
		t.Fatalf("CreateSession: %v", err)
	}
	// CreateSession refuses past expiries, so age the row afterwards.
	if _, err := database.SQLDB().ExecContext(ctx,
		`UPDATE user_sessions SET expires_at = ? WHERE user_id = ? AND id = ?`,
		time.Now().Add(-time.Hour).UnixMilli(), user.ID, sess.ID); err != nil {
		t.Fatalf("expire session: %v", err)
	}
	return &janitorWiringEnv{database: database, repo: repo, userID: user.ID, sessionID: sess.ID}
}

func (e *janitorWiringEnv) newRouter(t *testing.T, janitor bool) io.Closer {
	t.Helper()
	handler, err := api.New(api.Options{
		Repo: e.repo, KEK: randomKey(t), SigningKey: randomKey(t), Database: e.database,
		Janitor: janitor, JanitorInterval: 50 * time.Millisecond,
	})
	if err != nil {
		t.Fatalf("api.New: %v", err)
	}
	closer, ok := handler.(io.Closer)
	if !ok {
		t.Fatal("router does not implement io.Closer")
	}
	return closer
}

func (e *janitorWiringEnv) sessionExists(t *testing.T) bool {
	t.Helper()
	var n int
	err := e.database.SQLDB().QueryRow(
		`SELECT COUNT(*) FROM user_sessions WHERE user_id = ? AND id = ?`, e.userID, e.sessionID).Scan(&n)
	if err != nil {
		t.Fatalf("count sessions: %v", err)
	}
	return n > 0
}

// waitGoroutinesAtMost polls until the goroutine count drops to limit.
func waitGoroutinesAtMost(limit int, timeout time.Duration) (int, bool) {
	deadline := time.Now().Add(timeout)
	for {
		n := runtime.NumGoroutine()
		if n <= limit {
			return n, true
		}
		if time.Now().After(deadline) {
			return n, false
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestJanitorWiringDeletesExpiredSessionAndStopsOnClose(t *testing.T) {
	env := newJanitorWiringEnv(t)
	if !env.sessionExists(t) {
		t.Fatal("expired session missing before router start")
	}
	baseline := runtime.NumGoroutine()

	closer := env.newRouter(t, true)
	deadline := time.Now().Add(3 * time.Second)
	for env.sessionExists(t) {
		if time.Now().After(deadline) {
			_ = closer.Close()
			t.Fatal("janitor did not delete the expired session in time")
		}
		time.Sleep(20 * time.Millisecond)
	}

	t.Logf("goroutines while running=%d baseline=%d", runtime.NumGoroutine(), baseline)
	if err := closer.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	if n, ok := waitGoroutinesAtMost(baseline, 2*time.Second); !ok {
		t.Fatalf("janitor goroutine leaked: now=%d baseline=%d", n, baseline)
	}
	// A second Close must not panic or block on the already-stopped janitor.
	if err := closer.Close(); err != nil {
		t.Fatalf("second Close: %v", err)
	}
}

func TestJanitorWiringDisabledKeepsExpiredSession(t *testing.T) {
	env := newJanitorWiringEnv(t)
	closer := env.newRouter(t, false)
	defer closer.Close()

	// Several 50ms intervals pass; with the janitor off nothing deletes it.
	time.Sleep(300 * time.Millisecond)
	if !env.sessionExists(t) {
		t.Fatal("expired session was deleted although Janitor is false")
	}
}

func TestJanitorWiringDefaultIsOff(t *testing.T) {
	env := newJanitorWiringEnv(t)
	handler, err := api.New(api.Options{
		Repo: env.repo, KEK: randomKey(t), SigningKey: randomKey(t), Database: env.database,
	})
	if err != nil {
		t.Fatalf("api.New: %v", err)
	}
	if closer, ok := handler.(io.Closer); ok {
		defer closer.Close()
	}
	time.Sleep(200 * time.Millisecond)
	if !env.sessionExists(t) {
		t.Fatal("expired session was deleted with default Options (Janitor should be off)")
	}
}

func TestAICatalogRefreshWiring(t *testing.T) {
	env := newJanitorWiringEnv(t)

	// Empty URL: does not start refresher, Close returns cleanly.
	hEmpty, err := api.New(api.Options{
		Repo: env.repo, KEK: randomKey(t), SigningKey: randomKey(t), Database: env.database,
		Janitor: true, JanitorInterval: time.Hour, AICatalogURL: "",
	})
	if err != nil {
		t.Fatalf("api.New empty AICatalogURL: %v", err)
	}
	if err := hEmpty.(io.Closer).Close(); err != nil {
		t.Fatalf("Close empty AICatalogURL: %v", err)
	}

	// Non-empty URL: starts refresher and Close cancels/waits without leak.
	hSet, err := api.New(api.Options{
		Repo: env.repo, KEK: randomKey(t), SigningKey: randomKey(t), Database: env.database,
		Janitor: true, JanitorInterval: time.Hour, AICatalogURL: "https://models.dev/api.json",
	})
	if err != nil {
		t.Fatalf("api.New with AICatalogURL: %v", err)
	}
	if err := hSet.(io.Closer).Close(); err != nil {
		t.Fatalf("Close with AICatalogURL: %v", err)
	}
}
