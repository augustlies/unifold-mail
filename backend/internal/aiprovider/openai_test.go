package aiprovider

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestOpenAICompleter(t *testing.T) {
	var gotPath string
	var gotAuth string
	var gotReq openAIRequest

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		gotAuth = r.Header.Get("Authorization")
		if err := json.NewDecoder(r.Body).Decode(&gotReq); err != nil {
			t.Fatalf("decode req: %v", err)
		}
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"重要"}}]}`))
	}))
	defer srv.Close()

	c := newOpenAICompleter(Config{
		Provider: "openai",
		BaseURL:  srv.URL,
		APIKey:   "sk-test-123",
		Model:    "gpt-4o-mini",
	}, srv.Client())

	out, err := c.Complete(context.Background(), "sys", "usr", 16)
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if out != "重要" {
		t.Fatalf("got %q", out)
	}
	if gotPath != "/chat/completions" {
		t.Fatalf("got path %q", gotPath)
	}
	if gotAuth != "Bearer sk-test-123" {
		t.Fatalf("got auth %q", gotAuth)
	}
	if gotReq.Model != "gpt-4o-mini" || len(gotReq.Messages) != 2 || gotReq.MaxTokens != 16 {
		t.Fatalf("unexpected req: %+v", gotReq)
	}

	// No key (e.g. Ollama) should omit Authorization header
	cNoKey := newOpenAICompleter(Config{
		Provider: "openai",
		BaseURL:  srv.URL,
		Model:    "llama3",
	}, srv.Client())
	if _, err := cNoKey.Complete(context.Background(), "sys", "usr", 16); err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if gotAuth != "" {
		t.Fatalf("expected empty auth header, got %q", gotAuth)
	}
}

func TestOpenAIMissingChoices(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"choices":[]}`))
	}))
	defer srv.Close()

	c := newOpenAICompleter(Config{BaseURL: srv.URL, Model: "gpt-4o-mini"}, srv.Client())
	_, err := c.Complete(context.Background(), "sys", "usr", 16)
	var upErr *UpstreamError
	if !errors.As(err, &upErr) || upErr.Kind != "bad_response" {
		t.Fatalf("expected bad_response UpstreamError, got %v", err)
	}
}
