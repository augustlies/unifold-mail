package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
)

// TestApprovalProductionWiringInjectsSender checks that mountAppRoutes builds
// the ApprovalHandler with the real Agent send core, sharing the send
// handler's SMTP sender and sent-copy handler, so /approve sends in
// production instead of answering 503.
func TestApprovalProductionWiringInjectsSender(t *testing.T) {
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "wiring.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	kek := bytes.Repeat([]byte{0x11}, crypto.KeySize)
	issuer, err := middleware.NewTokenIssuer(bytes.Repeat([]byte{0x42}, 32))
	if err != nil {
		t.Fatalf("NewTokenIssuer: %v", err)
	}
	authn := middleware.NewAuthenticator(repo, issuer)
	runtime := newRuntimeMailServices(repo, kek)
	t.Cleanup(func() { _ = runtime.Close() })
	hub := events.NewHub()
	t.Cleanup(hub.Close)

	app := mountAppRoutes(http.NewServeMux(),
		Options{Repo: repo, KEK: kek, Database: database, Events: hub}, authn, runtime)

	approval := app.ApprovalHandler
	if approval == nil || approval.Sender == nil {
		t.Fatal("mountAppRoutes did not build an ApprovalHandler with a send core")
	}
	sender := approval.Sender
	if sender.Sender == nil || sender.Sender != app.SendHandler.Sender {
		t.Fatalf("approval SMTP sender = %T, want the send handler's sender", sender.Sender)
	}
	if sender.SentCopy == nil || sender.SentCopy != app.SendHandler.SentCopy {
		t.Fatal("approval sent-copy handler is not the send handler's")
	}
	if sender.Store == nil || sender.Accounts == nil || sender.Events != hub || approval.Hub != hub {
		t.Fatal("approval send core is missing its store, account lookup or event hub")
	}

	// Mounted the way M4-T03e will, an unknown approval is a 404 from the
	// repository lookup rather than a 503 for a missing sender.
	user, err := repo.CreateUser(ctx, "alice", "argon2-hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	raw := "wiring-session"
	sum := sha256.Sum256([]byte(raw))
	if _, err := repo.CreateSession(ctx, user.ID, repository.NewSession{
		TokenHash: hex.EncodeToString(sum[:]), ClientType: repository.ClientWeb,
		ExpiresAt: 1 << 60,
	}); err != nil {
		t.Fatalf("CreateSession: %v", err)
	}
	approval.Auth = middleware.NewEitherAuthenticator(authn, middleware.NewAgentAuthenticator(repo))
	mux := http.NewServeMux()
	approval.RegisterProtected(mux)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/approvals/missing/approve", nil)
	req.AddCookie(&http.Cookie{Name: middleware.SessionCookieName, Value: raw})
	req.AddCookie(&http.Cookie{Name: middleware.CSRFCookieName, Value: "csrf"})
	req.Header.Set("X-CSRF-Token", "csrf")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("approve through production wiring = %d, want 404: %s", rec.Code, rec.Body.String())
	}
}
