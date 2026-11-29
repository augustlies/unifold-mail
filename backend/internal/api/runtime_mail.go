package api

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/config"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
	"github.com/unifold-project/unifold/backend/internal/mailoauth"
	"github.com/unifold-project/unifold/backend/internal/search"
	"github.com/unifold-project/unifold/backend/internal/smtpengine"
)

// runtimeMailServices owns lazy per-account connection managers, per-account
// sync mutexes and the default M2 services when Options leaves them nil.
type runtimeMailServices struct {
	*repository.Repository
	repo            *repository.Repository
	kek             []byte
	cache           *imapengine.AttachmentCache
	lifeCtx         context.Context
	lifeCancel      context.CancelFunc
	mu              sync.Mutex
	managers        map[string]*imapengine.AccountConnManager
	syncLocks       map[string]*sync.Mutex
	backfillCancels map[string]context.CancelFunc
	backgroundSyncs map[string]*backgroundSyncState
	events          *events.Hub       // nil: IDLE-triggered syncs publish nothing
	oauth           *mailoauth.Source // nil: OAuth2 mailboxes cannot connect
	backfiller      *imapengine.BodyBackfiller
}

func newRuntimeMailServices(repo *repository.Repository, kek []byte) *runtimeMailServices {
	maxMB, err := config.BodyCacheMaxMBFromEnv()
	if err != nil {
		slog.Warn("invalid UNIFOLD_BODY_CACHE_MAX_MB, using default", "error", err)
		maxMB = config.DefaultBodyCacheMaxMB
	}
	lifeCtx, lifeCancel := context.WithCancel(context.Background())
	r := &runtimeMailServices{
		Repository: repo, repo: repo,
		kek:             append([]byte(nil), kek...),
		cache:           imapengine.NewDefaultAttachmentCache(repo),
		lifeCtx:         lifeCtx,
		lifeCancel:      lifeCancel,
		managers:        make(map[string]*imapengine.AccountConnManager),
		syncLocks:       make(map[string]*sync.Mutex),
		backfillCancels: make(map[string]context.CancelFunc),
		backgroundSyncs: make(map[string]*backgroundSyncState),
	}
	r.backfiller = &imapengine.BodyBackfiller{
		Repo: repo,
		FetcherFor: func(ctx context.Context, userID, accountID string) (imapengine.BodyFetcher, error) {
			mgr, _, err := r.managerFor(ctx, userID, accountID)
			return mgr, err
		},
		IsSyncPending: r.isSyncPending,
		MaxCacheMB:    maxMB,
	}
	return r
}

func (r *runtimeMailServices) isSyncPending(accountID string) bool {
	lk := r.syncLock(accountID)
	if lk.TryLock() {
		lk.Unlock()
		return false
	}
	return true
}

// AppendToMailbox uploads one message into a mailbox and returns the UID the
// server assigned, so the stored sent copy keeps the real remote UID.
func (r *runtimeMailServices) AppendToMailbox(ctx context.Context, userID, accountID, mailbox string, flags []string, raw []byte) (int64, error) {
	mgrs, err := r.fetcherMap(ctx, userID, accountID)
	if err != nil {
		return 0, err
	}
	return (&smtpengine.WorkerAppender{Managers: map[string]imapengine.BodyFetcher{accountID: mgrs[accountID]}}).AppendToMailbox(ctx, userID, accountID, mailbox, flags, raw)
}

func (r *runtimeMailServices) syncLock(accountID string) *sync.Mutex {
	r.mu.Lock()
	defer r.mu.Unlock()
	lk, ok := r.syncLocks[accountID]
	if !ok {
		lk = &sync.Mutex{}
		r.syncLocks[accountID] = lk
	}
	return lk
}

func (r *runtimeMailServices) Close() error {
	if r.lifeCancel != nil {
		r.lifeCancel()
	}
	r.mu.Lock()
	mgrs := make([]*imapengine.AccountConnManager, 0, len(r.managers))
	for _, m := range r.managers {
		mgrs = append(mgrs, m)
	}
	r.managers = make(map[string]*imapengine.AccountConnManager)
	r.backfillCancels = make(map[string]context.CancelFunc)
	r.mu.Unlock()
	for _, m := range mgrs {
		_ = m.Close()
	}
	return nil
}

