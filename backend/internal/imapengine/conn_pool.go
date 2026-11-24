package imapengine

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Dual-connection model (docs/BLUEPRINT.md §2.1): slot 1 is the INBOX IDLE
// watcher, slot 2 the worker running one task at a time.
const (
	MaxConnectionsPerAccount = 2
	WorkerIdleTimeout        = 3 * time.Minute
	DialTimeout              = 30 * time.Second
)

// ErrConnClosed is returned for a task submitted to a closed manager.
var ErrConnClosed = errors.New("imapengine: connection manager closed")

// AccountConnConfig is everything needed to open a connection; Credential is
// the plaintext app password, never logged.
type AccountConnConfig struct {
	UserID, AccountID, EmailAddress      string
	IMAPHost, IMAPSecurity, IMAPUsername string
	IMAPPort                             int
	Credential                           string
	SendIMAPID                           bool
	// AccessToken, when set, marks an OAuth2 mailbox: each dial fetches a
	// fresh token and logs in via XOAUTH2/OAUTHBEARER; Credential is ignored.
	AccessToken func(ctx context.Context) (string, error)
}

// AccountStatusStore persists status transitions. The repository implements it
// through UpdateAccount, which rewrites the editable settings of one mailbox
// and leaves the sealed credential columns untouched.
type AccountStatusStore interface {
	GetAccount(ctx context.Context, userID, accountID string) (*repository.Account, error)
	UpdateAccount(ctx context.Context, userID string, account *repository.Account) (*repository.Account, error)
}

// ConnManagerOptions tunes the manager; zero values select the defaults.
type ConnManagerOptions struct {
	Dialer       func(ctx context.Context, cfg AccountConnConfig, onMail func()) (*imapclient.Client, error)
	StatusStore  AccountStatusStore
	Backoff      *Backoff
	DialTimeout  time.Duration
	WorkerIdle   time.Duration
	IdleRestart  time.Duration
	PollInterval time.Duration
	// ResyncInterval is the periodic safety-net sync; 0 selects
	// PeriodicResyncInterval and a negative value disables it.
	ResyncInterval time.Duration
	OnNewMail      func(accountID string)
	OnResync       func(accountID string)
}

// AccountConnManager owns the two connection slots of one mailbox account.
type AccountConnManager struct {
	cfg      AccountConnConfig
	opts     ConnManagerOptions
	slots    chan struct{}
	mu       sync.Mutex
	closed   bool
	worker   *imapclient.Client
	busy     int
	authFail bool
	status   string
	lastErr  string
	tasks    chan struct{}
	wake     chan struct{}
	idleCh   chan struct{}
	stop     chan struct{}
	stopOnce sync.Once
	wg       sync.WaitGroup
}

// NewAccountConnManager builds a manager; call Start to open the IDLE slot.
func NewAccountConnManager(cfg AccountConnConfig, opts ConnManagerOptions) *AccountConnManager {
	opts = opts.withDefaults()
	return &AccountConnManager{
		cfg: cfg, opts: opts,
		slots:  make(chan struct{}, MaxConnectionsPerAccount),
		tasks:  make(chan struct{}, 1),
		wake:   make(chan struct{}, 1),
		idleCh: make(chan struct{}, 1),
		stop:   make(chan struct{}),
		status: AccountStatusActive,
	}
}

// withDefaults fills the zero options with the defaults.
func (o ConnManagerOptions) withDefaults() ConnManagerOptions {
	if o.Dialer == nil {
		o.Dialer = dialAccount
	}
	if o.Backoff == nil {
		o.Backoff = NewBackoff()
	}
	if o.DialTimeout <= 0 {
		o.DialTimeout = DialTimeout
	}
	if o.WorkerIdle <= 0 {
		o.WorkerIdle = WorkerIdleTimeout
	}
	if o.IdleRestart <= 0 {
		o.IdleRestart = IdleRestartInterval
	}
	if o.PollInterval <= 0 {
		o.PollInterval = InboxPollInterval
	}
	if o.ResyncInterval == 0 {
		o.ResyncInterval = PeriodicResyncInterval
	}
	return o
}

