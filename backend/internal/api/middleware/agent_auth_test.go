package middleware

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func newAgentTestRepo(t *testing.T) *repository.Repository {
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
	return repository.New(database.SQLDB())
}

func newAgentTestUser(t *testing.T, repo *repository.Repository, name string) *repository.User {
	t.Helper()
	user, err := repo.CreateUser(context.Background(), name, "hash-"+name, repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser(%s): %v", name, err)
	}
	return user
}

func issueAgentToken(t *testing.T, repo *repository.Repository, userID string, in repository.NewAgentToken) *repository.CreatedAgentToken {
	t.Helper()
	created, err := repo.CreateAgentToken(context.Background(), userID, in)
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	return created
}

// agentProbe records what the wrapped handler observed.
type agentProbe struct {
	called bool
	agent  AgentIdentity
	found  bool
	userID string
}

func (p *agentProbe) handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.called = true
		p.agent, p.found = AgentFromContext(r)
		p.userID = UserID(r)
		w.WriteHeader(http.StatusNoContent)
	})
}

func serveAgent(t *testing.T, auth *AgentAuthenticator, probe *agentProbe, authorization string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/messages", nil)
	req.RemoteAddr = "203.0.113.9:54321"
	if authorization != "" {
		req.Header.Set("Authorization", authorization)
	}
	rec := httptest.NewRecorder()
	auth.Middleware(probe.handler()).ServeHTTP(rec, req)
	return rec
}

func TestAgentAuthInjectsIdentity(t *testing.T) {
	repo := newAgentTestRepo(t)
	user := newAgentTestUser(t, repo, "agent-owner")
	created := issueAgentToken(t, repo, user.ID, repository.NewAgentToken{
		Name:                "Claude Desktop",
		PermissionLevel:     repository.AgentPermissionOrganize,
		AllowedAccountIDs:   []string{"acc-1", "acc-2"},
		RequireSendApproval: true,
		DailySendLimit:      7,
	})

	auth := NewAgentAuthenticator(repo)
	probe := &agentProbe{}
	rec := serveAgent(t, auth, probe, "Bearer "+created.Plaintext)

	if rec.Code != http.StatusNoContent || !probe.called {
		t.Fatalf("status = %d, called = %v, want 204 and handler reached", rec.Code, probe.called)
	}
	if !probe.found {
		t.Fatal("AgentFromContext found no identity")
	}
	agent := probe.agent
	if agent.UserID != user.ID {
		t.Fatalf("user id = %q, want %q", agent.UserID, user.ID)
	}
	if agent.TokenID != created.Token.ID {
		t.Fatalf("token id = %q, want %q", agent.TokenID, created.Token.ID)
	}
	if agent.PermissionLevel != repository.AgentPermissionOrganize {
		t.Fatalf("permission level = %q", agent.PermissionLevel)
	}
	if len(agent.AllowedAccountIDs) != 2 || agent.AllowedAccountIDs[0] != "acc-1" ||
		agent.AllowedAccountIDs[1] != "acc-2" {
		t.Fatalf("allowed account ids = %v", agent.AllowedAccountIDs)
	}
	if !agent.RequireSendApproval {
		t.Fatal("require send approval = false, want true")
	}
	if agent.DailySendLimit != 7 {
		t.Fatalf("daily send limit = %d, want 7", agent.DailySendLimit)
	}
	if agent.IPAddress != "203.0.113.9" {
		t.Fatalf("ip address = %q, want 203.0.113.9", agent.IPAddress)
	}
	if probe.userID != user.ID {
		t.Fatalf("middleware.UserID = %q, want %q", probe.userID, user.ID)
	}
	if agent.AllowsAllAccounts() {
		t.Fatal("AllowsAllAccounts = true for a two-mailbox whitelist")
	}
}

func TestAgentAuthRejectsRevokedExpiredAndForgedTokens(t *testing.T) {
	repo := newAgentTestRepo(t)
	user := newAgentTestUser(t, repo, "agent-owner")
	auth := NewAgentAuthenticator(repo)

	revoked := issueAgentToken(t, repo, user.ID, repository.NewAgentToken{
		Name: "revoked", PermissionLevel: repository.AgentPermissionRead,
	})
	if err := repo.RevokeAgentToken(context.Background(), user.ID, revoked.Token.ID); err != nil {
		t.Fatalf("RevokeAgentToken: %v", err)
	}

	expiring := issueAgentToken(t, repo, user.ID, repository.NewAgentToken{
		Name: "expiring", PermissionLevel: repository.AgentPermissionRead,
		ExpiresAt: time.Now().Add(time.Hour).UnixMilli(),
	})
	// Move the clock past the expiry instead of waiting for it.
	auth.Now = func() time.Time { return time.Now().Add(2 * time.Hour) }

	cases := []struct {
		name          string
		authorization string
	}{
		{"revoked", "Bearer " + revoked.Plaintext},
		{"expired", "Bearer " + expiring.Plaintext},
		{"forged", "Bearer " + repository.AgentTokenPrefix + "forgedforgedforgedforgedforged"},
		{"empty", "Bearer " + repository.AgentTokenPrefix},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			probe := &agentProbe{}
			rec := serveAgent(t, auth, probe, tc.authorization)
			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("status = %d, want 401", rec.Code)
			}
			if probe.called {
				t.Fatal("handler reached for a rejected token")
			}
			if body := rec.Body.String(); body == "" || !containsAll(body, "UNAUTHORIZED") {
				t.Fatalf("body = %q, want the uniform UNAUTHORIZED envelope", body)
			}
		})
	}
}

