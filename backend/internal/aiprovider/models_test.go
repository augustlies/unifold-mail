package aiprovider

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
)

type seenRequest struct {
	method, path, query string
	header              http.Header
}

// modelServer answers every request with status and body and records it.
func modelServer(t *testing.T, status int, body string) (*httptest.Server, func() seenRequest) {
	t.Helper()
	var mu sync.Mutex
	var last seenRequest
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		last = seenRequest{method: r.Method, path: r.URL.Path, query: r.URL.RawQuery, header: r.Header.Clone()}
		mu.Unlock()
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}))
	t.Cleanup(srv.Close)
	return srv, func() seenRequest {
		mu.Lock()
		defer mu.Unlock()
		return last
	}
}

func TestListModelsOpenAICompatible(t *testing.T) {
	srv, seen := modelServer(t, 200, `{"data":[{"id":"gpt-b"},{"id":"gpt-a"},{"id":"gpt-b"},{"id":" "}]}`)
	got, err := ListModels(context.Background(), Config{Provider: "openai", BaseURL: srv.URL + "/v1/", APIKey: "sk-1"}, srv.Client())
	if err != nil {
		t.Fatalf("ListModels: %v", err)
	}
	if !reflect.DeepEqual(got, []string{"gpt-a", "gpt-b"}) {
		t.Fatalf("models = %v", got)
	}
	req := seen()
	if req.method != http.MethodGet || req.path != "/v1/models" || req.header.Get("Authorization") != "Bearer sk-1" {
		t.Fatalf("request = %+v", req)
	}
}

func TestListModelsOpenAIWithoutKeySendsNoAuth(t *testing.T) {
	srv, seen := modelServer(t, 200, `{"data":[{"id":"llama3"}]}`)
	got, err := ListModels(context.Background(), Config{Provider: "openai", BaseURL: srv.URL}, srv.Client())
	if err != nil || !reflect.DeepEqual(got, []string{"llama3"}) {
		t.Fatalf("ListModels = %v, %v", got, err)
	}
	if h := seen().header.Get("Authorization"); h != "" {
		t.Fatalf("Authorization = %q, want none", h)
	}
}

func TestListModelsAnthropicHeaders(t *testing.T) {
	srv, seen := modelServer(t, 200, `{"data":[{"id":"claude-x","type":"model"}],"has_more":false}`)
	got, err := ListModels(context.Background(), Config{Provider: "anthropic", BaseURL: srv.URL, APIKey: "ak-1"}, srv.Client())
	if err != nil || !reflect.DeepEqual(got, []string{"claude-x"}) {
		t.Fatalf("ListModels = %v, %v", got, err)
	}
	req := seen()
	if req.path != "/models" || req.header.Get("x-api-key") != "ak-1" || req.header.Get("anthropic-version") == "" {
		t.Fatalf("request = %+v", req)
	}
	if req.header.Get("Authorization") != "" {
		t.Fatalf("anthropic must not send Authorization")
	}
}

func TestListModelsGeminiKeyInHeaderAndFilter(t *testing.T) {
	body := `{"models":[
		{"name":"models/gemini-pro","supportedGenerationMethods":["generateContent","countTokens"]},
		{"name":"models/embedding-001","supportedGenerationMethods":["embedContent"]},
		{"name":"models/gemini-flash","supportedGenerationMethods":["generateContent"]}]}`
	srv, seen := modelServer(t, 200, body)
	const key = "gm-secret-key"
	got, err := ListModels(context.Background(), Config{Provider: "gemini", BaseURL: srv.URL, APIKey: key}, srv.Client())
	if err != nil {
		t.Fatalf("ListModels: %v", err)
	}
	if !reflect.DeepEqual(got, []string{"gemini-flash", "gemini-pro"}) {
		t.Fatalf("models = %v", got)
	}
	req := seen()
	if req.path != "/models" || req.header.Get("x-goog-api-key") != key {
		t.Fatalf("request = %+v", req)
	}
	if strings.Contains(req.path+"?"+req.query, key) {
		t.Fatalf("gemini key leaked into URL: %s?%s", req.path, req.query)
	}
}

func TestListModelsDecisionProviders(t *testing.T) {
	got, err := ListModels(context.Background(), Config{Provider: "jev"}, nil)
	if err != nil || !reflect.DeepEqual(got, []string{"jev-latest"}) {
		t.Fatalf("jev = %v, %v", got, err)
	}
	got, err = ListModels(context.Background(), Config{Provider: "bivia"}, nil)
	if err != nil || got == nil || len(got) != 0 {
		t.Fatalf("bivia = %#v, %v", got, err)
	}
	if _, err := ListModels(context.Background(), Config{Provider: "nope"}, nil); !errors.Is(err, ErrUnknownProvider) {
		t.Fatalf("unknown provider err = %v", err)
	}
}

func TestListModelsErrorKinds(t *testing.T) {
	cases := []struct {
		status int
		body   string
		kind   string
	}{
		{401, "secret upstream text", "unauthorized"},
		{404, "", "not_found"},
		{429, "", "rate_limited"},
		{500, "", "upstream"},
		{200, "not json", "bad_response"},
	}
	for _, tc := range cases {
		srv, _ := modelServer(t, tc.status, tc.body)
		_, err := ListModels(context.Background(), Config{Provider: "openai", BaseURL: srv.URL}, srv.Client())
		var up *UpstreamError
		if !errors.As(err, &up) || up.Kind != tc.kind {
			t.Fatalf("status %d: err = %v, want kind %s", tc.status, err, tc.kind)
		}
		if strings.Contains(err.Error(), "secret upstream text") {
			t.Fatalf("error leaks upstream body: %v", err)
		}
	}
	_, err := ListModels(context.Background(), Config{Provider: "openai", BaseURL: "http://127.0.0.1:1"}, nil)
	var up *UpstreamError
	if !errors.As(err, &up) || up.Kind != "network" {
		t.Fatalf("unreachable: err = %v", err)
	}
}

func TestListModelsCapsAt500(t *testing.T) {
	var sb strings.Builder
	sb.WriteString(`{"data":[`)
	for i := 0; i < 600; i++ {
		if i > 0 {
			sb.WriteByte(',')
		}
		fmt.Fprintf(&sb, `{"id":"m-%04d"}`, i)
	}
	sb.WriteString(`]}`)
	srv, _ := modelServer(t, 200, sb.String())
	got, err := ListModels(context.Background(), Config{Provider: "openai", BaseURL: srv.URL}, srv.Client())
	if err != nil || len(got) != MaxModels || got[0] != "m-0000" {
		t.Fatalf("len = %d, err = %v", len(got), err)
	}
}
