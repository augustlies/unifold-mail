package aiprovider

import (
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"sort"
	"strings"
	"sync"
)

//go:embed catalog/models-dev.json catalog/extra.json
var catalogFS embed.FS

// CatalogModel describes a model entry in the provider catalog.
type CatalogModel struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Context int    `json:"context,omitempty"`
}

// CatalogProvider describes an AI provider entry in the catalog.
type CatalogProvider struct {
	ID            string         `json:"id"`
	Name          string         `json:"name"`
	Protocol      string         `json:"protocol"`
	BaseURL       string         `json:"base_url"`
	Doc           string         `json:"doc,omitempty"`
	KeyOptional   bool           `json:"key_optional,omitempty"`
	ModelOptional bool           `json:"model_optional,omitempty"`
	ClassifyOnly  bool           `json:"classify_only,omitempty"`
	Models        []CatalogModel `json:"models,omitempty"`
}

// Catalog holds the embedded or refreshed AI provider catalog.
type Catalog struct {
	Source      string            `json:"source"`
	License     string            `json:"license"`
	GeneratedAt string            `json:"generated_at"`
	Providers   []CatalogProvider `json:"providers"`
}

type extraCatalog struct {
	Aliases   map[string]string `json:"aliases"`
	Providers []CatalogProvider `json:"providers"`
}

var (
	catalogOnce    sync.Once
	catalogMu      sync.RWMutex
	currentCatalog Catalog
	currentExtra   extraCatalog
)

func initCatalog() {
	catalogOnce.Do(func() {
		rawSnap, err := catalogFS.ReadFile("catalog/models-dev.json")
		if err != nil {
			panic(fmt.Sprintf("aiprovider: read embedded models-dev.json: %v", err))
		}
		var base Catalog
		if err := json.Unmarshal(rawSnap, &base); err != nil {
			panic(fmt.Sprintf("aiprovider: parse embedded models-dev.json: %v", err))
		}
		rawExtra, err := catalogFS.ReadFile("catalog/extra.json")
		if err != nil {
			panic(fmt.Sprintf("aiprovider: read embedded extra.json: %v", err))
		}
		var extra extraCatalog
		if err := json.Unmarshal(rawExtra, &extra); err != nil {
			panic(fmt.Sprintf("aiprovider: parse embedded extra.json: %v", err))
		}
		currentExtra = extra
		currentCatalog = mergeExtra(base, extra)
	})
}

var npmProtocolMap = map[string]string{
	"@ai-sdk/openai-compatible":   "openai",
	"@ai-sdk/openai":              "openai",
	"@ai-sdk/mistral":             "openai",
	"@ai-sdk/groq":                "openai",
	"@ai-sdk/xai":                 "openai",
	"@ai-sdk/deepinfra":           "openai",
	"@ai-sdk/cerebras":            "openai",
	"@ai-sdk/togetherai":          "openai",
	"@ai-sdk/perplexity":          "openai",
	"@openrouter/ai-sdk-provider": "openai",
	"@ai-sdk/anthropic":           "anthropic",
	"@ai-sdk/google":              "gemini",
}

var npmDefaultBaseURL = map[string]string{
	"@ai-sdk/openai":     "https://api.openai.com/v1",
	"@ai-sdk/mistral":    "https://api.mistral.ai/v1",
	"@ai-sdk/groq":       "https://api.groq.com/openai/v1",
	"@ai-sdk/xai":        "https://api.x.ai/v1",
	"@ai-sdk/deepinfra":  "https://api.deepinfra.com/v1/openai",
	"@ai-sdk/cerebras":   "https://api.cerebras.ai/v1",
	"@ai-sdk/togetherai": "https://api.together.xyz/v1",
	"@ai-sdk/perplexity": "https://api.perplexity.ai",
	"@ai-sdk/anthropic":  "https://api.anthropic.com/v1",
	"@ai-sdk/google":     "https://generativelanguage.googleapis.com/v1beta",
}

type modelsDevModel struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Limit struct {
		Context int `json:"context"`
	} `json:"limit"`
}

type modelsDevProvider struct {
	ID     string                    `json:"id"`
	Name   string                    `json:"name"`
	Npm    string                    `json:"npm"`
	API    string                    `json:"api"`
	Doc    string                    `json:"doc"`
	Models map[string]modelsDevModel `json:"models"`
}

