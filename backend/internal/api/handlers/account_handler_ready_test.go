package handlers_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

func TestAccountHandlerOnAccountReady(t *testing.T) {
	h := newHarness(t, fakemail.Config{})
	issuer, err := middleware.NewTokenIssuer([]byte("test-jwt-secret-32-bytes-long!!!"))
	if err != nil {
		t.Fatalf("NewTokenIssuer: %v", err)
	}
	auth := middleware.NewAuthenticator(h.repo, issuer)
	user, err := h.repo.GetUserByUsername(context.Background(), "admin")
	if err != nil {
		t.Fatalf("GetUserByUsername: %v", err)
	}
	sessionRec := httptest.NewRecorder()
	if _, err := auth.StartSession(context.Background(), sessionRec, httptest.NewRequest(http.MethodPost, "/", nil), user, "web"); err != nil {
		t.Fatalf("StartSession: %v", err)
	}
	cookies := sessionRec.Result().Cookies()
	var csrf string
	for _, c := range cookies {
		if c.Name == middleware.CSRFCookieName {
			csrf = c.Value
		}
	}

	handler := handlers.NewAccountHandler(h.repo, h.kek, auth, nil)
	type readyCall struct{ userID, accountID string }
	var calls []readyCall
	handler.OnAccountReady = func(userID, accountID string) {
		calls = append(calls, readyCall{userID: userID, accountID: accountID})
	}
	mux := http.NewServeMux()
	handler.RegisterProtected(mux)

	doReq := func(method, path string, body any) *httptest.ResponseRecorder {
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest(method, path, bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		for _, c := range cookies {
			req.AddCookie(c)
		}
		if csrf != "" {
			req.Header.Set("X-CSRF-Token", csrf)
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	// 1. Create failure (400) must not call OnAccountReady.
	badCreate := h.serverPayload(true, mailboxEmail)
	badCreate["credential"] = ""
	if rec := doReq(http.MethodPost, "/api/v1/accounts", badCreate); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad create status = %d, want 400", rec.Code)
	}
	if len(calls) != 0 {
		t.Fatalf("calls after failed create = %v, want empty", calls)
	}

	// 2. Create success must call OnAccountReady with (userID, accountID).
	create := h.serverPayload(true, mailboxEmail)
	data := dataOf(t, doReq(http.MethodPost, "/api/v1/accounts", create), http.StatusCreated)
	acc := data["account"].(map[string]any)
	accountID := acc["id"].(string)
	if len(calls) != 1 || calls[0] != (readyCall{userID: user.ID, accountID: accountID}) {
		t.Fatalf("calls after create = %v, want [{%s %s}]", calls, user.ID, accountID)
	}

	// 3. Update failure (404) must not call OnAccountReady.
	calls = nil
	if rec := doReq(http.MethodPatch, "/api/v1/accounts/missing-id", map[string]any{"display_name": "x"}); rec.Code != http.StatusNotFound {
		t.Fatalf("missing update status = %d, want 404", rec.Code)
	}
	if len(calls) != 0 {
		t.Fatalf("calls after 404 update = %v, want empty", calls)
	}

	// 4. Update success must call OnAccountReady with (userID, accountID).
	dataOf(t, doReq(http.MethodPatch, "/api/v1/accounts/"+accountID, map[string]any{"display_name": "Updated"}), http.StatusOK)
	if len(calls) != 1 || calls[0] != (readyCall{userID: user.ID, accountID: accountID}) {
		t.Fatalf("calls after update = %v, want [{%s %s}]", calls, user.ID, accountID)
	}
}
