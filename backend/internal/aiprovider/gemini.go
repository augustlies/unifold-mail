package aiprovider

import (
	"context"
	"net/http"
	"net/url"
	"strings"
)

func init() {
	Register(Factory{
		Name:           "gemini",
		Kind:           KindChat,
		DefaultBaseURL: "https://generativelanguage.googleapis.com/v1beta",
		NewCompleter:   newGeminiCompleter,
	})
}

type geminiCompleter struct {
	cfg Config
	hc  *http.Client
}

func newGeminiCompleter(cfg Config, hc *http.Client) Completer {
	return &geminiCompleter{cfg: cfg, hc: hc}
}

type geminiPart struct {
	Text string `json:"text"`
}

type geminiContent struct {
	Role  string       `json:"role,omitempty"`
	Parts []geminiPart `json:"parts"`
}

type geminiGenConfig struct {
	Temperature     float64 `json:"temperature"`
	MaxOutputTokens int     `json:"maxOutputTokens"`
}

type geminiRequest struct {
	SystemInstruction *geminiContent  `json:"systemInstruction"`
	Contents          []geminiContent `json:"contents"`
	GenerationConfig  geminiGenConfig `json:"generationConfig"`
}

type geminiResponse struct {
	Candidates []struct {
		Content struct {
			Parts []geminiPart `json:"parts"`
		} `json:"content"`
	} `json:"candidates"`
}

func (c *geminiCompleter) Complete(ctx context.Context, system, user string, maxTokens int) (string, error) {
	reqBody := geminiRequest{
		SystemInstruction: &geminiContent{
			Parts: []geminiPart{{Text: system}},
		},
		Contents: []geminiContent{
			{
				Role:  "user",
				Parts: []geminiPart{{Text: user}},
			},
		},
		GenerationConfig: geminiGenConfig{
			Temperature:     0,
			MaxOutputTokens: maxTokens,
		},
	}
	headers := map[string]string{
		"x-goog-api-key": strings.TrimSpace(c.cfg.APIKey),
	}
	var resp geminiResponse
	endpoint := c.cfg.BaseURL + "/models/" + url.PathEscape(c.cfg.Model) + ":generateContent"
	if err := postJSON(ctx, c.hc, endpoint, headers, reqBody, &resp); err != nil {
		return "", err
	}
	if len(resp.Candidates) == 0 {
		return "", &UpstreamError{Kind: "bad_response"}
	}
	var sb strings.Builder
	for _, p := range resp.Candidates[0].Content.Parts {
		sb.WriteString(p.Text)
	}
	if sb.Len() == 0 {
		return "", &UpstreamError{Kind: "bad_response"}
	}
	return sb.String(), nil
}
