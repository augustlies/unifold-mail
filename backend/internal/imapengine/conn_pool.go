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
	// Dialer opens a logged-in client; defaults to dialAccount.
	Dialer func(ctx context.Context, cfg AccountConnConfig, onMail func()) (*imapclient.Client, error)
	// StatusStore receives auth_error / network_error transitions.
	StatusStore AccountStatusStore
	// Backoff is the reconnect policy; defaults to NewBackoff().
	Backoff *Backoff
	// WorkerIdle, IdleRestart, PollInterval default to the package policy.
	WorkerIdle, IdleRestart, PollInterval time.Duration
	// OnNewMail is called when the watcher sees new mail.
	OnNewMail func(accountID string)
}

// AccountConnManager owns the two connection slots of one mailbox account.
type AccountConnManager struct {
	cfg  AccountConnConfig
	opts ConnManagerOptions

	// slots hard-caps the account at two connections.
	slots chan struct{}

	mu     sync.Mutex
	closed bool
	worker *imapclient.Client
	// busy counts running tasks; the idle timer never closes a busy connection.
	busy     int
	authFail bool
	status   string
	lastErr  string

	// tasks serialises worker usage: one command at a time.
	tasks chan struct{}
	// wake asks the worker to restart the idle timer.
	wake chan struct{}
	// idleCh carries the IDLE watcher's new-mail notifications.
	idleCh chan struct{}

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
	if o.WorkerIdle <= 0 {
		o.WorkerIdle = WorkerIdleTimeout
	}
	if o.IdleRestart <= 0 {
		o.IdleRestart = IdleRestartInterval
	}
	if o.PollInterval <= 0 {
		o.PollInterval = InboxPollInterval
	}
	return o
}

// Start launches the IDLE watcher and the worker loop.
func (m *AccountConnManager) Start() {
	m.wg.Add(2)
	go func() { defer m.wg.Done(); m.runIdleWatcher() }()
	go func() { defer m.wg.Done(); m.runWorker() }()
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

// Do runs fn on the worker connection. Tasks are serialised, the connection is
// opened on demand and closed after WorkerIdleTimeout without work; the timer
// restarts on task start and end, so a busy worker is never closed.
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
	if err := fn(client); err != nil {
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

// dropWorker closes the worker connection if it is still the current one.
func (m *AccountConnManager) dropWorker(client *imapclient.Client) {
	m.mu.Lock()
	if m.worker == client {
		m.worker = nil
	}
	m.mu.Unlock()
	_ = client.Close()
}

// Status returns the last account status and error text.
func (m *AccountConnManager) Status() (string, string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.status, m.lastErr
}

// AuthFailed reports whether the credential was rejected; reconnects stop.
func (m *AccountConnManager) AuthFailed() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.authFail
}

// recordSuccess clears the failure state after a successful dial.
func (m *AccountConnManager) recordSuccess() {
	m.mu.Lock()
	changed := m.status != AccountStatusActive || m.lastErr != ""
	m.status, m.lastErr = AccountStatusActive, ""
	m.mu.Unlock()
	if changed {
		m.storeStatus(AccountStatusActive, "")
	}
}

// recordFailure maps a dial error to the account status; a rejected credential
// is terminal: reconnects stop and the status becomes auth_error.
func (m *AccountConnManager) recordFailure(err error) {
	status := AccountStatusNetworkError
	if IsAuthError(err) {
		status = AccountStatusAuthError
	}
	m.mu.Lock()
	m.authFail = m.authFail || status == AccountStatusAuthError
	m.status, m.lastErr = status, err.Error()
	m.mu.Unlock()
	m.storeStatus(status, err.Error())
}

// storeStatus persists a status transition; dial errors carry no credentials.
func (m *AccountConnManager) storeStatus(status, lastError string) {
	if m.opts.StatusStore == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	account, err := m.opts.StatusStore.GetAccount(ctx, m.cfg.UserID, m.cfg.AccountID)
	if err != nil {
		return
	}
	account.Status, account.LastError = status, lastError
	_, _ = m.opts.StatusStore.UpdateAccount(ctx, m.cfg.UserID, account)
}

// runWorker keeps the worker alive while tasks arrive and closes it after
// WorkerIdleTimeout without work; task start and end wake the loop.
func (m *AccountConnManager) runWorker() {
	idle := time.NewTimer(m.opts.WorkerIdle)
	defer idle.Stop()
	for {
		select {
		case <-m.stop:
			return
		case <-m.wake:
			resetTimer(idle, m.opts.WorkerIdle)
		case <-idle.C:
			// A running task keeps the connection; its end re-arms the timer.
			if !m.closeIdleWorker() {
				continue
			}
			idle.Reset(m.opts.WorkerIdle)
		}
	}
}

// closeIdleWorker releases the worker connection when nothing runs on it. It
// reports false when a task is running: the task's own release re-arms the
// timer, so the connection is never closed under a busy worker.
func (m *AccountConnManager) closeIdleWorker() bool {
	m.mu.Lock()
	if m.busy > 0 {
		m.mu.Unlock()
		return false
	}
	client := m.worker
	m.worker = nil
	m.mu.Unlock()
	if client != nil {
		_ = client.Close()
	}
	return true
}

// wakeWorker nudges the worker loop to restart the idle timer.
func (m *AccountConnManager) wakeWorker() {
	select {
	case m.wake <- struct{}{}:
	default:
	}
}