func (r *runtimeMailServices) managerFor(ctx context.Context, userID, accountID string) (*imapengine.AccountConnManager, *repository.Account, error) {
	mgr, acc, _, err := r.managerForWithCreated(ctx, userID, accountID)
	return mgr, acc, err
}

func (r *runtimeMailServices) managerForWithCreated(ctx context.Context, userID, accountID string) (*imapengine.AccountConnManager, *repository.Account, bool, error) {
	acc, err := r.repo.GetAccount(ctx, userID, accountID)
	if err != nil {
		return nil, nil, false, err
	}
	r.mu.Lock()
	if mgr, ok := r.managers[acc.ID]; ok {
		r.mu.Unlock()
		return mgr, acc, false, nil
	}
	r.mu.Unlock()
	uid := userID
	var cred []byte
	var accessToken func(context.Context) (string, error)
	if acc.AuthType == "oauth2" {
		if r.oauth == nil {
			return nil, nil, false, errors.New("api: OAuth2 token source not configured")
		}
		src, aid := r.oauth, acc.ID
		accessToken = func(ctx context.Context) (string, error) { return src.AccessToken(ctx, uid, aid) }
	} else if cred, err = crypto.OpenCredential(r.kek, acc.EncryptedCredential, acc.EncryptedDEK); err != nil {
		return nil, nil, false, err
	}
	r.mu.Lock()
	if mgr, ok := r.managers[acc.ID]; ok {
		r.mu.Unlock()
		return mgr, acc, false, nil
	}
	mgr := imapengine.NewAccountConnManager(imapengine.AccountConnConfig{
		UserID: uid, AccountID: acc.ID, EmailAddress: acc.EmailAddress,
		IMAPHost: acc.IMAPHost, IMAPPort: acc.IMAPPort,
		IMAPSecurity: acc.IMAPSecurity, IMAPUsername: acc.IMAPUsername,
		Credential: string(cred), SendIMAPID: acc.SendIMAPID, AccessToken: accessToken,
	}, imapengine.ConnManagerOptions{
		StatusStore: r.repo,
		OnNewMail: func(aid string) {
			r.enqueueBackgroundSync(uid, aid, false)
		},
		OnResync: func(aid string) {
			r.enqueueBackgroundSync(uid, aid, true)
		},
	})
	mgr.Start()
	r.managers[acc.ID] = mgr
	r.mu.Unlock()
	return mgr, acc, true, nil
}

// publishNewMail tells the user's clients that an IDLE-triggered sync stored
// new mail. The payload carries no mail content (M5-T04b).
func (r *runtimeMailServices) publishNewMail(userID, accountID string) {
	r.publishNewMailSource(userID, accountID, "idle")
}

func (r *runtimeMailServices) publishNewMailSource(userID, accountID, source string) {
	if r.events == nil {
		return
	}
	r.events.Publish(events.Event{Type: events.TypeMessageNew, UserID: userID,
		AccountID: accountID, Data: map[string]string{"source": source}})
}

func (r *runtimeMailServices) fetcherMap(ctx context.Context, userID, accountID string) (map[string]*imapengine.AccountConnManager, error) {
	mgr, _, err := r.managerFor(ctx, userID, accountID)
	if err != nil {
		return nil, err
	}
	return map[string]*imapengine.AccountConnManager{accountID: mgr}, nil
}

func (r *runtimeMailServices) SyncAccount(ctx context.Context, userID, accountID string) (syncErr error) {
	ctx, observation := beginMailSyncObservation(ctx, accountID, true)
	defer func() { observation.finish(accountID, syncErr) }()

	lk := r.syncLock(accountID)
	lk.Lock()
	defer lk.Unlock()
	mgr, acc, err := r.managerFor(ctx, userID, accountID)
	if err != nil {
		slog.Warn("mail sync failed", "account", accountID, "err", err)
		return err
	}
	worker := r.newSyncWorker(ctx, userID, accountID, mgr, acc)
	if err := worker.SyncAccountWithInboxHook(ctx, userID, accountID, func() {
		if _, actionErr := imapengine.NewActionExecutor(r.repo, mgr, acc).RunPendingActions(ctx, userID, accountID); actionErr != nil {
			slog.Warn("mail action sync failed", "account", accountID, "err", actionErr)
		}
	}); err != nil {
		slog.Warn("mail sync failed", "account", accountID, "err", err)
		return err
	}
	r.backfiller.QueueNewMail(accountID)
	return nil
}

