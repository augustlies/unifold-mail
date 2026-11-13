package aiprovider

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAnthropicCompleter(t *testing.T) {
	var gotPath, gotKey, gotVer, gotCT, gotRawURL string
	var gotReq anthropicRequest

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotRawURL = r.URL.String()
		gotKey = r.Header.Get("x-api-key")
		gotVer = r.Header.Get("anthropic-version")
		gotCT = r.Header.Get("content-type")
		if err := json.NewDecoder(r.Body).Decode(&gotReq); err != nil {
			t.Fatalf("decode req: %v", err)
		}
		_, _ = w.Write([]byte(`{"content":[{"type":"thinking","text":"skip"},{"type":"text","text":"第一段"},{"type":"text","text":"第二段"}]}`))
	}))
	defer srv.Close()

	c := newAnthropicCompleter(Config{
		Provider: "anthropic",
		BaseURL:  srv.URL,
		APIKey:   "ant-secret-key",
		Model:    "claude-3-5-sonnet",
	}, srv.Client())

	out, err := c.Complete(context.Background(), "sys-prompt", "user-prompt", 64)
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if out != "第一段第二段" {
		t.Fatalf("got %q", out)
	}
	if gotPath != "/messages" {
		t.Fatalf("got path %q", gotPath)
	}
	if strings.Contains(gotRawURL, "ant-secret-key") {
		t.Fatalf("url leaked key: %q", gotRawURL)
	}
	if gotKey != "ant-secret-key" || gotVer != "2023-06-01" || gotCT != "application/json" {
		t.Fatalf("unexpected headers: key=%q ver=%q ct=%q", gotKey, gotVer, gotCT)
	}
	if gotReq.Model != "claude-3-5-sonnet" || gotReq.System != "sys-prompt" || gotReq.MaxTokens != 64 || len(gotReq.Messages) != 1 || gotReq.Messages[0].Role != "user" || gotReq.Messages[0].Content != "user-prompt" {
		t.Fatalf("unexpected req: %+v", gotReq)
	}
}

func TestAnthropicErrorsAndLLMChain(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Header.Get("x-api-key") {
		case "empty":
			_, _ = w.Write([]byte(`{"content":[]}`))
		case "unauth":
			w.WriteHeader(http.StatusUnauthorized)
		case "limit":
			w.WriteHeader(http.StatusTooManyRequests)
		case "classify":
			_, _ = w.Write([]byte(`{"content":[{"type":"text","text":"验证码"}]}`))
		case "translate":
			_, _ = w.Write([]byte(`{"content":[{"type":"text","text":"{\"subject\":\"Hello\",\"text\":\"World\"}"}]}`))
		}
	}))
	defer srv.Close()

	for _, tc := range []struct {
		key  string
		want string
	}{
		{"empty", "bad_response"},
		{"unauth", "unauthorized"},
		{"limit", "rate_limited"},
	} {
		c := newAnthropicCompleter(Config{Provider: "anthropic", BaseURL: srv.URL, APIKey: tc.key, Model: "m"}, srv.Client())
		_, err := c.Complete(context.Background(), "s", "u", 16)
		var ue *UpstreamError
		if !errors.As(err, &ue) || ue.Kind != tc.want {
			t.Fatalf("key=%s: got %v, want kind %s", tc.key, err, tc.want)
		}
	}

	clf, err := NewClassifier(Config{Provider: "anthropic", BaseURL: srv.URL, APIKey: "classify", Model: "m"}, srv.Client())
	if err != nil {
		t.Fatalf("NewClassifier: %v", err)
	}
	res, err := clf.Classify(context.Background(), Mail{Subject: "验证码", Body: "123456"})
	if err != nil || res.Category != "otp" {
		t.Fatalf("Classify: res=%+v err=%v", res, err)
	}

	tr, err := NewTranslator(Config{Provider: "anthropic", BaseURL: srv.URL, APIKey: "translate", Model: "m"}, srv.Client())
	if err != nil {
		t.Fatalf("NewTranslator: %v", err)
	}
	sub, txt, err := tr.Translate(context.Background(), "你好", "世界", "en-US")
	if err != nil || sub != "你好" || txt != `{"subject":"Hello","text":"World"}` {
		t.Fatalf("Translate: sub=%q txt=%q err=%v", sub, txt, err)
	}
}
