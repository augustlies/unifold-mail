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

// tokenRequest sends one JSON request through the production router, either
// with the given session cookies or, when bearer is set, as an Agent.
func tokenRequest(f *mailFixture, method, body string, cookies map[string]string, bearer string) *httptest.ResponseRecorder {
	f.t.Helper()
	req := httptest.NewRequest(method, "/api/v1/agent-tokens", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	} else {
		for name, value := range cookies {
			req.AddCookie(&http.Cookie{Name: name, Value: value})
		}
		if method != http.MethodGet {
			req.Header.Set("X-CSRF-Token", cookies[middleware.CSRFCookieName])
		}
	}
	rec := httptest.NewRecorder()
	f.handler.ServeHTTP(rec, req)
	return rec
}

func listTokens(f *mailFixture, cookies map[string]string) ([]map[string]any, string) {
	f.t.Helper()
	rec := tokenRequest(f, http.MethodGet, "", cookies, "")
	data := f.data(rec, http.StatusOK)
	raw, _ := json.Marshal(data["tokens"])
	var items []map[string]any
	if err := json.Unmarshal(raw, &items); err != nil {
		f.t.Fatalf("decode tokens: %v", err)
	}
	return items, rec.Body.String()
}

func TestAgentTokenCreateAndListLifecycle(t *testing.T) {
	f := newMailFixture(t)
	body := `{"name":"Claude Desktop","permission_level":"send",
		"allowed_account_ids":["` + f.account.ID + `"],"daily_send_limit":7}`
	rec := tokenRequest(f, http.MethodPost, body, f.cookies, "")
	created := f.data(rec, http.StatusCreated)
	plaintext, _ := created["token"].(string)
	if !strings.HasPrefix(plaintext, repository.AgentTokenPrefix) || len(plaintext) != 39 {
		t.Fatalf("token = %q, want a full gy_pat_ plaintext", plaintext)
	}
	if strings.Contains(rec.Body.String(), "token_hash") {
		t.Fatalf("create response leaks token_hash: %s", rec.Body.String())
	}
	if created["token_prefix"] != plaintext[:repository.AgentTokenPrefixLength] ||
		created["permission_level"] != "send" || created["daily_send_limit"] != float64(7) ||
		created["require_send_approval"] != true {
		t.Fatalf("created token = %+v", created)
	}

	items, raw := listTokens(f, f.cookies)
	if len(items) != 1 || items[0]["id"] != created["id"] || items[0]["name"] != "Claude Desktop" {
		t.Fatalf("list = %+v", items)
	}
	if strings.Contains(raw, plaintext) || strings.Contains(raw, "token_hash") ||
		strings.Contains(raw, repository.HashAgentToken(plaintext)) {
		t.Fatalf("list leaks credential material: %s", raw)
	}
	if _, ok := items[0]["token"]; ok {
		t.Fatalf("list item carries a token field: %+v", items[0])
	}
	allowed, _ := items[0]["allowed_account_ids"].([]any)
	if len(allowed) != 1 || allowed[0] != f.account.ID {
		t.Fatalf("allowed_account_ids = %v", allowed)
	}
	for _, key := range []string{"expires_at", "last_used_at", "revoked_at"} {
		if _, ok := items[0][key]; !ok {
			t.Fatalf("list item misses %s: %+v", key, items[0])
		}
	}
	// The plaintext really authenticates as an Agent.
	if code := f.errorCode(tokenRequest(f, http.MethodGet, "", nil, plaintext), http.StatusForbidden); code != handlers.ErrCodeAgentForbiddenTokenAdmin {
		t.Fatalf("agent code = %q", code)
	}
}

