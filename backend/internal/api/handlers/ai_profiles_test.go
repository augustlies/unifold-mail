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

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const (
	profileKeyA = "jev-profile-secret-KEYA1234"
	profileKeyB = "sk-profile-secret-KEYB5678"
)

func profileList(f *mailFixture, group string) map[string]any {
	f.t.Helper()
	return f.data(aiCall(f, http.MethodGet, "/api/v1/ai/profiles?group="+group, "", "", false), http.StatusOK)
}

func profileItems(data map[string]any) []map[string]any {
	raw, _ := data["profiles"].([]any)
	out := make([]map[string]any, 0, len(raw))
	for _, item := range raw {
		m, _ := item.(map[string]any)
		out = append(out, m)
	}
	return out
}

// createJevAndOpenAI stores a Jev profile (active) and an OpenAI-compatible
// one (not active) in the classify group, both pointing at srv.
func createJevAndOpenAI(f *mailFixture, srv *fakeAIServer) (string, string) {
	f.t.Helper()
	first := f.data(aiCall(f, http.MethodPost, "/api/v1/ai/profiles", `{"group":"classify","provider":"jev",
		"preset":"jev","base_url":"`+srv.URL+`","api_key":"`+profileKeyA+`","activate":true}`, "", false), http.StatusCreated)
	second := f.data(aiCall(f, http.MethodPost, "/api/v1/ai/profiles", `{"group":"classify","name":"我的 DeepSeek",
		"provider":"openai","base_url":"`+srv.URL+`/v1","model":"deepseek-chat","api_key":"`+profileKeyB+`"}`, "", false), http.StatusCreated)
	return first["id"].(string), second["id"].(string)
}

func TestAIProfilesSecondCreateKeepsFirst(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	firstID, secondID := createJevAndOpenAI(f, srv)

	rec := aiCall(f, http.MethodGet, "/api/v1/ai/profiles?group=classify", "", "", false)
	if strings.Contains(rec.Body.String(), profileKeyA) || strings.Contains(rec.Body.String(), profileKeyB) ||
		strings.Contains(rec.Body.String(), "encrypted") {
		t.Fatalf("list leaks key material: %s", rec.Body.String())
	}
	data := f.data(rec, http.StatusOK)
	items := profileItems(data)
	if len(items) != 2 || items[0]["id"] != firstID || items[1]["id"] != secondID {
		t.Fatalf("profiles = %v", items)
	}
	if data["active_id"] != firstID || data["group"] != "classify" {
		t.Fatalf("active_id = %v, group = %v", data["active_id"], data["group"])
	}
	if items[0]["key_hint"] != "…1234" || items[1]["key_hint"] != "…5678" {
		t.Fatalf("key hints = %v / %v", items[0]["key_hint"], items[1]["key_hint"])
	}
	if items[0]["name"] != "jev" || items[1]["name"] != "我的 DeepSeek" || items[0]["last_test"] != nil {
		t.Fatalf("names/last_test = %v", items)
	}
	if got := profileItems(profileList(f, "translate")); len(got) != 0 {
		t.Fatalf("translate group = %v", got)
	}
}

func TestAIProfilesActivateChangesSettings(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	_, secondID := createJevAndOpenAI(f, srv)
	if g := aiGroup(f.data(aiCall(f, http.MethodGet, "/api/v1/ai/settings", "", "", false), http.StatusOK), "classify"); g["provider"] != "jev" {
		t.Fatalf("classify before = %v", g)
	}
	data := f.data(aiCall(f, http.MethodPost, "/api/v1/ai/profiles/"+secondID+"/activate", "", "", false), http.StatusOK)
	if data["active_id"] != secondID || len(profileItems(data)) != 2 {
		t.Fatalf("activate response = %v", data)
	}
	g := aiGroup(f.data(aiCall(f, http.MethodGet, "/api/v1/ai/settings", "", "", false), http.StatusOK), "classify")
	if g["provider"] != "openai" || g["model"] != "deepseek-chat" || g["key_hint"] != "…5678" || g["configured"] != true {
		t.Fatalf("classify after activate = %v", g)
	}
	if rec := aiCall(f, http.MethodPost, "/api/v1/ai/profiles/missing/activate", "", "", false); rec.Code != http.StatusNotFound {
		t.Fatalf("activate missing = %d", rec.Code)
	}
}

