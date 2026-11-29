package imapengine

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

type fakeBackfillFetcher struct {
	mu      sync.Mutex
	calls   int
	onFetch func(call int) error
}

func (f *fakeBackfillFetcher) WithWorker(_ context.Context, _ func(client *imapclient.Client) error) error {
	f.mu.Lock()
	f.calls++
	c := f.calls
	f.mu.Unlock()
	if f.onFetch != nil {
		return f.onFetch(c)
	}
	return nil
}

func openBackfillTestRepo(t *testing.T) (*repository.Repository, string, string, string) {
	t.Helper()
	ctx := context.Background()
	d, err := db.Open(ctx, filepath.Join(t.TempDir(), "backfill.db"))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = d.Close() })
	if err := d.Migrate(ctx); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	repo := repository.New(d.SQLDB())
	u, err := repo.CreateUser(ctx, "alice", "hash", "admin")
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	acc, err := repo.CreateAccount(ctx, u.ID, repository.NewAccount{
		EmailAddress:        "alice@example.com",
		ProviderCode:        "custom",
		IMAPHost:            "imap.example.com",
		IMAPPort:            993,
		IMAPSecurity:        "tls",
		SMTPHost:            "smtp.example.com",
		SMTPPort:            465,
		SMTPSecurity:        "tls",
		EncryptedCredential: "cred",
		EncryptedDEK:        "dek",
	})
	if err != nil {
		t.Fatalf("create account: %v", err)
	}
	folders, err := repo.UpsertFolders(ctx, u.ID, acc.ID, []repository.NewFolder{
		{RemoteName: "INBOX", DisplayName: "INBOX", Role: "inbox", SyncEnabled: true},
	})
	if err != nil || len(folders) == 0 {
		t.Fatalf("upsert folders: %v", err)
	}
	if err := repo.UpdateFolderSyncState(ctx, u.ID, folders[0].ID, 1, 1, 0); err != nil {
		t.Fatalf("update folder sync state: %v", err)
	}
	return repo, u.ID, acc.ID, folders[0].ID
}

func TestBodyBackfillerNewestFirstAndRateLimit(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	repo, uid, aid, fid := openBackfillTestRepo(t)

	for i := 1; i <= 3; i++ {
		_, err := repo.InsertMessage(ctx, uid, repository.MessageHeader{
			AccountID:  aid,
			FolderID:   fid,
			RemoteUID:  int64(i),
			ThreadID:   "t1",
			Subject:    "msg",
			ReceivedAt: int64(i * 1000),
		})
		if err != nil {
			t.Fatalf("insert msg %d: %v", i, err)
		}
	}

	cands, err := repo.ListBackfillCandidates(ctx, uid, aid, time.Now().UnixMilli(), 10)
	if err != nil {
		t.Fatalf("list candidates: %v", err)
	}
	if len(cands) != 3 || cands[0].RemoteUID != 3 || cands[2].RemoteUID != 1 {
		t.Fatalf("unexpected order: %+v", cands)
	}

	var sleeps []time.Duration
	fetcher := &fakeBackfillFetcher{
		onFetch: func(_ int) error { return errors.New("imapengine: fetch: network") },
	}
	bf := &BodyBackfiller{
		Repo: repo,
		FetcherFor: func(context.Context, string, string) (BodyFetcher, error) {
			return fetcher, nil
		},
		MaxCacheMB:   1024,
		RateInterval: time.Second,
		Sleep: func(_ context.Context, d time.Duration) bool {
			sleeps = append(sleeps, d)
			return true
		},
	}

	attempted, _, err := bf.BackfillAccountOnce(ctx, uid, aid)
	if err != nil {
		t.Fatalf("BackfillAccountOnce: %v", err)
	}
	if attempted != 3 || fetcher.calls != 3 {
		t.Fatalf("attempted=%d calls=%d, want 3/3", attempted, fetcher.calls)
	}
	if len(sleeps) != 2 || sleeps[0] != time.Second {
		t.Fatalf("sleeps=%v, want two 1s sleeps", sleeps)
	}
}

