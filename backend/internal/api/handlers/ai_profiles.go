package handlers

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/unifold-project/unifold/backend/internal/aiprovider"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const aiMaxProfileNameRunes = 64

type aiProfileRequest struct {
	Group    string  `json:"group"`
	Name     *string `json:"name"`
	Provider *string `json:"provider"`
	Preset   *string `json:"preset"`
	BaseURL  *string `json:"base_url"`
	Model    *string `json:"model"`
	APIKey   *string `json:"api_key"`
	Activate bool    `json:"activate"`
}

// registerProfiles mounts the saved-profile routes with the same chain as
// the other AI routes (human session, CSRF on writes, general limiter).
func (h *AIHandler) registerProfiles(mux *http.ServeMux, protect func(func(http.ResponseWriter, *http.Request) *apiError) http.Handler) {
	mux.Handle("GET /api/v1/ai/profiles", protect(h.ListProfiles))
	mux.Handle("POST /api/v1/ai/profiles", protect(h.CreateProfile))
	mux.Handle("PATCH /api/v1/ai/profiles/{id}", protect(h.UpdateProfile))
	mux.Handle("DELETE /api/v1/ai/profiles/{id}", protect(h.DeleteProfile))
	mux.Handle("POST /api/v1/ai/profiles/{id}/activate", protect(h.ActivateProfile))
	mux.Handle("POST /api/v1/ai/profiles/{id}/test", protect(h.TestProfile))
	mux.Handle("POST /api/v1/ai/profiles/{id}/copy", protect(h.CopyProfile))
	mux.Handle("POST /api/v1/ai/models", protect(h.ListModels))
}

// CreateProfile always adds a new profile; it never overwrites another one.
func (h *AIHandler) CreateProfile(w http.ResponseWriter, r *http.Request) *apiError {
	var req aiProfileRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	if req.Group != aiGroupClassify && req.Group != aiGroupTranslate {
		return aiInvalid("group 只能是 classify 或 translate")
	}
	userID := middleware.UserID(r)
	p := &repository.AIProfile{Group: req.Group}
	if apiErr := h.applyProfileRequest(r.Context(), userID, p, &req); apiErr != nil {
		return apiErr
	}
	created, err := h.Repo.CreateAIProfile(r.Context(), userID, p)
	if errors.Is(err, repository.ErrInvalidArgument) {
		return aiInvalid("每组最多保存 20 条配置")
	}
	if err != nil {
		return aiInternal()
	}
	if req.Activate {
		if err := h.Repo.ActivateAIProfile(r.Context(), userID, created.ID); err != nil {
			return aiInternal()
		}
	}
	h.profileAudit(r, "ai.profile_created", created, req.APIKey != nil && strings.TrimSpace(*req.APIKey) != "")
	middleware.WriteJSON(w, http.StatusCreated, h.profileView(r.Context(), userID, *created))
	return nil
}

// UpdateProfile changes the given fields; omitted ones stay. A new key is
// stored only when api_key is given; the active profile is synced into
// ai_settings by the repository.
func (h *AIHandler) UpdateProfile(w http.ResponseWriter, r *http.Request) *apiError {
	var req aiProfileRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	userID := middleware.UserID(r)
	p, apiErr := h.loadProfile(r.Context(), userID, r.PathValue("id"))
	if apiErr != nil {
		return apiErr
	}
	if apiErr := h.applyProfileRequest(r.Context(), userID, p, &req); apiErr != nil {
		return apiErr
	}
	if err := h.Repo.UpdateAIProfile(r.Context(), userID, p); err != nil {
		return profileError(err)
	}
	h.profileAudit(r, "ai.profile_updated", p, req.APIKey != nil && strings.TrimSpace(*req.APIKey) != "")
	middleware.WriteJSON(w, http.StatusOK, h.profileView(r.Context(), userID, *p))
	return nil
}

