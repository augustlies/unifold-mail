package imapengine

import (
	"context"
	"errors"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// SyncInbox updates only an initialized INBOX after an IDLE notification.
// A missing or uninitialized folder falls back to full discovery and sync.
func (w *SyncWorker) SyncInbox(ctx context.Context, userID, accountID string) error {
	if err := w.validate(userID, accountID); err != nil {
		return err
	}
	folder, err := w.repo.FolderByRole(ctx, userID, accountID, "inbox")
	if errors.Is(err, repository.ErrNotFound) {
		return w.SyncAccount(ctx, userID, accountID)
	}
	if err != nil {
		return err
	}
	if folder == nil || folder.UIDValidity <= 0 {
		return w.SyncAccount(ctx, userID, accountID)
	}
	return w.SyncFolderIncremental(ctx, userID, w.account, folder)
}
