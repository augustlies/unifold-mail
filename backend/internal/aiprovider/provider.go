package aiprovider

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	StateMaxRunes      = 2000
	maxResponseBytes   = 1 << 20 // 1MB
	defaultHTTPTimeout = 30 * time.Second
)

var (
	ErrUnknownProvider = errors.New("aiprovider: unknown provider")
	ErrNotTranslator   = errors.New("aiprovider: provider does not support translation")
)

type Config struct {
	Provider string
	BaseURL  string
	APIKey   string
	Model    string
}

type Mail struct {
	FromName    string
	FromAddress string
	Subject     string
	Body        string
}

type Classification struct {
	Category   string
	Confidence float64
}

type Classifier interface {
	Classify(ctx context.Context, m Mail) (Classification, error)
}

type Translator interface {
	Translate(ctx context.Context, subject, text, targetLocale string) (outSubject, outText string, err error)
}

type Completer interface {
	Complete(ctx context.Context, system, user string, maxTokens int) (string, error)
}

type Kind int

const (
	KindChat Kind = iota
	KindDecision
)

type Factory struct {
	Name           string
	Kind           Kind
	DefaultBaseURL string
	KeyOptional    bool
	NewCompleter   func(Config, *http.Client) Completer
	NewClassifier  func(Config, *http.Client) Classifier
}

var (
	registryMu sync.RWMutex
	registry   = map[string]Factory{}
)

func Register(f Factory) {
	if f.Name == "" {
		panic("aiprovider: empty provider name")
	}
	registryMu.Lock()
	defer registryMu.Unlock()
	if _, exists := registry[f.Name]; exists {
		panic("aiprovider: duplicate provider " + f.Name)
	}
	registry[f.Name] = f
}

func Lookup(name string) (Factory, bool) {
	registryMu.RLock()
	defer registryMu.RUnlock()
	f, ok := registry[name]
	return f, ok
}

func Names() []string {
	registryMu.RLock()
	defer registryMu.RUnlock()
	names := make([]string, 0, len(registry))
	for k := range registry {
		names = append(names, k)
	}
	sort.Strings(names)
	return names
}

func resolveConfig(cfg Config, f Factory) Config {
	if strings.TrimSpace(cfg.BaseURL) == "" {
		cfg.BaseURL = f.DefaultBaseURL
	}
	cfg.BaseURL = strings.TrimRight(cfg.BaseURL, "/")
	return cfg
}

func NewClassifier(cfg Config, hc *http.Client) (Classifier, error) {
	f, ok := Lookup(cfg.Provider)
	if !ok {
		return nil, ErrUnknownProvider
	}
	cfg = resolveConfig(cfg, f)
	if f.Kind == KindChat {
		return &chatClassifier{completer: f.NewCompleter(cfg, hc)}, nil
	}
	return f.NewClassifier(cfg, hc), nil
}

func NewTranslator(cfg Config, hc *http.Client) (Translator, error) {
	f, ok := Lookup(cfg.Provider)
	if !ok {
		return nil, ErrUnknownProvider
	}
	if f.Kind != KindChat {
		return nil, ErrNotTranslator
	}
	cfg = resolveConfig(cfg, f)
	return &chatTranslator{completer: f.NewCompleter(cfg, hc)}, nil
}

func ValidateBaseURL(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return "", err
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return "", errors.New("aiprovider: base url scheme must be http or https")
	}
	if u.Host == "" {
		return "", errors.New("aiprovider: base url host is required")
	}
	return strings.TrimRight(u.String(), "/"), nil
}

var CategoryLabels = []string{"重要", "订阅推广", "账单订单", "验证码"}

var CategoryByLabel = map[string]string{
	"重要":   "important",
	"订阅推广": "promo",
	"账单订单": "billing",
	"验证码":  "otp",
}

var CategoryCriteria = map[string]string{
	"重要":   "需要本人关注的邮件：真人来信、需回复、工作学习通知、系统告警、账号安全通知（不含验证码）、新登录/异地登录提醒",
	"订阅推广": "营销广告、促销、新闻简报、订阅推送、社交平台动态，以及群发通知、社交平台动态与消息提醒、陌生人交友或引流、垃圾邮件",
	"账单订单": "付款收据、账单、订单、发货物流、退款",
	"验证码":  "邮件的主要目的是给出一次性验证码/登录码/动态码让本人输入；只是提到两步验证、提醒有新登录或安全事件的不算（归重要）",
}

const ClassifyQuestion = "这封邮件属于哪一类？"

func MailState(m Mail) string {
	s := fmt.Sprintf("发件人: %s %s\n主题: %s\n正文: %s", m.FromName, m.FromAddress, m.Subject, m.Body)
	if utf8.RuneCountInString(s) <= StateMaxRunes {
		return s
	}
	runes := []rune(s)
	return string(runes[:StateMaxRunes])
}

type UpstreamError struct {
	Status int
	Kind   string
}

func (e *UpstreamError) Error() string {
	if e.Status > 0 {
		return fmt.Sprintf("aiprovider: upstream %s (status %d)", e.Kind, e.Status)
	}
	return fmt.Sprintf("aiprovider: upstream %s", e.Kind)
}

func statusToKind(status int) string {
	switch status {
	case http.StatusUnauthorized, http.StatusForbidden:
		return "unauthorized"
	case http.StatusNotFound:
		return "not_found"
	case http.StatusTooManyRequests:
		return "rate_limited"
	default:
		return "upstream"
	}
}

func postJSON(ctx context.Context, hc *http.Client, endpoint string, headers map[string]string, body any, out any) error {
	payload, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	return doJSON(hc, req, out)
}

func doJSON(hc *http.Client, req *http.Request, out any) error {
	if hc == nil {
		hc = &http.Client{Timeout: defaultHTTPTimeout}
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
	if out != nil {
		if err := json.Unmarshal(raw, out); err != nil {
			return &UpstreamError{Status: resp.StatusCode, Kind: "bad_response"}
		}
	}
	return nil
}
