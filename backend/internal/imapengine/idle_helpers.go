package imapengine

import (
	"context"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"
)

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
