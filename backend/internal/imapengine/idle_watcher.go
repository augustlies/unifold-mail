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
const (
	IdleRestartInterval = 14 * time.Minute
	InboxPollInterval   = 5 * time.Minute
	// idleRetryInterval is the pause before re-opening slot 1 after a failure.
	idleRetryInterval = 30 * time.Second
)

// runIdleWatcher owns slot 1 for the lifetime of the manager.
func (m *AccountConnManager) runIdleWatcher() {
	backoff := NewBackoffWith(m.opts.Backoff.base, m.opts.Backoff.max,
		m.opts.Backoff.factor, m.opts.Backoff.jitter)
	for {
		if m.stopping() || m.AuthFailed() {
			return
		}
		wait, err := m.watchInbox()
		if m.stopping() {
			return
		}
		if err == nil {
			// The server has no IDLE: slot 1 stays closed and the worker polls.
			m.pollInbox()
			continue
		}
		if IsAuthError(err) {
			m.recordFailure(context.Background(), err)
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
// the manager stops. A nil error means the server does not support IDLE.
func (m *AccountConnManager) watchInbox() (time.Duration, error) {
	ctx, cancel := context.WithTimeout(context.Background(), DialTimeout)
	client, err := m.dial(ctx)
	cancel()
	if err != nil {
		return 0, err
	}
	defer func() { _ = client.Close() }()

	if !supportsIDLE(client) {
		return 0, nil
	}
	if _, err := client.Select("INBOX", nil).Wait(); err != nil {
		return 0, err
	}

	for {
		if m.stopping() {
			return 0, nil
		}
		idle, err := client.Idle()
		if err != nil {
			return 0, err
		}
		if !m.sleep(m.opts.IdleRestart) {
			_ = idle.Close()
			return 0, nil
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
		err := m.Do(context.Background(), func(client *imapclient.Client) error {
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
		if err != nil {
			// A broken worker connection must not spin the poll loop.
			if !m.sleep(m.opts.PollInterval) {
				return
			}
		}
	}
}

// notifyNewMail wakes the worker and forwards the event to the sync engine.
func (m *AccountConnManager) notifyNewMail() {
	m.wakeWorker()
	select {
	case m.idleCh <- struct{}{}:
	default:
	}
	if m.opts.OnNewMail != nil {
		m.opts.OnNewMail(m.cfg.AccountID)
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
