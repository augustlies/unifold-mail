package handlers_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func copyProfile(f *mailFixture, id, body string) (int, string) {
	f.t.Helper()
	rec := aiCall(f, http.MethodPost, "/api/v1/ai/profiles/"+id+"/copy", body, "", false)
	return rec.Code, rec.Body.String()
}

func openProfileKey(t *testing.T, p *repository.AIProfile) string {
	t.Helper()
	plain, err := crypto.OpenCredential(bytes32(), p.EncryptedKey, p.EncryptedDEK)
	if err != nil {
		t.Fatalf("OpenCredential(%s): %v", p.ID, err)
	}
	return string(plain)
}

func TestAIProfileCopyReseals(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	ctx := context.Background()
	_, openaiID := createJevAndOpenAI(f, srv)
	before, err := f.repo.GetAIProfile(ctx, f.userID, openaiID)
	if err != nil {
		t.Fatalf("GetAIProfile: %v", err)
	}

	code, body := copyProfile(f, openaiID, `{"group":"translate"}`)
	if code != http.StatusOK {
		t.Fatalf("copy = %d %s", code, body)
	}
	data := f.data(aiCall(f, http.MethodGet, "/api/v1/ai/profiles?group=translate", "", "", false), http.StatusOK)
	items := profileItems(data)
	if len(items) != 1 || items[0]["id"] == openaiID || items[0]["key_hint"] != "…5678" ||
		items[0]["name"] != "我的 DeepSeek" || items[0]["model"] != "deepseek-chat" || items[0]["provider"] != "openai" {
		t.Fatalf("translate list = %v", items)
	}
	if data["active_id"] != "" {
		t.Fatalf("copy without activate became active: %v", data["active_id"])
	}
	copied, err := f.repo.GetAIProfile(ctx, f.userID, items[0]["id"].(string))
	if err != nil {
		t.Fatalf("GetAIProfile copy: %v", err)
	}
	if copied.EncryptedKey == before.EncryptedKey || copied.EncryptedDEK == before.EncryptedDEK {
		t.Fatal("copy reuses the source ciphertext or DEK")
	}
	if openProfileKey(t, copied) != profileKeyB || copied.KeyLast4 != "5678" || copied.Group != "translate" {
		t.Fatalf("copy key/last4/group = %q %q", copied.KeyLast4, copied.Group)
	}
	after, err := f.repo.GetAIProfile(ctx, f.userID, openaiID)
	if err != nil {
		t.Fatalf("GetAIProfile source: %v", err)
	}
	if after.EncryptedKey != before.EncryptedKey || after.EncryptedDEK != before.EncryptedDEK ||
		after.Group != "classify" || after.UpdatedAt != before.UpdatedAt || openProfileKey(t, after) != profileKeyB {
		t.Fatalf("source changed: %+v", after)
	}
}

func TestAIProfileCopyRejects(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	ctx := context.Background()
	jevID, openaiID := createJevAndOpenAI(f, srv)
	bivia, err := f.repo.CreateAIProfile(ctx, f.userID, &repository.AIProfile{Group: "classify", Name: "bivia", Provider: "bivia"})
	if err != nil {
		t.Fatalf("CreateAIProfile bivia: %v", err)
	}
	for _, id := range []string{jevID, bivia.ID} {
		code, body := copyProfile(f, id, `{"group":"translate"}`)
		if code != http.StatusBadRequest || !strings.Contains(body, "INVALID_AI_SETTINGS") || !strings.Contains(body, "只会分类") {
			t.Fatalf("decision copy %s = %d %s", id, code, body)
		}
	}
	if code, body := copyProfile(f, openaiID, `{"group":"classify"}`); code != http.StatusBadRequest {
		t.Fatalf("same group = %d %s", code, body)
	}
	if code, body := copyProfile(f, openaiID, `{"group":"other"}`); code != http.StatusBadRequest {
		t.Fatalf("bad group = %d %s", code, body)
	}
	theirs, err := f.repo.CreateAIProfile(ctx, f.otherID, &repository.AIProfile{Group: "classify", Name: "theirs",
		Provider: "openai", Model: "m"})
	if err != nil {
		t.Fatalf("CreateAIProfile other: %v", err)
	}
	if code, body := copyProfile(f, theirs.ID, `{"group":"translate"}`); code != http.StatusNotFound {
		t.Fatalf("other user's profile = %d %s", code, body)
	}
	if code, _ := copyProfile(f, "missing", `{"group":"translate"}`); code != http.StatusNotFound {
		t.Fatalf("missing profile = %d", code)
	}
	if got := profileItems(profileList(f, "translate")); len(got) != 0 {
		t.Fatalf("rejected copies created rows: %v", got)
	}
	for i := 0; i < repository.MaxAIProfilesPerGroup; i++ {
		if _, err := f.repo.CreateAIProfile(ctx, f.userID, &repository.AIProfile{Group: "translate",
			Name: fmt.Sprintf("t%d", i), Provider: "openai", Model: "m"}); err != nil {
			t.Fatalf("CreateAIProfile %d: %v", i, err)
		}
	}
	if code, body := copyProfile(f, openaiID, `{"group":"translate"}`); code != http.StatusBadRequest ||
		!strings.Contains(body, "INVALID_AI_SETTINGS") {
		t.Fatalf("full group = %d %s", code, body)
	}
}

