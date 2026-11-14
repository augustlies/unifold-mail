package handlers_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const (
	aiClassifyKey  = "jev-classify-secret-AAAA1111"
	aiTranslateKey = "sk-translate-secret-BBBB2222"
	aiUpstreamLeak = "upstream-said-something-private"
)

// fakeAIServer is one httptest server speaking both the OpenAI-compatible
// chat API and the Jev decision API; it records the Authorization headers.
type fakeAIServer struct {
	*httptest.Server
	mu     sync.Mutex
	auth   []string
	status int
}

func newFakeAIServer(t *testing.T) *fakeAIServer {
	t.Helper()
	s := &fakeAIServer{}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		s.mu.Lock()
		s.auth = append(s.auth, r.Header.Get("Authorization"))
		status := s.status
		s.mu.Unlock()
		if status != 0 {
			w.WriteHeader(status)
			_, _ = io.WriteString(w, aiUpstreamLeak)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/systemone"):
			_, _ = io.WriteString(w, `{"answers":{"cat":{"choice":"验证码","confidence":0.97}}}`)
		case strings.HasSuffix(r.URL.Path, "/chat/completions"):
			reply := "验证码"
			if strings.Contains(string(raw), "segments") && strings.Contains(string(raw), "翻译") {
				reply = `{"subject":"Translated subject","segments":["Translated body"]}`
			} else if strings.Contains(string(raw), "翻译") {
				reply = "Translated subject\n\nTranslated body"
			}
			out, _ := json.Marshal(map[string]any{"choices": []map[string]any{
				{"message": map[string]string{"role": "assistant", "content": reply}}}})
			_, _ = w.Write(out)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(s.Close)
	return s
}

func (s *fakeAIServer) authHeaders() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.auth...)
}

func (s *fakeAIServer) fail(status int) {
	s.mu.Lock()
	s.status = status
	s.mu.Unlock()
}

// aiCall sends one JSON request as the fixture's human session (cookies plus
// CSRF), as an Agent (bearer) or without CSRF (noCSRF).
func aiCall(f *mailFixture, method, path, body, bearer string, noCSRF bool) *httptest.ResponseRecorder {
	f.t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	} else {
		for name, value := range f.cookies {
			req.AddCookie(&http.Cookie{Name: name, Value: value})
		}
		if !noCSRF {
			req.Header.Set("X-CSRF-Token", f.cookies[middleware.CSRFCookieName])
		}
	}
	rec := httptest.NewRecorder()
	f.handler.ServeHTTP(rec, req)
	return rec
}

func aiPut(f *mailFixture, body string) *httptest.ResponseRecorder {
	return aiCall(f, http.MethodPut, "/api/v1/ai/settings", body, "", false)
}

// configureBoth stores a Jev classify group and an OpenAI-compatible
// translate group pointing at the fake server.
func configureBoth(f *mailFixture, srv *fakeAIServer) map[string]any {
	f.t.Helper()
	return f.data(aiPut(f, `{"classify":{"provider":"jev","preset":"jev","base_url":"`+srv.URL+`","api_key":"`+aiClassifyKey+`"},
		"translate":{"provider":"openai","preset":"deepseek","base_url":"`+srv.URL+`/v1","model":"deepseek-chat","api_key":"`+aiTranslateKey+`"}}`), http.StatusOK)
}

func aiGroup(data map[string]any, name string) map[string]any {
	group, _ := data[name].(map[string]any)
	return group
}

func TestAIProvidersListsRegistry(t *testing.T) {
	f := newMailFixture(t)
	data := f.data(aiCall(f, http.MethodGet, "/api/v1/ai/providers", "", "", false), http.StatusOK)
	kinds := map[string]string{}
	for _, item := range data["providers"].([]any) {
		p := item.(map[string]any)
		kinds[p["name"].(string)] = p["kind"].(string)
	}
	want := map[string]string{"openai": "chat", "anthropic": "chat", "gemini": "chat",
		"jev": "decision", "bivia": "decision"}
	for name, kind := range want {
		if kinds[name] != kind {
			t.Fatalf("provider %s kind = %q, want %q (all %v)", name, kinds[name], kind, kinds)
		}
	}
}

