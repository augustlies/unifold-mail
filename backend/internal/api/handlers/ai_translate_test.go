package handlers_test

import (
	"context"
	"net/http"
	"strings"
	"testing"
)

func TestAISettingsTestCallsEachGroup(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	configureBoth(f, srv)
	data := f.data(aiCall(f, http.MethodPost, "/api/v1/ai/settings/test", `{"group":"classify"}`, "", false), http.StatusOK)
	if data["ok"] != true || data["category"] != "otp" || data["confidence"] != 0.97 {
		t.Fatalf("classify test = %v", data)
	}
	if _, ok := data["latency_ms"].(float64); !ok {
		t.Fatalf("latency_ms missing: %v", data)
	}
	data = f.data(aiCall(f, http.MethodPost, "/api/v1/ai/settings/test", `{"group":"translate"}`, "", false), http.StatusOK)
	if data["ok"] != true || data["sample"] != "Translated body" {
		t.Fatalf("translate test = %v", data)
	}
	auth := srv.authHeaders()
	if len(auth) != 2 || auth[0] != "Bearer "+aiClassifyKey || auth[1] != "Bearer "+aiTranslateKey {
		t.Fatalf("authorization headers = %v", auth)
	}
	// Tests are not counted in the daily usage.
	settings := f.data(aiCall(f, http.MethodGet, "/api/v1/ai/settings", "", "", false), http.StatusOK)
	if settings["used_today"] != float64(0) {
		t.Fatalf("used_today = %v", settings["used_today"])
	}
	// Unsaved fields can be tried before saving; a group name is required.
	data = f.data(aiCall(f, http.MethodPost, "/api/v1/ai/settings/test",
		`{"group":"translate","model":"other-model","api_key":"sk-trial-key-9999"}`, "", false), http.StatusOK)
	if data["ok"] != true {
		t.Fatalf("trial test = %v", data)
	}
	if last := srv.authHeaders()[2]; last != "Bearer sk-trial-key-9999" {
		t.Fatalf("trial key not used: %q", last)
	}
	if code := f.errorCode(aiCall(f, http.MethodPost, "/api/v1/ai/settings/test", `{"group":"x"}`, "", false), http.StatusBadRequest); code != "INVALID_AI_SETTINGS" {
		t.Fatalf("bad group code = %q", code)
	}
}

func TestAISettingsTestUpstreamErrorHidesUpstreamText(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	configureBoth(f, srv)
	srv.fail(http.StatusUnauthorized)
	rec := aiCall(f, http.MethodPost, "/api/v1/ai/settings/test", `{"group":"classify"}`, "", false)
	if code := f.errorCode(rec, http.StatusBadGateway); code != "AI_UPSTREAM_ERROR" {
		t.Fatalf("code = %q", code)
	}
	body := rec.Body.String()
	if !strings.Contains(body, "AI 服务拒绝了这个 key") {
		t.Fatalf("message = %s", body)
	}
	for _, leak := range []string{aiUpstreamLeak, aiClassifyKey, srv.URL} {
		if strings.Contains(body, leak) {
			t.Fatalf("response leaks %q: %s", leak, body)
		}
	}
	srv.fail(http.StatusTooManyRequests)
	rec = aiCall(f, http.MethodPost, "/api/v1/ai/settings/test", `{"group":"translate"}`, "", false)
	if f.errorCode(rec, http.StatusBadGateway) != "AI_UPSTREAM_ERROR" || !strings.Contains(rec.Body.String(), "AI 服务限流") {
		t.Fatalf("rate limited = %s", rec.Body.String())
	}
}