func TestAIProfilesEditAndDelete(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	firstID, secondID := createJevAndOpenAI(f, srv)

	edited := f.data(aiCall(f, http.MethodPatch, "/api/v1/ai/profiles/"+secondID,
		`{"name":"改名","model":"deepseek-reasoner"}`, "", false), http.StatusOK)
	if edited["name"] != "改名" || edited["model"] != "deepseek-reasoner" || edited["key_hint"] != "…5678" {
		t.Fatalf("edited = %v", edited)
	}
	rec := aiCall(f, http.MethodPatch, "/api/v1/ai/profiles/"+secondID, `{"provider":"anthropic","model":"claude"}`, "", false)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "INVALID_AI_SETTINGS") {
		t.Fatalf("provider change without key = %d %s", rec.Code, rec.Body.String())
	}
	// Editing the active profile is synced into ai_settings.
	f.data(aiCall(f, http.MethodPatch, "/api/v1/ai/profiles/"+firstID, `{"api_key":"jev-new-secret-NEW9999"}`, "", false), http.StatusOK)
	g := aiGroup(f.data(aiCall(f, http.MethodGet, "/api/v1/ai/settings", "", "", false), http.StatusOK), "classify")
	if g["key_hint"] != "…9999" {
		t.Fatalf("active edit not synced: %v", g)
	}
	if rec := aiCall(f, http.MethodDelete, "/api/v1/ai/profiles/"+firstID, "", "", false); rec.Code != http.StatusNoContent {
		t.Fatalf("delete = %d %s", rec.Code, rec.Body.String())
	}
	g = aiGroup(f.data(aiCall(f, http.MethodGet, "/api/v1/ai/settings", "", "", false), http.StatusOK), "classify")
	if g["configured"] != false {
		t.Fatalf("deleting the active profile kept the group: %v", g)
	}
	data := profileList(f, "classify")
	if items := profileItems(data); len(items) != 1 || items[0]["id"] != secondID || data["active_id"] != "" {
		t.Fatalf("after delete = %v", data)
	}
	if rec := aiCall(f, http.MethodDelete, "/api/v1/ai/profiles/"+firstID, "", "", false); rec.Code != http.StatusNotFound {
		t.Fatalf("second delete = %d", rec.Code)
	}
}

func TestAIProfilesTestWritesLastTest(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	firstID, _ := createJevAndOpenAI(f, srv)
	res := f.data(aiCall(f, http.MethodPost, "/api/v1/ai/profiles/"+firstID+"/test", "", "", false), http.StatusOK)
	if res["ok"] != true || !strings.Contains(res["message"].(string), "连接成功") {
		t.Fatalf("test result = %v", res)
	}
	if auth := srv.authHeaders(); len(auth) == 0 || auth[len(auth)-1] != "Bearer "+profileKeyA {
		t.Fatalf("test did not use the stored key: %v", auth)
	}
	last := profileItems(profileList(f, "classify"))[0]["last_test"].(map[string]any)
	if last["ok"] != true || last["at"].(float64) <= 0 {
		t.Fatalf("last_test = %v", last)
	}
	srv.fail(http.StatusUnauthorized)
	rec := aiCall(f, http.MethodPost, "/api/v1/ai/profiles/"+firstID+"/test", "", "", false)
	if strings.Contains(rec.Body.String(), aiUpstreamLeak) {
		t.Fatalf("upstream text leaked: %s", rec.Body.String())
	}
	res = f.data(rec, http.StatusOK)
	if res["ok"] != false || res["message"] != "AI 服务拒绝了这个 key" {
		t.Fatalf("failed test = %v", res)
	}
	last = profileItems(profileList(f, "classify"))[0]["last_test"].(map[string]any)
	if last["ok"] != false || last["message"] != "AI 服务拒绝了这个 key" {
		t.Fatalf("last_test after failure = %v", last)
	}
	used := f.data(aiCall(f, http.MethodGet, "/api/v1/ai/settings", "", "", false), http.StatusOK)["used_today"]
	if used != float64(0) {
		t.Fatalf("test counted in daily usage: %v", used)
	}
}

