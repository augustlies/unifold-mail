package aiprovider

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func restoreEmbeddedCatalog(t *testing.T) {
	t.Helper()
	initCatalog()
	catalogMu.RLock()
	saved := currentCatalog
	catalogMu.RUnlock()
	t.Cleanup(func() {
		SetCatalog(saved)
	})
}

const smallModelsDevJSON = `{
	"acme-ai": {
		"id": "acme-ai",
		"name": "Acme AI",
		"npm": "@ai-sdk/openai-compatible",
		"api": "https://api.acme.example/v1",
		"doc": "https://docs.acme.example",
		"models": {
			"acme-1": {"id": "acme-1", "name": "Acme 1", "limit": {"context": 8192}}
		}
	}
}`

func TestCatalogRefresherSuccessAndNoAuthHeaders(t *testing.T) {
	restoreEmbeddedCatalog(t)

	var gotAuth, gotCookie string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotCookie = r.Header.Get("Cookie")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(smallModelsDevJSON))
	}))
	defer srv.Close()

	refresher := &CatalogRefresher{
		URL:          srv.URL,
		HTTP:         srv.Client(),
		Interval:     time.Hour,
		initialDelay: 10 * time.Millisecond,
	}

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		refresher.Run(ctx)
	}()

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if _, ok := CatalogModels("acme-ai"); ok {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("Run did not exit after ctx cancel")
	}

	if gotAuth != "" || gotCookie != "" {
		t.Fatalf("unexpected auth/cookie headers: auth=%q cookie=%q", gotAuth, gotCookie)
	}
	models, ok := CatalogModels("acme-ai")
	if !ok || len(models) != 1 || models[0].ID != "acme-1" {
		t.Fatalf("catalog was not replaced: ok=%v models=%+v", ok, models)
	}
}

func TestCatalogRefresherFailuresKeepExistingCatalog(t *testing.T) {
	restoreEmbeddedCatalog(t)
	// Seed a known catalog state.
	seed, err := ConvertModelsDev([]byte(smallModelsDevJSON))
	if err != nil {
		t.Fatalf("ConvertModelsDev: %v", err)
	}
	SetCatalog(seed)

	cases := []struct {
		name    string
		handler http.HandlerFunc
	}{
		{
			name: "http 500",
			handler: func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(http.StatusInternalServerError)
			},
		},
		{
			name: "garbage json",
			handler: func(w http.ResponseWriter, r *http.Request) {
				_, _ = w.Write([]byte("{not-json"))
			},
		},
		{
			name: "oversized response",
			handler: func(w http.ResponseWriter, r *http.Request) {
				chunk := strings.Repeat(" ", 1<<20)
				for i := 0; i < 33; i++ {
					_, _ = w.Write([]byte(chunk))
				}
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(tc.handler)
			defer srv.Close()

			r := &CatalogRefresher{URL: srv.URL, HTTP: srv.Client()}
			r.refreshOnce(context.Background())

			models, ok := CatalogModels("acme-ai")
			if !ok || len(models) != 1 {
				t.Fatalf("existing catalog lost after %s: ok=%v models=%+v", tc.name, ok, models)
			}
		})
	}
}

func TestCatalogRefresherCancelReturnsPromptly(t *testing.T) {
	refresher := &CatalogRefresher{
		URL:          "https://models.dev/api.json",
		Interval:     time.Hour,
		initialDelay: time.Hour,
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		refresher.Run(ctx)
	}()
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("Run did not return promptly on cancel")
	}
}