func TestAITranslateUsesTranslateGroupOnly(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	ctx := context.Background()
	if err := f.repo.SaveMessageBody(ctx, f.userID, f.message.ID, "原始正文", ""); err != nil {
		t.Fatalf("SaveMessageBody: %v", err)
	}
	before, err := f.repo.GetMessage(ctx, f.userID, f.message.ID)
	if err != nil {
		t.Fatalf("GetMessage: %v", err)
	}
	path := "/api/v1/messages/" + f.message.ID + "/translate"
	// Only the classify group configured: translation is not available.
	f.data(aiPut(f, `{"classify":{"provider":"jev","base_url":"`+srv.URL+`","api_key":"`+aiClassifyKey+`"}}`), http.StatusOK)
	if code := f.errorCode(aiCall(f, http.MethodPost, path, `{"target_locale":"en-US"}`, "", false), http.StatusConflict); code != "AI_NOT_CONFIGURED" {
		t.Fatalf("classify-only code = %q", code)
	}
	if len(srv.authHeaders()) != 0 {
		t.Fatal("translate reached a provider with only the classify group")
	}
	configureBoth(f, srv)
	if code := f.errorCode(aiCall(f, http.MethodPost, path, `{"target_locale":"fr-FR"}`, "", false), http.StatusBadRequest); code != "INVALID_REQUEST" {
		t.Fatalf("bad locale code = %q", code)
	}
	data := f.data(aiCall(f, http.MethodPost, path, `{"target_locale":"en-US"}`, "", false), http.StatusOK)
	if data["message_id"] != f.message.ID || data["target_locale"] != "en-US" ||
		data["subject"] != "Translated subject" || data["html"] != "<p>Translated body</p>" {
		t.Fatalf("translation = %v", data)
	}
	if auth := srv.authHeaders(); len(auth) != 1 || auth[0] != "Bearer "+aiTranslateKey {
		t.Fatalf("translate used %v, want only the translate key", auth)
	}
	if len(f.reader.bodyCalls) != 1 || f.reader.bodyCalls[0] != f.message.ID {
		t.Fatalf("body not fetched on demand: %v", f.reader.bodyCalls)
	}
	plain, _, found, err := f.repo.GetMessageBody(ctx, f.userID, f.message.ID)
	if err != nil || !found || plain != "原始正文" {
		t.Fatalf("stored body changed: %q found=%v err=%v", plain, found, err)
	}
	msg, err := f.repo.GetMessage(ctx, f.userID, f.message.ID)
	if err != nil || msg.Subject != before.Subject {
		t.Fatalf("stored subject changed: %+v %v", msg, err)
	}
	settings := f.data(aiCall(f, http.MethodGet, "/api/v1/ai/settings", "", "", false), http.StatusOK)
	if settings["used_today"] != float64(1) {
		t.Fatalf("used_today = %v", settings["used_today"])
	}
	if code := f.errorCode(aiCall(f, http.MethodPost, "/api/v1/messages/no-such-id/translate",
		`{"target_locale":"zh-CN"}`, "", false), http.StatusNotFound); code != "NOT_FOUND" {
		t.Fatalf("missing message code = %q", code)
	}
}

func TestAITranslateDailyLimitAndUpstreamFailure(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeAIServer(t)
	configureBoth(f, srv)
	f.data(aiPut(f, `{"daily_limit":1}`), http.StatusOK)
	path := "/api/v1/messages/" + f.message.ID + "/translate"
	srv.fail(http.StatusInternalServerError)
	rec := aiCall(f, http.MethodPost, path, `{"target_locale":"zh-CN"}`, "", false)
	if code := f.errorCode(rec, http.StatusBadGateway); code != "AI_UPSTREAM_ERROR" || strings.Contains(rec.Body.String(), aiUpstreamLeak) {
		t.Fatalf("upstream failure = %s", rec.Body.String())
	}
	srv.fail(0)
	f.data(aiCall(f, http.MethodPost, path, `{"target_locale":"zh-CN"}`, "", false), http.StatusOK)
	if code := f.errorCode(aiCall(f, http.MethodPost, path, `{"target_locale":"zh-CN"}`, "", false), http.StatusTooManyRequests); code != "AI_DAILY_LIMIT" {
		t.Fatalf("limit code = %q", code)
	}
	if calls := len(srv.authHeaders()); calls != 2 {
		t.Fatalf("provider calls = %d, want 2 (the failed one and the counted one)", calls)
	}
}