// modelListServer serves GET /models and records the Authorization headers.
func modelListServer(t *testing.T, status int) (*httptest.Server, func() []string) {
	t.Helper()
	var mu sync.Mutex
	var auth []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		auth = append(auth, r.Header.Get("Authorization"))
		mu.Unlock()
		if status != http.StatusOK || r.Method != http.MethodGet || !strings.HasSuffix(r.URL.Path, "/models") {
			w.WriteHeader(status)
			_, _ = io.WriteString(w, aiUpstreamLeak)
			return
		}
		_, _ = io.WriteString(w, `{"data":[{"id":"model-b"},{"id":"model-a"}]}`)
	}))
	t.Cleanup(srv.Close)
	return srv, func() []string { mu.Lock(); defer mu.Unlock(); return append([]string(nil), auth...) }
}

func TestAIProfilesModels(t *testing.T) {
	f := newMailFixture(t)
	srv, seen := modelListServer(t, http.StatusOK)
	data := f.data(aiCall(f, http.MethodPost, "/api/v1/ai/models",
		`{"provider":"openai","base_url":"`+srv.URL+`/v1","api_key":"sk-direct-1"}`, "", false), http.StatusOK)
	models, _ := data["models"].([]any)
	if len(models) != 2 || models[0] != "model-a" || models[1] != "model-b" {
		t.Fatalf("models = %v", data)
	}
	created := f.data(aiCall(f, http.MethodPost, "/api/v1/ai/profiles", `{"group":"translate","provider":"openai",
		"base_url":"`+srv.URL+`/v1","model":"model-a","api_key":"`+profileKeyB+`"}`, "", false), http.StatusCreated)
	f.data(aiCall(f, http.MethodPost, "/api/v1/ai/models", `{"profile_id":"`+created["id"].(string)+`"}`, "", false), http.StatusOK)
	if auth := seen(); len(auth) != 2 || auth[0] != "Bearer sk-direct-1" || auth[1] != "Bearer "+profileKeyB {
		t.Fatalf("auth headers = %v", auth)
	}
	data = f.data(aiCall(f, http.MethodPost, "/api/v1/ai/models", `{"provider":"bivia"}`, "", false), http.StatusOK)
	if models, _ := data["models"].([]any); len(models) != 0 {
		t.Fatalf("bivia models = %v", data)
	}
	if rec := aiCall(f, http.MethodPost, "/api/v1/ai/models", `{"provider":"nope"}`, "", false); rec.Code != http.StatusBadRequest {
		t.Fatalf("unknown provider = %d", rec.Code)
	}
	bad, _ := modelListServer(t, http.StatusUnauthorized)
	rec := aiCall(f, http.MethodPost, "/api/v1/ai/models", `{"provider":"openai","base_url":"`+bad.URL+`"}`, "", false)
	if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "AI_UPSTREAM_ERROR") ||
		strings.Contains(rec.Body.String(), aiUpstreamLeak) {
		t.Fatalf("upstream failure = %d %s", rec.Code, rec.Body.String())
	}
}

func TestAIProfilesAuthAndCSRF(t *testing.T) {
	f := newMailFixture(t)
	if rec := aiCall(f, http.MethodGet, "/api/v1/ai/profiles?group=classify", "", "gy_pat_fake", false); rec.Code != http.StatusUnauthorized {
		t.Fatalf("agent token = %d", rec.Code)
	}
	if rec := aiCall(f, http.MethodPost, "/api/v1/ai/models", `{"provider":"jev"}`, "gy_pat_fake", false); rec.Code != http.StatusUnauthorized {
		t.Fatalf("agent token on models = %d", rec.Code)
	}
	cases := []struct{ method, path, body string }{
		{http.MethodPost, "/api/v1/ai/profiles", `{"group":"classify","provider":"jev","api_key":"k-12345678"}`},
		{http.MethodPatch, "/api/v1/ai/profiles/x", `{}`},
		{http.MethodDelete, "/api/v1/ai/profiles/x", ""},
		{http.MethodPost, "/api/v1/ai/profiles/x/activate", ""},
		{http.MethodPost, "/api/v1/ai/profiles/x/test", ""},
		{http.MethodPost, "/api/v1/ai/models", `{"provider":"jev"}`},
	}
	for _, tc := range cases {
		if rec := aiCall(f, tc.method, tc.path, tc.body, "", true); rec.Code != http.StatusForbidden {
			t.Fatalf("%s %s without CSRF = %d", tc.method, tc.path, rec.Code)
		}
	}
	if rec := aiCall(f, http.MethodGet, "/api/v1/ai/profiles?group=other", "", "", false); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad group = %d", rec.Code)
	}
}

