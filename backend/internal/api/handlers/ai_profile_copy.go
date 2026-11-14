package handlers

import (
	"context"
	"errors"
	"net/http"

	"github.com/unifold-project/unifold/backend/internal/aiprovider"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

type aiProfileCopyRequest struct {
	Group    string `json:"group"`
	Activate bool   `json:"activate"`
}

// CopyProfile copies one of the caller's saved profiles into the other
// group. The key is opened and sealed again under a fresh DEK, so the new
// row never shares ciphertext with the source; the plaintext stays inside
// this request. Responds with the target group's list.
func (h *AIHandler) CopyProfile(w http.ResponseWriter, r *http.Request) *apiError {
	var req aiProfileCopyRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	if req.Group != aiGroupClassify && req.Group != aiGroupTranslate {
		return aiInvalid("group 只能是 classify 或 translate")
	}
	ctx, userID := r.Context(), middleware.UserID(r)
	src, apiErr := h.loadProfile(ctx, userID, r.PathValue("id"))
	if apiErr != nil {
		return apiErr
	}
	if src.Group == req.Group {
		return aiInvalid("这条配置已经在该组里")
	}
	f, ok := aiprovider.Lookup(src.Provider)
	if !ok {
		return aiInvalid("provider 不是已知的供应商")
	}
	if req.Group == aiGroupTranslate && f.Kind != aiprovider.KindChat {
		return aiInvalid("这个服务只会分类，不能用于翻译")
	}
	p := &repository.AIProfile{Group: req.Group, Name: src.Name, Provider: src.Provider,
		Preset: src.Preset, BaseURL: src.BaseURL, Model: src.Model}
	if apiErr := h.resealProfileKey(ctx, userID, src, p); apiErr != nil {
		return apiErr
	}
	created, err := h.Repo.CreateAIProfile(ctx, userID, p)
	if errors.Is(err, repository.ErrInvalidArgument) {
		return aiInvalid("每组最多保存 20 条配置")
	}
	if err != nil {
		return aiInternal()
	}
	if req.Activate {
		if err := h.Repo.ActivateAIProfile(ctx, userID, created.ID); err != nil {
			return aiInternal()
		}
	}
	detail := groupAudit(profileGroup(*created))
	detail["from_group"], detail["to_group"] = src.Group, created.Group
	h.audit(r, "ai.profile_copied", detail)
	return h.writeProfileList(w, r, created.Group)
}

// resealProfileKey opens src's key and seals it into dst with a new DEK.
// A keyless source leaves dst keyless. KeyLast4 is carried over as is.
func (h *AIHandler) resealProfileKey(ctx context.Context, userID string, src, dst *repository.AIProfile) *apiError {
	if src.EncryptedKey == "" || src.EncryptedDEK == "" {
		return nil
	}
	plain, err := crypto.OpenCredential(h.KEK, src.EncryptedKey, src.EncryptedDEK)
	if err != nil {
		return fail(http.StatusConflict, ErrCodeAINotConfigured, "已保存的 AI key 无法解开，请重新填写")
	}
	defer clear(plain)
	s, _, err := h.load(ctx, userID)
	if err != nil {
		return aiInternal()
	}
	enc, dek, ver, err := crypto.SealCredential(h.KEK, s.KeyVersion, plain)
	if err != nil {
		return aiInternal()
	}
	dst.EncryptedKey, dst.EncryptedDEK, dst.KeyVersion, dst.KeyLast4 = enc, dek, ver, src.KeyLast4
	return nil
}
