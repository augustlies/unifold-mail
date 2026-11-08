package imapengine

import (
	"context"
	"errors"
	"fmt"
	"net"
	"strings"
	"sync"
	"time"

	"github.com/emersion/go-imap/v2/imapclient"
)

// Dual-connection model (docs/BLUEPRINT.md §2.1): every enabled mailbox keeps at
// most two IMAP connections. Slot 1 belongs to the IDLE watcher and only ever
// selects INBOX; slot 2 is the worker that runs one task at a time and closes
// itself after WorkerIdleTimeout without work.
const (
	// MaxConnectionsPerAccount is the hard cap enforced by the slot semaphore.
	MaxConnectionsPerAccount = 2
	// WorkerIdleTimeout is how long the worker may stay unused before closing.
	WorkerIdleTimeout = 3 * time.Minute
	// DialTimeout bounds one TCP/TLS handshake.
	DialTimeout = 30 * time.Second
)

// ErrConnClosed is returned when a task is submitted to a manager that has been
// closed, or when the worker connection dies while the task runs.
var ErrConnClosed = errors.New("imapengine: connection manager closed")

// AccountConnConfig is everything the manager needs to open a connection. The
// credential is the plaintext app password; it is never logged.
type AccountConnConfig struct {
	UserID       string
	AccountID    string
	EmailAddress string
	IMAPHost     string
	IMAPPort     int
	IMAPSecurity string
	IMAPUsername string
	Credential   string
	SendIMAPID   bool
}

// AccountStatusStore persists the account status. The repository implements it;
// the engine only needs this one method.
type AccountStatusStore interface {
	UpdateAccountStatus(ctx context.Context, userID, accountID, status, lastError string) error
}

// ConnManagerOptions tunes the manager. Zero values select the production
// policy; the tests shorten the timings.
type ConnManagerOptions struct {
	// Dialer opens a logged-in client. onMail receives unsolicited mailbox
	// updates and may be nil. Defaults to dialAccount.
	Dialer func(ctx context.Context, cfg AccountConnConfig, onMail func()) (*imapclient.Client, error)
	// StatusStore receives auth_error / network_error transitions.
	StatusStore AccountStatusStore
	// Backoff is the reconnect policy. Defaults to NewBackoff().
	Backoff *Backoff
	// WorkerIdle is the worker idle timeout. Defaults to WorkerIdleTimeout.
	WorkerIdle time.Duration
	// IdleRestart is how often IDLE is re-issued. Defaults to IdleRestartInterval.
	IdleRestart time.Duration
	// PollInterval is the INBOX poll period used when the server has no IDLE.
	// Defaults to InboxPollInterval.
	PollInterval time.Duration
	// OnNewMail is called when the watcher sees new mail; the manager already
	// wakes the worker, so this hook is for the sync engine.
	OnNewMail func(accountID string)
}

// AccountConnManager owns the two connection slots of one mailbox account.
type AccountConnManager struct {
	cfg  AccountConnConfig
	opts ConnManagerOptions

	// slots is the semaphore that hard-caps the account at two connections.
	slots chan struct{}

	mu       sync.Mutex
	closed   bool
	worker   *imapclient.Client
	workerID uint64
	authFail bool
	status   string
	lastErr  string

	// tasks serialises worker usage: one command at a time per connection.
	tasks chan struct{}
	// wake asks the worker to reconnect and drain pending tasks.
	wake chan struct{}
	// idleCh receives the IDLE watcher's new-mail notifications.
	idleCh chan struct{}

	stop     chan struct{}
	stopOnce sync.Once
	wg       sync.WaitGroup
}

