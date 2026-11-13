package aiprovider

import (
	"context"
	"net/http"
	"strings"
)

func init() {
	Register(Factory{
		Name:           "openai",
		Kind:           KindChat,
		DefaultBaseURL: "https://api.openai.com/v1",
		KeyOptional:    true,
		NewCompleter:   newOpenAICompleter,
	})
}

type openAICompleter struct {
	cfg Config
	hc  *http.Client
}

func newOpenAICompleter(cfg Config, hc *http.Client) Completer {
	return &openAICompleter{cfg: cfg, hc: hc}
}

type openAIMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type openAIRequest struct {
	Model       string          `json:"model"`
	Messages    []openAIMessage `json:"messages"`
	Temperature float64         `json:"temperature"`
	MaxTokens   int             `json:"max_tokens"`
}

type openAIResponse struct {
	Choices []struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
	} `json:"choices"`
}

func (c *openAICompleter) Complete(ctx context.Context, system, user string, maxTokens int) (string, error) {
	reqBody := openAIRequest{
		Model: c.cfg.Model,
		Messages: []openAIMessage{
			{Role: "system", Content: system},
			{Role: "user", Content: user},
		},
		Temperature: 0,
		MaxTokens:   maxTokens,
	}
	var headers map[string]string
	if key := strings.TrimSpace(c.cfg.APIKey); key != "" {
		headers = map[string]string{
			"Authorization": "Bearer " + key,
		}
	}
	var resp openAIResponse
	endpoint := c.cfg.BaseURL + "/chat/completions"
	if err := postJSON(ctx, c.hc, endpoint, headers, reqBody, &resp); err != nil {
		return "", err
	}
	if len(resp.Choices) == 0 {
		return "", &UpstreamError{Kind: "bad_response"}
	}
	return resp.Choices[0].Message.Content, nil
}
