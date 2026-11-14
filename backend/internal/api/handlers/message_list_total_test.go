package handlers_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
)

type repoMessageReader struct {
	*repository.Repository
}

func (r repoMessageReader) EnsureMessageBody(context.Context, string, string) (string, string, error) {
	return "", "", nil
}

func (r repoMessageReader) EnsureThreadBodies(context.Context, string, string) ([]imapengine.ThreadMessageDetail, error) {
	return nil, nil
}

func TestListMessagesTotalHumanVsAgent(t *testing.T) {
	f := newMailFixture(t)
	ctx := context.Background()

	// Seed 59 messages in addition to f.message (total 60) in the real repository
	// so ListMessages + CountMessages exercise pagination and total counting end-to-end.
	for i := 0; i < 59; i++ {
		_, err := f.repo.InsertMessage(ctx, f.userID, repository.MessageHeader{
			AccountID:  f.message.AccountID,
			FolderID:   f.message.FolderID,
			RemoteUID:  int64(100 + i),
			MessageID:  fmt.Sprintf("<page-%03d@example.com>", i),
			ThreadID:   fmt.Sprintf("thread-%03d", i),
			Subject:    fmt.Sprintf("Msg %d", i),
			ReceivedAt: int64(2000 + i),
		})
		if err != nil {
			t.Fatalf("InsertMessage(%d): %v", i, err)
		}
	}

	h := handlers.NewMessageHandler(f.repo, f.auth, repoMessageReader{f.repo}, f.searcher)
	mux := http.NewServeMux()
	h.RegisterProtected(mux)

	// Human session: page 1 (50 items, total=60)
	req1 := httptest.NewRequest(http.MethodGet, "/api/v1/messages?limit=50", nil)
	for k, v := range f.cookies {
		req1.AddCookie(&http.Cookie{Name: k, Value: v})
	}
	rec1 := httptest.NewRecorder()
	mux.ServeHTTP(rec1, req1)
	if rec1.Code != http.StatusOK {
		t.Fatalf("page 1 status = %d: %s", rec1.Code, rec1.Body.String())
	}
	var env1 struct {
		Data struct {
			Messages   []repository.MessageSummary `json:"messages"`
			NextCursor string                      `json:"next_cursor"`
			Total      int                         `json:"total"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec1.Body.Bytes(), &env1); err != nil {
		t.Fatalf("decode page 1: %v", err)
	}
	if len(env1.Data.Messages) != 50 || env1.Data.Total != 60 {
		t.Fatalf("page 1: len=%d total=%d, want len=50 total=60", len(env1.Data.Messages), env1.Data.Total)
	}

	// Human session: page 2 (10 items, total=60)
	req2 := httptest.NewRequest(http.MethodGet, "/api/v1/messages?limit=50&cursor="+env1.Data.NextCursor, nil)
	for k, v := range f.cookies {
		req2.AddCookie(&http.Cookie{Name: k, Value: v})
	}
	rec2 := httptest.NewRecorder()
	mux.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusOK {
		t.Fatalf("page 2 status = %d: %s", rec2.Code, rec2.Body.String())
	}
	var env2 struct {
		Data struct {
			Messages []repository.MessageSummary `json:"messages"`
			Total    int                         `json:"total"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec2.Body.Bytes(), &env2); err != nil {
		t.Fatalf("decode page 2: %v", err)
	}
	if len(env2.Data.Messages) != 10 || env2.Data.Total != 60 {
		t.Fatalf("page 2: len=%d total=%d, want len=10 total=60", len(env2.Data.Messages), env2.Data.Total)
	}

	// Agent token: total == len(messages)
	either := middleware.NewEitherAuthenticator(f.auth, middleware.NewAgentAuthenticator(f.repo))
	hAgent := handlers.NewMessageHandler(f.repo, f.auth, repoMessageReader{f.repo}, f.searcher)
	hAgent.Either = either
	muxAgent := http.NewServeMux()
	hAgent.RegisterProtected(muxAgent)

	tok, err := f.repo.CreateAgentToken(ctx, f.userID, repository.NewAgentToken{
		Name:              "total-test",
		PermissionLevel:   middleware.AgentPermissionRead,
		AllowedAccountIDs: []string{f.message.AccountID},
	})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	reqA := httptest.NewRequest(http.MethodGet, "/api/v1/messages?limit=50", nil)
	reqA.Header.Set("Authorization", "Bearer "+tok.Plaintext)
	recA := httptest.NewRecorder()
	muxAgent.ServeHTTP(recA, reqA)
	if recA.Code != http.StatusOK {
		t.Fatalf("agent status = %d: %s", recA.Code, recA.Body.String())
	}
	var envA struct {
		Data struct {
			Messages []repository.MessageSummary `json:"messages"`
			Total    int                         `json:"total"`
		} `json:"data"`
	}
	if err := json.Unmarshal(recA.Body.Bytes(), &envA); err != nil {
		t.Fatalf("decode agent: %v", err)
	}
	if len(envA.Data.Messages) != 50 || envA.Data.Total != len(envA.Data.Messages) {
		t.Fatalf("agent: len=%d total=%d, want total==len==50", len(envA.Data.Messages), envA.Data.Total)
	}
}
