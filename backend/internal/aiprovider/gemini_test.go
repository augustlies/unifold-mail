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

func TestGeminiCompleter(t *testing.T) {
	var gotPath, gotKey, gotRawURL string
	var gotReq geminiRequest

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotRawURL = r.URL.String()
		gotKey = r.Header.Get("x-goog-api-key")
		if err := json.NewDecoder(r.Body).Decode(&gotReq); err != nil {
			t.Fatalf("decode req: %v", err)
		}
		_, _ = w.Write([]byte(`{"candidates":[{"content":{"parts":[{"text":"part1"},{"text":"part2"}]}}]}`))
	}))
	defer srv.Close()

	c := newGeminiCompleter(Config{
		Provider: "gemini",
		BaseURL:  srv.URL,
		APIKey:   "gem-secret-key",
		Model:    "gemini-2.0-flash",
	}, srv.Client())

	out, err := c.Complete(context.Background(), "sys-prompt", "user-prompt", 128)
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if out != "part1part2" {
		t.Fatalf("got %q", out)
	}
	if gotPath != "/models/gemini-2.0-flash:generateContent" {
		t.Fatalf("got path %q", gotPath)
	}
	if strings.Contains(gotRawURL, "gem-secret-key") {
		t.Fatalf("url leaked key: %q", gotRawURL)
	}
	if gotKey != "gem-secret-key" {
		t.Fatalf("got key %q", gotKey)
	}
	if gotReq.SystemInstruction == nil || len(gotReq.SystemInstruction.Parts) != 1 || gotReq.SystemInstruction.Parts[0].Text != "sys-prompt" {
		t.Fatalf("unexpected systemInstruction: %+v", gotReq.SystemInstruction)
	}
	if len(gotReq.Contents) != 1 || gotReq.Contents[0].Role != "user" || len(gotReq.Contents[0].Parts) != 1 || gotReq.Contents[0].Parts[0].Text != "user-prompt" {
		t.Fatalf("unexpected contents: %+v", gotReq.Contents)
	}
	if gotReq.GenerationConfig.MaxOutputTokens != 128 || gotReq.GenerationConfig.Temperature != 0 {
		t.Fatalf("unexpected genConfig: %+v", gotReq.GenerationConfig)
	}
}

func TestGeminiErrorsAndLLMChain(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Header.Get("x-goog-api-key") {
		case "empty":
			_, _ = w.Write([]byte(`{"candidates":[]}`))
		case "unauth":
			w.WriteHeader(http.StatusUnauthorized)
		case "limit":
			w.WriteHeader(http.StatusTooManyRequests)
		case "classify":
			_, _ = w.Write([]byte(`{"candidates":[{"content":{"parts":[{"text":"验证码"}]}}]}`))
		case "translate":
			_, _ = w.Write([]byte(`{"candidates":[{"content":{"parts":[{"text":"{\"subject\":\"Hello\",\"text\":\"World\"}"}]}}]}`))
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
		c := newGeminiCompleter(Config{Provider: "gemini", BaseURL: srv.URL, APIKey: tc.key, Model: "m"}, srv.Client())
		_, err := c.Complete(context.Background(), "s", "u", 16)
		var ue *UpstreamError
		if !errors.As(err, &ue) || ue.Kind != tc.want {
			t.Fatalf("key=%s: got %v, want kind %s", tc.key, err, tc.want)
		}
	}

	clf, err := NewClassifier(Config{Provider: "gemini", BaseURL: srv.URL, APIKey: "classify", Model: "m"}, srv.Client())
	if err != nil {
		t.Fatalf("NewClassifier: %v", err)
	}
	res, err := clf.Classify(context.Background(), Mail{Subject: "验证码", Body: "123456"})
	if err != nil || res.Category != "otp" {
		t.Fatalf("Classify: res=%+v err=%v", res, err)
	}

	tr, err := NewTranslator(Config{Provider: "gemini", BaseURL: srv.URL, APIKey: "translate", Model: "m"}, srv.Client())
	if err != nil {
		t.Fatalf("NewTranslator: %v", err)
	}
	sub, txt, err := tr.Translate(context.Background(), "你好", "世界", "en-US")
	if err != nil || sub != "你好" || txt != `{"subject":"Hello","text":"World"}` {
		t.Fatalf("Translate: sub=%q txt=%q err=%v", sub, txt, err)
	}
}
