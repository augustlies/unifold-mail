package handlers

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/unifold-project/unifold/backend/internal/aiprovider"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// AI settings error codes (docs/openapi.yaml, tag ai).
const (
	ErrCodeInvalidAISettings = "INVALID_AI_SETTINGS"
	ErrCodeAIUpstream        = "AI_UPSTREAM_ERROR"
	ErrCodeAINotConfigured   = "AI_NOT_CONFIGURED"
	ErrCodeAIDailyLimit      = "AI_DAILY_LIMIT"
)

const (
	aiGroupClassify  = "classify"
	aiGroupTranslate = "translate"
	// Defaults of a user without a row, same as the ai_settings column defaults.
	defaultClassifyProvider  = "jev"
	defaultTranslateProvider = "openai"
	aiMaxModelRunes          = 128
	aiMaxKeyRunes            = 512
	aiMaxPresetRunes         = 64
	aiMaxDailyLimit          = 5000
	aiDefaultLimit           = 500
	aiKeyHintMinLength       = 8 // shorter keys get a bare "…" so the hint never shows most of a key
)

// beijing is the zone of ai_usage.day (北京时间日期).
var beijing = time.FixedZone("CST", 8*3600)

// AIHandler serves the AI provider settings and the message translation.
// Every route is human sessions only (gy_pat_ Agent tokens get 401) and the
// providers are reached only through the aiprovider registry, so no vendor
// name or address appears here. API keys are sealed with the KEK and never
// leave the server; responses only carry a "…" + last 4 characters hint.
type AIHandler struct {
	Repo    *repository.Repository
	KEK     []byte
	Auth    *middleware.Authenticator
	Reader  MessageReader // the same on-demand body reader as MessageHandler
	HTTP    *http.Client  // nil uses the aiprovider default client
	Now     func() time.Time
	Limiter *middleware.Limiter
}

// NewAIHandler wires the handler with the general rate limiter.
func NewAIHandler(repo *repository.Repository, kek []byte, auth *middleware.Authenticator, reader MessageReader) *AIHandler {
	return &AIHandler{Repo: repo, KEK: kek, Auth: auth, Reader: reader,
		Now: time.Now, Limiter: middleware.NewGeneralLimiter()}
}

// RegisterProtected mounts the AI routes behind the session middleware (CSRF on writes).
func (h *AIHandler) RegisterProtected(mux *http.ServeMux) {
	protect := func(fn func(http.ResponseWriter, *http.Request) *apiError) http.Handler {
		return h.Auth.Middleware(h.Limiter.Middleware(handle(fn)))
	}
	mux.Handle("GET /api/v1/ai/providers", protect(h.Providers))
	mux.Handle("GET /api/v1/ai/catalog", protect(h.Catalog))
	mux.Handle("GET /api/v1/ai/catalog/{id}/models", protect(h.CatalogModels))
	mux.Handle("GET /api/v1/ai/settings", protect(h.GetSettings))
	mux.Handle("PUT /api/v1/ai/settings", protect(h.UpdateSettings))
	mux.Handle("DELETE /api/v1/ai/settings", protect(h.DeleteSettings))
	mux.Handle("POST /api/v1/ai/settings/test", protect(h.TestSettings))
	mux.Handle("POST /api/v1/messages/{id}/translate", protect(h.TranslateMessage))
	mux.Handle("GET /api/v1/ai/reclassify/estimate", protect(h.EstimateReclassify))
	mux.Handle("POST /api/v1/ai/reclassify", protect(h.StartReclassify))
	mux.Handle("GET /api/v1/ai/reclassify", protect(h.GetReclassify))
	mux.Handle("DELETE /api/v1/ai/reclassify", protect(h.StopReclassify))
	h.registerProfiles(mux, protect)
}

type aiGroupView struct {
	Configured bool   `json:"configured"`
	Provider   string `json:"provider"`
	Preset     string `json:"preset"`
	BaseURL    string `json:"base_url"`
	Model      string `json:"model"`
	KeyHint    string `json:"key_hint"`
}

type aiSettingsView struct {
	Classify        aiGroupView `json:"classify"`
	Translate       aiGroupView `json:"translate"`
	ClassifyEnabled bool        `json:"classify_enabled"`
	DailyLimit      int         `json:"daily_limit"`
	UsedToday       int         `json:"used_today"`
}