func TestAIProfilesAuditHasNoKey(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	firstID, secondID := createJevAndOpenAI(f, srv)
	f.data(aiCall(f, http.MethodPatch, "/api/v1/ai/profiles/"+secondID, `{"api_key":"sk-rotated-secret-ROT0000"}`, "", false), http.StatusOK)
	f.data(aiCall(f, http.MethodPost, "/api/v1/ai/profiles/"+secondID+"/activate", "", "", false), http.StatusOK)
	aiCall(f, http.MethodDelete, "/api/v1/ai/profiles/"+firstID, "", "", false)
	logs, err := f.repo.ListAuditLogs(context.Background(), f.userID, 50, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	seen := map[string]bool{}
	for _, l := range logs {
		for _, secret := range []string{profileKeyA, profileKeyB, "sk-rotated-secret-ROT0000", "KEYA", "ROT0"} {
			if strings.Contains(l.DetailJSON, secret) {
				t.Fatalf("audit %s leaks key: %s", l.Action, l.DetailJSON)
			}
		}
		seen[l.Action] = true
		if strings.HasPrefix(l.Action, "ai.profile_") {
			assertProfileAuditKeys(t, l.Action, l.DetailJSON)
		}
		if l.Action == "ai.profile_updated" && !strings.Contains(l.DetailJSON, `"key_changed":true`) {
			t.Fatalf("updated audit lacks key_changed: %s", l.DetailJSON)
		}
	}
	for _, action := range []string{"ai.profile_created", "ai.profile_updated", "ai.profile_activated", "ai.profile_deleted"} {
		if !seen[action] {
			t.Fatalf("missing audit %s", action)
		}
	}
}

// assertProfileAuditKeys requires detail to hold exactly the fields the task card allows.
func assertProfileAuditKeys(t *testing.T, action, raw string) {
	t.Helper()
	var detail map[string]any
	if err := json.Unmarshal([]byte(raw), &detail); err != nil {
		t.Fatalf("audit %s detail not JSON: %v", action, err)
	}
	allowed := []string{"group", "provider", "preset", "base_url_host", "model", "key_changed"}
	if len(detail) != len(allowed) {
		t.Fatalf("audit %s detail keys = %v, want exactly %v", action, detail, allowed)
	}
	for _, k := range allowed {
		if _, ok := detail[k]; !ok {
			t.Fatalf("audit %s detail lacks %s: %s", action, k, raw)
		}
	}
}

func TestAIProfilesLegacyPutEditsActive(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	configureBoth(f, srv)
	data := profileList(f, "translate")
	items := profileItems(data)
	if len(items) != 1 || data["active_id"] != items[0]["id"] || items[0]["key_hint"] != "…2222" {
		t.Fatalf("PUT did not create an active profile: %v", data)
	}
	f.data(aiPut(f, `{"translate":{"provider":"openai","model":"deepseek-v3"}}`), http.StatusOK)
	data = profileList(f, "translate")
	if items := profileItems(data); len(items) != 1 || items[0]["model"] != "deepseek-v3" || data["active_id"] != items[0]["id"] {
		t.Fatalf("PUT did not edit the active profile: %v", data)
	}
}

func TestAIProfilesBackfillsKeyLast4(t *testing.T) {
	f := newMailFixture(t)
	ctx := context.Background()
	enc, dek, ver, err := crypto.SealCredential(bytes32(), 1, []byte("migrated-secret-MIG4321"))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	p, err := f.repo.CreateAIProfile(ctx, f.userID, &repository.AIProfile{Group: "classify", Name: "bivia",
		Provider: "bivia", EncryptedKey: enc, EncryptedDEK: dek, KeyVersion: ver})
	if err != nil {
		t.Fatalf("CreateAIProfile: %v", err)
	}
	if hint := profileItems(profileList(f, "classify"))[0]["key_hint"]; hint != "…4321" {
		t.Fatalf("key_hint = %v", hint)
	}
	stored, err := f.repo.GetAIProfile(ctx, f.userID, p.ID)
	if err != nil || stored.KeyLast4 != "4321" {
		t.Fatalf("key_last4 not back-filled: %+v, %v", stored, err)
	}
}