func TestAISettingsDefaultsWithoutRow(t *testing.T) {
	f := newMailFixture(t)
	data := f.data(aiCall(f, http.MethodGet, "/api/v1/ai/settings", "", "", false), http.StatusOK)
	if aiGroup(data, "classify")["provider"] != "jev" || aiGroup(data, "translate")["provider"] != "openai" {
		t.Fatalf("default providers = %v", data)
	}
	if aiGroup(data, "classify")["configured"] != false || aiGroup(data, "translate")["configured"] != false {
		t.Fatalf("default groups are configured: %v", data)
	}
	if data["classify_enabled"] != false || data["daily_limit"] != float64(0) || data["used_today"] != float64(0) {
		t.Fatalf("default quota = %v", data)
	}
}

func TestAISettingsPutHidesKeysAndAuditsWithoutThem(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	configureBoth(f, srv)
	rec := aiCall(f, http.MethodGet, "/api/v1/ai/settings", "", "", false)
	for _, key := range []string{aiClassifyKey, aiTranslateKey} {
		if strings.Contains(rec.Body.String(), key) {
			t.Fatalf("GET leaks a key: %s", rec.Body.String())
		}
	}
	data := f.data(rec, http.StatusOK)
	if got := aiGroup(data, "classify")["key_hint"]; got != "…1111" {
		t.Fatalf("classify key_hint = %v", got)
	}
	if got := aiGroup(data, "translate")["key_hint"]; got != "…2222" {
		t.Fatalf("translate key_hint = %v", got)
	}
	if aiGroup(data, "translate")["base_url"] != srv.URL+"/v1" || aiGroup(data, "translate")["model"] != "deepseek-chat" {
		t.Fatalf("translate group = %v", aiGroup(data, "translate"))
	}
	stored, err := f.repo.GetAISettings(context.Background(), f.userID)
	if err != nil || strings.Contains(stored.Classify.EncryptedKey, "1111") || stored.Classify.EncryptedKey == "" {
		t.Fatalf("stored classify key not sealed: %+v, %v", stored, err)
	}
	logs, err := f.repo.ListAuditLogs(context.Background(), f.userID, 50, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	found := false
	for _, entry := range logs {
		for _, key := range []string{aiClassifyKey, aiTranslateKey, "AAAA1111", "BBBB2222"} {
			if strings.Contains(entry.DetailJSON, key) {
				t.Fatalf("audit %s leaks a key: %s", entry.Action, entry.DetailJSON)
			}
		}
		if entry.Action == "ai.settings_updated" && strings.Contains(entry.DetailJSON, `"classify_key_changed":true`) {
			found = true
		}
	}
	if !found {
		t.Fatalf("no ai.settings_updated audit with classify_key_changed: %+v", logs)
	}
}

func TestAISettingsPartialUpdateKeepsOtherGroup(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	configureBoth(f, srv)
	data := f.data(aiPut(f, `{"translate":{"provider":"openai","model":"qwen-plus"},"daily_limit":99999}`), http.StatusOK)
	classify := aiGroup(data, "classify")
	if classify["provider"] != "jev" || classify["configured"] != true || classify["key_hint"] != "…1111" {
		t.Fatalf("classify group changed: %v", classify)
	}
	translate := aiGroup(data, "translate")
	if translate["model"] != "qwen-plus" || translate["key_hint"] != "…2222" || translate["base_url"] != srv.URL+"/v1" {
		t.Fatalf("translate group = %v", translate)
	}
	// daily_limit is accepted but ignored: AI usage is no longer capped.
	if data["daily_limit"] != float64(0) {
		t.Fatalf("daily_limit = %v, want 0", data["daily_limit"])
	}
}

func TestAISettingsRejectsInvalidInput(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	cases := map[string]string{
		"translate decision":  `{"translate":{"provider":"jev","api_key":"k-123456789"}}`,
		"unknown provider":    `{"classify":{"provider":"no-such-ai","api_key":"k-123456789"}}`,
		"chat model missing":  `{"translate":{"provider":"openai","api_key":"k-123456789"}}`,
		"bad base url":        `{"classify":{"provider":"jev","base_url":"ftp://x","api_key":"k-123456789"}}`,
		"enable unconfigured": `{"classify_enabled":true}`,
		"first config no key": `{"classify":{"provider":"jev"}}`,
	}
	for name, body := range cases {
		if code := f.errorCode(aiPut(f, body), http.StatusBadRequest); code != "INVALID_AI_SETTINGS" {
			t.Fatalf("%s: code = %q", name, code)
		}
	}
	// An OpenAI-compatible local model (Ollama) may be saved without a key.
	data := f.data(aiPut(f, `{"translate":{"provider":"openai","base_url":"`+srv.URL+`/v1","model":"qwen2.5"}}`), http.StatusOK)
	if aiGroup(data, "translate")["configured"] != true || aiGroup(data, "translate")["key_hint"] != "" {
		t.Fatalf("ollama group = %v", aiGroup(data, "translate"))
	}
	configureBoth(f, srv)
	// Switching provider without a new key is refused.
	if code := f.errorCode(aiPut(f, `{"classify":{"provider":"bivia"}}`), http.StatusBadRequest); code != "INVALID_AI_SETTINGS" {
		t.Fatalf("switch provider code = %q", code)
	}
	data = f.data(aiPut(f, `{"classify_enabled":true}`), http.StatusOK)
	if data["classify_enabled"] != true {
		t.Fatalf("classify_enabled = %v", data["classify_enabled"])
	}
}

func TestAISettingsDeleteOneGroup(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	configureBoth(f, srv)
	if rec := aiCall(f, http.MethodDelete, "/api/v1/ai/settings?group=translate", "", "", false); rec.Code != http.StatusNoContent {
		t.Fatalf("delete translate = %d %s", rec.Code, rec.Body.String())
	}
	data := f.data(aiCall(f, http.MethodGet, "/api/v1/ai/settings", "", "", false), http.StatusOK)
	if aiGroup(data, "classify")["configured"] != true || aiGroup(data, "translate")["configured"] != false {
		t.Fatalf("after delete translate: %v", data)
	}
	if aiGroup(data, "translate")["key_hint"] != "" {
		t.Fatalf("translate key survived: %v", aiGroup(data, "translate"))
	}
	if code := f.errorCode(aiCall(f, http.MethodDelete, "/api/v1/ai/settings?group=all", "", "", false), http.StatusBadRequest); code != "INVALID_AI_SETTINGS" {
		t.Fatalf("bad group code = %q", code)
	}
	if rec := aiCall(f, http.MethodDelete, "/api/v1/ai/settings", "", "", false); rec.Code != http.StatusNoContent {
		t.Fatalf("delete all = %d", rec.Code)
	}
	if _, err := f.repo.GetAISettings(context.Background(), f.userID); err == nil {
		t.Fatal("row survived deleting both groups")
	}
}

func TestAIRoutesHumanOnlyWithCSRF(t *testing.T) {
	f := newMailFixture(t)
	token, err := f.repo.CreateAgentToken(context.Background(), f.userID, repository.NewAgentToken{
		Name: "curious", PermissionLevel: repository.AgentPermissionSend})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	routes := []struct{ method, path, body string }{
		{http.MethodGet, "/api/v1/ai/providers", ""},
		{http.MethodGet, "/api/v1/ai/settings", ""},
		{http.MethodPut, "/api/v1/ai/settings", `{}`},
		{http.MethodDelete, "/api/v1/ai/settings", ""},
		{http.MethodPost, "/api/v1/ai/settings/test", `{"group":"classify"}`},
		{http.MethodPost, "/api/v1/messages/" + f.message.ID + "/translate", `{"target_locale":"en-US"}`},
	}
	for _, route := range routes {
		rec := aiCall(f, route.method, route.path, route.body, token.Plaintext, false)
		if code := f.errorCode(rec, http.StatusUnauthorized); code != "AGENT_TOKEN_NOT_ALLOWED" {
			t.Fatalf("%s %s agent code = %q", route.method, route.path, code)
		}
		if route.method == http.MethodGet {
			continue
		}
		if code := f.errorCode(aiCall(f, route.method, route.path, route.body, "", true), http.StatusForbidden); code != "CSRF_INVALID" {
			t.Fatalf("%s %s without CSRF code = %q", route.method, route.path, code)
		}
	}
}
