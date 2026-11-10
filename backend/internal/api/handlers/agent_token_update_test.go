package handlers_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// tokenItemRequest sends PATCH/DELETE to /api/v1/agent-tokens/{id}, either
// with session cookies or, when bearer is set, as an Agent.
func tokenItemRequest(f *mailFixture, method, id, body string, cookies map[string]string, bearer string) *httptest.ResponseRecorder {
	f.t.Helper()
	req := httptest.NewRequest(method, "/api/v1/agent-tokens/"+id, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	} else {
		for name, value := range cookies {
			req.AddCookie(&http.Cookie{Name: name, Value: value})
		}
		req.Header.Set("X-CSRF-Token", cookies[middleware.CSRFCookieName])
	}
	rec := httptest.NewRecorder()
	f.handler.ServeHTTP(rec, req)
	return rec
}

// createTokenViaAPI creates a token through POST and returns the 201 body.
func createTokenViaAPI(f *mailFixture, body string) map[string]any {
	f.t.Helper()
	return f.data(tokenRequest(f, http.MethodPost, body, f.cookies, ""), http.StatusCreated)
}

func storedToken(f *mailFixture, userID, id string) *repository.AgentToken {
	f.t.Helper()
	tokens, err := f.repo.ListAgentTokens(context.Background(), userID)
	if err != nil {
		f.t.Fatalf("ListAgentTokens: %v", err)
	}
	for i := range tokens {
		if tokens[i].ID == id {
			return &tokens[i]
		}
	}
	f.t.Fatalf("token %s not found", id)
	return nil
}

func auditEntries(f *mailFixture, action string) []repository.AuditEntry {
	f.t.Helper()
	logs, err := f.repo.ListAuditLogs(context.Background(), f.userID, 100, 0)
	if err != nil {
		f.t.Fatalf("ListAuditLogs: %v", err)
	}
	var out []repository.AuditEntry
	for _, entry := range logs {
		if entry.Action == action {
			out = append(out, entry)
		}
	}
	return out
}

func TestAgentTokenPatchIsPartial(t *testing.T) {
	f := newMailFixture(t)
	future := time.Now().Add(48 * time.Hour).UnixMilli()
	created := createTokenViaAPI(f, `{"name":"Claude","permission_level":"read",
		"allowed_account_ids":["`+f.account.ID+`"],"require_send_approval":true,
		"daily_send_limit":5,"expires_at":`+jsonInt(future)+`}`)
	id := created["id"].(string)
	plaintext := created["token"].(string)

	rec := tokenItemRequest(f, http.MethodPatch, id, `{"permission_level":"send"}`, f.cookies, "")
	updated := f.data(rec, http.StatusOK)
	if strings.Contains(rec.Body.String(), "token_hash") || strings.Contains(rec.Body.String(), plaintext) {
		t.Fatalf("patch response leaks credential material: %s", rec.Body.String())
	}
	if _, ok := updated["token"]; ok {
		t.Fatalf("patch response carries a token field: %+v", updated)
	}
	got := storedToken(f, f.userID, id)
	if got.PermissionLevel != "send" || got.Name != "Claude" || !got.RequireSendApproval ||
		got.DailySendLimit != 5 || got.ExpiresAt != future ||
		len(got.AllowedAccountIDs) != 1 || got.AllowedAccountIDs[0] != f.account.ID {
		t.Fatalf("after permission-only patch = %+v", got)
	}

	f.data(tokenItemRequest(f, http.MethodPatch, id, `{"name":" 新名字 ","allowed_account_ids":["*"],
		"require_send_approval":false,"daily_send_limit":0,"expires_at":0}`, f.cookies, ""), http.StatusOK)
	got = storedToken(f, f.userID, id)
	if got.Name != "新名字" || got.PermissionLevel != "send" || got.RequireSendApproval ||
		got.DailySendLimit != 0 || got.ExpiresAt != 0 ||
		len(got.AllowedAccountIDs) != 1 || got.AllowedAccountIDs[0] != "*" {
		t.Fatalf("after full patch = %+v", got)
	}
}