type aiGroupUpdate struct {
	Provider string  `json:"provider"`
	Preset   *string `json:"preset"`
	BaseURL  *string `json:"base_url"`
	Model    *string `json:"model"`
	APIKey   *string `json:"api_key"`
}

type aiSettingsUpdate struct {
	Classify        *aiGroupUpdate `json:"classify"`
	Translate       *aiGroupUpdate `json:"translate"`
	ClassifyEnabled *bool          `json:"classify_enabled"`
	DailyLimit      *int           `json:"daily_limit"`
}

// GetSettings returns both groups without any key material.
func (h *AIHandler) GetSettings(w http.ResponseWriter, r *http.Request) *apiError {
	s, _, err := h.load(r.Context(), middleware.UserID(r))
	if err != nil {
		return aiInternal()
	}
	return h.writeSettings(w, r, s)
}

// UpdateSettings validates and stores the given groups; omitted groups and
// fields keep their stored values.
func (h *AIHandler) UpdateSettings(w http.ResponseWriter, r *http.Request) *apiError {
	var req aiSettingsUpdate
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	userID := middleware.UserID(r)
	s, _, err := h.load(r.Context(), userID)
	if err != nil {
		return aiInternal()
	}
	old := *s
	classifyChanged, apiErr := h.applyGroup(aiGroupClassify, &s.Classify, req.Classify, s.KeyVersion)
	if apiErr != nil {
		return apiErr
	}
	translateChanged, apiErr := h.applyGroup(aiGroupTranslate, &s.Translate, req.Translate, s.KeyVersion)
	if apiErr != nil {
		return apiErr
	}
	if req.DailyLimit != nil {
		if *req.DailyLimit < 1 || *req.DailyLimit > aiMaxDailyLimit {
			return aiInvalid("daily_limit 必须在 1 到 5000 之间")
		}
		s.DailyLimit = *req.DailyLimit
	}
	if req.ClassifyEnabled != nil {
		if *req.ClassifyEnabled && !s.Classify.Configured {
			return aiInvalid("classify_enabled：先配置并保存「分类」组才能开启自动分类")
		}
		s.ClassifyEnabled = *req.ClassifyEnabled
	}
	if apiErr := h.syncSettingsProfiles(r.Context(), userID, old, s, req); apiErr != nil {
		return apiErr
	}
	if err := h.Repo.UpsertAISettings(r.Context(), userID, s); err != nil {
		return aiInternal()
	}
	h.audit(r, "ai.settings_updated", map[string]any{
		"classify": groupAudit(s.Classify), "translate": groupAudit(s.Translate),
		"classify_enabled": s.ClassifyEnabled, "daily_limit": s.DailyLimit,
		"classify_key_changed": classifyChanged, "translate_key_changed": translateChanged})
	return h.writeSettings(w, r, s)
}