// Start launches the IDLE watcher, the worker loop and the periodic resync.
func (m *AccountConnManager) Start() {
	m.wg.Add(3)
	go func() { defer m.wg.Done(); m.runIdleWatcher() }()
	go func() { defer m.wg.Done(); m.runWorker() }()
	go func() { defer m.wg.Done(); m.runPeriodicResync() }()
}

// Close stops both loops and closes every open connection. closed is set under
// the mutex before stop is closed, so a task holding the slot never dials.
func (m *AccountConnManager) Close() error {
	m.mu.Lock()
	m.closed = true
	m.mu.Unlock()
	m.stopOnce.Do(func() { close(m.stop) })
	m.wg.Wait()
	m.mu.Lock()
	client := m.worker
	m.worker = nil
	m.mu.Unlock()
	if client != nil {
		_ = client.Close()
	}
	return nil
}

// WithWorker runs fn on the worker connection. Tasks are serialised, the
// connection is opened on demand and closed after WorkerIdleTimeout without
// work; the timer restarts on task start and end, so a busy worker is never closed.
func (m *AccountConnManager) WithWorker(ctx context.Context, fn func(client *imapclient.Client) error) error {
	return m.Do(ctx, fn)
}

// Do is an alias for WithWorker.
func (m *AccountConnManager) Do(ctx context.Context, fn func(*imapclient.Client) error) error {
	if fn == nil {
		return fmt.Errorf("%w: nil task", ErrConnClosed)
	}
	if err := m.acquireTask(ctx); err != nil {
		return err
	}
	defer m.releaseTask()

	client, err := m.workerClient(ctx)
	if err != nil {
		return err
	}
	// go-imap's blocking calls ignore ctx and dial cleared the socket deadline,
	// so a half-open connection would hold the task slot forever: close the
	// connection when ctx ends and report the cancellation instead.
	unhook := closeOnCancel(ctx, client)
	err = fn(client)
	if !unhook() {
		m.dropWorker(client)
		return fmt.Errorf("imapengine: worker task cancelled: %w", ctx.Err())
	}
	if err != nil {
		if isConnBroken(err) {
			m.dropWorker(client)
		}
		return err
	}
	return nil
}

// acquireTask serialises tasks and marks the worker busy. closed is checked
// after the slot is taken, so a task racing with Close is rejected.
func (m *AccountConnManager) acquireTask(ctx context.Context) error {
	select {
	case m.tasks <- struct{}{}:
	case <-m.stop:
		return ErrConnClosed
	case <-ctx.Done():
		return ctx.Err()
	}
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		<-m.tasks
		return ErrConnClosed
	}
	m.busy++
	m.mu.Unlock()
	m.wakeWorker()
	return nil
}

// releaseTask marks the task finished and restarts the idle countdown.
func (m *AccountConnManager) releaseTask() {
	m.mu.Lock()
	if m.busy > 0 {
		m.busy--
	}
	m.mu.Unlock()
	<-m.tasks
	m.wakeWorker()
}

// workerClient returns the live worker connection, dialling when needed. closed
// is re-checked after the dial, so a connection opened while Close ran is
// dropped instead of being handed to a task.
func (m *AccountConnManager) workerClient(ctx context.Context) (*imapclient.Client, error) {
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return nil, ErrConnClosed
	}
	if m.authFail {
		m.mu.Unlock()
		return nil, ErrAuthFailed
	}
	client := m.worker
	if client != nil && clientClosed(client) {
		// The server hung up while the worker sat idle (e.g. its inactivity
		// timeout): forget the dead connection and dial a fresh one.
		m.worker, client = nil, nil
	}
	m.mu.Unlock()
	if client != nil {
		return client, nil
	}
	client, err := m.dial(ctx)
	if err != nil {
		return nil, err
	}
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		_ = client.Close()
		return nil, ErrConnClosed
	}
	m.worker = client
	m.mu.Unlock()
	return client, nil
}