func TestAgentAuthPassesNonAgentBearerThrough(t *testing.T) {
	repo := newAgentTestRepo(t)
	auth := NewAgentAuthenticator(repo)

	for _, authorization := range []string{"", "Bearer eyJhbGciOiJIUzI1NiJ9.jwt", "Basic dXNlcjpwYXNz"} {
		probe := &agentProbe{}
		rec := serveAgent(t, auth, probe, authorization)
		if rec.Code != http.StatusNoContent || !probe.called {
			t.Fatalf("authorization %q: status = %d, called = %v, want pass-through", authorization, rec.Code, probe.called)
		}
		if probe.found {
			t.Fatalf("authorization %q: agent identity injected for a human request", authorization)
		}
	}
}

func TestAgentAuthTouchesLastUsedAsynchronously(t *testing.T) {
	repo := newAgentTestRepo(t)
	user := newAgentTestUser(t, repo, "agent-owner")
	created := issueAgentToken(t, repo, user.ID, repository.NewAgentToken{
		Name: "cursor", PermissionLevel: repository.AgentPermissionRead,
	})
	if created.Token.LastUsedAt != 0 {
		t.Fatalf("last_used_at = %d before first use, want 0", created.Token.LastUsedAt)
	}

	auth := NewAgentAuthenticator(repo)
	probe := &agentProbe{}
	if rec := serveAgent(t, auth, probe, "Bearer "+created.Plaintext); rec.Code != http.StatusNoContent {
		t.Fatalf("status = %d, want 204", rec.Code)
	}

	deadline := time.Now().Add(3 * time.Second)
	for {
		tokens, err := repo.ListAgentTokens(context.Background(), user.ID)
		if err != nil {
			t.Fatalf("ListAgentTokens: %v", err)
		}
		if len(tokens) == 1 && tokens[0].LastUsedAt > 0 {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("last_used_at was not updated: %+v", tokens)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestAgentAuthKeepsUsersIsolated(t *testing.T) {
	repo := newAgentTestRepo(t)
	owner := newAgentTestUser(t, repo, "owner")
	other := newAgentTestUser(t, repo, "other")
	created := issueAgentToken(t, repo, owner.ID, repository.NewAgentToken{
		Name: "owner-token", PermissionLevel: repository.AgentPermissionSend,
	})

	auth := NewAgentAuthenticator(repo)
	probe := &agentProbe{}
	if rec := serveAgent(t, auth, probe, "Bearer "+created.Plaintext); rec.Code != http.StatusNoContent {
		t.Fatalf("status = %d, want 204", rec.Code)
	}
	if probe.agent.UserID != owner.ID || probe.userID != owner.ID {
		t.Fatalf("resolved user = %q / %q, want %q", probe.agent.UserID, probe.userID, owner.ID)
	}
	if probe.agent.UserID == other.ID {
		t.Fatal("token resolved to another user")
	}

	// The other user's token list must stay empty: the token belongs to owner.
	tokens, err := repo.ListAgentTokens(context.Background(), other.ID)
	if err != nil {
		t.Fatalf("ListAgentTokens: %v", err)
	}
	if len(tokens) != 0 {
		t.Fatalf("other user sees %d tokens, want 0", len(tokens))
	}
}

func TestAgentFromCtxWithoutIdentity(t *testing.T) {
	if _, ok := AgentFromCtx(context.Background()); ok {
		t.Fatal("AgentFromCtx reported an identity for an empty context")
	}
	if _, ok := AgentFromContext(nil); ok {
		t.Fatal("AgentFromContext reported an identity for a nil request")
	}
	ctx := WithAgentIdentity(context.Background(), AgentIdentity{UserID: "u-1", TokenID: "t-1"})
	agent, ok := AgentFromCtx(ctx)
	if !ok || agent.UserID != "u-1" || agent.TokenID != "t-1" {
		t.Fatalf("AgentFromCtx = %+v, %v", agent, ok)
	}
}

func containsAll(haystack string, needles ...string) bool {
	for _, needle := range needles {
		found := false
		for i := 0; i+len(needle) <= len(haystack); i++ {
			if haystack[i:i+len(needle)] == needle {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	return true
}
