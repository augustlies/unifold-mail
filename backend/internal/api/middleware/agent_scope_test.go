package middleware

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// scopeProbe records whether the guarded handler was reached.
type scopeProbe struct{ called bool }

func (p *scopeProbe) handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.called = true
		w.WriteHeader(http.StatusNoContent)
	})
}

// agentRequest builds a request whose context carries an Agent identity.
func agentRequest(level string, allowed []string) *http.Request {
	req := httptest.NewRequest(http.MethodPost, "/api/v1/messages", nil)
	ctx := WithAgentIdentity(req.Context(), AgentIdentity{
		UserID: "user-1", TokenID: "token-1",
		PermissionLevel: level, AllowedAccountIDs: allowed,
	})
	return req.WithContext(ctx)
}

// humanRequest carries a human session identity and no Agent identity.
func humanRequest() *http.Request {
	req := httptest.NewRequest(http.MethodPost, "/api/v1/messages", nil)
	return withIdentity(req, identity{userID: "user-1", role: repository.RoleMember})
}

func serveScope(t *testing.T, level string, req *http.Request) (*httptest.ResponseRecorder, *scopeProbe) {
	t.Helper()
	probe := &scopeProbe{}
	rec := httptest.NewRecorder()
	RequireAgentPermission(level)(probe.handler()).ServeHTTP(rec, req)
	return rec, probe
}

func TestAgentPermissionRankOrder(t *testing.T) {
	if !AgentPermissionAllows(AgentPermissionRead, AgentPermissionRead) {
		t.Fatal("read token must satisfy read")
	}
	if AgentPermissionAllows(AgentPermissionRead, AgentPermissionOrganize) {
		t.Fatal("read token must not satisfy organize")
	}
	if AgentPermissionAllows(AgentPermissionRead, AgentPermissionSend) {
		t.Fatal("read token must not satisfy send")
	}
	if !AgentPermissionAllows(AgentPermissionOrganize, AgentPermissionRead) {
		t.Fatal("organize token must satisfy read")
	}
	if !AgentPermissionAllows(AgentPermissionOrganize, AgentPermissionOrganize) {
		t.Fatal("organize token must satisfy organize")
	}
	if AgentPermissionAllows(AgentPermissionOrganize, AgentPermissionSend) {
		t.Fatal("organize token must not satisfy send")
	}
	for _, level := range []string{AgentPermissionRead, AgentPermissionOrganize, AgentPermissionSend} {
		if !AgentPermissionAllows(AgentPermissionSend, level) {
			t.Fatalf("send token must satisfy %q", level)
		}
	}
	if AgentPermissionAllows("admin", AgentPermissionRead) || AgentPermissionAllows("", AgentPermissionRead) {
		t.Fatal("unknown permission levels must never grant access")
	}
	if AgentPermissionAllows(AgentPermissionSend, "admin") {
		t.Fatal("an unknown required level must never be satisfied")
	}
	if !AgentPermissionAllows(" SEND ", AgentPermissionRead) {
		t.Fatal("permission levels must be compared case- and space-insensitively")
	}
}

func TestRequireAgentPermissionRejectsLowerLevels(t *testing.T) {
	cases := []struct {
		name     string
		have     string
		required string
		want     int
	}{
		{"read cannot organize", AgentPermissionRead, AgentPermissionOrganize, http.StatusForbidden},
		{"read cannot send", AgentPermissionRead, AgentPermissionSend, http.StatusForbidden},
		{"organize cannot send", AgentPermissionOrganize, AgentPermissionSend, http.StatusForbidden},
		{"read can read", AgentPermissionRead, AgentPermissionRead, http.StatusNoContent},
		{"organize can organize", AgentPermissionOrganize, AgentPermissionOrganize, http.StatusNoContent},
		{"organize can read", AgentPermissionOrganize, AgentPermissionRead, http.StatusNoContent},
		{"send can send", AgentPermissionSend, AgentPermissionSend, http.StatusNoContent},
		{"send can organize", AgentPermissionSend, AgentPermissionOrganize, http.StatusNoContent},
		{"send can read", AgentPermissionSend, AgentPermissionRead, http.StatusNoContent},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec, probe := serveScope(t, tc.required, agentRequest(tc.have, []string{"*"}))
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d", rec.Code, tc.want)
			}
			if reached := probe.called; reached != (tc.want == http.StatusNoContent) {
				t.Fatalf("handler reached = %v, want %v", reached, tc.want == http.StatusNoContent)
			}
			if tc.want == http.StatusForbidden {
				if body := rec.Body.String(); !strings.Contains(body, ErrCodeAgentForbiddenPermission) {
					t.Fatalf("body = %q, want %s", body, ErrCodeAgentForbiddenPermission)
				}
			}
		})
	}
}

