package aiprovider

import (
	"fmt"
	"sync"
	"testing"
)

func TestConvertModelsDev(t *testing.T) {
	manyModels := ""
	for i := 0; i < MaxModels+10; i++ {
		if i > 0 {
			manyModels += ","
		}
		manyModels += fmt.Sprintf(`"m-%04d":{"id":"m-%04d","name":"Model %d","limit":{"context":4096}}`, i, i, i)
	}

	raw := fmt.Sprintf(`{
		"custom-compat": {
			"id": "custom-compat",
			"name": "Custom Compat",
			"npm": "@ai-sdk/openai-compatible",
			"api": "https://compat.example.com/v1",
			"doc": "https://compat.example.com/docs",
			"models": {%s}
		},
		"openai": {
			"id": "openai",
			"name": "OpenAI",
			"npm": "@ai-sdk/openai",
			"models": {"gpt-4o": {"id": "gpt-4o", "name": "GPT-4o", "limit": {"context": 128000}}}
		},
		"local-compat": {
			"id": "local-compat",
			"name": "Local Compat",
			"npm": "@ai-sdk/openai-compatible",
			"api": "http://localhost:8000/v1",
			"models": {}
		},
		"azure": {
			"id": "azure",
			"name": "Azure",
			"npm": "@ai-sdk/azure",
			"api": "https://azure.example.com/v1",
			"models": {}
		},
		"bad-scheme": {
			"id": "bad-scheme",
			"name": "Bad Scheme",
			"npm": "@ai-sdk/openai-compatible",
			"api": "ftp://example.com/v1",
			"models": {}
		}
	}`, manyModels)

	cat, err := ConvertModelsDev([]byte(raw))
	if err != nil {
		t.Fatalf("ConvertModelsDev failed: %v", err)
	}
	if len(cat.Providers) != 3 {
		t.Fatalf("expected 3 providers, got %d", len(cat.Providers))
	}

	byID := make(map[string]CatalogProvider, len(cat.Providers))
	for _, p := range cat.Providers {
		byID[p.ID] = p
	}

	compat, ok := byID["custom-compat"]
	if !ok || compat.Protocol != "openai" || compat.BaseURL != "https://compat.example.com/v1" {
		t.Fatalf("unexpected custom-compat: %+v", compat)
	}
	if len(compat.Models) != MaxModels || compat.Models[0].ID != "m-0000" {
		t.Fatalf("expected %d sorted models starting with m-0000, got len=%d", MaxModels, len(compat.Models))
	}

	oai, ok := byID["openai"]
	if !ok || oai.BaseURL != "https://api.openai.com/v1" {
		t.Fatalf("expected default openai url, got %+v", oai)
	}

	local, ok := byID["local-compat"]
	if !ok || !local.KeyOptional {
		t.Fatalf("expected localhost key_optional=true, got %+v", local)
	}
}

func TestEmbeddedCatalogLoaded(t *testing.T) {
	providers := CatalogProviders("classify")
	if len(providers) < 50 {
		t.Fatalf("expected >= 50 providers, got %d", len(providers))
	}
	src, genAt := CatalogInfo()
	if src == "" || genAt == "" {
		t.Fatalf("expected non-empty CatalogInfo, got src=%q genAt=%q", src, genAt)
	}

	found := make(map[string]CatalogProvider)
	for _, p := range providers {
		if len(p.Models) != 0 {
			t.Fatalf("CatalogProviders should omit models, got %d for %s", len(p.Models), p.ID)
		}
		found[p.ID] = p
	}
	for _, req := range []string{"deepseek", "openai", "anthropic", "google", "ollama", "typesafe-jev", "articul8-bivia"} {
		if _, ok := found[req]; !ok {
			t.Fatalf("expected provider %q in catalog", req)
		}
	}
}

func TestCatalogGroupFilteringAndAliases(t *testing.T) {
	classify := CatalogProviders("classify")
	translate := CatalogProviders("translate")

	hasClassify := make(map[string]CatalogProvider)
	for _, p := range classify {
		hasClassify[p.ID] = p
	}
	for _, id := range []string{"typesafe-jev", "articul8-bivia"} {
		p, ok := hasClassify[id]
		if !ok || !p.ClassifyOnly {
			t.Fatalf("expected %s with ClassifyOnly=true in classify group, got %+v", id, p)
		}
	}

	for _, p := range translate {
		if p.ClassifyOnly || p.ID == "typesafe-jev" || p.ID == "articul8-bivia" {
			t.Fatalf("unexpected classify-only provider %s in translate group", p.ID)
		}
	}

	if got := ResolvePresetID("qwen"); got != "alibaba-cn" {
		t.Fatalf("ResolvePresetID(qwen) = %q, want alibaba-cn", got)
	}
	if got := ResolvePresetID("unknown-id"); got != "unknown-id" {
		t.Fatalf("ResolvePresetID(unknown-id) = %q, want unknown-id", got)
	}
	models, ok := CatalogModels("kimi")
	if !ok || len(models) == 0 {
		t.Fatalf("expected CatalogModels(kimi) to return models, ok=%v len=%d", ok, len(models))
	}
}

func TestSetCatalogAndConcurrency(t *testing.T) {
	initCatalog()
	catalogMu.RLock()
	orig := currentCatalog
	catalogMu.RUnlock()
	t.Cleanup(func() {
		catalogMu.Lock()
		currentCatalog = orig
		catalogMu.Unlock()
	})

	beforeCount := len(CatalogProviders("classify"))
	SetCatalog(Catalog{})
	if after := len(CatalogProviders("classify")); after != beforeCount {
		t.Fatalf("empty SetCatalog should be ignored: got %d, want %d", after, beforeCount)
	}

	SetCatalog(Catalog{
		Source:      "test-source",
		GeneratedAt: "2026-11-14T00:00:00Z",
		Providers: []CatalogProvider{
			{ID: "test-oai", Name: "Test OpenAI", Protocol: "openai", BaseURL: "https://api.example.com/v1"},
		},
	})
	src, _ := CatalogInfo()
	if src != "test-source" {
		t.Fatalf("expected source test-source, got %q", src)
	}
	var foundTest, foundJev bool
	for _, p := range CatalogProviders("classify") {
		if p.ID == "test-oai" {
			foundTest = true
		}
		if p.ID == "typesafe-jev" {
			foundJev = true
		}
	}
	if !foundTest || !foundJev {
		t.Fatalf("expected both test-oai (%v) and extra typesafe-jev (%v)", foundTest, foundJev)
	}

	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(n int) {
			defer wg.Done()
			for j := 0; j < 20; j++ {
				_ = CatalogProviders("classify")
				if j%5 == 0 {
					SetCatalog(Catalog{
						Source: fmt.Sprintf("src-%d-%d", n, j),
						Providers: []CatalogProvider{
							{ID: "test-oai", Name: "Test OpenAI", Protocol: "openai", BaseURL: "https://api.example.com/v1"},
						},
					})
				}
			}
		}(i)
	}
	wg.Wait()
}