func TestAgentTokenPatchRejectsInvalidInput(t *testing.T) {
	f := newMailFixture(t)
	created := createTokenViaAPI(f, `{"name":"x","permission_level":"read","allowed_account_ids":["`+f.account.ID+`"]}`)
	id := created["id"].(string)
	before := storedToken(f, f.userID, id)
	bobAccounts, err := f.repo.ListAccounts(context.Background(), f.otherID)
	if err != nil || len(bobAccounts) != 1 {
		t.Fatalf("ListAccounts(bob) = %d, %v", len(bobAccounts), err)
	}
	past := time.Now().Add(-time.Hour).UnixMilli()
	for _, body := range []string{
		`not json`,
		`{}`,
		`{"permission_level":"admin"}`,
		`{"permission_level":""}`,
		`{"name":"   "}`,
		`{"daily_send_limit":-1}`,
		`{"expires_at":` + jsonInt(past) + `}`,
		`{"expires_at":-5}`,
		`{"allowed_account_ids":[]}`,
		`{"allowed_account_ids":["` + bobAccounts[0].ID + `"]}`,
		`{"allowed_account_ids":["no-such-account"]}`,
		`{"allowed_account_ids":["*","` + f.account.ID + `"]}`,
		`{"permission_level":"send","allowed_account_ids":["` + bobAccounts[0].ID + `"]}`,
	} {
		rec := tokenItemRequest(f, http.MethodPatch, id, body, f.cookies, "")
		if code := f.errorCode(rec, http.StatusBadRequest); code != "INVALID_REQUEST" {
			t.Fatalf("%s: code = %q", body, code)
		}
	}
	after := storedToken(f, f.userID, id)
	if after.PermissionLevel != before.PermissionLevel || after.Name != before.Name ||
		len(after.AllowedAccountIDs) != 1 || after.AllowedAccountIDs[0] != f.account.ID {
		t.Fatalf("invalid patches changed the token: %+v", after)
	}
	if got := auditEntries(f, "agent_token.updated"); len(got) != 0 {
		t.Fatalf("invalid patches wrote %d audit entries", len(got))
	}
	rec := tokenItemRequest(f, http.MethodPatch, "no-such-token", `{"name":"y"}`, f.cookies, "")
	if code := f.errorCode(rec, http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("unknown id code = %q", code)
	}
}

func TestAgentTokenRevokeLifecycle(t *testing.T) {
	f := newMailFixture(t)
	created := createTokenViaAPI(f, `{"name":"bye","permission_level":"send"}`)
	id := created["id"].(string)
	plaintext := created["token"].(string)
	// While active the token authenticates (and is refused token admin with 403).
	if code := f.errorCode(tokenRequest(f, http.MethodGet, "", nil, plaintext), http.StatusForbidden); code != handlers.ErrCodeAgentForbiddenTokenAdmin {
		t.Fatalf("active agent code = %q", code)
	}

	rec := tokenItemRequest(f, http.MethodDelete, id, "", f.cookies, "")
	revoked := f.data(rec, http.StatusOK)
	if strings.Contains(rec.Body.String(), "token_hash") || strings.Contains(rec.Body.String(), plaintext) {
		t.Fatalf("delete response leaks credential material: %s", rec.Body.String())
	}
	firstRevokedAt, _ := revoked["revoked_at"].(float64)
	if firstRevokedAt <= 0 || storedToken(f, f.userID, id).RevokedAt != int64(firstRevokedAt) {
		t.Fatalf("revoked_at = %v, stored %+v", revoked["revoked_at"], storedToken(f, f.userID, id))
	}
	if code := f.errorCode(tokenRequest(f, http.MethodGet, "", nil, plaintext), http.StatusUnauthorized); code != "UNAUTHORIZED" {
		t.Fatalf("revoked agent code = %q, want UNAUTHORIZED", code)
	}

	again := f.data(tokenItemRequest(f, http.MethodDelete, id, "", f.cookies, ""), http.StatusOK)
	if again["revoked_at"] != firstRevokedAt || storedToken(f, f.userID, id).RevokedAt != int64(firstRevokedAt) {
		t.Fatalf("repeat delete changed revoked_at: %v vs %v", again["revoked_at"], firstRevokedAt)
	}
	if got := auditEntries(f, "agent_token.revoked"); len(got) != 1 || got[0].TargetID != id {
		t.Fatalf("revoke audit entries = %+v, want exactly one", got)
	}
	rec = tokenItemRequest(f, http.MethodDelete, "no-such-token", "", f.cookies, "")
	if code := f.errorCode(rec, http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("unknown id code = %q", code)
	}
}