// ConvertModelsDev converts a models.dev api.json payload into a Catalog.
func ConvertModelsDev(raw []byte) (Catalog, error) {
	var parsed map[string]modelsDevProvider
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return Catalog{}, fmt.Errorf("decode models.dev json: %w", err)
	}
	providers := make([]CatalogProvider, 0, len(parsed))
	for mapID, p := range parsed {
		protocol, ok := npmProtocolMap[p.Npm]
		if !ok {
			continue
		}
		baseURL := strings.TrimSpace(p.API)
		if baseURL == "" {
			baseURL = npmDefaultBaseURL[p.Npm]
		}
		if baseURL == "" {
			continue
		}
		cleanURL, err := ValidateBaseURL(baseURL)
		if err != nil {
			continue
		}
		id := strings.TrimSpace(p.ID)
		if id == "" {
			id = mapID
		}
		name := strings.TrimSpace(p.Name)
		if name == "" {
			name = id
		}
		keyOptional := isLocalHostURL(cleanURL)
		models := make([]CatalogModel, 0, len(p.Models))
		for mKey, m := range p.Models {
			mID := strings.TrimSpace(m.ID)
			if mID == "" {
				mID = mKey
			}
			mName := strings.TrimSpace(m.Name)
			if mName == "" {
				mName = mID
			}
			models = append(models, CatalogModel{
				ID:      mID,
				Name:    mName,
				Context: m.Limit.Context,
			})
		}
		sort.Slice(models, func(i, j int) bool {
			return models[i].ID < models[j].ID
		})
		if len(models) > MaxModels {
			models = models[:MaxModels]
		}
		providers = append(providers, CatalogProvider{
			ID:          id,
			Name:        name,
			Protocol:    protocol,
			BaseURL:     cleanURL,
			Doc:         strings.TrimSpace(p.Doc),
			KeyOptional: keyOptional,
			Models:      models,
		})
	}
	if len(providers) == 0 {
		return Catalog{}, errors.New("aiprovider: converted catalog has 0 providers")
	}
	sortProviders(providers)
	return Catalog{Providers: providers}, nil
}

func isLocalHostURL(rawURL string) bool {
	u, err := url.Parse(rawURL)
	if err != nil {
		return false
	}
	h := strings.ToLower(u.Hostname())
	return h == "localhost" || h == "127.0.0.1" || h == "::1"
}

func sortProviders(providers []CatalogProvider) {
	sort.Slice(providers, func(i, j int) bool {
		li := strings.ToLower(providers[i].Name)
		lj := strings.ToLower(providers[j].Name)
		if li != lj {
			return li < lj
		}
		return providers[i].ID < providers[j].ID
	})
}

func mergeExtra(base Catalog, extra extraCatalog) Catalog {
	byID := make(map[string]CatalogProvider, len(base.Providers)+len(extra.Providers))
	for _, p := range base.Providers {
		byID[p.ID] = p
	}
	for _, p := range extra.Providers {
		byID[p.ID] = p
	}
	merged := make([]CatalogProvider, 0, len(byID))
	for _, p := range byID {
		f, ok := Lookup(p.Protocol)
		if !ok {
			continue
		}
		p.ClassifyOnly = f.Kind == KindDecision
		merged = append(merged, p)
	}
	sortProviders(merged)
	return Catalog{
		Source:      base.Source,
		License:     base.License,
		GeneratedAt: base.GeneratedAt,
		Providers:   merged,
	}
}

// CatalogProviders returns catalog providers without their models list.
// When group == "translate", classify-only providers are excluded.
func CatalogProviders(group string) []CatalogProvider {
	initCatalog()
	catalogMu.RLock()
	defer catalogMu.RUnlock()

	out := make([]CatalogProvider, 0, len(currentCatalog.Providers))
	for _, p := range currentCatalog.Providers {
		if group == "translate" && p.ClassifyOnly {
			continue
		}
		cp := p
		cp.Models = nil
		out = append(out, cp)
	}
	return out
}

// CatalogModels returns a copy of the models for the given provider id or alias.
func CatalogModels(id string) ([]CatalogModel, bool) {
	initCatalog()
	resolved := ResolvePresetID(id)
	catalogMu.RLock()
	defer catalogMu.RUnlock()

	for _, p := range currentCatalog.Providers {
		if p.ID == resolved {
			out := make([]CatalogModel, len(p.Models))
			copy(out, p.Models)
			return out, true
		}
	}
	return nil, false
}

// ResolvePresetID maps a legacy preset alias to its catalog provider id.
func ResolvePresetID(preset string) string {
	initCatalog()
	catalogMu.RLock()
	defer catalogMu.RUnlock()

	if mapped, ok := currentExtra.Aliases[preset]; ok {
		return mapped
	}
	return preset
}

// SetCatalog merges c with the embedded extra providers and atomically replaces the active catalog.
// Empty catalogs are ignored.
func SetCatalog(c Catalog) {
	initCatalog()
	if len(c.Providers) == 0 {
		return
	}
	catalogMu.Lock()
	defer catalogMu.Unlock()
	currentCatalog = mergeExtra(c, currentExtra)
}

// CatalogInfo returns the source and generated_at metadata of the active catalog.
func CatalogInfo() (source, generatedAt string) {
	initCatalog()
	catalogMu.RLock()
	defer catalogMu.RUnlock()
	return currentCatalog.Source, currentCatalog.GeneratedAt
}