// NewAccountConnManager builds a manager. Call Start to open the IDLE slot.
func NewAccountConnManager(cfg AccountConnConfig, opts ConnManagerOptions) *AccountConnManager {
	if opts.Dialer == nil {
		opts.Dialer = dialAccount
	}
	if opts.Backoff == nil {
		opts.Backoff = NewBackoff()
	}
	if opts.WorkerIdle <= 0 {
		opts.WorkerIdle = WorkerIdleTimeout
	}
	if opts.IdleRestart <= 0 {
		opts.IdleRestart = IdleRestartInterval
	}
	if opts.PollInterval <= 0 {
		opts.PollInterval = InboxPollInterval
	}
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

// Start launches the IDLE watcher and the worker loop.
func (m *AccountConnManager) Start() {
	m.wg.Add(2)
	go func() { defer m.wg.Done(); m.runIdleWatcher() }()
	go func() { defer m.wg.Done(); m.runWorker() }()
}

// Close stops both loops and closes every open connection.
func (m *AccountConnManager) Close() error {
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

// Status returns the last account status and error text.
func (m *AccountConnManager) Status() (string, string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.status, m.lastErr
}

// AuthFailed reports whether the credential was rejected, which stops every
// reconnect attempt until the user fixes the app password.
func (m *AccountConnManager) AuthFailed() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.authFail
}

// Do runs fn on the worker connection. Tasks are serialised, the connection is
// opened on demand and closed again after WorkerIdleTimeout of inactivity.
func (m *AccountConnManager) Do(ctx context.Context, fn func(*imapclient.Client) error) error {
	if fn == nil {
		return fmt.Errorf("%w: nil task", ErrConnClosed)
	}
	select {
	case m.tasks <- struct{}{}:
	case <-m.stop:
		return ErrConnClosed
	case <-ctx.Done():
		return ctx.Err()
	}
	defer func() { <-m.tasks }()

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

// workerClient returns the live worker connection, dialling one when needed.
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
	m.workerID++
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

// dial acquires a connection slot, opens the client and releases the slot when
// the connection is closed. The semaphore is what makes the two-connection cap
// hold even when the IDLE watcher and the worker race.
func (m *AccountConnManager) dial(ctx context.Context) (*imapclient.Client, error) {
	select {
	case m.slots <- struct{}{}:
	case <-m.stop:
		return nil, ErrConnClosed
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	client, err := m.opts.Dialer(ctx, m.cfg, m.notifyNewMail)
	if err != nil {
		<-m.slots
		m.recordFailure(ctx, err)
		return nil, err
	}
	m.recordSuccess()
	go func() {
		<-client.Closed()
		<-m.slots
	}()
	return client, nil
}

// recordSuccess clears the failure state after a successful login.
func (m *AccountConnManager) recordSuccess() {
	m.mu.Lock()
	changed := m.status != AccountStatusActive || m.lastErr != ""
	m.status, m.lastErr = AccountStatusActive, ""
	m.mu.Unlock()
	if changed {
		m.storeStatus(AccountStatusActive, "")
	}
}

// recordFailure maps a dial error to the account status. A rejected credential
// is terminal: the manager stops reconnecting and reports auth_error.
func (m *AccountConnManager) recordFailure(ctx context.Context, err error) {
	if IsAuthError(err) {
		m.mu.Lock()
		m.authFail = true
		m.status, m.lastErr = AccountStatusAuthError, err.Error()
		m.mu.Unlock()
		m.storeStatus(AccountStatusAuthError, err.Error())
		return
	}
	m.mu.Lock()
	m.status, m.lastErr = AccountStatusNetworkError, err.Error()
	m.mu.Unlock()
	m.storeStatus(AccountStatusNetworkError, err.Error())
}

// storeStatus persists a status transition. The error text never contains the
// credential because dial errors are protocol errors only.
func (m *AccountConnManager) storeStatus(status, lastError string) {
	if m.opts.StatusStore == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = m.opts.StatusStore.UpdateAccountStatus(ctx, m.cfg.UserID, m.cfg.AccountID, status, lastError)
}

// runWorker keeps the worker connection alive while tasks arrive and closes it
// after WorkerIdleTimeout without work.
func (m *AccountConnManager) runWorker() {
	idle := time.NewTimer(m.opts.WorkerIdle)
	defer idle.Stop()
	for {
		select {
		case <-m.stop:
			return
		case <-m.wake:
			if !idle.Stop() {
				select {
				case <-idle.C:
				default:
				}
			}
			idle.Reset(m.opts.WorkerIdle)
		case <-idle.C:
			m.mu.Lock()
			client := m.worker
			m.worker = nil
			m.mu.Unlock()
			if client != nil {
				_ = client.Close()
			}
			idle.Reset(m.opts.WorkerIdle)
		}
	}
}

// wakeWorker nudges the worker loop so the idle timer restarts.
func (m *AccountConnManager) wakeWorker() {
	select {
	case m.wake <- struct{}{}:
	default:
	}
}

// isConnBroken reports whether err means the connection itself is unusable.
func isConnBroken(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, net.ErrClosed) || errors.Is(err, ErrConnClosed) {
		return true
	}
	text := strings.ToLower(err.Error())
	return strings.Contains(text, "closed") || strings.Contains(text, "broken pipe") ||
		strings.Contains(text, "connection reset")
}