func TestRequireAgentPermissionLetsHumansThrough(t *testing.T) {
	for _, level := range []string{AgentPermissionRead, AgentPermissionOrganize, AgentPermissionSend} {
		rec, probe := serveScope(t, level, humanRequest())
		if rec.Code != http.StatusNoContent || !probe.called {
			t.Fatalf("level %q: status = %d, called = %v, want human pass-through", level, rec.Code, probe.called)
		}
	}
	// A request with no identity at all is not an Agent call either.
	rec, probe := serveScope(t, AgentPermissionSend, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != http.StatusNoContent || !probe.called {
		t.Fatalf("anonymous request: status = %d, called = %v", rec.Code, probe.called)
	}
}

func TestCheckAgentPermissionContext(t *testing.T) {
	ctx := WithAgentIdentity(context.Background(), AgentIdentity{PermissionLevel: AgentPermissionRead})
	if err := CheckAgentPermission(ctx, AgentPermissionOrganize); !errors.Is(err, ErrAgentForbiddenPermission) {
		t.Fatalf("read token organize check = %v, want ErrAgentForbiddenPermission", err)
	}
	if err := CheckAgentPermission(ctx, AgentPermissionRead); err != nil {
		t.Fatalf("read token read check = %v, want nil", err)
	}
	if err := CheckAgentPermission(context.Background(), AgentPermissionSend); err != nil {
		t.Fatalf("human context send check = %v, want nil", err)
	}
}

func TestCheckAccountAllowedWhitelist(t *testing.T) {
	req := agentRequest(AgentPermissionRead, []string{" acc-1 ", "ACC-2"})
	for _, id := range []string{"acc-1", " ACC-1 ", "acc-2", "Acc-2"} {
		if err := CheckAccountAllowed(req, id); err != nil {
			t.Fatalf("account %q = %v, want allowed", id, err)
		}
	}
	for _, id := range []string{"acc-3", "", "   ", "acc-1-extra"} {
		if err := CheckAccountAllowed(req, id); !errors.Is(err, ErrAgentForbiddenAccount) {
			t.Fatalf("account %q = %v, want ErrAgentForbiddenAccount", id, err)
		}
	}
	// Email addresses are compared the same way.
	byEmail := agentRequest(AgentPermissionRead, []string{"Alice@Example.com"})
	if err := CheckAccountAllowed(byEmail, " alice@example.COM "); err != nil {
		t.Fatalf("email whitelist = %v, want allowed", err)
	}
	if err := CheckAccountAllowed(byEmail, "bob@example.com"); !errors.Is(err, ErrAgentForbiddenAccount) {
		t.Fatalf("email outside whitelist = %v, want ErrAgentForbiddenAccount", err)
	}
}

func TestCheckAccountAllowedWildcardAndHumans(t *testing.T) {
	wildcard := agentRequest(AgentPermissionSend, []string{"*"})
	for _, id := range []string{"acc-1", "anything", "alice@example.com"} {
		if err := CheckAccountAllowed(wildcard, id); err != nil {
			t.Fatalf("wildcard account %q = %v, want allowed", id, err)
		}
	}
	// Human sessions are not bound by the whitelist.
	if err := CheckAccountAllowed(humanRequest(), "acc-9"); err != nil {
		t.Fatalf("human account check = %v, want nil", err)
	}
	if err := CheckAccountAllowed(nil, "acc-9"); err != nil {
		t.Fatalf("nil request account check = %v, want nil", err)
	}
	if err := CheckAccountAllowedCtx(context.Background(), "acc-9"); err != nil {
		t.Fatalf("human context account check = %v, want nil", err)
	}
}

func TestFilterAllowedAccountIDs(t *testing.T) {
	req := agentRequest(AgentPermissionOrganize, []string{"acc-1", "ACC-3"})
	got := FilterAllowedAccountIDs(req, []string{"acc-3", "acc-2", " acc-1 ", "acc-4"})
	if len(got) != 2 || got[0] != "acc-3" || got[1] != " acc-1 " {
		t.Fatalf("filtered = %v, want [acc-3, \" acc-1 \"] in input order", got)
	}
	if empty := FilterAllowedAccountIDs(req, []string{"acc-2"}); len(empty) != 0 {
		t.Fatalf("filtered = %v, want empty", empty)
	}
	wildcard := agentRequest(AgentPermissionOrganize, []string{"*"})
	ids := []string{"acc-1", "acc-2"}
	if got := FilterAllowedAccountIDs(wildcard, ids); len(got) != 2 {
		t.Fatalf("wildcard filtered = %v, want all ids", got)
	}
	if got := FilterAllowedAccountIDs(humanRequest(), ids); len(got) != 2 {
		t.Fatalf("human filtered = %v, want all ids", got)
	}
	if got := FilterAllowedAccountIDsCtx(context.Background(), ids); len(got) != 2 {
		t.Fatalf("human context filtered = %v, want all ids", got)
	}
}