func TestAIProfileCopyActivate(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	_, openaiID := createJevAndOpenAI(f, srv)
	code, body := copyProfile(f, openaiID, `{"group":"translate","activate":true}`)
	if code != http.StatusOK {
		t.Fatalf("copy = %d %s", code, body)
	}
	var env struct {
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal([]byte(body), &env); err != nil {
		t.Fatalf("decode: %v", err)
	}
	items := profileItems(env.Data)
	if env.Data["group"] != "translate" || len(items) != 1 || env.Data["active_id"] != items[0]["id"] {
		t.Fatalf("copy response = %v", env.Data)
	}
	g := aiGroup(f.data(aiCall(f, http.MethodGet, "/api/v1/ai/settings", "", "", false), http.StatusOK), "translate")
	if g["configured"] != true || g["provider"] != "openai" || g["model"] != "deepseek-chat" || g["key_hint"] != "…5678" {
		t.Fatalf("translate settings = %v", g)
	}
	s, err := f.repo.GetAISettings(context.Background(), f.userID)
	if err != nil {
		t.Fatalf("GetAISettings: %v", err)
	}
	copied, err := f.repo.GetAIProfile(context.Background(), f.userID, items[0]["id"].(string))
	if err != nil || s.Translate.EncryptedKey != copied.EncryptedKey {
		t.Fatalf("ai_settings translate does not point at the copy: %v", err)
	}
}

func TestAIProfileCopyHidesKey(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	_, openaiID := createJevAndOpenAI(f, srv)
	_, body := copyProfile(f, openaiID, `{"group":"translate","activate":true}`)
	secrets := []string{profileKeyB, "sk-profile", "secret", "KEYB", "encrypted"}
	for _, s := range secrets {
		if strings.Contains(body, s) {
			t.Fatalf("copy response leaks %q: %s", s, body)
		}
	}
	logs, err := f.repo.ListAuditLogsByAction(context.Background(), f.userID, "ai.profile_copied", 10, 0)
	if err != nil || len(logs) != 1 {
		t.Fatalf("copied audit = %v, %v", logs, err)
	}
	raw := logs[0].DetailJSON
	for _, s := range append(secrets, "5678", "key") {
		if strings.Contains(raw, s) {
			t.Fatalf("copied audit leaks %q: %s", s, raw)
		}
	}
	var detail map[string]any
	if err := json.Unmarshal([]byte(raw), &detail); err != nil {
		t.Fatalf("audit detail: %v", err)
	}
	want := map[string]any{"from_group": "classify", "to_group": "translate", "provider": "openai",
		"preset": "", "base_url_host": strings.TrimPrefix(srv.URL, "http://"), "model": "deepseek-chat"}
	if len(detail) != len(want) {
		t.Fatalf("audit detail = %v", detail)
	}
	for k, v := range want {
		if detail[k] != v {
			t.Fatalf("audit %s = %v, want %v", k, detail[k], v)
		}
	}
}

func TestAIProfileCopyAuthAndCSRF(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	_, openaiID := createJevAndOpenAI(f, srv)
	path := "/api/v1/ai/profiles/" + openaiID + "/copy"
	if rec := aiCall(f, http.MethodPost, path, `{"group":"translate"}`, "", true); rec.Code != http.StatusForbidden {
		t.Fatalf("without CSRF = %d", rec.Code)
	}
	if rec := aiCall(f, http.MethodPost, path, `{"group":"translate"}`, "gy_pat_fake", false); rec.Code != http.StatusUnauthorized {
		t.Fatalf("agent token = %d", rec.Code)
	}
	if got := profileItems(profileList(f, "translate")); len(got) != 0 {
		t.Fatalf("rejected calls created rows: %v", got)
	}
}
