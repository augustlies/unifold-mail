package imapengine

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/emersion/go-imap/v2/imapclient"
)

// IDLE policy (docs/BLUEPRINT.md §2.1). IDLE is re-issued every 14 minutes so
// NAT sessions and server inactivity timers never drop the connection; when the
// server has no IDLE extension the watcher closes slot 1 and the worker polls
// INBOX every 30 seconds instead.
// IdleStableWindow is the minimum time an IDLE session must stay alive before
// the reconnect backoff is reset, so a server that accepts IDLE and immediately
// drops the connection still triggers exponential backoff.
const (
	IdleRestartInterval = 14 * time.Minute
	IdleStableWindow    = 500 * time.Millisecond
	InboxPollInterval   = 30 * time.Second
)

// runIdleWatcher owns slot 1 for the lifetime of the manager. The reconnect
// delay follows the exponential backoff and is reset once an IDLE session has
// stayed alive cleanly, so a long healthy run never inherits an old delay.
func (m *AccountConnManager) runIdleWatcher() {
	backoff := NewBackoffWith(m.opts.Backoff.base, m.opts.Backoff.max,
		m.opts.Backoff.factor, m.opts.Backoff.jitter)
	reconnect := false // set after the first SELECT INBOX; only this goroutine touches it
	loggedPoll := false
	loggedIdle := false
	for {
		if m.stopping() || m.AuthFailed() {
			return
		}
		wait, err := m.watchInbox(backoff, &reconnect, &loggedIdle)
		if m.stopping() {
			return
		}
		if err == nil {
			// The server has no IDLE: slot 1 stays closed and the worker polls.
			if !loggedPoll {
				loggedPoll = true
				slog.Info("imap inbox watcher", "account", m.cfg.AccountID, "host", m.cfg.IMAPHost, "mode", "poll", "interval", m.opts.PollInterval)
			}
			m.pollInbox(backoff)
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
// IdleStableWindow without dropping. Every successful SELECT after the first
// one triggers a resync, covering mail delivered while the connection was down.
func (m *AccountConnManager) watchInbox(backoff *Backoff, reconnect *bool, loggedIdle *bool) (time.Duration, error) {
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
	if *reconnect {
		// Mail that arrived while slot 1 was down raised no EXISTS: sync now.
		m.notifyResync()
	}
	*reconnect = true
	if !*loggedIdle {
		*loggedIdle = true
		slog.Info("imap inbox watcher", "account", m.cfg.AccountID, "host", m.cfg.IMAPHost, "mode", "idle")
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

// inboxPollState detects mailbox changes from SELECT metadata. UIDNEXT catches
// an append even when an expunge keeps the message count unchanged.
type inboxPollState struct {
	initialized bool
	uidValidity uint32
	uidNext     uint32
	numMessages uint32
}

func (s *inboxPollState) observe(uidValidity, uidNext, numMessages uint32) (resync, changed bool) {
	if !s.initialized {
		s.initialized = true
		s.uidValidity, s.uidNext, s.numMessages = uidValidity, uidNext, numMessages
		return true, false
	}
	validityChanged := s.uidValidity != 0 && uidValidity != 0 && s.uidValidity != uidValidity
	uidAdvanced := s.uidNext != 0 && uidNext != 0 && uidNext > s.uidNext
	uidRegressed := s.uidNext != 0 && uidNext != 0 && uidNext < s.uidNext
	countChanged := numMessages != s.numMessages
	s.uidValidity, s.uidNext, s.numMessages = uidValidity, uidNext, numMessages
	return validityChanged || uidRegressed || (countChanged && !uidAdvanced),
		validityChanged || uidAdvanced || uidRegressed || countChanged
}

// pollInbox is the no-IDLE fallback. The first SELECT requests a full resync,
// then subsequent SELECTs compare UIDVALIDITY, UIDNEXT, and message count.
func (m *AccountConnManager) pollInbox(backoff *Backoff) {
	state := inboxPollState{}
	wait := time.Duration(0)
	for {
		if (wait > 0 && !m.sleep(wait)) || m.stopping() {
			return
		}
		ctx, cancel := m.stopContext(m.opts.DialTimeout)
		err := m.WithWorker(ctx, func(client *imapclient.Client) error {
			selected, err := client.Select("INBOX", nil).Wait()
			if err != nil {
				return err
			}
			if selected == nil {
				return fmt.Errorf("imapengine: SELECT INBOX returned no mailbox state")
			}
			resync, changed := state.observe(uint32(selected.UIDValidity),
				uint32(selected.UIDNext), selected.NumMessages)
			if resync {
				m.notifyResync()
			} else if changed {
				m.notifyNewMail()
			}
			return nil
		})
		cancel()
		if err != nil {
			if m.stopping() || m.AuthFailed() {
				return
			}
			wait = backoff.Next()
			slog.Warn("imap inbox poll failed", "account", m.cfg.AccountID,
				"host", m.cfg.IMAPHost, "retry_in", wait, "err", err)
			continue
		}
		backoff.Reset()
		wait = m.opts.PollInterval
	}
}

// notifyNewMail wakes the worker and forwards the event to the sync engine.
func (m *AccountConnManager) notifyNewMail() {
	m.wakeWorker()
	if m.opts.OnNewMail != nil {
		m.opts.OnNewMail(m.cfg.AccountID)
	}
	m.signalNewMail()
}

// notifyResync requests the full safety-net sync used after reconnect and by
// periodic resync. Existing managers without OnResync keep the old callback.
func (m *AccountConnManager) notifyResync() {
	m.wakeWorker()
	if m.opts.OnResync != nil {
		m.opts.OnResync(m.cfg.AccountID)
	} else if m.opts.OnNewMail != nil {
		m.opts.OnNewMail(m.cfg.AccountID)
	}
	m.signalNewMail()
}

func (m *AccountConnManager) signalNewMail() {
	select {
	case m.idleCh <- struct{}{}:
	default:
	}
}

// NewMail returns the channel that fires when the IDLE watcher sees new mail.
func (m *AccountConnManager) NewMail() <-chan struct{} { return m.idleCh }