func TestBodyBackfillerYieldsOnSyncAndCtxCancel(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(context.Background())
	repo, uid, aid, fid := openBackfillTestRepo(t)
	_, _ = repo.InsertMessage(ctx, uid, repository.MessageHeader{
		AccountID: aid, FolderID: fid, RemoteUID: 1, ThreadID: "t1", Subject: "s", ReceivedAt: 1000,
	})

	fetcher := &fakeBackfillFetcher{}
	bf := &BodyBackfiller{
		Repo:          repo,
		FetcherFor:    func(context.Context, string, string) (BodyFetcher, error) { return fetcher, nil },
		IsSyncPending: func(string) bool { return true },
		MaxCacheMB:    1024,
	}
	attempted, _, err := bf.BackfillAccountOnce(ctx, uid, aid)
	if err != nil || attempted != 0 || fetcher.calls != 0 {
		t.Fatalf("expected yield when sync pending, got attempted=%d calls=%d err=%v", attempted, fetcher.calls, err)
	}

	cancel()
	_, _, err = bf.BackfillAccountOnce(ctx, uid, aid)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got %v", err)
	}
}

func TestBodyBackfillerDiskCapStops(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	repo, uid, aid, fid := openBackfillTestRepo(t)
	_, _ = repo.InsertMessage(ctx, uid, repository.MessageHeader{
		AccountID: aid, FolderID: fid, RemoteUID: 1, ThreadID: "t1", Subject: "s", ReceivedAt: 1000,
	})

	fetcher := &fakeBackfillFetcher{}
	bf := &BodyBackfiller{
		Repo:       repo,
		FetcherFor: func(context.Context, string, string) (BodyFetcher, error) { return fetcher, nil },
		MaxCacheMB: 0,
	}
	attempted, _, err := bf.BackfillAccountOnce(ctx, uid, aid)
	if err != nil || attempted != 0 || fetcher.calls != 0 {
		t.Fatalf("expected MaxCacheMB=0 to stop, got attempted=%d calls=%d err=%v", attempted, fetcher.calls, err)
	}
}

func TestBodyBackfillerFailureBackoffAndGoneStop(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	repo, uid, aid, fid := openBackfillTestRepo(t)
	msg, err := repo.InsertMessage(ctx, uid, repository.MessageHeader{
		AccountID: aid, FolderID: fid, RemoteUID: 1, ThreadID: "t1", Subject: "s", ReceivedAt: 1000,
	})
	if err != nil {
		t.Fatalf("insert: %v", err)
	}

	nowMs := int64(1_000_000)
	// Transient failure -> backed off for 1m.
	if err := repo.RecordBodyFetchFailure(ctx, uid, msg.ID, repository.BodyFetchErrorTransient, nowMs); err != nil {
		t.Fatalf("record transient: %v", err)
	}
	cands, err := repo.ListBackfillCandidates(ctx, uid, aid, nowMs+30_000, 10)
	if err != nil || len(cands) != 0 {
		t.Fatalf("expected transient backoff at +30s, got %d err=%v", len(cands), err)
	}
	cands, err = repo.ListBackfillCandidates(ctx, uid, aid, nowMs+60_000, 10)
	if err != nil || len(cands) != 1 {
		t.Fatalf("expected retryable at +60s, got %d err=%v", len(cands), err)
	}

	// First "gone" failure (2nd total attempt) -> backed off for 2m, not retried immediately.
	if err := repo.RecordBodyFetchFailure(ctx, uid, msg.ID, repository.BodyFetchErrorGone, nowMs); err != nil {
		t.Fatalf("record gone 0: %v", err)
	}
	cands, err = repo.ListBackfillCandidates(ctx, uid, aid, nowMs+30_000, 10)
	if err != nil || len(cands) != 0 {
		t.Fatalf("expected gone backoff at +30s, got %d err=%v", len(cands), err)
	}
	cands, err = repo.ListBackfillCandidates(ctx, uid, aid, nowMs+120_000, 10)
	if err != nil || len(cands) != 1 {
		t.Fatalf("expected gone retryable at +120s, got %d err=%v", len(cands), err)
	}

	// Remaining "gone" failures -> stopped from backfill AND excluded from ListEmptySnippetMessages.
	for i := 1; i < repository.MaxGoneBodyFetchAttempts; i++ {
		if err := repo.RecordBodyFetchFailure(ctx, uid, msg.ID, repository.BodyFetchErrorGone, nowMs); err != nil {
			t.Fatalf("record gone %d: %v", i, err)
		}
	}
	cands, err = repo.ListBackfillCandidates(ctx, uid, aid, nowMs+10_000_000, 10)
	if err != nil || len(cands) != 0 {
		t.Fatalf("expected gone message to stop backfilling, got %d err=%v", len(cands), err)
	}
	emptyIDs, err := repo.ListEmptySnippetMessages(ctx, uid, aid, 10)
	if err != nil || len(emptyIDs) != 0 {
		t.Fatalf("expected gone message excluded from ListEmptySnippetMessages, got %v err=%v", emptyIDs, err)
	}
}

