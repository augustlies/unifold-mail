package handlers_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// statusFixture mounts the system routes over the mail fixture's database:
// the anonymous health probe plus the session-guarded status route.
type statusFixture struct {
	*mailFixture
	mux   *http.ServeMux
	token string
}

func newStatusFixture(t *testing.T) *statusFixture {
	t.Helper()
	mail := newMailFixture(t)
	admin, err := mail.repo.CreateUser(context.Background(), "root", "argon2-hash", repository.RoleAdmin)
	if err != nil {
		t.Fatalf("CreateUser(admin): %v", err)
	}
	mail.login(admin)
	database, err := db.Open(context.Background(), filepath.Join(t.TempDir(), "status.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(context.Background()); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	system := handlers.NewSystemHandler(database, true, filepath.Join(t.TempDir(), "master.key"))
	mux := http.NewServeMux()
	system.RegisterPublic(mux)
	system.RegisterProtected(mux, mail.auth)
	token, err := mail.repo.CreateAgentToken(context.Background(), mail.userID, repository.NewAgentToken{
		Name: "reader", PermissionLevel: repository.AgentPermissionRead})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	return &statusFixture{mailFixture: mail, mux: mux, token: token.Plaintext}
}

// anonymous calls a route without any session cookie.
func (f *statusFixture) anonymous(method, path string) *httptest.ResponseRecorder {
	f.t.Helper()
	rec := httptest.NewRecorder()
	f.mux.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
	return rec
}

// agent calls a route with the Agent bearer token.
func (f *statusFixture) agent(method, path string) *httptest.ResponseRecorder {
	f.t.Helper()
	req := httptest.NewRequest(method, path, nil)
	req.Header.Set("Authorization", "Bearer "+f.token)
	rec := httptest.NewRecorder()
	f.mux.ServeHTTP(rec, req)
	return rec
}

// human calls a route with the fixture's session cookies and CSRF header.
func (f *statusFixture) human(method, path string) *httptest.ResponseRecorder {
	f.t.Helper()
	req := httptest.NewRequest(method, path, nil)
	for name, value := range f.cookies {
		req.AddCookie(&http.Cookie{Name: name, Value: value})
	}
	if method != http.MethodGet {
		req.Header.Set("X-CSRF-Token", f.cookies[middleware.CSRFCookieName])
	}
	rec := httptest.NewRecorder()
	f.mux.ServeHTTP(rec, req)
	return rec
}

// TestSystemStatusHealthStaysMinimal proves the anonymous probe leaks nothing
// beyond liveness.
func TestSystemStatusHealthStaysMinimal(t *testing.T) {
	f := newStatusFixture(t)
	data := f.data(f.anonymous(http.MethodGet, "/api/v1/system/health"), http.StatusOK)
	if data["status"] != "ok" {
		t.Fatalf("health status = %v, want ok", data["status"])
	}
	for _, hidden := range []string{"database", "alloc_mb", "sys_mb", "master_key_unbacked_up"} {
		if _, ok := data[hidden]; ok {
			t.Fatalf("anonymous health must not expose %q: %v", hidden, data)
		}
	}
}

// TestSystemStatusRequiresHumanSession proves the detailed status is closed to
// anonymous callers and to Agent tokens.
func TestSystemStatusRequiresHumanSession(t *testing.T) {
	f := newStatusFixture(t)
	if code := f.errorCode(f.anonymous(http.MethodGet, "/api/v1/system/status"),
		http.StatusUnauthorized); code != "UNAUTHORIZED" {
		t.Fatalf("anonymous status code = %s, want UNAUTHORIZED", code)
	}
	if code := f.errorCode(f.agent(http.MethodGet, "/api/v1/system/status"),
		http.StatusUnauthorized); code != "AGENT_TOKEN_NOT_ALLOWED" {
		t.Fatalf("agent status code = %s, want AGENT_TOKEN_NOT_ALLOWED", code)
	}
}

// TestSystemStatusReportsFullState proves a logged-in human gets every field
// the old health probe returned, and that acknowledging the backup flips the
// warning off.
func TestSystemStatusReportsFullState(t *testing.T) {
	f := newStatusFixture(t)
	data := f.data(f.human(http.MethodGet, "/api/v1/system/status"), http.StatusOK)
	if data["status"] != "ok" || data["master_key_unbacked_up"] != true {
		t.Fatalf("status = %v, want ok with an unbacked master key", data)
	}
	if alloc, _ := data["alloc_mb"].(float64); alloc <= 0 {
		t.Fatalf("alloc_mb = %v", data["alloc_mb"])
	}
	if sys, _ := data["sys_mb"].(float64); sys <= 0 {
		t.Fatalf("sys_mb = %v", data["sys_mb"])
	}
	database, _ := data["database"].(map[string]any)
	if database["status"] != "ok" || database["journal_mode"] != "wal" {
		t.Fatalf("database = %v, want ok/wal", database)
	}

	ack := f.data(f.human(http.MethodPost, "/api/v1/system/master-key/ack-backup"), http.StatusOK)
	if ack["master_key_unbacked_up"] != false {
		t.Fatalf("ack did not clear the warning: %v", ack)
	}
	data = f.data(f.human(http.MethodGet, "/api/v1/system/status"), http.StatusOK)
	if data["master_key_unbacked_up"] != false {
		t.Fatalf("status still warns after ack: %v", data)
	}
}

// brokenDB fails every ping so the 503 branch is reachable.
type brokenDB struct{}

func (brokenDB) Ping(context.Context) error { return errors.New("database is gone") }

func (brokenDB) JournalMode(context.Context) (string, error) { return "", errors.New("gone") }

// TestSystemStatusDatabaseUnavailable proves both routes answer 503 when the
// database cannot be reached.
func TestSystemStatusDatabaseUnavailable(t *testing.T) {
	f := newStatusFixture(t)
	system := handlers.NewSystemHandler(brokenDB{}, false, "")
	mux := http.NewServeMux()
	system.RegisterPublic(mux)
	system.RegisterProtected(mux, f.auth)

	for _, path := range []string{"/api/v1/system/health", "/api/v1/system/status"} {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		for name, value := range f.cookies {
			req.AddCookie(&http.Cookie{Name: name, Value: value})
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if code := f.errorCode(rec, http.StatusServiceUnavailable); code != "DATABASE_UNAVAILABLE" {
			t.Fatalf("%s code = %s, want DATABASE_UNAVAILABLE", path, code)
		}
	}
}

// TestSystemStatusAgentTokenIsNotASession documents that a gy_pat_ bearer is
// rejected by the session guard rather than treated as a human session.
func TestSystemStatusAgentTokenIsNotASession(t *testing.T) {
	f := newStatusFixture(t)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/system/status", nil)
	req.Header.Set("Authorization", "Bearer "+f.token)
	rec := httptest.NewRecorder()
	f.auth.Middleware(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("agent token must not reach the status handler")
	})).ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", rec.Code)
	}
}
