package imapengine

import (
	"context"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"
)

// IDLE policy (docs/BLUEPRINT.md §2.1). IDLE is re-issued every 14 minutes so
// NAT sessions and server inactivity timers never drop the connection; when the
// server has no IDLE extension the watcher closes slot 1 and the worker polls
// INBOX every 5 minutes instead.
// IdleStableWindow is the minimum time an IDLE session must stay alive before
// the reconnect backoff is reset, so a server that accepts IDLE and immediately
// drops the connection still triggers exponential backoff.
const (
	IdleRestartInterval = 14 * time.Minute
	IdleStableWindow    = 500 * time.Millisecond
	InboxPollInterval   = 5 * time.Minute
)

// runIdleWatcher owns slot 1 for the lifetime of the manager. The reconnect
// delay follows the exponential backoff and is reset once an IDLE session has
// stayed alive cleanly, so a long healthy run never inherits an old delay.
func (m *AccountConnManager) runIdleWatcher() {
	backoff := NewBackoffWith(m.opts.Backoff.base, m.opts.Backoff.max,
		m.opts.Backoff.factor, m.opts.Backoff.jitter)
	for {
		if m.stopping() || m.AuthFailed() {
			return
		}
		wait, err := m.watchInbox(backoff)
		if m.stopping() {
			return
		}
		if err == nil {
			// The server has no IDLE: slot 1 stays closed and the worker polls.
			m.pollInbox()
			continue
		}
		if IsAuthFailed(err) {
			m.recordFailure(err)
			return
		}
		if wait <= 0 {
			wait = backoff.Next()
		}
		if !m.sleep(wait) {
			return
		}
	}
}

// watchInbox opens slot 1, selects INBOX and idles until the connection dies or
// the manager stops. A nil error means the server does not support IDLE. The
// backoff is reset only after an IDLE cycle completes or survives past
// IdleStableWindow without dropping.
func (m *AccountConnManager) watchInbox(backoff *Backoff) (time.Duration, error) {
	ctx, cancel := m.stopContext(m.opts.DialTimeout)
	client, err := m.dial(ctx)
	if err != nil {
		cancel()
		return 0, err
	}
	defer func() { _ = client.Close() }()

	if !supportsIDLE(client) {
		cancel()
		return 0, nil
	}
	unhook := closeOnCancel(ctx, client)
	_, err = client.Select("INBOX", nil).Wait()
	unhook()
	cancel()
	if err != nil {
		return 0, err
	}

	for {
		if m.stopping() {
			return 0, nil
		}
		started := time.Now()
		idleCtx, idleCancel := m.stopContext(m.opts.DialTimeout)
		unhookIdle := closeOnCancel(idleCtx, client)
		idle, err := client.Idle()
		unhookIdle()
		idleCancel()
		if err != nil {
			return 0, err
		}
		if !m.waitIdle(client, m.opts.IdleRestart) {
			if m.stopping() {
				stopIdle(idle)
				return 0, nil
			}
			err := idle.Wait()
			if time.Since(started) >= minDuration(m.opts.IdleRestart, IdleStableWindow) {
				backoff.Reset()
			}
			return 0, err
		}
		// Close writes DONE and releases the client; Wait reads the tagged OK.
		closeErr := idle.Close()
		waitErr := idle.Wait()
		if closeErr != nil {
			return 0, closeErr
		}
		if waitErr != nil {
			return 0, waitErr
		}
		backoff.Reset()
	}
}

// waitIdle blocks until d elapses (returns true) or the client connection closes
// early or the manager stops (returns false).
func (m *AccountConnManager) waitIdle(client *imapclient.Client, d time.Duration) bool {
	if d <= 0 {
		return !m.stopping()
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-m.stop:
		return false
	case <-client.Closed():
		return false
	case <-timer.C:
		return true
	}
}

func minDuration(a, b time.Duration) time.Duration {
	if a < b {
		return a
	}
	return b
}

// stopContext returns a Context cancelled when timeout expires or m.stop closes.
func (m *AccountConnManager) stopContext(timeout time.Duration) (context.Context, context.CancelFunc) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	done := make(chan struct{})
	go func() {
		select {
		case <-m.stop:
			cancel()
		case <-done:
		}
	}()
	return ctx, func() {
		close(done)
		cancel()
	}
}

// stopIdle ends a running IDLE without waiting for the server's tagged reply.
// Close blocks until DONE is written, which never returns when the connection
// is already gone, so it runs on its own goroutine and the caller only waits a
// short while for the write to land.
func stopIdle(idle *imapclient.IdleCommand) {
	done := make(chan struct{})
	go func() {
		defer close(done)
		_ = idle.Close()
	}()
	select {
	case <-done:
	case <-time.After(time.Second):
	}
}

// pollInbox is the no-IDLE fallback: the worker NOOPs INBOX every
// InboxPollInterval and wakes the sync engine when the message count changes.
func (m *AccountConnManager) pollInbox() {
	var last uint32
	first := true
	for {
		if !m.sleep(m.opts.PollInterval) || m.stopping() {
			return
		}
		err := m.WithWorker(context.Background(), func(client *imapclient.Client) error {
			if _, err := client.Select("INBOX", nil).Wait(); err != nil {
				return err
			}
			if err := client.Noop().Wait(); err != nil {
				return err
			}
			if mailbox := client.Mailbox(); mailbox != nil {
				if !first && mailbox.NumMessages != last {
					m.notifyNewMail()
				}
				last, first = mailbox.NumMessages, false
			}
			return nil
		})
		if err != nil && (m.stopping() || m.AuthFailed()) {
			return
		}
		if err != nil && !m.sleep(m.opts.PollInterval) {
			return
		}
	}
}

// notifyNewMail wakes the worker and forwards the event to the sync engine.
func (m *AccountConnManager) notifyNewMail() {
	m.wakeWorker()
	if m.opts.OnNewMail != nil {
		m.opts.OnNewMail(m.cfg.AccountID)
	}
	select {
	case m.idleCh <- struct{}{}:
	default:
	}
}

// NewMail returns the channel that fires when the IDLE watcher sees new mail.
func (m *AccountConnManager) NewMail() <-chan struct{} { return m.idleCh }

// supportsIDLE reports whether the server advertises the IDLE extension.
func supportsIDLE(client *imapclient.Client) bool {
	caps := client.Caps()
	if caps == nil {
		return false
	}
	_, ok := caps[imap.CapIdle]
	return ok
}

// stopping reports whether Close has been called.
func (m *AccountConnManager) stopping() bool {
	select {
	case <-m.stop:
		return true
	default:
		return false
	}
}

// sleep waits for d and reports false when the manager stopped first.
func (m *AccountConnManager) sleep(d time.Duration) bool {
	if d <= 0 {
		return !m.stopping()
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-m.stop:
		return false
	case <-timer.C:
		return true
	}
}

// dial acquires a connection slot, opens the client and releases the slot when
// the connection closes; the semaphore enforces the two-connection cap.
func (m *AccountConnManager) dial(ctx context.Context) (*imapclient.Client, error) {
	if _, ok := ctx.Deadline(); !ok {
		var cancel context.CancelFunc
		ctx, cancel = m.stopContext(m.opts.DialTimeout)
		defer cancel()
	}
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
		m.recordFailure(err)
		return nil, err
	}
	m.recordSuccess()
	go func() {
		<-client.Closed()
		<-m.slots
	}()
	return client, nil
}

// resetTimer restarts t with d, draining a pending tick.
func resetTimer(t *time.Timer, d time.Duration) {
	if !t.Stop() {
		select {
		case <-t.C:
		default:
		}
	}
	t.Reset(d)
}
