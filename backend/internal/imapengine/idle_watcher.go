package imapengine

import (
	"context"
	"crypto/tls"
	"errors"
	"mime"
	"net"
	"strconv"
	"strings"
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
)

// runIdleWatcher owns slot 1 for the lifetime of the manager. The reconnect
// delay follows the exponential backoff and is reset as soon as IDLE is
// established again, so a long healthy run never inherits an old delay.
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
		if IsAuthError(err) {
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
// backoff is reset once IDLE is running, so the next unrelated failure starts
// again from the base delay.
func (m *AccountConnManager) watchInbox(backoff *Backoff) (time.Duration, error) {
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
		backoff.Reset()
		if !m.sleep(m.opts.IdleRestart) {
			stopIdle(idle)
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

// dial acquires a connection slot, opens the client and releases the slot when
// the connection closes; the semaphore enforces the two-connection cap.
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

// dialAccount opens, identifies and logs in one IMAP connection. NetEase
// mailboxes need the RFC 2971 ID handshake, which is sent before LOGIN when
// SendIMAPID is set. onMail receives the unsolicited mailbox updates the IDLE
// slot relies on; it may be nil.
func dialAccount(ctx context.Context, cfg AccountConnConfig, onMail func()) (*imapclient.Client, error) {
	addr := net.JoinHostPort(cfg.IMAPHost, strconv.Itoa(portOf(cfg.IMAPPort, 993)))
	options := &imapclient.Options{
		Dialer:      &net.Dialer{Timeout: DialTimeout},
		TLSConfig:   &tls.Config{ServerName: cfg.IMAPHost, MinVersion: tls.VersionTLS12},
		WordDecoder: &mime.WordDecoder{CharsetReader: charsetReader},
	}
	if onMail != nil {
		// The handler runs on the client's read goroutine, so it only signals.
		options.UnilateralDataHandler = &imapclient.UnilateralDataHandler{
			Mailbox: func(data *imapclient.UnilateralDataMailbox) {
				if data != nil && data.NumMessages != nil {
					onMail()
				}
			},
			Expunge: func(uint32) { onMail() },
		}
	}
	var client *imapclient.Client
	var err error
	switch strings.ToLower(cfg.IMAPSecurity) {
	case "starttls":
		client, err = imapclient.DialStartTLS(addr, options)
	case "none":
		client, err = imapclient.DialInsecure(addr, options)
	default:
		client, err = imapclient.DialTLS(addr, options)
	}
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		_ = client.Close()
		return nil, err
	}
	if cfg.SendIMAPID {
		if _, err := client.ID(&imap.IDData{
			Name: "Unifold", Version: "1.0.0", Vendor: "UnifoldProject",
			Address: "support@unifold.local",
		}).Wait(); err != nil {
			_ = client.Close()
			return nil, err
		}
	}
	if err := client.Login(usernameOfConn(cfg), cfg.Credential).Wait(); err != nil {
		_ = client.Close()
		return nil, err
	}
	return client, nil
}

func usernameOfConn(cfg AccountConnConfig) string {
	if cfg.IMAPUsername != "" {
		return cfg.IMAPUsername
	}
	return cfg.EmailAddress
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

// isConnBroken reports whether err means the connection is unusable.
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
