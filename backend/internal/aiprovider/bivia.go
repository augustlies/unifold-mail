package aiprovider

import (
	"context"
	"net/http"
	"strings"
)

const biviaQuestion = "这封邮件属于哪一类？重要=需要本人关注（真人来信、需回复、工作学习通知、系统告警、账号安全通知（不含验证码）、新登录/异地登录提醒）；订阅推广=营销、促销、简报、订阅推送，以及群发通知、社交平台动态与消息提醒、陌生人交友或引流、垃圾邮件；账单订单=收据、账单、订单、物流、退款；验证码=邮件的主要目的是给出一次性验证码/登录码/动态码让本人输入；只是提到两步验证、提醒有新登录或安全事件的不算（归重要）"

func init() {
	Register(Factory{
		Name:           "bivia",
		Kind:           KindDecision,
		DefaultBaseURL: "https://api.articul8.ai/bivia",
		NewClassifier:  newBiviaClassifier,
	})
}

type biviaClassifier struct {
	cfg Config
	hc  *http.Client
}

func newBiviaClassifier(cfg Config, hc *http.Client) Classifier {
	return &biviaClassifier{cfg: cfg, hc: hc}
}

type biviaRequest struct {
	State    string   `json:"state"`
	Question string   `json:"question"`
	Choices  []string `json:"choices"`
}

type biviaResponse struct {
	Status       string             `json:"status"`
	Abstain      bool               `json:"abstain"`
	Value        string             `json:"value"`
	Probability  float64            `json:"probability"`
	Distribution map[string]float64 `json:"distribution"`
}

func (c *biviaClassifier) Classify(ctx context.Context, m Mail) (Classification, error) {
	reqBody := biviaRequest{
		State:    MailState(m),
		Question: biviaQuestion,
		Choices:  []string{"重要", "订阅推广", "账单订单", "验证码"},
	}
	headers := map[string]string{
		"Authorization": "Bearer " + strings.TrimSpace(c.cfg.APIKey),
		"Content-Type":  "application/json",
	}
	var resp biviaResponse
	endpoint := c.cfg.BaseURL + "/choice"
	if err := postJSON(ctx, c.hc, endpoint, headers, reqBody, &resp); err != nil {
		return Classification{}, err
	}
	if resp.Status != "answered" || resp.Abstain {
		return Classification{Category: "other", Confidence: 0}, nil
	}
	cat, ok := CategoryByLabel[resp.Value]
	if !ok {
		return Classification{}, &UpstreamError{Kind: "bad_response"}
	}
	return Classification{
		Category:   cat,
		Confidence: resp.Probability,
	}, nil
}
