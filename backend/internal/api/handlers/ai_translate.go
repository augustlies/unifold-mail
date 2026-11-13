package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/unifold-project/unifold/backend/internal/aiprovider"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const (
	aiTestTimeout      = 30 * time.Second
	aiTranslateTimeout = 60 * time.Second
)

// aiTestMail is the fixed sample of the classify connection test.
var aiTestMail = aiprovider.Mail{FromName: "Unifold", FromAddress: "no-reply@example.com",
	Subject: "【测试】登录验证码", Body: "您的验证码是 482913，10 分钟内有效。"}

const (
	aiTestTranslateSubject = "测试"
	aiTestTranslateText    = "你好，这是一条用来测试翻译服务的短句。"
	aiTestTranslateTarget  = "en-US"
)

// aiTargetLanguages maps the accepted target locales to the language name
// put into the translation prompt.
var aiTargetLanguages = map[string]string{"zh-CN": "简体中文", "en-US": "英文（English）"}

type aiTestRequest struct {
	Group    string  `json:"group"`
	Provider *string `json:"provider"`
	BaseURL  *string `json:"base_url"`
	Model    *string `json:"model"`
	APIKey   *string `json:"api_key"`
}

type aiTranslateRequest struct {
	TargetLocale string `json:"target_locale"`
}

// TestSettings calls the provider once with a fixed sample. Omitted fields use
// the stored group; the stored key is reused only for the same provider. The
// call is not counted in the daily usage.
func (h *AIHandler) TestSettings(w http.ResponseWriter, r *http.Request) *apiError {
	var req aiTestRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	if req.Group != aiGroupClassify && req.Group != aiGroupTranslate {
		return aiInvalid("group 只能是 classify 或 translate")
	}
	s, _, err := h.load(r.Context(), middleware.UserID(r))
	if err != nil {
		return aiInternal()
	}
	stored := s.Classify
	if req.Group == aiGroupTranslate {
		stored = s.Translate
	}
	update := &aiGroupUpdate{Provider: stored.Provider, BaseURL: req.BaseURL, Model: req.Model, APIKey: req.APIKey}
	if req.Provider != nil {
		update.Provider = *req.Provider
	}
	draft, key, apiErr := resolveGroup(req.Group, stored, update)
	if apiErr != nil {
		return apiErr
	}
	cfg, apiErr := h.providerConfig(draft)
	if apiErr != nil {
		return apiErr
	}
	if key != "" {
		cfg.APIKey = key
	}
	ctx, cancel := context.WithTimeout(r.Context(), aiTestTimeout)
	defer cancel()
	start := time.Now()
	if req.Group == aiGroupClassify {
		classifier, err := aiprovider.NewClassifier(cfg, h.HTTP)
		if err != nil {
			return aiInvalid("classify.provider 不是已知的供应商")
		}
		result, err := classifier.Classify(ctx, aiTestMail)
		if err != nil {
			return aiUpstream(err)
		}
		middleware.WriteJSON(w, http.StatusOK, map[string]any{"ok": true,
			"latency_ms": time.Since(start).Milliseconds(),
			"category":   result.Category, "confidence": result.Confidence})
		return nil
	}
	translator, err := aiprovider.NewTranslator(cfg, h.HTTP)
	if err != nil {
		return aiInvalid("translate.provider 只能选聊天模型")
	}
	_, sample, err := translator.Translate(ctx, aiTestTranslateSubject, aiTestTranslateText,
		aiTargetLanguages[aiTestTranslateTarget])
	if err != nil {
		return aiUpstream(err)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"ok": true,
		"latency_ms": time.Since(start).Milliseconds(), "sample": sample})
	return nil
}

// TranslateMessage translates one message with the translate group only. The
// result is returned, never stored, and the original stays unchanged.
func (h *AIHandler) TranslateMessage(w http.ResponseWriter, r *http.Request) *apiError {
	messageID := strings.TrimSpace(r.PathValue("id"))
	var req aiTranslateRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	language, ok := aiTargetLanguages[req.TargetLocale]
	if messageID == "" || !ok {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "target_locale must be zh-CN or en-US")
	}
	userID := middleware.UserID(r)
	s, _, err := h.load(r.Context(), userID)
	if err != nil {
		return aiInternal()
	}
	if !s.Translate.Configured {
		return fail(http.StatusConflict, ErrCodeAINotConfigured, "还没有配置翻译服务")
	}
	day := h.today()
	used, err := h.Repo.AIUsageToday(r.Context(), userID, day)
	if err != nil {
		return aiInternal()
	}
	if used >= s.DailyLimit {
		return fail(http.StatusTooManyRequests, ErrCodeAIDailyLimit, "今天的 AI 调用次数用完了")
	}
	if h.Reader == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "mail reading is not configured")
	}
	msg, err := h.Reader.GetMessage(r.Context(), userID, messageID)
	if err != nil {
		return messageError(err, "could not load the message")
	}
	plain, html, err := h.Reader.EnsureMessageBody(r.Context(), userID, messageID)
	if err != nil {
		return messageError(err, "could not load the message body")
	}
	cfg, apiErr := h.providerConfig(s.Translate)
	if apiErr != nil {
		return apiErr
	}
	translator, err := aiprovider.NewTranslator(cfg, h.HTTP)
	if err != nil {
		return fail(http.StatusConflict, ErrCodeAINotConfigured, "翻译组的供应商不可用，请重新配置")
	}
	segTr, ok := translator.(aiprovider.SegmentTranslator)
	if !ok {
		return fail(http.StatusConflict, ErrCodeAINotConfigured, "翻译组的供应商不可用，请重新配置")
	}
	planned := estimateTranslateBatches(html, plain, msg.Subject)
	if used+planned > s.DailyLimit {
		return fail(http.StatusTooManyRequests, ErrCodeAIDailyLimit, "今天的 AI 调用次数用完了")
	}
	ctx, cancel := context.WithTimeout(r.Context(), aiTranslateTimeout)
	defer cancel()
	var errUsage = errors.New("increment usage")
	subject, outHTML, outText, _, err := translateBody(ctx, segTr, msg.Subject, html, plain, language, func() error {
		if _, incErr := h.Repo.IncrementAIUsage(r.Context(), userID, day); incErr != nil {
			return errUsage
		}
		return nil
	})
	if err != nil {
		if errors.Is(err, errUsage) {
			return aiInternal()
		}
		return aiUpstream(err)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"message_id":    msg.ID,
		"target_locale": req.TargetLocale,
		"subject":       subject,
		"html":          outHTML,
		"text":          outText,
	})
	return nil
}

