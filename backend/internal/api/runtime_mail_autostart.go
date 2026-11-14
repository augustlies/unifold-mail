package api

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
)

const autostartGap = 2 * time.Second

// EnsureWatching starts background IDLE/polling for an enabled account, or
// tears down any existing connection manager if the account is missing,
// disabled or in auth-error state.
func (r *runtimeMailServices) EnsureWatching(ctx context.Context, userID, accountID string) {
	acc, err := r.repo.GetAccount(ctx, userID, accountID)
	if err != nil {
		if !errors.Is(err, repository.ErrNotFound) {
			slog.Warn("autostart: load account failed", "account_id", accountID, "error", err)
		}
		r.InvalidateAccount(accountID)
		return
	}
	if !acc.SyncEnabled || acc.Status == imapengine.AccountStatusAuthError {
		r.InvalidateAccount(accountID)
		return
	}
	_, _, created, err := r.managerForWithCreated(ctx, userID, accountID)
	if err != nil {
		slog.Warn("autostart: start watcher failed", "account_id", accountID, "error", err)
		return
	}
	if created {
		go r.syncInBackground(userID, accountID)
	}
}

func (r *runtimeMailServices) startAllAccounts(ctx context.Context) {
	userIDs, err := r.repo.ListUserIDs(ctx)
	if err != nil {
		if ctx.Err() == nil {
			slog.Warn("autostart: list users failed", "error", err)
		}
		return
	}
	first := true
	for _, userID := range userIDs {
		if ctx.Err() != nil {
			return
		}
		accounts, err := r.repo.ListAccounts(ctx, userID)
		if err != nil {
			if ctx.Err() == nil {
				slog.Warn("autostart: list accounts failed", "user_id", userID, "error", err)
			}
			continue
		}
		for _, acc := range accounts {
			if ctx.Err() != nil {
				return
			}
			if !first {
				timer := time.NewTimer(autostartGap)
				select {
				case <-ctx.Done():
					timer.Stop()
					return
				case <-timer.C:
				}
			}
			first = false
			r.EnsureWatching(ctx, userID, acc.ID)
		}
	}
}
