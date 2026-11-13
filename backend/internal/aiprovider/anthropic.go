package aiprovider

import (
	"context"
	"net/http"
	"strings"
)

func init() {
	Register(Factory{
		Name:           "anthropic",
		Kind:           KindChat,
		DefaultBaseURL: "https://api.anthropic.com/v1",
		NewCompleter:   newAnthropicCompleter,
	})
}

type anthropicCompleter struct {
	cfg Config
	hc  *http.Client
}

func newAnthropicCompleter(cfg Config, hc *http.Client) Completer {
	return &anthropicCompleter{cfg: cfg, hc: hc}
}

type anthropicMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type anthropicRequest struct {
	Model       string             `json:"model"`
	MaxTokens   int                `json:"max_tokens"`
	System      string             `json:"system"`
	Messages    []anthropicMessage `json:"messages"`
	Temperature float64            `json:"temperature"`
}

type anthropicResponse struct {
	Content []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	} `json:"content"`
}

func (c *anthropicCompleter) Complete(ctx context.Context, system, user string, maxTokens int) (string, error) {
	reqBody := anthropicRequest{
		Model:     c.cfg.Model,
		MaxTokens: maxTokens,
		System:    system,
		Messages: []anthropicMessage{
			{Role: "user", Content: user},
		},
		Temperature: 0,
	}
	headers := map[string]string{
		"x-api-key":         strings.TrimSpace(c.cfg.APIKey),
		"anthropic-version": "2023-06-01",
		"content-type":      "application/json",
	}
	var resp anthropicResponse
	endpoint := c.cfg.BaseURL + "/messages"
	if err := postJSON(ctx, c.hc, endpoint, headers, reqBody, &resp); err != nil {
		return "", err
	}
	var sb strings.Builder
	for _, block := range resp.Content {
		if block.Type == "text" {
			sb.WriteString(block.Text)
		}
	}
	if sb.Len() == 0 {
		return "", &UpstreamError{Kind: "bad_response"}
	}
	return sb.String(), nil
}
