package handlers

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

type aiProfileTestView struct {
	OK      bool   `json:"ok"`
	At      int64  `json:"at"`
	Message string `json:"message"`
}

type aiProfileView struct {
	ID        string             `json:"id"`
	Name      string             `json:"name"`
	Provider  string             `json:"provider"`
	Preset    string             `json:"preset"`
	BaseURL   string             `json:"base_url"`
	Model     string             `json:"model"`
	KeyHint   string             `json:"key_hint"`
	LastTest  *aiProfileTestView `json:"last_test"`
	CreatedAt int64              `json:"created_at"`
	UpdatedAt int64              `json:"updated_at"`
}

type aiProfileListView struct {
	Group    string          `json:"group"`
	ActiveID string          `json:"active_id"`
	Profiles []aiProfileView `json:"profiles"`
}

// ListProfiles returns the saved profiles of ?group= and the active one.
func (h *AIHandler) ListProfiles(w http.ResponseWriter, r *http.Request) *apiError {
	group := strings.TrimSpace(r.URL.Query().Get("group"))
	if group != aiGroupClassify && group != aiGroupTranslate {
		return aiInvalid("group 只能是 classify 或 translate")
	}
	return h.writeProfileList(w, r, group)
}

// ActivateProfile makes one profile the active one of its group.
func (h *AIHandler) ActivateProfile(w http.ResponseWriter, r *http.Request) *apiError {
	userID := middleware.UserID(r)
	p, apiErr := h.loadProfile(r.Context(), userID, r.PathValue("id"))
	if apiErr != nil {
		return apiErr
	}
	if err := h.Repo.ActivateAIProfile(r.Context(), userID, p.ID); err != nil {
		return profileError(err)
	}
	h.profileAudit(r, "ai.profile_activated", p, false)
	return h.writeProfileList(w, r, p.Group)
}

// syncSettingsProfiles runs syncSettingsProfile for each group the legacy
// PUT /api/v1/ai/settings request changed.
func (h *AIHandler) syncSettingsProfiles(ctx context.Context, userID string, old repository.AISettings, next *repository.AISettings, req aiSettingsUpdate) *apiError {
	if req.Classify != nil {
		if apiErr := h.syncSettingsProfile(ctx, userID, aiGroupClassify, old.Classify, next.Classify, next.KeyVersion); apiErr != nil {
			return apiErr
		}
	}
	if req.Translate != nil {
		return h.syncSettingsProfile(ctx, userID, aiGroupTranslate, old.Translate, next.Translate, next.KeyVersion)
	}
	return nil
}

// syncSettingsProfile keeps the saved profiles in step with the legacy
// PUT /api/v1/ai/settings: a changed group edits the active profile (found
// with the old group values), or adds a new active one when there is none.
func (h *AIHandler) syncSettingsProfile(ctx context.Context, userID, group string, old, next repository.AIGroupSettings, keyVersion int) *apiError {
	p, err := h.findActiveProfile(ctx, userID, group, old)
	if err != nil {
		return aiInternal()
	}
	key, err := h.openKey(next)
	if err != nil {
		return aiInternal()
	}
	if p == nil {
		p = &repository.AIProfile{Group: group, Name: defaultProfileName(next)}
	}
	p.Provider, p.Preset, p.BaseURL, p.Model = next.Provider, next.Preset, next.BaseURL, next.Model
	p.EncryptedKey, p.EncryptedDEK, p.KeyVersion, p.KeyLast4 = next.EncryptedKey, next.EncryptedDEK, keyVersion, keyLast4(key)
	if p.ID != "" {
		if err := h.Repo.UpdateAIProfile(ctx, userID, p); err != nil {
			return aiInternal()
		}
		return nil
	}
	created, err := h.Repo.CreateAIProfile(ctx, userID, p)
	if errors.Is(err, repository.ErrInvalidArgument) {
		return aiInvalid("每组最多保存 20 条配置，请先删除一条")
	}
	if err != nil {
		return aiInternal()
	}
	if err := h.Repo.ActivateAIProfile(ctx, userID, created.ID); err != nil {
		return aiInternal()
	}
	return nil
}

// findActiveProfile returns the profile currently copied into group g, or
// nil. A profile with a key is matched by its key ciphertext, which is
// unique and stays the same through master key rotation (only the DEK is
// rewrapped); a keyless one by provider, preset, base_url and model.
func (h *AIHandler) findActiveProfile(ctx context.Context, userID, group string, g repository.AIGroupSettings) (*repository.AIProfile, error) {
	if !g.Configured {
		return nil, nil
	}
	list, err := h.Repo.ListAIProfiles(ctx, userID, group)
	if err != nil {
		return nil, err
	}
	for i := range list {
		p := list[i]
		if g.EncryptedKey != "" && p.EncryptedKey == g.EncryptedKey {
			return &p, nil
		}
		if g.EncryptedKey == "" && p.EncryptedKey == "" && p.Provider == g.Provider &&
			p.Preset == g.Preset && p.BaseURL == g.BaseURL && p.Model == g.Model {
			return &p, nil
		}
	}
	return nil, nil
}

func (h *AIHandler) writeProfileList(w http.ResponseWriter, r *http.Request, group string) *apiError {
	ctx, userID := r.Context(), middleware.UserID(r)
	s, _, err := h.load(ctx, userID)
	if err != nil {
		return aiInternal()
	}
	g := s.Classify
	if group == aiGroupTranslate {
		g = s.Translate
	}
	active, err := h.findActiveProfile(ctx, userID, group, g)
	if err != nil {
		return aiInternal()
	}
	list, err := h.Repo.ListAIProfiles(ctx, userID, group)
	if err != nil {
		return aiInternal()
	}
	out := aiProfileListView{Group: group, Profiles: make([]aiProfileView, 0, len(list))}
	if active != nil {
		out.ActiveID = active.ID
	}
	for _, p := range list {
		out.Profiles = append(out.Profiles, h.profileView(ctx, userID, p))
	}
	middleware.WriteJSON(w, http.StatusOK, out)
	return nil
}

// profileView never carries key material; key_last4 is back-filled once
// from the ciphertext when a migrated profile has none yet.
func (h *AIHandler) profileView(ctx context.Context, userID string, p repository.AIProfile) aiProfileView {
	view := aiProfileView{ID: p.ID, Name: p.Name, Provider: p.Provider, Preset: p.Preset,
		BaseURL: p.BaseURL, Model: p.Model, CreatedAt: p.CreatedAt, UpdatedAt: p.UpdatedAt}
	if p.LastTestOK != nil && p.LastTestAt != nil {
		view.LastTest = &aiProfileTestView{OK: *p.LastTestOK, At: *p.LastTestAt, Message: p.LastTestMessage}
	}
	if p.EncryptedKey == "" {
		return view
	}
	if p.KeyLast4 == "" {
		if key, err := h.openKey(profileGroup(p)); err == nil && keyLast4(key) != "" {
			p.KeyLast4 = keyLast4(key)
			_ = h.Repo.SetAIProfileKeyLast4(ctx, userID, p.ID, p.KeyLast4)
		}
	}
	view.KeyHint = "…" + p.KeyLast4
	return view
}
