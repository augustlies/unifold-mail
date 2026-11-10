package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// TestAgentMCPRoutesMounted checks the production router serves /mcp for
// gy_pat_ tokens only: human sessions and anonymous callers get 401.
func TestAgentMCPRoutesMounted(t *testing.T) {
	env := newAgentRoutesEnv(t)
	token := env.token(repository.AgentPermissionRead)
	initialize := `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}`

	post := func(bearer string, human bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(initialize))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "application/json, text/event-stream")
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		if human {
			req.AddCookie(&http.Cookie{Name: middleware.SessionCookieName, Value: env.session})
		}
		rec := httptest.NewRecorder()
		env.handler.ServeHTTP(rec, req)
		return rec
	}
	if rec := post("", false); rec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous /mcp = %d, want 401", rec.Code)
	}
	if rec := post("", true); rec.Code != http.StatusUnauthorized {
		t.Fatalf("human session /mcp = %d, want 401", rec.Code)
	}
	rec := post(token, false)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"serverInfo"`) {
		t.Fatalf("agent /mcp = %d %s, want initialize result", rec.Code, rec.Body.String())
	}
	req := httptest.NewRequest(http.MethodGet, "/mcp/sse", nil)
	sse := httptest.NewRecorder()
	env.handler.ServeHTTP(sse, req)
	if sse.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous /mcp/sse = %d, want 401", sse.Code)
	}
}
