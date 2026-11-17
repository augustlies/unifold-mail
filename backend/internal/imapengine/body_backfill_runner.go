package imapengine

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// BackfillRepository is the repository slice needed by BodyBackfiller.
type BackfillRepository interface {
	GetAccount(ctx context.Context, userID, accountID string) (*repository.Account, error)
	ListFoldersByAccount(ctx context.Context, userID, accountID string) ([]repository.Folder, error)
	ListBackfillCandidates(ctx context.Context, userID, accountID string, nowMs int64, limit int) ([]repository.MessageHeader, error)
	SaveMessageBody(ctx context.Context, userID, messageID, plainUTF8, htmlUTF8 string) error
	RecordBodyFetchFailure(ctx context.Context, userID, messageID, errKind string, attemptAtMs int64) error
	ClearBodyFetchState(ctx context.Context, userID, messageID string) error
	GetBodyCacheBytes(ctx context.Context, userID string) (int64, error)
}

// BodyBackfiller caches message bodies in the background (newest first) within
// strict rate, worker-slot, yield, failure-memory, and disk-budget bounds.
type BodyBackfiller struct {
	Repo                 BackfillRepository
	FetcherFor           func(ctx context.Context, userID, accountID string) (BodyFetcher, error)
	IsSyncPending        func(accountID string) bool
	MaxCacheMB           int64
	Now                  func() time.Time
	Sleep                func(ctx context.Context, d time.Duration) bool
	RateInterval         time.Duration
	BatchSize            int
	BatchPause           time.Duration
	CacheRefreshInterval time.Duration

	mu        sync.Mutex
	notify    map[string]chan struct{}
	cacheUsed map[string]cachedUsage
}

type cachedUsage struct {
	bytes     int64
	checkedAt time.Time
}

func (b *BodyBackfiller) now() time.Time {
	if b.Now != nil {
		return b.Now()
	}
	return time.Now()
}

func (b *BodyBackfiller) sleep(ctx context.Context, d time.Duration) bool {
	if b.Sleep != nil {
		return b.Sleep(ctx, d)
	}
	return sleepContext(ctx, d)
}

func (b *BodyBackfiller) rateInterval() time.Duration {
	if b.RateInterval > 0 {
		return b.RateInterval
	}
	return time.Second
}

func (b *BodyBackfiller) batchSize() int {
	if b.BatchSize > 0 {
		return b.BatchSize
	}
	return 10
}

func (b *BodyBackfiller) batchPause() time.Duration {
	if b.BatchPause > 0 {
		return b.BatchPause
	}
	return 5 * time.Second
}

func (b *BodyBackfiller) cacheRefreshInterval() time.Duration {
	if b.CacheRefreshInterval > 0 {
		return b.CacheRefreshInterval
	}
	return 60 * time.Second
}

func (b *BodyBackfiller) notifyChan(accountID string) chan struct{} {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.notify == nil {
		b.notify = make(map[string]chan struct{})
	}
	ch, ok := b.notify[accountID]
	if !ok {
		ch = make(chan struct{}, 1)
		b.notify[accountID] = ch
	}
	return ch
}

// QueueNewMail wakes the background backfiller for an account after a sync
// pass stores new messages.
func (b *BodyBackfiller) QueueNewMail(accountID string) {
	if b == nil || accountID == "" {
		return
	}
	ch := b.notifyChan(accountID)
	select {
	case ch <- struct{}{}:
	default:
	}
}

func (b *BodyBackfiller) overCacheCap(ctx context.Context, userID string) (bool, error) {
	if b.MaxCacheMB <= 0 {
		return true, nil
	}
	capBytes := b.MaxCacheMB << 20
	now := b.now()

	b.mu.Lock()
	if b.cacheUsed == nil {
		b.cacheUsed = make(map[string]cachedUsage)
	}
	cached, ok := b.cacheUsed[userID]
	b.mu.Unlock()

	if ok && now.Sub(cached.checkedAt) < b.cacheRefreshInterval() {
		return cached.bytes >= capBytes, nil
	}

	used, err := b.Repo.GetBodyCacheBytes(ctx, userID)
	if err != nil {
		return false, err
	}
	b.mu.Lock()
	b.cacheUsed[userID] = cachedUsage{bytes: used, checkedAt: now}
	b.mu.Unlock()
	return used >= capBytes, nil
}