func TestBodyBackfiller_CapReachedStopsBackfill(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	repo, uid, aid, fid := openBackfillTestRepo(t)
	if _, err := repo.InsertMessage(ctx, uid, repository.MessageHeader{
		AccountID: aid, FolderID: fid, RemoteUID: 1, ThreadID: "t1", Subject: "s", ReceivedAt: 1000,
	}); err != nil {
		t.Fatalf("insert: %v", err)
	}
	// Seed an incompressible >= 1MB body so GetBodyCacheBytes >= 1MB cap.
	raw := make([]byte, 1200<<10)
	_, _ = rand.Read(raw)
	big := base64.StdEncoding.EncodeToString(raw)
	m2, err := repo.InsertMessage(ctx, uid, repository.MessageHeader{
		AccountID: aid, FolderID: fid, RemoteUID: 2, ThreadID: "t2", Subject: "s2", ReceivedAt: 2000,
	})
	if err != nil {
		t.Fatalf("insert m2: %v", err)
	}
	if err := repo.SaveMessageBody(ctx, uid, m2.ID, big, ""); err != nil {
		t.Fatalf("save big body: %v", err)
	}
	if used, err := repo.GetBodyCacheBytes(ctx, uid); err != nil || used < 1<<20 {
		t.Fatalf("expected >= 1MB cached, got %d err=%v", used, err)
	}

	fetcherCalls := 0
	bf := &BodyBackfiller{
		Repo: repo,
		FetcherFor: func(context.Context, string, string) (BodyFetcher, error) {
			fetcherCalls++
			return nil, nil
		},
		MaxCacheMB: 1,
	}
	attempted, more, err := bf.BackfillAccountOnce(ctx, uid, aid)
	if err != nil || attempted != 0 || more || fetcherCalls != 0 {
		t.Fatalf("expected cap to skip fetch: attempted=%d more=%v err=%v calls=%d", attempted, more, err, fetcherCalls)
	}
}

func TestBodyBackfiller_QueueNewMailWakesRunAccount(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	repo, uid, aid, _ := openBackfillTestRepo(t)

	bf := &BodyBackfiller{
		Repo:       repo,
		FetcherFor: func(context.Context, string, string) (BodyFetcher, error) { return nil, nil },
		MaxCacheMB: 10,
		IdleWait:   500 * time.Millisecond,
	}

	done := make(chan struct{})
	go func() {
		defer close(done)
		bf.RunAccount(ctx, uid, aid, 0)
	}()

	time.Sleep(30 * time.Millisecond)
	bf.QueueNewMail(aid)
	time.Sleep(30 * time.Millisecond)
	cancel()

	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("RunAccount did not stop after cancel")
	}
}

func TestBodyBackfiller_RunAccountStopsOnCancelAndGoneAccount(t *testing.T) {
	t.Parallel()
	repo, uid, aid, _ := openBackfillTestRepo(t)
	bf := &BodyBackfiller{
		Repo:       repo,
		FetcherFor: func(context.Context, string, string) (BodyFetcher, error) { return nil, nil },
		MaxCacheMB: 10,
		IdleWait:   50 * time.Millisecond,
	}

	// 1. Stops when ctx is cancelled.
	ctx1, cancel1 := context.WithCancel(context.Background())
	done1 := make(chan struct{})
	go func() {
		defer close(done1)
		bf.RunAccount(ctx1, uid, aid, 0)
	}()
	cancel1()
	select {
	case <-done1:
	case <-time.After(time.Second):
		t.Fatal("RunAccount did not return on ctx cancel")
	}

	// 2. Stops when account no longer exists (ErrNotFound).
	done2 := make(chan struct{})
	go func() {
		defer close(done2)
		bf.RunAccount(context.Background(), uid, "missing-account", 0)
	}()
	select {
	case <-done2:
	case <-time.After(time.Second):
		t.Fatal("RunAccount did not return for missing account")
	}
}
