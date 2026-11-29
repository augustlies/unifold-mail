package api

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/emersion/go-imap/v2/imapclient"
	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
)

func (r *runtimeMailServices) PullSentFolder(ctx context.Context, userID, accountID, folderID string) (syncErr error) {
	ctx, observation := beginMailSyncObservation(ctx, accountID, false)
	defer func() { observation.finish(accountID, syncErr) }()

	lk := r.syncLock(accountID)
	lk.Lock()
	defer lk.Unlock()

	mgr, account, err := r.managerFor(ctx, userID, accountID)
	if err != nil {
		return err
	}
	folders, err := r.repo.ListFoldersByAccount(ctx, userID, accountID)
	if err != nil {
		return err
	}
	var folder *repository.Folder
	for i := range folders {
		if folders[i].ID == folderID {
			folder = &folders[i]
			break
		}
	}
	if folder == nil || folder.Role != "sent" {
		return repository.ErrNotFound
	}

	worker := r.newSyncWorker(ctx, userID, accountID, mgr, account)
	syncFolder := func() error {
		var syncErr error
		if folder.UIDValidity > 0 {
			syncErr = worker.SyncFolderIncremental(ctx, userID, account, folder)
		} else {
			syncErr = worker.SyncInitialFolder(ctx, userID, folder)
		}
		if syncErr == nil && r.backfiller != nil {
			r.backfiller.QueueNewMail(accountID)
		}
		return syncErr
	}
	if folder.UIDValidity <= 0 {
		return syncFolder()
	}

	deadline := time.Now().Add(2 * time.Second)
	for {
		uidValidity, uidNext, err := selectRemoteFolderState(ctx, mgr, folder.RemoteName)
		if err != nil {
			return err
		}
		if uidValidity != folder.UIDValidity || uidNext > folder.UIDNext || !time.Now().Before(deadline) {
			return syncFolder()
		}
		timer := time.NewTimer(100 * time.Millisecond)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}
}

func selectRemoteFolderState(ctx context.Context, mgr *imapengine.AccountConnManager, folderName string) (int64, int64, error) {
	var uidValidity, uidNext int64
	err := mgr.WithWorker(ctx, func(client *imapclient.Client) error {
		selected, err := client.Select(folderName, nil).Wait()
		if err != nil {
			return err
		}
		uidValidity, uidNext = int64(selected.UIDValidity), int64(selected.UIDNext)
		return nil
	})
	return uidValidity, uidNext, err
}

func (r *runtimeMailServices) enqueueBackgroundSync(userID, accountID string, full bool) {
	r.mu.Lock()
	state := r.backgroundSyncs[accountID]
	if state == nil {
		state = &backgroundSyncState{}
		r.backgroundSyncs[accountID] = state
	}
	start := state.request(full)
	r.mu.Unlock()
	if start {
		go r.runBackgroundSync(userID, accountID, state, full)
	}
}

func (r *runtimeMailServices) runBackgroundSync(userID, accountID string, state *backgroundSyncState, full bool) {
	for {
		ctx, cancel := context.WithTimeout(r.lifeCtx, handlers.ManualSyncTimeout)
		var err error
		if full {
			err = r.SyncAccount(ctx, userID, accountID)
		} else {
			err = r.syncInbox(ctx, userID, accountID)
		}
		cancel()
		if err == nil {
			r.publishNewMail(userID, accountID)
		} else if r.lifeCtx.Err() == nil || !errors.Is(err, context.Canceled) {
			slog.Warn("mail sync failed", "account", accountID, "err", err)
		}

		r.mu.Lock()
		again, nextFull := state.complete()
		if !again {
			delete(r.backgroundSyncs, accountID)
		}
		r.mu.Unlock()
		if !again {
			return
		}
		full = nextFull
	}
}

func (r *runtimeMailServices) syncInBackground(userID, accountID string) {
	ctx, cancel := context.WithTimeout(r.lifeCtx, handlers.ManualSyncTimeout)
	defer cancel()
	if r.SyncAccount(ctx, userID, accountID) == nil {
		r.publishNewMail(userID, accountID)
	}
}

func (r *runtimeMailServices) syncInbox(ctx context.Context, userID, accountID string) (syncErr error) {
	ctx, observation := beginMailSyncObservation(ctx, accountID, false)
	defer func() { observation.finish(accountID, syncErr) }()

	lk := r.syncLock(accountID)
	lk.Lock()
	defer lk.Unlock()

	mgr, account, err := r.managerFor(ctx, userID, accountID)
	if err != nil {
		return err
	}
	worker := r.newSyncWorker(ctx, userID, accountID, mgr, account)
	if err := worker.SyncInbox(ctx, userID, accountID); err != nil {
		return err
	}
	if _, err := imapengine.NewActionExecutor(r.repo, mgr, account).RunPendingActions(ctx, userID, accountID); err != nil {
		slog.Warn("mail action sync failed", "account", accountID, "err", err)
	}
	if r.backfiller != nil {
		r.backfiller.QueueNewMail(accountID)
	}
	return nil
}
