package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
)

// RecategorizeRequest is the body of POST /api/v1/messages/{id}/recategorize.
type RecategorizeRequest struct {
	Target   string `json:"target"`
	Remember bool   `json:"remember"`
}

// RecategorizeResult is the response of POST /api/v1/messages/{id}/recategorize.
type RecategorizeResult struct {
	MessageID string                 `json:"message_id"`
	Target    string                 `json:"target"`
	Moved     bool                   `json:"moved"`
	Rule      *repository.SenderRule `json:"rule"`
}

// Recategorize changes a message's AI category or moves it to/from junk, and
// optionally saves a per-sender rule.
func (h *ActionHandler) Recategorize(w http.ResponseWriter, r *http.Request) *apiError {
	if h.Repo == nil || h.Store == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "actions are not configured")
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "message id is required")
	}
	var input RecategorizeRequest
	if !middleware.DecodeJSON(w, r, &input) {
		return nil
	}
	target := strings.ToLower(strings.TrimSpace(input.Target))
	if !repository.ValidSenderRuleTarget(target) {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "invalid recategorize target")
	}

	ctx := r.Context()
	userID := middleware.UserID(r)
	msg, err := h.Repo.GetMessage(ctx, userID, id)
	if err != nil {
		return actionError(err, "could not load message")
	}
	if input.Remember && repository.NormalizeSenderAddress(msg.FromAddress) == "" {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "这封信没有发件人地址，不能生成规则")
	}

	folderRole, err := h.messageFolderRole(ctx, userID, msg.AccountID, msg.FolderID)
	if err != nil {
		return actionError(err, "could not load message folder")
	}
	if folderRole == "sent" || folderRole == "drafts" || folderRole == "trash" {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "已发送/草稿/废纸篓里的信不能改分类")
	}

	moved := false
	if target == repository.SenderRuleJunk {
		if folderRole != "junk" {
			junkFolder, err := h.Repo.FolderByRole(ctx, userID, msg.AccountID, "junk")
			if errors.Is(err, repository.ErrNotFound) {
				return fail(http.StatusConflict, "NO_JUNK_FOLDER", "这个邮箱在服务器上没有垃圾邮件文件夹")
			}
			if err != nil {
				return actionError(err, "could not look up junk folder")
			}
			if err := h.Store.ApplyBatchAction(ctx, userID, []string{id}, "move", junkFolder.ID); err != nil {
				return actionError(err, "could not move message to junk")
			}
			moved = true
		}
	} else {
		if err := h.Repo.SetMessageAICategory(ctx, userID, id, target); err != nil {
			return actionError(err, "could not update message category")
		}
		if folderRole == "junk" {
			inboxFolder, err := h.Repo.FolderByRole(ctx, userID, msg.AccountID, "inbox")
			if errors.Is(err, repository.ErrNotFound) {
				return fail(http.StatusConflict, "NO_INBOX_FOLDER", "这个邮箱在服务器上没有收件箱文件夹")
			}
			if err != nil {
				return actionError(err, "could not look up inbox folder")
			}
			if err := h.Store.ApplyBatchAction(ctx, userID, []string{id}, "move", inboxFolder.ID); err != nil {
				return actionError(err, "could not move message to inbox")
			}
			moved = true
		}
	}

	var rule *repository.SenderRule
	if input.Remember {
		rule, err = h.Repo.UpsertSenderRule(ctx, userID, msg.FromAddress, target)
		if err != nil {
			return actionError(err, "could not save sender rule")
		}
	}

	if h.Wake != nil {
		h.Wake(userID, msg.AccountID)
	}
	h.Hub.Publish(events.Event{
		Type:   events.TypeMessageUpdated,
		UserID: userID,
		Data:   map[string]any{"message_ids": []string{id}, "action": "recategorize", "target": target},
	})
	detail, _ := json.Marshal(map[string]any{
		"target":       target,
		"remember":     input.Remember,
		"rule_created": rule != nil,
	})
	_, _ = h.Repo.InsertAuditLog(ctx, userID, repository.NewAuditLog{
		ActorType:  "user",
		ActorID:    userID,
		Action:     "mail.recategorized",
		TargetType: "message",
		TargetID:   id,
		DetailJSON: string(detail),
		IPAddress:  middleware.ClientIP(r),
	})

	middleware.WriteJSON(w, http.StatusOK, RecategorizeResult{
		MessageID: id,
		Target:    target,
		Moved:     moved,
		Rule:      rule,
	})
	return nil
}

// ListSenderRules returns all sender rules for the authenticated user.
func (h *ActionHandler) ListSenderRules(w http.ResponseWriter, r *http.Request) *apiError {
	if h.Repo == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "sender rules are not configured")
	}
	rules, err := h.Repo.ListSenderRules(r.Context(), middleware.UserID(r))
	if err != nil {
		return actionError(err, "could not list sender rules")
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"rules": rules})
	return nil
}

// DeleteSenderRule deletes one sender rule owned by the authenticated user.
func (h *ActionHandler) DeleteSenderRule(w http.ResponseWriter, r *http.Request) *apiError {
	if h.Repo == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "sender rules are not configured")
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "rule id is required")
	}
	ctx := r.Context()
	userID := middleware.UserID(r)
	target, err := h.Repo.DeleteSenderRule(ctx, userID, id)
	if err != nil {
		return actionError(err, "could not delete sender rule")
	}
	detail, _ := json.Marshal(map[string]any{"target": target})
	_, _ = h.Repo.InsertAuditLog(ctx, userID, repository.NewAuditLog{
		ActorType:  "user",
		ActorID:    userID,
		Action:     "mail.sender_rule_deleted",
		TargetType: "sender_rule",
		TargetID:   id,
		DetailJSON: string(detail),
		IPAddress:  middleware.ClientIP(r),
	})
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func (h *ActionHandler) messageFolderRole(ctx context.Context, userID, accountID, folderID string) (string, error) {
	folders, err := h.Repo.ListFoldersByAccount(ctx, userID, accountID)
	if err != nil {
		return "", err
	}
	for _, f := range folders {
		if f.ID == folderID {
			return f.Role, nil
		}
	}
	return "", repository.ErrNotFound
}
