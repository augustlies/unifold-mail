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
	"time"
)

type fakeSegmentOpenAI struct {
	srv      *httptest.Server
	mu       sync.Mutex
	requests []string
}

func newFakeSegmentOpenAI(t *testing.T) *fakeSegmentOpenAI {
	t.Helper()
	f := &fakeSegmentOpenAI{}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		f.mu.Lock()
		f.requests = append(f.requests, string(raw))
		f.mu.Unlock()

		var req struct {
			Messages []struct {
				Role    string `json:"role"`
				Content string `json:"content"`
			} `json:"messages"`
		}
		_ = json.Unmarshal(raw, &req)
		userContent := ""
		for _, m := range req.Messages {
			if m.Role == "user" {
				userContent = m.Content
			}
		}
		start := strings.Index(userContent, "{")
		end := strings.LastIndex(userContent, "}")
		var in struct {
			Subject  string            `json:"subject"`
			Segments map[string]string `json:"segments"`
		}
		if start >= 0 && end > start {
			_ = json.Unmarshal([]byte(userContent[start:end+1]), &in)
		}
		outSegs := make(map[string]string, len(in.Segments))
		for k, s := range in.Segments {
			outSegs[k] = "译:" + s
		}
		outSubj := ""
		if in.Subject != "" {
			outSubj = "译:" + in.Subject
		}
		replyJSON, _ := json.Marshal(map[string]any{
			"subject":  outSubj,
			"segments": outSegs,
		})
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{
				{"message": map[string]any{"content": string(replyJSON)}},
			},
		})
	}))
	t.Cleanup(f.srv.Close)
	return f
}

func configureTranslateOpenAI(f *mailFixture, baseURL string, dailyLimit int) {
	body, _ := json.Marshal(map[string]any{
		"daily_limit": dailyLimit,
		"translate": map[string]any{
			"provider": "openai",
			"base_url": baseURL,
			"model":    "gpt-4o-mini",
			"api_key":  "sk-test-1234",
		},
	})
	rec := aiPut(f, string(body))
	if rec.Code != http.StatusOK {
		f.t.Fatalf("configure translate failed: %d %s", rec.Code, rec.Body.String())
	}
}

