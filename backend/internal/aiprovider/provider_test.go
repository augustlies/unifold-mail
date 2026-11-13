package aiprovider

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

func TestRegistryAndFactories(t *testing.T) {
	names := Names()
	if !slices.Contains(names, "openai") {
		t.Fatalf("expected openai in Names(), got %v", names)
	}

	defer func() {
		if r := recover(); r == nil {
			t.Fatal("expected panic on duplicate Register")
		}
	}()
	Register(Factory{Name: "openai", Kind: KindChat})
}

func TestRegistryUnknownAndDecisionTranslator(t *testing.T) {
	if _, err := NewClassifier(Config{Provider: "missing"}, nil); !errors.Is(err, ErrUnknownProvider) {
		t.Fatalf("expected ErrUnknownProvider, got %v", err)
	}
	if _, err := NewTranslator(Config{Provider: "missing"}, nil); !errors.Is(err, ErrUnknownProvider) {
		t.Fatalf("expected ErrUnknownProvider, got %v", err)
	}

	const decName = "test-decision-only"
	Register(Factory{
		Name: decName,
		Kind: KindDecision,
		NewClassifier: func(Config, *http.Client) Classifier {
			return nil
		},
	})
	if _, err := NewTranslator(Config{Provider: decName}, nil); !errors.Is(err, ErrNotTranslator) {
		t.Fatalf("expected ErrNotTranslator, got %v", err)
	}
}

func TestMailStateTruncation(t *testing.T) {
	longBody := strings.Repeat("中", 2500)
	got := MailState(Mail{
		FromName:    "Alice",
		FromAddress: "alice@example.com",
		Subject:     "测试",
		Body:        longBody,
	})
	if rc := utf8.RuneCountInString(got); rc != StateMaxRunes {
		t.Fatalf("expected %d runes, got %d", StateMaxRunes, rc)
	}
}

func TestValidateBaseURL(t *testing.T) {
	got, err := ValidateBaseURL("https://api.example.com/v1/")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != "https://api.example.com/v1" {
		t.Fatalf("got %q", got)
	}

	for _, bad := range []string{"ftp://example.com", "https:///nohost", "not-a-url"} {
		if _, err := ValidateBaseURL(bad); err == nil {
			t.Fatalf("expected error for %q", bad)
		}
	}
}

func TestPostJSONErrorsAndTruncation(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/401":
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte("secret-key-should-not-leak"))
		case "/429":
			w.WriteHeader(http.StatusTooManyRequests)
		case "/500":
			w.WriteHeader(http.StatusInternalServerError)
		case "/slow":
			time.Sleep(80 * time.Millisecond)
			_, _ = w.Write([]byte(`{"ok":true}`))
		case "/huge":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"data":"` + strings.Repeat("a", maxResponseBytes+100) + `"}`))
		}
	}))
	defer srv.Close()

	tests := []struct {
		path     string
		wantKind string
	}{
		{"/401", "unauthorized"},
		{"/429", "rate_limited"},
		{"/500", "upstream"},
		{"/huge", "bad_response"},
	}
	for _, tc := range tests {
		var out map[string]any
		err := postJSON(context.Background(), srv.Client(), srv.URL+tc.path, map[string]string{"Authorization": "Bearer secret-key-123"}, map[string]string{"a": "b"}, &out)
		var upErr *UpstreamError
		if !errors.As(err, &upErr) {
			t.Fatalf("%s: expected UpstreamError, got %v", tc.path, err)
		}
		if upErr.Kind != tc.wantKind {
			t.Fatalf("%s: want kind %q, got %q", tc.path, tc.wantKind, upErr.Kind)
		}
		if strings.Contains(err.Error(), "secret-key") {
			t.Fatalf("error leaked key: %s", err.Error())
		}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	err := postJSON(ctx, srv.Client(), srv.URL+"/slow", nil, map[string]string{}, nil)
	var upErr *UpstreamError
	if !errors.As(err, &upErr) || upErr.Kind != "timeout" {
		t.Fatalf("expected timeout UpstreamError, got %v", err)
	}
}