// DeleteProfile removes one profile; deleting the active one clears its group.
func (h *AIHandler) DeleteProfile(w http.ResponseWriter, r *http.Request) *apiError {
	userID := middleware.UserID(r)
	p, apiErr := h.loadProfile(r.Context(), userID, r.PathValue("id"))
	if apiErr != nil {
		return apiErr
	}
	if err := h.Repo.DeleteAIProfile(r.Context(), userID, p.ID); err != nil {
		return profileError(err)
	}
	h.profileAudit(r, "ai.profile_deleted", p, false)
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// applyProfileRequest validates req against p with the resolveGroup rules
// and writes the result (and a newly sealed key) into p.
func (h *AIHandler) applyProfileRequest(ctx context.Context, userID string, p *repository.AIProfile, req *aiProfileRequest) *apiError {
	stored := profileGroup(*p)
	stored.Configured = p.ID != ""
	update := &aiGroupUpdate{Provider: p.Provider, Preset: req.Preset, BaseURL: req.BaseURL,
		Model: req.Model, APIKey: req.APIKey}
	if req.Provider != nil {
		update.Provider = *req.Provider
	}
	next, key, apiErr := resolveGroup(p.Group, stored, update)
	if apiErr != nil {
		return apiErr
	}
	if req.Name != nil || p.Name == "" {
		name := ""
		if req.Name != nil {
			name = strings.TrimSpace(*req.Name)
		}
		if name == "" {
			name = defaultProfileName(next)
		}
		if utf8.RuneCountInString(name) > aiMaxProfileNameRunes {
			return aiInvalid("name 不能超过 64 个字符")
		}
		p.Name = name
	}
	p.Provider, p.Preset, p.BaseURL, p.Model = next.Provider, next.Preset, next.BaseURL, next.Model
	if next.EncryptedKey == "" {
		p.EncryptedKey, p.EncryptedDEK, p.KeyLast4 = "", "", ""
	}
	if key == "" {
		return nil
	}
	s, _, err := h.load(ctx, userID)
	if err != nil {
		return aiInternal()
	}
	enc, dek, ver, err := crypto.SealCredential(h.KEK, s.KeyVersion, []byte(key))
	if err != nil {
		return aiInternal()
	}
	p.EncryptedKey, p.EncryptedDEK, p.KeyVersion, p.KeyLast4 = enc, dek, ver, keyLast4(key)
	return nil
}

type aiModelsRequest struct {
	ProfileID string  `json:"profile_id"`
	Provider  string  `json:"provider"`
	BaseURL   *string `json:"base_url"`
	APIKey    *string `json:"api_key"`
}

// TestProfile runs the fixed connection test sample of TestSettings with one
// saved profile and stores the readable result on it. Not counted in the
// daily usage.
func (h *AIHandler) TestProfile(w http.ResponseWriter, r *http.Request) *apiError {
	userID := middleware.UserID(r)
	p, apiErr := h.loadProfile(r.Context(), userID, r.PathValue("id"))
	if apiErr != nil {
		return apiErr
	}
	cfg, apiErr := h.providerConfig(profileGroup(*p))
	if apiErr != nil {
		return apiErr
	}
	ctx, cancel := context.WithTimeout(r.Context(), aiTestTimeout)
	defer cancel()
	start := time.Now()
	err := runAITest(ctx, p.Group, cfg, h.HTTP)
	latency := time.Since(start).Milliseconds()
	ok, message := true, fmt.Sprintf("连接成功（%d 毫秒）", latency)
	if err != nil {
		ok, message = false, aiUpstream(err).message
	}
	now := time.Now
	if h.Now != nil {
		now = h.Now
	}
	if err := h.Repo.SetAIProfileTestResult(r.Context(), userID, p.ID, ok, message, now().UnixMilli()); err != nil {
		return profileError(err)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"ok": ok, "latency_ms": latency, "message": message})
	return nil
}

// runAITest classifies aiTestMail or translates the fixed test sentence.
func runAITest(ctx context.Context, group string, cfg aiprovider.Config, hc *http.Client) error {
	if group == aiGroupClassify {
		classifier, err := aiprovider.NewClassifier(cfg, hc)
		if err != nil {
			return err
		}
		_, err = classifier.Classify(ctx, aiTestMail)
		return err
	}
	translator, err := aiprovider.NewTranslator(cfg, hc)
	if err != nil {
		return err
	}
	_, _, err = translator.Translate(ctx, aiTestTranslateSubject, aiTestTranslateText,
		aiTargetLanguages[aiTestTranslateTarget])
	return err
}

