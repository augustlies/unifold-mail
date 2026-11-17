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

// codeSnippetGap spaces the body fetches of one repairCodeSnippets pass;
// codeSnippetLimit caps how many previews one pass rebuilds per account.
const (
	codeSnippetGap   = 200 * time.Millisecond
	codeSnippetLimit = 500
)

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
		go func() {
			r.syncInBackground(userID, accountID)
			r.repairCodeSnippets(userID, accountID)
		}()
		r.mu.Lock()
		if _, exists := r.backfillCancels[accountID]; !exists && r.lifeCtx != nil && r.lifeCtx.Err() == nil {
			accCtx, accCancel := context.WithCancel(r.lifeCtx)
			r.backfillCancels[accountID] = accCancel
			go func() {
				defer accCancel()
				r.backfiller.RunAccount(accCtx, userID, accountID, 15*time.Second)
			}()
		}
		r.mu.Unlock()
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

// repairCodeSnippets rebuilds the list previews of one account that read as
// CSS/HTML source, left by older snippet code, and the empty previews of
// messages whose body was never stored (a plain-text part that was all CSS
// used to leave the preview empty). A message whose body was never
// stored is fetched first through the on-demand reader (BODY.PEEK, so the
// server's \Seen flag is untouched); RebuildSnippet then recomputes the
// preview from the body, or clears it when there is still nothing readable.
// Only counts are logged, never previews, subjects or bodies.
func (r *runtimeMailServices) repairCodeSnippets(userID, accountID string) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
	defer cancel()
	ids, err := r.repo.ListCodeSnippetMessages(ctx, userID, accountID, codeSnippetLimit)
	if err != nil {
		slog.Warn("code snippet repair: list failed", "account_id", accountID, "error", err)
		return
	}
	empty, err := r.repo.ListEmptySnippetMessages(ctx, userID, accountID, codeSnippetLimit)
	if err != nil {
		slog.Warn("code snippet repair: list empty failed", "account_id", accountID, "error", err)
	}
	ids = append(ids, empty...)
	if len(ids) == 0 {
		return
	}
	var rebuilt, cleared, fetchErrors int
	for i, id := range ids {
		if ctx.Err() != nil {
			break
		}
		if i > 0 {
			time.Sleep(codeSnippetGap)
		}
		msg, err := r.repo.GetMessage(ctx, userID, id)
		if err != nil {
			continue
		}
		if !msg.BodyFetched {
			if _, _, err := r.EnsureMessageBody(ctx, userID, id); err != nil {
				fetchErrors++
			}
		}
		s, err := r.repo.RebuildSnippet(ctx, userID, id)
		if err != nil {
			continue
		}
		if s == "" {
			cleared++
		} else {
			rebuilt++
		}
	}
	slog.Info("code snippets repaired", "account_id", accountID, "checked", len(ids), "empty", len(empty),
		"rebuilt", rebuilt, "cleared", cleared, "fetch_errors", fetchErrors)
}
