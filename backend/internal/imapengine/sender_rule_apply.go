package imapengine

import (
	"context"
	"errors"
	"log/slog"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func (w *SyncWorker) applySenderRule(ctx context.Context, userID string, folder *repository.Folder, stored *repository.MessageHeader) {
	if folder == nil || stored == nil {
		return
	}
	if folder.Role != "inbox" && folder.Role != "junk" {
		return
	}
	if strings.TrimSpace(stored.FromAddress) == "" {
		return
	}
	rule, err := w.repo.MatchSenderRule(ctx, userID, stored.FromAddress)
	if err != nil {
		slog.Warn("imapengine: match sender rule failed", "err", err)
		return
	}
	if rule == nil {
		return
	}
	if rule.Target == "junk" {
		if folder.Role == "junk" {
			return
		}
		w.moveBySenderRule(ctx, userID, stored.AccountID, stored.ID, "junk")
		return
	}
	if err := w.repo.SetMessageAICategory(ctx, userID, stored.ID, rule.Target); err != nil {
		slog.Warn("imapengine: set message ai category by sender rule failed", "err", err)
		return
	}
	if folder.Role == "junk" {
		w.moveBySenderRule(ctx, userID, stored.AccountID, stored.ID, "inbox")
	}
}

func (w *SyncWorker) moveBySenderRule(ctx context.Context, userID, accountID, messageID, targetRole string) {
	targetFolder, err := w.repo.FolderByRole(ctx, userID, accountID, targetRole)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			if targetRole == "junk" {
				slog.Info("imapengine: no junk folder for sender rule")
			} else {
				slog.Info("imapengine: no target folder for sender rule", "role", targetRole)
			}
			return
		}
		slog.Warn("imapengine: lookup folder by role for sender rule failed", "role", targetRole, "err", err)
		return
	}
	if err := w.repo.ApplyBatchAction(ctx, userID, []string{messageID}, repository.ActionMove, targetFolder.ID); err != nil {
		slog.Warn("imapengine: apply sender rule move failed", "role", targetRole, "err", err)
	}
}