// providerConfig turns a stored group into an aiprovider config with its key.
func (h *AIHandler) providerConfig(g repository.AIGroupSettings) (aiprovider.Config, *apiError) {
	key, err := h.openKey(g)
	if err != nil {
		return aiprovider.Config{}, fail(http.StatusConflict, ErrCodeAINotConfigured,
			"已保存的 AI key 无法解开，请重新填写")
	}
	return aiprovider.Config{Provider: g.Provider, BaseURL: g.BaseURL, APIKey: key, Model: g.Model}, nil
}

// aiUpstream maps a provider failure onto 502 with a readable reason; the
// upstream response text is never passed through.
func aiUpstream(err error) *apiError {
	kind := "upstream"
	var upstream *aiprovider.UpstreamError
	switch {
	case errors.As(err, &upstream):
		kind = upstream.Kind
	case errors.Is(err, context.DeadlineExceeded):
		kind = "timeout"
	}
	reasons := map[string]string{
		"unauthorized": "AI 服务拒绝了这个 key",
		"not_found":    "找不到这个模型或地址",
		"rate_limited": "AI 服务限流",
		"timeout":      "连接超时",
		"bad_response": "AI 返回的内容看不懂",
		"network":      "连不上 AI 服务",
	}
	reason, ok := reasons[kind]
	if !ok {
		reason = "AI 服务出错"
	}
	return fail(http.StatusBadGateway, ErrCodeAIUpstream, reason)
}

// checkModel requires a 1–128 character model for chat providers; decision
// providers may leave it empty.
func checkModel(name string, f aiprovider.Factory, model string) *apiError {
	n := utf8.RuneCountInString(model)
	if n > aiMaxModelRunes || (f.Kind == aiprovider.KindChat && n == 0) {
		return aiInvalid(name + ".model 需要 1 到 128 个字符")
	}
	return nil
}

type aiProviderView struct {
	Name           string `json:"name"`
	Kind           string `json:"kind"`
	DefaultBaseURL string `json:"default_base_url"`
	KeyOptional    bool   `json:"key_optional"`
}

// Providers lists the registered providers so the client can validate presets.
func (h *AIHandler) Providers(w http.ResponseWriter, _ *http.Request) *apiError {
	out := []aiProviderView{}
	for _, name := range aiprovider.Names() {
		f, _ := aiprovider.Lookup(name)
		kind := "chat"
		if f.Kind == aiprovider.KindDecision {
			kind = "decision"
		}
		out = append(out, aiProviderView{Name: f.Name, Kind: kind,
			DefaultBaseURL: f.DefaultBaseURL, KeyOptional: f.KeyOptional})
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"providers": out})
	return nil
}

// openKey decrypts the stored key of one group; "" when none is stored.
func (h *AIHandler) openKey(g repository.AIGroupSettings) (string, error) {
	if g.EncryptedKey == "" || g.EncryptedDEK == "" {
		return "", nil
	}
	plain, err := crypto.OpenCredential(h.KEK, g.EncryptedKey, g.EncryptedDEK)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}

func (h *AIHandler) today() string {
	now := time.Now
	if h.Now != nil {
		now = h.Now
	}
	return now().In(beijing).Format("2006-01-02")
}

// groupAudit keeps only non-secret fields: provider, preset, base_url host, model.
func groupAudit(g repository.AIGroupSettings) map[string]any {
	host := ""
	if u, err := url.Parse(g.BaseURL); err == nil {
		host = u.Host
	}
	return map[string]any{"provider": g.Provider, "preset": g.Preset,
		"base_url_host": host, "model": g.Model}
}

func (h *AIHandler) audit(r *http.Request, action string, detail map[string]any) {
	raw, err := json.Marshal(detail)
	if err != nil {
		raw = []byte("{}")
	}
	_, _ = h.Repo.InsertAuditLog(r.Context(), middleware.UserID(r), repository.NewAuditLog{
		ActorType: repository.ActorUser, Action: action, TargetType: "ai_settings",
		IPAddress: middleware.ClientIP(r), DetailJSON: string(raw)})
}

func aiInvalid(message string) *apiError {
	return fail(http.StatusBadRequest, ErrCodeInvalidAISettings, message)
}

func aiInternal() *apiError {
	return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not access AI settings")
}

// groupView shows one group with a key hint, never the key.
func (h *AIHandler) groupView(g repository.AIGroupSettings) aiGroupView {
	view := aiGroupView{Configured: g.Configured, Provider: g.Provider, Preset: g.Preset,
		BaseURL: g.BaseURL, Model: g.Model}
	if key, err := h.openKey(g); err == nil && key != "" {
		view.KeyHint = "…"
		if runes := []rune(key); len(runes) >= aiKeyHintMinLength {
			view.KeyHint += string(runes[len(runes)-4:])
		}
	}
	return view
}