func TestAgentTokenRequireSendApprovalDefaults(t *testing.T) {
	f := newMailFixture(t)
	for _, tc := range []struct {
		body string
		want bool
	}{
		{`{"name":"default","permission_level":"read"}`, true},
		{`{"name":"explicit-off","permission_level":"send","require_send_approval":false}`, false},
	} {
		created := f.data(tokenRequest(f, http.MethodPost, tc.body, f.cookies, ""), http.StatusCreated)
		tokens, err := f.repo.ListAgentTokens(context.Background(), f.userID)
		if err != nil {
			t.Fatalf("ListAgentTokens: %v", err)
		}
		var stored *repository.AgentToken
		for i := range tokens {
			if tokens[i].ID == created["id"] {
				stored = &tokens[i]
			}
		}
		if stored == nil || stored.RequireSendApproval != tc.want {
			t.Fatalf("%s: stored = %+v, want require_send_approval %v", tc.body, stored, tc.want)
		}
		if tc.want && (len(stored.AllowedAccountIDs) != 1 || stored.AllowedAccountIDs[0] != "*") {
			t.Fatalf("default allowed_account_ids = %v, want [*]", stored.AllowedAccountIDs)
		}
	}
}

func TestAgentTokenCreateRejectsInvalidInput(t *testing.T) {
	f := newMailFixture(t)
	bobAccounts, err := f.repo.ListAccounts(context.Background(), f.otherID)
	if err != nil || len(bobAccounts) != 1 {
		t.Fatalf("ListAccounts(bob) = %d, %v", len(bobAccounts), err)
	}
	past := time.Now().Add(-time.Hour).UnixMilli()
	for _, body := range []string{
		`not json`,
		`{"permission_level":"read"}`,
		`{"name":"   ","permission_level":"read"}`,
		`{"name":"x","permission_level":"admin"}`,
		`{"name":"x"}`,
		`{"name":"x","permission_level":"read","daily_send_limit":-1}`,
		`{"name":"x","permission_level":"read","expires_at":` + jsonInt(past) + `}`,
		`{"name":"x","permission_level":"read","allowed_account_ids":["` + bobAccounts[0].ID + `"]}`,
		`{"name":"x","permission_level":"read","allowed_account_ids":["no-such-account"]}`,
		`{"name":"x","permission_level":"read","allowed_account_ids":["*","` + f.account.ID + `"]}`,
		`{"name":"x","permission_level":"read","allowed_account_ids":[""]}`,
	} {
		rec := tokenRequest(f, http.MethodPost, body, f.cookies, "")
		if code := f.errorCode(rec, http.StatusBadRequest); code != "INVALID_REQUEST" {
			t.Fatalf("%s: code = %q", body, code)
		}
	}
	if tokens, _ := f.repo.ListAgentTokens(context.Background(), f.userID); len(tokens) != 0 {
		t.Fatalf("invalid requests stored %d tokens", len(tokens))
	}
	future := time.Now().Add(24 * time.Hour).UnixMilli()
	created := f.data(tokenRequest(f, http.MethodPost, `{"name":"x","permission_level":"organize",
		"allowed_account_ids":["*"],"daily_send_limit":0,"expires_at":`+jsonInt(future)+`}`, f.cookies, ""), http.StatusCreated)
	if created["expires_at"] != float64(future) {
		t.Fatalf("expires_at = %v, want %d", created["expires_at"], future)
	}
}

func TestAgentTokenAgentCallerIsForbidden(t *testing.T) {
	f := newMailFixture(t)
	token, err := f.repo.CreateAgentToken(context.Background(), f.userID, repository.NewAgentToken{
		Name: "rogue", PermissionLevel: repository.AgentPermissionSend})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	for _, rec := range []*httptest.ResponseRecorder{
		tokenRequest(f, http.MethodGet, "", nil, token.Plaintext),
		tokenRequest(f, http.MethodPost, `{"name":"self","permission_level":"send"}`, nil, token.Plaintext),
	} {
		if code := f.errorCode(rec, http.StatusForbidden); code != handlers.ErrCodeAgentForbiddenTokenAdmin {
			t.Fatalf("agent code = %q, want %q", code, handlers.ErrCodeAgentForbiddenTokenAdmin)
		}
	}
	if tokens, _ := f.repo.ListAgentTokens(context.Background(), f.userID); len(tokens) != 1 {
		t.Fatalf("agent created a token: %d tokens", len(tokens))
	}
	if code := f.errorCode(tokenRequest(f, http.MethodGet, "", map[string]string{}, ""), http.StatusUnauthorized); code != "UNAUTHORIZED" {
		t.Fatalf("anonymous code = %q", code)
	}
}