// BackfillAccountOnce processes up to BatchSize messages for one account,
// returning the number of messages attempted and whether more may be ready.
func (b *BodyBackfiller) BackfillAccountOnce(ctx context.Context, userID, accountID string) (attempted int, more bool, err error) {
	if b == nil || b.Repo == nil || b.FetcherFor == nil {
		return 0, false, nil
	}
	if ctx.Err() != nil {
		return 0, false, ctx.Err()
	}
	if b.MaxCacheMB <= 0 {
		return 0, false, nil
	}
	over, err := b.overCacheCap(ctx, userID)
	if err != nil || over {
		return 0, false, err
	}
	acc, err := b.Repo.GetAccount(ctx, userID, accountID)
	if err != nil {
		return 0, false, err
	}
	if !acc.SyncEnabled || acc.Status == AccountStatusAuthError || acc.Status == "error" {
		return 0, false, nil
	}
	if b.IsSyncPending != nil && b.IsSyncPending(accountID) {
		return 0, false, nil
	}

	pending, err := b.Repo.ListBackfillCandidates(ctx, userID, accountID, b.now().UnixMilli(), b.batchSize())
	if err != nil || len(pending) == 0 {
		return 0, false, err
	}
	folders, err := b.Repo.ListFoldersByAccount(ctx, userID, accountID)
	if err != nil {
		return 0, false, err
	}
	byID := make(map[string]repository.Folder, len(folders))
	for _, f := range folders {
		byID[f.ID] = f
	}
	fetcher, err := b.FetcherFor(ctx, userID, accountID)
	if err != nil {
		return 0, false, err
	}

	for i := range pending {
		if ctx.Err() != nil {
			return attempted, false, ctx.Err()
		}
		if b.IsSyncPending != nil && b.IsSyncPending(accountID) {
			return attempted, false, nil
		}
		folder, ok := byID[pending[i].FolderID]
		if !ok {
			continue
		}
		attempted++
		if err := b.fetchOne(ctx, userID, fetcher, &folder, &pending[i]); err != nil {
			if ctx.Err() != nil {
				return attempted, false, ctx.Err()
			}
			_ = b.Repo.RecordBodyFetchFailure(ctx, userID, pending[i].ID, classifyBodyFetchError(err), b.now().UnixMilli())
		} else {
			_ = b.Repo.ClearBodyFetchState(ctx, userID, pending[i].ID)
		}
		if i+1 < len(pending) && !b.sleep(ctx, b.rateInterval()) {
			return attempted, false, ctx.Err()
		}
	}
	return attempted, len(pending) == b.batchSize(), nil
}

func (b *BodyBackfiller) fetchOne(ctx context.Context, userID string, fetcher BodyFetcher, folder *repository.Folder, msg *repository.MessageHeader) error {
	return fetcher.WithWorker(ctx, func(client *imapclient.Client) error {
		if _, err := client.Select(folder.RemoteName, nil).Wait(); err != nil {
			return fmt.Errorf("imapengine: select %s: %w", folder.RemoteName, err)
		}
		uid := imap.UID(msg.RemoteUID)
		buffers, err := client.Fetch(imap.UIDSetNum(uid), &imap.FetchOptions{
			UID:           true,
			BodyStructure: &imap.FetchItemBodyStructure{Extended: true},
		}).Collect()
		if err != nil {
			return fmt.Errorf("imapengine: fetch body structure: %w", err)
		}
		if len(buffers) == 0 || buffers[0] == nil {
			return fmt.Errorf("imapengine: message %d is gone", msg.RemoteUID)
		}
		plain, html, err := fetchMessageText(client, uid, buffers[0].BodyStructure, BackfillBodyLimit)
		if err != nil {
			return err
		}
		return b.Repo.SaveMessageBody(ctx, userID, msg.ID, plain, html)
	})
}

// RunAccount runs the delayed, rate-limited background backfill loop for one
// account until ctx is cancelled.
func (b *BodyBackfiller) RunAccount(ctx context.Context, userID, accountID string, startupDelay time.Duration) {
	if b == nil || b.MaxCacheMB <= 0 {
		return
	}
	if startupDelay > 0 && !b.sleep(ctx, startupDelay) {
		return
	}
	ch := b.notifyChan(accountID)
	for {
		if ctx.Err() != nil {
			return
		}
		_, more, _ := b.BackfillAccountOnce(ctx, userID, accountID)
		if ctx.Err() != nil {
			return
		}
		if more {
			if !b.sleep(ctx, b.batchPause()) {
				return
			}
			continue
		}
		timer := time.NewTimer(5 * time.Minute)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-ch:
			timer.Stop()
		case <-timer.C:
		}
	}
}