// DeleteSettings clears one group (?group=classify|translate) or both.
func (h *AIHandler) DeleteSettings(w http.ResponseWriter, r *http.Request) *apiError {
	group := strings.TrimSpace(r.URL.Query().Get("group"))
	if group != "" && group != aiGroupClassify && group != aiGroupTranslate {
		return aiInvalid("group 只能是 classify 或 translate")
	}
	userID := middleware.UserID(r)
	s, exists, err := h.load(r.Context(), userID)
	if err != nil {
		return aiInternal()
	}
	if group != aiGroupTranslate {
		s.Classify = repository.AIGroupSettings{Provider: defaultClassifyProvider}
		s.ClassifyEnabled = false
	}
	if group != aiGroupClassify {
		s.Translate = repository.AIGroupSettings{Provider: defaultTranslateProvider}
	}
	switch {
	case !exists:
	case !s.Classify.Configured && !s.Translate.Configured:
		if err := h.Repo.DeleteAISettings(r.Context(), userID); err != nil && !errors.Is(err, repository.ErrNotFound) {
			return aiInternal()
		}
	default:
		if err := h.Repo.UpsertAISettings(r.Context(), userID, s); err != nil {
			return aiInternal()
		}
	}
	h.audit(r, "ai.settings_deleted", map[string]any{"group": group})
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// load returns the stored row, or the defaults when the user has none yet.
func (h *AIHandler) load(ctx context.Context, userID string) (*repository.AISettings, bool, error) {
	s, err := h.Repo.GetAISettings(ctx, userID)
	if errors.Is(err, repository.ErrNotFound) {
		return &repository.AISettings{UserID: userID, KeyVersion: crypto.DefaultKeyVersion,
			DailyLimit: aiDefaultLimit,
			Classify:   repository.AIGroupSettings{Provider: defaultClassifyProvider},
			Translate:  repository.AIGroupSettings{Provider: defaultTranslateProvider}}, false, nil
	}
	return s, err == nil, err
}

// applyGroup validates one group update, seals a new key and writes the
// result into g. It reports whether a new key was stored.
func (h *AIHandler) applyGroup(name string, g *repository.AIGroupSettings, up *aiGroupUpdate, keyVersion int) (bool, *apiError) {
	if up == nil {
		return false, nil
	}
	next, key, apiErr := resolveGroup(name, *g, up)
	if apiErr != nil {
		return false, apiErr
	}
	if key != "" {
		enc, dek, _, err := crypto.SealCredential(h.KEK, keyVersion, []byte(key))
		if err != nil {
			return false, aiInternal()
		}
		next.EncryptedKey, next.EncryptedDEK = enc, dek
	}
	*g = next
	return key != "", nil
}

// resolveGroup checks one group update against the registry and returns the
// merged group (Configured set) plus the new plaintext key, "" when the
// stored key stays. A changed provider without a new key drops the stored
// key, so a key is never sent to another provider by accident.
func resolveGroup(name string, g repository.AIGroupSettings, up *aiGroupUpdate) (repository.AIGroupSettings, string, *apiError) {
	provider := strings.TrimSpace(up.Provider)
	f, ok := aiprovider.Lookup(provider)
	if !ok {
		return g, "", aiInvalid(name + ".provider 不是已知的供应商")
	}
	if name == aiGroupTranslate && f.Kind != aiprovider.KindChat {
		return g, "", aiInvalid("translate.provider 只能选聊天模型")
	}
	fresh := provider != g.Provider || !g.Configured
	g.Provider = provider
	if up.Preset != nil {
		g.Preset = strings.TrimSpace(*up.Preset)
		if utf8.RuneCountInString(g.Preset) > aiMaxPresetRunes {
			return g, "", aiInvalid(name + ".preset 不能超过 64 个字符")
		}
	}
	if up.BaseURL != nil {
		g.BaseURL = ""
		if raw := strings.TrimSpace(*up.BaseURL); raw != "" {
			clean, err := aiprovider.ValidateBaseURL(raw)
			if err != nil {
				return g, "", aiInvalid(name + ".base_url 必须是 http 或 https 地址")
			}
			g.BaseURL = clean
		}
	}
	if up.Model != nil {
		g.Model = strings.TrimSpace(*up.Model)
	}
	if apiErr := checkModel(name, f, g.Model); apiErr != nil {
		return g, "", apiErr
	}
	key := ""
	if up.APIKey != nil {
		key = strings.TrimSpace(*up.APIKey)
	}
	switch {
	case key != "":
		if utf8.RuneCountInString(key) > aiMaxKeyRunes {
			return g, "", aiInvalid(name + ".api_key 不能超过 512 个字符")
		}
	case fresh && !f.KeyOptional:
		return g, "", aiInvalid(name + ".api_key 必填（换了供应商或首次配置）")
	case fresh:
		g.EncryptedKey, g.EncryptedDEK = "", ""
	}
	g.Configured = true
	return g, key, nil
}

func (h *AIHandler) writeSettings(w http.ResponseWriter, r *http.Request, s *repository.AISettings) *apiError {
	used, err := h.Repo.AIUsageToday(r.Context(), middleware.UserID(r), h.today())
	if err != nil {
		return aiInternal()
	}
	middleware.WriteJSON(w, http.StatusOK, aiSettingsView{
		Classify: h.groupView(s.Classify), Translate: h.groupView(s.Translate),
		ClassifyEnabled: s.ClassifyEnabled, DailyLimit: s.DailyLimit, UsedToday: used})
	return nil
}