// ListModels asks the provider for its model list, either with a saved
// profile (its stored key, only while the provider stays the same) or with
// the given provider, base_url and api_key.
func (h *AIHandler) ListModels(w http.ResponseWriter, r *http.Request) *apiError {
	var req aiModelsRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	cfg := aiprovider.Config{Provider: strings.TrimSpace(req.Provider)}
	if id := strings.TrimSpace(req.ProfileID); id != "" {
		p, apiErr := h.loadProfile(r.Context(), middleware.UserID(r), id)
		if apiErr != nil {
			return apiErr
		}
		stored, apiErr := h.providerConfig(profileGroup(*p))
		if apiErr != nil {
			return apiErr
		}
		if cfg.Provider == "" || cfg.Provider == stored.Provider {
			cfg = stored
		}
	}
	if _, ok := aiprovider.Lookup(cfg.Provider); !ok {
		return aiInvalid("provider 不是已知的供应商")
	}
	if req.BaseURL != nil {
		cfg.BaseURL = ""
		if raw := strings.TrimSpace(*req.BaseURL); raw != "" {
			clean, err := aiprovider.ValidateBaseURL(raw)
			if err != nil {
				return aiInvalid("base_url 必须是 http 或 https 地址")
			}
			cfg.BaseURL = clean
		}
	}
	if req.APIKey != nil && strings.TrimSpace(*req.APIKey) != "" {
		if len([]rune(strings.TrimSpace(*req.APIKey))) > aiMaxKeyRunes {
			return aiInvalid("api_key 不能超过 512 个字符")
		}
		cfg.APIKey = strings.TrimSpace(*req.APIKey)
	}
	ctx, cancel := context.WithTimeout(r.Context(), aiTestTimeout)
	defer cancel()
	models, err := aiprovider.ListModels(ctx, cfg, h.HTTP)
	if errors.Is(err, aiprovider.ErrUnknownProvider) {
		return aiInvalid("provider 不是已知的供应商")
	}
	if err != nil {
		return aiUpstream(err)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"models": models})
	return nil
}

func (h *AIHandler) loadProfile(ctx context.Context, userID, id string) (*repository.AIProfile, *apiError) {
	p, err := h.Repo.GetAIProfile(ctx, userID, strings.TrimSpace(id))
	if err != nil {
		return nil, profileError(err)
	}
	return p, nil
}

// profileAudit records non-secret fields only, never the key.
func (h *AIHandler) profileAudit(r *http.Request, action string, p *repository.AIProfile, keyChanged bool) {
	detail := groupAudit(profileGroup(*p))
	detail["group"], detail["key_changed"] = p.Group, keyChanged
	h.audit(r, action, detail)
}

func profileError(err error) *apiError {
	switch {
	case errors.Is(err, repository.ErrNotFound):
		return fail(http.StatusNotFound, "NOT_FOUND", "ai profile not found")
	case errors.Is(err, repository.ErrInvalidArgument):
		return aiInvalid("配置不合法")
	default:
		return aiInternal()
	}
}

func profileGroup(p repository.AIProfile) repository.AIGroupSettings {
	return repository.AIGroupSettings{Provider: p.Provider, Preset: p.Preset, BaseURL: p.BaseURL,
		Model: p.Model, EncryptedKey: p.EncryptedKey, EncryptedDEK: p.EncryptedDEK, Configured: true}
}

// defaultProfileName is the preset name, or the provider when there is none.
func defaultProfileName(g repository.AIGroupSettings) string {
	if g.Preset != "" {
		return g.Preset
	}
	return g.Provider
}

// keyLast4 is the last 4 characters of keys of at least aiKeyHintMinLength
// characters, "" otherwise, the same rule as the settings key_hint.
func keyLast4(key string) string {
	runes := []rune(key)
	if len(runes) < aiKeyHintMinLength {
		return ""
	}
	return string(runes[len(runes)-4:])
}
