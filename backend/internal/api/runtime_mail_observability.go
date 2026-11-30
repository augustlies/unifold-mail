package api

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
)

type mailSyncObservationKey struct{}

type mailSyncObservation struct {
	startedAt  time.Time
	mu         sync.Mutex
	firstBatch bool
}

func beginMailSyncObservation(ctx context.Context, accountID string, full bool) (context.Context, *mailSyncObservation) {
	if observation, ok := ctx.Value(mailSyncObservationKey{}).(*mailSyncObservation); ok {
		return ctx, observation
	}
	observation := &mailSyncObservation{startedAt: time.Now()}
	slog.Info("mail sync stage", "stage", "started", "account", accountID, "full", full)
	return context.WithValue(ctx, mailSyncObservationKey{}, observation), observation
}

func (o *mailSyncObservation) recordFirstBatch() bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.firstBatch {
		return false
	}
	o.firstBatch = true
	return true
}

func (o *mailSyncObservation) finish(accountID string, err error) {
	attrs := []any{"stage", "finished", "account", accountID,
		"duration_ms", time.Since(o.startedAt).Milliseconds(), "success", err == nil}
	if err != nil {
		attrs = append(attrs, "err", err)
	}
	slog.Info("mail sync stage", attrs...)
}

func (r *runtimeMailServices) newSyncWorker(ctx context.Context, userID, accountID string,
	manager *imapengine.AccountConnManager, account *repository.Account) *imapengine.SyncWorker {
	worker := imapengine.NewSyncWorker(r.repo, manager, account)
	observation, _ := ctx.Value(mailSyncObservationKey{}).(*mailSyncObservation)
	worker.SetOnBatchStored(func(folderID string, count int) error {
		if err := r.repo.RefreshFolderCounts(ctx, userID, folderID); err != nil {
			return err
		}
		first := observation == nil || observation.recordFirstBatch()
		if first && observation != nil {
			slog.Info("mail sync stage", "stage", "first_batch_stored", "account", accountID,
				"folder", folderID, "messages", count,
				"duration_ms", time.Since(observation.startedAt).Milliseconds())
		}
		if r.events != nil {
			r.publishNewMailSource(userID, accountID, "sync_progress")
			if first && observation != nil {
				slog.Info("mail sync stage", "stage", "first_event_enqueued", "account", accountID,
					"duration_ms", time.Since(observation.startedAt).Milliseconds())
			}
		}
		return nil
	})
	return worker
}