func (r *runtimeMailServices) wakeWorker(userID, accountID string) {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), handlers.ManualSyncTimeout)
		defer cancel()
		_ = r.SyncAccount(ctx, userID, accountID)
	}()
}

func (r *runtimeMailServices) EnsureMessageBody(ctx context.Context, userID, messageID string) (string, string, error) {
	msg, err := r.repo.GetMessage(ctx, userID, messageID)
	if err != nil {
		return "", "", err
	}
	var fetchers map[string]imapengine.BodyFetcher
	if !msg.BodyFetched {
		if mgr, _, err := r.managerFor(ctx, userID, msg.AccountID); err == nil {
			fetchers = map[string]imapengine.BodyFetcher{msg.AccountID: mgr}
		}
	}
	return imapengine.NewBodyService(r.repo, fetchers).EnsureMessageBody(ctx, userID, messageID)
}

func (r *runtimeMailServices) EnsureThreadBodies(ctx context.Context, userID, threadID string) ([]imapengine.ThreadMessageDetail, error) {
	msgs, err := r.repo.GetThreadMessages(ctx, userID, threadID)
	if err != nil {
		return nil, err
	}
	fetchers := make(map[string]imapengine.BodyFetcher)
	for i := range msgs {
		if !msgs[i].BodyFetched && fetchers[msgs[i].AccountID] == nil {
			if mgr, _, err := r.managerFor(ctx, userID, msgs[i].AccountID); err == nil {
				fetchers[msgs[i].AccountID] = mgr
			}
		}
	}
	return imapengine.NewBodyService(r.repo, fetchers).EnsureThreadBodies(ctx, userID, threadID)
}

func (r *runtimeMailServices) StreamAttachment(ctx context.Context, userID, attachmentID string, w io.Writer) (*repository.AttachmentRecord, error) {
	att, err := r.repo.GetAttachment(ctx, userID, attachmentID)
	if err != nil {
		return nil, err
	}
	var fetchers map[string]imapengine.AttachmentFetcher
	if msg, err := r.repo.GetMessage(ctx, userID, att.MessageID); err == nil {
		if mgr, _, err := r.managerFor(ctx, userID, msg.AccountID); err == nil {
			fetchers = map[string]imapengine.AttachmentFetcher{msg.AccountID: mgr}
		}
	}
	return imapengine.NewAttachmentStreamer(r.repo, fetchers, r.cache).StreamAttachment(ctx, userID, attachmentID, w)
}

func (r *runtimeMailServices) StreamInlineByCID(ctx context.Context, userID, messageID, cid string, w io.Writer) (*repository.AttachmentRecord, error) {
	msg, err := r.repo.GetMessage(ctx, userID, messageID)
	if err != nil {
		return nil, err
	}
	var fetchers map[string]imapengine.AttachmentFetcher
	if mgr, _, err := r.managerFor(ctx, userID, msg.AccountID); err == nil {
		fetchers = map[string]imapengine.AttachmentFetcher{msg.AccountID: mgr}
	}
	return imapengine.NewAttachmentStreamer(r.repo, fetchers, r.cache).StreamInlineByCID(ctx, userID, messageID, cid, w)
}

func (r *runtimeMailServices) SearchRemote(ctx context.Context, userID, accountID, folderID, query string) ([]int64, error) {
	mgrs, err := r.fetcherMap(ctx, userID, accountID)
	if err != nil {
		return nil, err
	}
	return (&search.WorkerRemoteSearcher{Repo: r.repo, Managers: mgrs}).SearchRemote(ctx, userID, accountID, folderID, query)
}

func (r *runtimeMailServices) FetchRemoteHeaders(ctx context.Context, userID, accountID, folderID string, uids []int64) ([]repository.MessageHeader, error) {
	mgrs, err := r.fetcherMap(ctx, userID, accountID)
	if err != nil {
		return nil, err
	}
	return (&search.WorkerRemoteSearcher{Repo: r.repo, Managers: mgrs}).FetchRemoteHeaders(ctx, userID, accountID, folderID, uids)
}
