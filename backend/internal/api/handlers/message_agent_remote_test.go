package handlers_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// remoteSearchPath is a search that asks for the IMAP pass.
const remoteSearchPath = "/api/v1/messages?q=%E5%8F%91%E7%A5%A8&remote=true"

// TestMessageAgentRemoteSearchIsForbidden proves an Agent token cannot ask for
// the remote pass: 403 with the dedicated code, no search runs, and one denied
// audit row is written.
func TestMessageAgentRemoteSearchIsForbidden(t *testing.T) {
	a := newAgentMail(t, nil)
	rec := a.agentGet(remoteSearchPath)
	if code := a.errorCode(rec, http.StatusForbidden); code != handlers.ErrCodeAgentRemoteSearchForbidden {
		t.Fatalf("code = %q, want %q", code, handlers.ErrCodeAgentRemoteSearchForbidden)
	}
	if !strings.Contains(rec.Body.String(), handlers.ErrAgentRemoteSearchForbidden.Error()) {
		t.Fatalf("error message = %s, want the local-index explanation", rec.Body.String())
	}
	if len(a.searcher.requests) != 0 {
		t.Fatalf("search ran for a refused agent call: %+v", a.searcher.requests)
	}
	rows := agentAudits(a, "list_messages")
	if len(rows) != 1 {
		t.Fatalf("list_messages audit rows = %+v, want one denied row", rows)
	}
	var detail map[string]any
	if err := json.Unmarshal([]byte(rows[0].DetailJSON), &detail); err != nil {
		t.Fatalf("decode audit detail %q: %v", rows[0].DetailJSON, err)
	}
	if detail["denied"] != true || detail["error"] != handlers.ErrCodeAgentRemoteSearchForbidden {
		t.Fatalf("audit detail = %v", detail)
	}
	if strings.Contains(rows[0].DetailJSON, "gy_pat_") {
		t.Fatalf("audit detail leaks the token: %s", rows[0].DetailJSON)
	}
}

// TestMessageAgentRemoteLocalSearchStillWorks proves an Agent search without
// remote=true runs on the local index as before.
func TestMessageAgentRemoteLocalSearchStillWorks(t *testing.T) {
	a := newAgentMail(t, nil)
	a.searcher.hits = []repository.MessageSummary{a.summary(a.message, a.inbox)}
	a.searcher.exactTotal = 10
	for _, path := range []string{
		"/api/v1/messages?q=%E5%8F%91%E7%A5%A8",
		"/api/v1/messages?q=%E5%8F%91%E7%A5%A8&remote=false",
	} {
		data := a.data(a.agentGet(path), http.StatusOK)
		if data["total"] != float64(1) || data["total_exact"] != false {
			t.Fatalf("%s agent count = %v, exact = %v", path, data["total"], data["total_exact"])
		}
		if ids := listIDs(t, data); len(ids) != 1 || ids[0] != a.message.ID {
			t.Fatalf("%s agent hits = %v", path, ids)
		}
	}
	if len(a.searcher.requests) != 2 {
		t.Fatalf("search requests = %d, want 2", len(a.searcher.requests))
	}
	for _, req := range a.searcher.requests {
		if req.Remote {
			t.Fatalf("agent search went remote: %+v", req)
		}
	}
	for _, row := range agentAudits(a, "list_messages") {
		if strings.Contains(row.DetailJSON, `"denied":true`) {
			t.Fatalf("local agent search was denied: %s", row.DetailJSON)
		}
	}
}

// TestMessageAgentRemoteHumanSessionKeepsRemote proves a human session can
// still ask for the remote pass and writes no Agent audit.
func TestMessageAgentRemoteHumanSessionKeepsRemote(t *testing.T) {
	a := newAgentMail(t, nil)
	a.searcher.hits = []repository.MessageSummary{a.summary(a.message, a.inbox)}
	data := a.data(a.call(http.MethodGet, remoteSearchPath, nil), http.StatusOK)
	if ids := listIDs(t, data); len(ids) != 1 {
		t.Fatalf("human remote hits = %v", ids)
	}
	if len(a.searcher.requests) != 1 || !a.searcher.requests[0].Remote {
		t.Fatalf("human search requests = %+v, want one remote request", a.searcher.requests)
	}
	if rows := agentAudits(a, "list_messages"); len(rows) != 0 {
		t.Fatalf("human call wrote agent audit: %+v", rows)
	}
}
