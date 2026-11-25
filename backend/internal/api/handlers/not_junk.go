package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
)

type notJunkResult struct {
	MessageID   string `json:"message_id"`
	Moved       bool   `json:"moved"`
	RuleRemoved bool   `json:"rule_removed"`
}

// NotJunk restores a junk message to its account's inbox without changing its category.
func (h *ActionHandler) NotJunk(w http.ResponseWriter, r *http.Request) *apiError {
	if h.Repo == nil || h.Store == nil {
		return fail(http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "actions are not configured")
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "message id is required")
	}
	ctx, userID := r.Context(), middleware.UserID(r)
	msg, err := h.Repo.GetMessage(ctx, userID, id)
	if err != nil {
		return actionError(err, "could not load message")
	}
	role, err := h.messageFolderRole(ctx, userID, msg.AccountID, msg.FolderID)
	if err != nil {
		return actionError(err, "could not load message folder")
	}
	if role != repository.SenderRuleJunk {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "message is not in a junk folder")
	}
	inbox, err := h.Repo.FolderByRole(ctx, userID, msg.AccountID, "inbox")
	if errors.Is(err, repository.ErrNotFound) {
		return fail(http.StatusConflict, "NO_INBOX_FOLDER", "这个邮箱在服务器上没有收件箱文件夹")
	}
	if err != nil {
		return actionError(err, "could not look up inbox folder")
	}
	if err := h.Store.ApplyBatchAction(ctx, userID, []string{id}, "move", inbox.ID); err != nil {
		return actionError(err, "could not move message to inbox")
	}
	removed, ruleErr := h.Repo.DeleteJunkSenderRule(ctx, userID, msg.FromAddress)
	if h.Wake != nil {
		h.Wake(userID, msg.AccountID)
	}
	h.Hub.Publish(events.Event{
		Type: events.TypeMessageUpdated, UserID: userID,
		Data: map[string]any{"message_ids": []string{id}, "action": "not_junk"},
	})
	detail, _ := json.Marshal(map[string]bool{"moved": true, "rule_removed": removed})
	_, _ = h.Repo.InsertAuditLog(ctx, userID, repository.NewAuditLog{
		ActorType: "user", ActorID: userID, Action: "mail.not_junk", TargetType: "message",
		TargetID: id, DetailJSON: string(detail), IPAddress: middleware.ClientIP(r),
	})
	if ruleErr != nil {
		return actionError(ruleErr, "could not remove junk sender rule")
	}
	middleware.WriteJSON(w, http.StatusOK, notJunkResult{MessageID: id, Moved: true, RuleRemoved: removed})
	return nil
}