func TestAgentTokenCreateWritesRedactedAudit(t *testing.T) {
	f := newMailFixture(t)
	created := f.data(tokenRequest(f, http.MethodPost,
		`{"name":"审计","permission_level":"organize","daily_send_limit":3}`, f.cookies, ""), http.StatusCreated)
	plaintext := created["token"].(string)
	logs, err := f.repo.ListAuditLogs(context.Background(), f.userID, 50, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	var entry *repository.AuditEntry
	for i := range logs {
		if logs[i].Action == "agent_token.created" {
			entry = &logs[i]
		}
	}
	if entry == nil {
		t.Fatalf("no agent_token.created audit entry in %+v", logs)
	}
	if entry.ActorType != repository.ActorUser || entry.TargetType != "agent_token" || entry.TargetID != created["id"] {
		t.Fatalf("audit entry = %+v", entry)
	}
	if strings.Contains(entry.DetailJSON, plaintext) || strings.Contains(entry.DetailJSON, repository.HashAgentToken(plaintext)) {
		t.Fatalf("audit detail leaks the token: %s", entry.DetailJSON)
	}
	var detail map[string]any
	if err := json.Unmarshal([]byte(entry.DetailJSON), &detail); err != nil {
		t.Fatalf("decode detail: %v", err)
	}
	if detail["token_prefix"] != created["token_prefix"] || detail["permission_level"] != "organize" ||
		detail["daily_send_limit"] != float64(3) {
		t.Fatalf("audit detail = %+v", detail)
	}
}

func TestAgentTokenListIsUserScoped(t *testing.T) {
	f := newMailFixture(t)
	alice := map[string]string{}
	for k, v := range f.cookies {
		alice[k] = v
	}
	f.data(tokenRequest(f, http.MethodPost, `{"name":"alice-token","permission_level":"read"}`, alice, ""), http.StatusCreated)

	bob, err := f.repo.GetUserByID(context.Background(), f.otherID)
	if err != nil {
		t.Fatalf("GetUserByID: %v", err)
	}
	f.cookies = map[string]string{}
	f.login(bob)
	bobCookies := f.cookies
	if items, _ := listTokens(f, bobCookies); len(items) != 0 {
		t.Fatalf("bob sees %d foreign tokens", len(items))
	}
	f.data(tokenRequest(f, http.MethodPost, `{"name":"bob-token","permission_level":"send"}`, bobCookies, ""), http.StatusCreated)
	aliceItems, _ := listTokens(f, alice)
	bobItems, _ := listTokens(f, bobCookies)
	if len(aliceItems) != 1 || aliceItems[0]["name"] != "alice-token" ||
		len(bobItems) != 1 || bobItems[0]["name"] != "bob-token" {
		t.Fatalf("alice = %+v, bob = %+v", aliceItems, bobItems)
	}
}

func TestAgentTokenCreateValidatesExpiresAt(t *testing.T) {
	f := newMailFixture(t)
	now := time.Now().UnixMilli()
	for _, expires := range []int64{-1, now - 1, now - int64(time.Hour/time.Millisecond), 1_700_000_000} {
		body := `{"name":"x","permission_level":"read","expires_at":` + jsonInt(expires) + `}`
		rec := tokenRequest(f, http.MethodPost, body, f.cookies, "")
		if code := f.errorCode(rec, http.StatusBadRequest); code != "INVALID_REQUEST" {
			t.Fatalf("expires_at %d: code = %q", expires, code)
		}
		// The handler, not just the repository, must reject it with a field-specific message.
		if !strings.Contains(rec.Body.String(), "expires_at") {
			t.Fatalf("expires_at %d: body %s does not name the field", expires, rec.Body.String())
		}
	}
	if tokens, _ := f.repo.ListAgentTokens(context.Background(), f.userID); len(tokens) != 0 {
		t.Fatalf("past expires_at stored %d tokens", len(tokens))
	}
	never := f.data(tokenRequest(f, http.MethodPost,
		`{"name":"never","permission_level":"read","expires_at":0}`, f.cookies, ""), http.StatusCreated)
	if never["expires_at"] != float64(0) {
		t.Fatalf("expires_at = %v, want 0 (no expiry)", never["expires_at"])
	}
}

func jsonInt(v int64) string {
	raw, _ := json.Marshal(v)
	return string(raw)
}
