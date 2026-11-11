package imapengine

import (
	"context"
	"time"

	"github.com/emersion/go-imap/v2/imapclient"
)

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
	if IsAuthFailed(err) {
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

// dropWorker closes the worker connection if it is still the current one.
func (m *AccountConnManager) dropWorker(client *imapclient.Client) {
	m.mu.Lock()
	if m.worker == client {
		m.worker = nil
	}
	m.mu.Unlock()
	_ = client.Close()
}

// clientClosed reports whether the client's connection is already gone; the
// read loop closes Closed() as soon as the server hangs up.
func clientClosed(client *imapclient.Client) bool {
	select {
	case <-client.Closed():
		return true
	default:
		return false
	}
}
