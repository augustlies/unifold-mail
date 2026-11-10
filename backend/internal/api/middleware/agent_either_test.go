package middleware

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// newEitherAuth builds the combined middleware over a fresh test repository.
func newEitherAuth(t *testing.T) (*EitherAuthenticator, *repository.Repository) {
	t.Helper()
	repo := newAgentTestRepo(t)
	issuer, err := NewTokenIssuer([]byte("test-signing-secret-0123456789abcdef"))
	if err != nil {
		t.Fatalf("NewTokenIssuer: %v", err)
	}
	return NewEitherAuthenticator(NewAuthenticator(repo, issuer), NewAgentAuthenticator(repo)), repo
}

// startHumanSession creates a web cookie session and returns the cookie value.
func startHumanSession(t *testing.T, repo *repository.Repository, userID string) string {
	t.Helper()
	raw, err := randomToken()
	if err != nil {
		t.Fatalf("randomToken: %v", err)
	}
	_, err = repo.CreateSession(context.Background(), userID, repository.NewSession{
		TokenHash:  hashToken(raw),
		ClientType: repository.ClientWeb,
		ExpiresAt:  time.Now().Add(time.Hour).UnixMilli(),
	})
	if err != nil {
		t.Fatalf("CreateSession: %v", err)
	}
	return raw
}

// eitherProbe records what the wrapped handler observed.
type eitherProbe struct {
	called bool
	userID string
	agent  bool
}

func (p *eitherProbe) handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.called = true
		p.userID = CurrentUserID(r)
		p.agent = IsAgentCall(r)
		w.WriteHeader(http.StatusNoContent)
	})
}

// serveEither runs one request through the combined middleware.
func serveEither(t *testing.T, auth *EitherAuthenticator, probe *eitherProbe, authorization, cookie string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/messages", nil)
	req.RemoteAddr = "203.0.113.9:54321"
	if authorization != "" {
		req.Header.Set("Authorization", "Bearer "+authorization)
	}
	if cookie != "" {
		req.AddCookie(&http.Cookie{Name: SessionCookieName, Value: cookie})
	}
	rec := httptest.NewRecorder()
	auth.Middleware(probe.handler()).ServeHTTP(rec, req)
	return rec
}

func TestEitherHumanSessionPasses(t *testing.T) {
	auth, repo := newEitherAuth(t)
	user := newAgentTestUser(t, repo, "human-owner")
	probe := &eitherProbe{}
	rec := serveEither(t, auth, probe, "", startHumanSession(t, repo, user.ID))
	if rec.Code != http.StatusNoContent || !probe.called {
		t.Fatalf("human session: code=%d called=%v body=%s", rec.Code, probe.called, rec.Body)
	}
	if probe.agent {
		t.Fatal("human session must not be reported as an Agent call")
	}
	if probe.userID != user.ID {
		t.Fatalf("CurrentUserID = %q, want %q", probe.userID, user.ID)
	}
}

func TestEitherAgentTokenPasses(t *testing.T) {
	auth, repo := newEitherAuth(t)
	user := newAgentTestUser(t, repo, "agent-owner")
	created := issueAgentToken(t, repo, user.ID, repository.NewAgentToken{
		Name: "Claude", PermissionLevel: repository.AgentPermissionRead,
	})
	probe := &eitherProbe{}
	rec := serveEither(t, auth, probe, created.Plaintext, "")
	if rec.Code != http.StatusNoContent || !probe.called {
		t.Fatalf("agent token: code=%d called=%v body=%s", rec.Code, probe.called, rec.Body)
	}
	if !probe.agent {
		t.Fatal("gy_pat_ call must be reported as an Agent call")
	}
	if probe.userID != user.ID {
		t.Fatalf("CurrentUserID = %q, want %q", probe.userID, user.ID)
	}
}

func TestEitherNoCredentialsRejected(t *testing.T) {
	auth, _ := newEitherAuth(t)
	probe := &eitherProbe{}
	rec := serveEither(t, auth, probe, "", "")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous request: code=%d, want 401", rec.Code)
	}
	if probe.called {
		t.Fatal("handler must not run for an unauthenticated request")
	}
}

func TestEitherInvalidAgentTokenFallsBackToHumanSession(t *testing.T) {
	auth, repo := newEitherAuth(t)
	user := newAgentTestUser(t, repo, "fallback-owner")
	cookie := startHumanSession(t, repo, user.ID)
	probe := &eitherProbe{}
	rec := serveEither(t, auth, probe, repository.AgentTokenPrefix+"not-a-real-token", cookie)
	if rec.Code != http.StatusNoContent || !probe.called {
		t.Fatalf("fallback: code=%d called=%v body=%s", rec.Code, probe.called, rec.Body)
	}
	if probe.agent {
		t.Fatal("fallback must authenticate as the human session, not as an Agent")
	}
	if probe.userID != user.ID {
		t.Fatalf("CurrentUserID = %q, want %q", probe.userID, user.ID)
	}
}

func TestEitherInvalidAgentTokenWithoutSessionRejected(t *testing.T) {
	auth, repo := newEitherAuth(t)
	newAgentTestUser(t, repo, "lonely-owner")
	probe := &eitherProbe{}
	rec := serveEither(t, auth, probe, repository.AgentTokenPrefix+"not-a-real-token", "")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("invalid token without session: code=%d, want 401", rec.Code)
	}
	if probe.called {
		t.Fatal("handler must not run when both paths fail")
	}
}

func TestEitherRevokedAgentTokenFallsBackToHumanSession(t *testing.T) {
	auth, repo := newEitherAuth(t)
	user := newAgentTestUser(t, repo, "revoked-owner")
	created := issueAgentToken(t, repo, user.ID, repository.NewAgentToken{
		Name: "Old", PermissionLevel: repository.AgentPermissionRead,
	})
	if err := repo.RevokeAgentToken(context.Background(), user.ID, created.Token.ID); err != nil {
		t.Fatalf("RevokeAgentToken: %v", err)
	}
	cookie := startHumanSession(t, repo, user.ID)
	probe := &eitherProbe{}
	rec := serveEither(t, auth, probe, created.Plaintext, cookie)
	if rec.Code != http.StatusNoContent || !probe.called {
		t.Fatalf("revoked fallback: code=%d called=%v body=%s", rec.Code, probe.called, rec.Body)
	}
	if probe.agent || probe.userID != user.ID {
		t.Fatalf("revoked token must fall back to human: agent=%v userID=%q", probe.agent, probe.userID)
	}
}