func TestAITranslateHTML_PreservesLinksAndNoURLSentUpstream(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeSegmentOpenAI(t)
	configureTranslateOpenAI(f, srv.srv.URL, 50)

	f.reader.detail.Message.Subject = "Action required"
	f.reader.detail.BodyPlain = "plain fallback"
	f.reader.detail.BodyHTML = `<div><p>Hello world</p><a href="https://example.com/verify?email_token=secret123">Verify account</a></div>`

	rec := aiCall(f, http.MethodPost, "/api/v1/messages/"+f.message.ID+"/translate", `{"target_locale":"zh-CN"}`, "", false)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200: %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Data struct {
			Subject string `json:"subject"`
			HTML    string `json:"html"`
			Text    string `json:"text"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if resp.Data.Subject != "译:Action required" {
		t.Fatalf("subject = %q", resp.Data.Subject)
	}
	if !strings.Contains(resp.Data.HTML, `href="https://example.com/verify?email_token=secret123"`) {
		t.Fatalf("href not preserved in html: %s", resp.Data.HTML)
	}
	if !strings.Contains(resp.Data.HTML, "译:Hello world") || !strings.Contains(resp.Data.HTML, "译:Verify account") {
		t.Fatalf("translated segments missing in html: %s", resp.Data.HTML)
	}
	if strings.Contains(resp.Data.HTML, "](") || strings.Contains(resp.Data.HTML, "| ---") {
		t.Fatalf("unexpected markdown in html: %s", resp.Data.HTML)
	}
	if resp.Data.Text != "" {
		t.Fatalf("expected empty text for html message, got %q", resp.Data.Text)
	}

	srv.mu.Lock()
	defer srv.mu.Unlock()
	if len(srv.requests) != 1 {
		t.Fatalf("upstream calls = %d, want 1", len(srv.requests))
	}
	if strings.Contains(srv.requests[0], "https://example.com") || strings.Contains(srv.requests[0], "email_token") {
		t.Fatalf("upstream request leaked URL or email_token: %s", srv.requests[0])
	}
}

func TestAITranslateHTML_PlainTextReturnsText(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeSegmentOpenAI(t)
	configureTranslateOpenAI(f, srv.srv.URL, 50)

	f.reader.detail.Message.Subject = "Plain mail"
	f.reader.detail.BodyPlain = "First paragraph.\n\nSecond paragraph."
	f.reader.detail.BodyHTML = ""

	rec := aiCall(f, http.MethodPost, "/api/v1/messages/"+f.message.ID+"/translate", `{"target_locale":"zh-CN"}`, "", false)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Data struct {
			HTML string `json:"html"`
			Text string `json:"text"`
		} `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	if resp.Data.HTML != "" {
		t.Fatalf("expected empty html for plain message, got %q", resp.Data.HTML)
	}
	if !strings.Contains(resp.Data.Text, "译:First paragraph.") || !strings.Contains(resp.Data.Text, "译:Second paragraph.") {
		t.Fatalf("text = %q", resp.Data.Text)
	}
}

// recordAIUsage counts n AI calls for today, far above any retired daily limit.
func recordAIUsage(t *testing.T, f *mailFixture, n int) {
	t.Helper()
	day := time.Now().In(time.FixedZone("CST", 8*3600)).Format("2006-01-02")
	for i := 0; i < n; i++ {
		if _, err := f.repo.IncrementAIUsage(context.Background(), f.userID, day); err != nil {
			t.Fatalf("IncrementAIUsage: %v", err)
		}
	}
}

func TestAITranslateHTML_NotBlockedByOldDailyLimit(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeSegmentOpenAI(t)
	configureTranslateOpenAI(f, srv.srv.URL, 1)
	recordAIUsage(t, f, 6000)

	f.reader.detail.Message.Subject = "Limit"
	f.reader.detail.BodyPlain = ""
	f.reader.detail.BodyHTML = "<p>Hello</p>"
	for i := 1; i <= 2; i++ {
		rec := aiCall(f, http.MethodPost, "/api/v1/messages/"+f.message.ID+"/translate", `{"target_locale":"zh-CN"}`, "", false)
		if rec.Code != http.StatusOK {
			t.Fatalf("call %d status = %d: %s", i, rec.Code, rec.Body.String())
		}
	}
	srv.mu.Lock()
	calls := len(srv.requests)
	srv.mu.Unlock()
	if calls != 2 {
		t.Fatalf("upstream calls = %d, want 2", calls)
	}
	if used := getAIUsageToday(t, f); used != 6002 {
		t.Fatalf("used_today = %d, want 6002", used)
	}
}

func makeMultiBatchHTML(count int) string {
	var b strings.Builder
	b.WriteString("<div>")
	for i := 0; i < count; i++ {
		b.WriteString("<p>Segment paragraph number ")
		b.WriteString(strings.Repeat("x", 10))
		b.WriteString("</p>")
	}
	b.WriteString("</div>")
	return b.String()
}

func getAIUsageToday(t *testing.T, f *mailFixture) int {
	t.Helper()
	rec := aiCall(f, http.MethodGet, "/api/v1/ai/settings", "", "", false)
	if rec.Code != http.StatusOK {
		t.Fatalf("get ai settings status = %d: %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Data struct {
			UsedToday int `json:"used_today"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode settings: %v", err)
	}
	return resp.Data.UsedToday
}

func TestAITranslateHTML_UsageIncrementedByBatchCount(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeSegmentOpenAI(t)
	configureTranslateOpenAI(f, srv.srv.URL, 50)

	f.reader.detail.Message.Subject = "Multi batch"
	f.reader.detail.BodyPlain = ""
	f.reader.detail.BodyHTML = makeMultiBatchHTML(45) // >40 segments => 2 batches

	before := getAIUsageToday(t, f)
	rec := aiCall(f, http.MethodPost, "/api/v1/messages/"+f.message.ID+"/translate", `{"target_locale":"zh-CN"}`, "", false)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}

	srv.mu.Lock()
	calls := len(srv.requests)
	srv.mu.Unlock()
	if calls != 2 {
		t.Fatalf("upstream calls = %d, want 2", calls)
	}
	after := getAIUsageToday(t, f)
	if after-before != 2 {
		t.Fatalf("usage_today delta = %d, want 2 (before=%d, after=%d)", after-before, before, after)
	}
}

func TestAITranslateHTML_MultiBatchNotBlockedByOldDailyLimit(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeSegmentOpenAI(t)
	configureTranslateOpenAI(f, srv.srv.URL, 2)
	recordAIUsage(t, f, 6000)

	f.reader.detail.Message.Subject = "Two batches"
	f.reader.detail.BodyPlain = ""
	f.reader.detail.BodyHTML = makeMultiBatchHTML(45)
	rec := aiCall(f, http.MethodPost, "/api/v1/messages/"+f.message.ID+"/translate", `{"target_locale":"zh-CN"}`, "", false)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
	srv.mu.Lock()
	calls := len(srv.requests)
	srv.mu.Unlock()
	if calls != 2 {
		t.Fatalf("upstream calls = %d, want 2", calls)
	}
	if used := getAIUsageToday(t, f); used != 6002 {
		t.Fatalf("used_today = %d, want 6002", used)
	}
}

func TestAITranslateHTML_TranslatesTextUnderFontSizeZeroLayout(t *testing.T) {
	f := newMailFixture(t)
	srv := newFakeSegmentOpenAI(t)
	configureTranslateOpenAI(f, srv.srv.URL, 50)

	f.reader.detail.Message.Subject = "Get started"
	f.reader.detail.BodyPlain = ""
	f.reader.detail.BodyHTML = `<table role="presentation"><tr><td style="font-size:0px;padding:0">` +
		`<div style="font-size:14px"><span style="font-size:14px !important">Hey August,</span> ` +
		`<a href="https://example.com/docs?ref=mail"><span>Prompt management</span></a></div>` +
		`<img src="https://example.com/a.png" alt=""/></td></tr></table>`

	rec := aiCall(f, http.MethodPost, "/api/v1/messages/"+f.message.ID+"/translate", `{"target_locale":"zh-CN"}`, "", false)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Data struct {
			Subject string `json:"subject"`
			HTML    string `json:"html"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if resp.Data.Subject != "译:Get started" {
		t.Fatalf("subject = %q", resp.Data.Subject)
	}
	for _, s := range []string{"译:Hey August,", "译:Prompt management", `href="https://example.com/docs?ref=mail"`, `src="https://example.com/a.png"`} {
		if !strings.Contains(resp.Data.HTML, s) {
			t.Fatalf("html missing %q: %s", s, resp.Data.HTML)
		}
	}
}