func TestAgentTokenAgentCannotPatchOrRevoke(t *testing.T) {
	f := newMailFixture(t)
	agent, err := f.repo.CreateAgentToken(context.Background(), f.userID, repository.NewAgentToken{
		Name: "rogue", PermissionLevel: repository.AgentPermissionRead, RequireSendApproval: true})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	id := agent.Token.ID
	for _, rec := range []*httptest.ResponseRecorder{
		tokenItemRequest(f, http.MethodPatch, id, `{"permission_level":"send","require_send_approval":false}`, nil, agent.Plaintext),
		tokenItemRequest(f, http.MethodDelete, id, "", nil, agent.Plaintext),
	} {
		if code := f.errorCode(rec, http.StatusForbidden); code != handlers.ErrCodeAgentForbiddenTokenAdmin {
			t.Fatalf("agent code = %q, want %q", code, handlers.ErrCodeAgentForbiddenTokenAdmin)
		}
	}
	got := storedToken(f, f.userID, id)
	if got.PermissionLevel != repository.AgentPermissionRead || !got.RequireSendApproval || got.RevokedAt != 0 {
		t.Fatalf("agent changed its own token: %+v", got)
	}
}

func TestAgentTokenUpdateAndRevokeWriteRedactedAudit(t *testing.T) {
	f := newMailFixture(t)
	created := createTokenViaAPI(f, `{"name":"audit","permission_level":"read"}`)
	id := created["id"].(string)
	plaintext := created["token"].(string)
	f.data(tokenItemRequest(f, http.MethodPatch, id, `{"permission_level":"organize","daily_send_limit":9}`, f.cookies, ""), http.StatusOK)
	f.data(tokenItemRequest(f, http.MethodDelete, id, "", f.cookies, ""), http.StatusOK)

	for _, action := range []string{"agent_token.updated", "agent_token.revoked"} {
		entries := auditEntries(f, action)
		if len(entries) != 1 {
			t.Fatalf("%s entries = %d, want 1", action, len(entries))
		}
		entry := entries[0]
		if entry.ActorType != repository.ActorUser || entry.ActorID != f.userID ||
			entry.TargetType != "agent_token" || entry.TargetID != id {
			t.Fatalf("%s entry = %+v", action, entry)
		}
		if strings.Contains(entry.DetailJSON, plaintext) || strings.Contains(entry.DetailJSON, repository.HashAgentToken(plaintext)) {
			t.Fatalf("%s detail leaks the token: %s", action, entry.DetailJSON)
		}
		var detail map[string]any
		if err := json.Unmarshal([]byte(entry.DetailJSON), &detail); err != nil {
			t.Fatalf("decode detail: %v", err)
		}
		if detail["token_prefix"] != created["token_prefix"] || detail["permission_level"] != "organize" ||
			detail["daily_send_limit"] != float64(9) {
			t.Fatalf("%s detail = %+v", action, detail)
		}
	}
}

func TestAgentTokenPatchAndRevokeAreUserScoped(t *testing.T) {
	f := newMailFixture(t)
	created := createTokenViaAPI(f, `{"name":"alice-token","permission_level":"read"}`)
	id := created["id"].(string)

	bob, err := f.repo.GetUserByID(context.Background(), f.otherID)
	if err != nil {
		t.Fatalf("GetUserByID: %v", err)
	}
	f.cookies = map[string]string{}
	f.login(bob)
	for _, rec := range []*httptest.ResponseRecorder{
		tokenItemRequest(f, http.MethodPatch, id, `{"permission_level":"send"}`, f.cookies, ""),
		tokenItemRequest(f, http.MethodDelete, id, "", f.cookies, ""),
	} {
		if code := f.errorCode(rec, http.StatusNotFound); code != "NOT_FOUND" {
			t.Fatalf("bob code = %q, want NOT_FOUND", code)
		}
	}
	got := storedToken(f, f.userID, id)
	if got.PermissionLevel != "read" || got.RevokedAt != 0 {
		t.Fatalf("bob changed alice's token: %+v", got)
	}
	if code := f.errorCode(tokenRequest(f, http.MethodGet, "", nil, created["token"].(string)), http.StatusForbidden); code != handlers.ErrCodeAgentForbiddenTokenAdmin {
		t.Fatalf("alice token no longer authenticates: %q", code)
	}
}
