package aiprovider

import (
	"context"
	"net/http"
	"strings"
)

func init() {
	Register(Factory{
		Name:           "jev",
		Kind:           KindDecision,
		DefaultBaseURL: "https://api.typesafe.ai/v1",
		NewClassifier:  newJevClassifier,
	})
}

type jevClassifier struct {
	cfg Config
	hc  *http.Client
}

func newJevClassifier(cfg Config, hc *http.Client) Classifier {
	return &jevClassifier{cfg: cfg, hc: hc}
}

type jevQuestion struct {
	Type         string            `json:"type"`
	Instructions string            `json:"instructions"`
	Criteria     map[string]string `json:"criteria"`
}

type jevRequest struct {
	Model     string                 `json:"model"`
	State     string                 `json:"state"`
	Questions map[string]jevQuestion `json:"questions"`
}

type jevResponse struct {
	Answers struct {
		Cat struct {
			Choice     string  `json:"choice"`
			Confidence float64 `json:"confidence"`
		} `json:"cat"`
	} `json:"answers"`
}

func (c *jevClassifier) Classify(ctx context.Context, m Mail) (Classification, error) {
	model := strings.TrimSpace(c.cfg.Model)
	if model == "" {
		model = "jev-latest"
	}
	reqBody := jevRequest{
		Model: model,
		State: MailState(m),
		Questions: map[string]jevQuestion{
			"cat": {
				Type:         "choice",
				Instructions: ClassifyQuestion,
				Criteria:     CategoryCriteria,
			},
		},
	}
	headers := map[string]string{
		"Authorization": "Bearer " + strings.TrimSpace(c.cfg.APIKey),
		"Content-Type":  "application/json",
	}
	var resp jevResponse
	endpoint := c.cfg.BaseURL + "/systemone"
	if err := postJSON(ctx, c.hc, endpoint, headers, reqBody, &resp); err != nil {
		return Classification{}, err
	}
	cat, ok := CategoryByLabel[resp.Answers.Cat.Choice]
	if !ok {
		return Classification{}, &UpstreamError{Kind: "bad_response"}
	}
	return Classification{
		Category:   cat,
		Confidence: resp.Answers.Cat.Confidence,
	}, nil
}
