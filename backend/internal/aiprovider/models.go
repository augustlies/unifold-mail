package aiprovider

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"sort"
	"strings"
)

// MaxModels caps the list returned by ListModels.
const MaxModels = 500

// jevModels is the fixed model list of the Jev decision API.
var jevModels = []string{"jev-latest"}

type idListResponse struct {
	Data []struct {
		ID string `json:"id"`
	} `json:"data"`
}

type geminiModelList struct {
	Models []struct {
		Name    string   `json:"name"`
		Methods []string `json:"supportedGenerationMethods"`
	} `json:"models"`
}

// ListModels asks the provider which models the key can use. OpenAI
// compatible and Anthropic read data[].id from GET <BaseURL>/models; Gemini
// reads models[].name (without the "models/" prefix) and keeps only those
// supporting generateContent, with the key in a header, never in the URL.
// Jev has one fixed model and Bivia needs none. The result is de-duplicated,
// sorted and capped at MaxModels; failures are *UpstreamError.
func ListModels(ctx context.Context, cfg Config, hc *http.Client) ([]string, error) {
	f, ok := Lookup(cfg.Provider)
	if !ok {
		return nil, ErrUnknownProvider
	}
	cfg = resolveConfig(cfg, f)
	key := strings.TrimSpace(cfg.APIKey)
	var names []string
	switch f.Name {
	case "openai":
		var headers map[string]string
		if key != "" {
			headers = map[string]string{"Authorization": "Bearer " + key}
		}
		var resp idListResponse
		if err := getJSON(ctx, hc, cfg.BaseURL+"/models", headers, &resp); err != nil {
			return nil, err
		}
		for _, m := range resp.Data {
			names = append(names, m.ID)
		}
	case "anthropic":
		headers := map[string]string{"x-api-key": key, "anthropic-version": "2023-06-01"}
		var resp idListResponse
		if err := getJSON(ctx, hc, cfg.BaseURL+"/models?limit=1000", headers, &resp); err != nil {
			return nil, err
		}
		for _, m := range resp.Data {
			names = append(names, m.ID)
		}
	case "gemini":
		var resp geminiModelList
		headers := map[string]string{"x-goog-api-key": key}
		if err := getJSON(ctx, hc, cfg.BaseURL+"/models?pageSize=1000", headers, &resp); err != nil {
			return nil, err
		}
		for _, m := range resp.Models {
			if supportsGenerate(m.Methods) {
				names = append(names, strings.TrimPrefix(m.Name, "models/"))
			}
		}
	case "jev":
		names = append(names, jevModels...)
	}
	return cleanModelList(names), nil
}

func supportsGenerate(methods []string) bool {
	for _, m := range methods {
		if m == "generateContent" {
			return true
		}
	}
	return false
}

// cleanModelList trims, drops empty and duplicate names, sorts and caps the list.
func cleanModelList(names []string) []string {
	seen := make(map[string]bool, len(names))
	out := []string{}
	for _, n := range names {
		n = strings.TrimSpace(n)
		if n == "" || seen[n] {
			continue
		}
		seen[n] = true
		out = append(out, n)
	}
	sort.Strings(out)
	if len(out) > MaxModels {
		out = out[:MaxModels]
	}
	return out
}

// getJSON is the GET counterpart of postJSON: same 1MB response cap and the
// same UpstreamError kinds; the response body is never put into the error.
func getJSON(ctx context.Context, hc *http.Client, endpoint string, headers map[string]string, out any) error {
	if hc == nil {
		hc = &http.Client{Timeout: defaultHTTPTimeout}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return &UpstreamError{Kind: "network"}
	}
	req.Header.Set("Accept", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := hc.Do(req)
	if err != nil {
		var netErr net.Error
		if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
			return &UpstreamError{Kind: "timeout"}
		}
		return &UpstreamError{Kind: "network"}
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	if err != nil {
		return &UpstreamError{Kind: "network"}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return &UpstreamError{Status: resp.StatusCode, Kind: statusToKind(resp.StatusCode)}
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return &UpstreamError{Status: resp.StatusCode, Kind: "bad_response"}
	}
	return nil
}
