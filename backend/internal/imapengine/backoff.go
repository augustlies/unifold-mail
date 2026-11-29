package imapengine

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"math/rand"
	"mime"
	"net"
	"strconv"
	"strings"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"
)

// Reconnect policy fixed by docs/BLUEPRINT.md §2.1: 5s -> 15s -> 1m -> ... up
// to 15m, with ±20% jitter so a fleet of mailboxes never reconnects in lockstep.
const (
	BackoffBase   = 5 * time.Second
	BackoffMax    = 15 * time.Minute
	BackoffFactor = 2.0
	BackoffJitter = 0.2
)

// Account status values stored in email_accounts.status. AuthError is terminal:
// the engine stops reconnecting until the user re-enters the app password.
const (
	AccountStatusActive       = "active"
	AccountStatusSyncing      = "syncing"
	AccountStatusAuthError    = "auth_error"
	AccountStatusNetworkError = "network_error"
)

// ErrAuthFailed marks a rejected credential. It is terminal for the reconnect
// loop and never carries the password itself (AGENTS.md 铁律 6).
var ErrAuthFailed = errors.New("imapengine: authentication failed")

// ErrUIDValidityChanged means a persisted message UID belongs to an older
// mailbox generation and must not be used for a remote read or mutation.
var ErrUIDValidityChanged = errors.New("imapengine: mailbox UIDVALIDITY changed")

// Backoff produces the delay before the next reconnect attempt. It is not safe
// for concurrent use; each connection slot owns one.
type Backoff struct {
	base, max      time.Duration
	factor, jitter float64
	rand           *rand.Rand
	next           time.Duration
}

// NewBackoff returns the production policy: 5s base, 2.0 multiplier, 15m cap
// and ±20% jitter.
func NewBackoff() *Backoff {
	return NewBackoffWith(BackoffBase, BackoffMax, BackoffFactor, BackoffJitter)
}

// NewBackoffWith returns a policy with explicit parameters, which the tests use
// to keep the suite fast.
func NewBackoffWith(base, max time.Duration, factor, jitter float64) *Backoff {
	if base <= 0 {
		base = BackoffBase
	}
	if max < base {
		max = base
	}
	if factor < 1 {
		factor = BackoffFactor
	}
	if jitter < 0 || jitter > 1 {
		jitter = BackoffJitter
	}
	return &Backoff{base: base, max: max, factor: factor, jitter: jitter,
		rand: rand.New(rand.NewSource(time.Now().UnixNano()))}
}

// Next returns the delay for the upcoming attempt and advances the schedule.
func (b *Backoff) Next() time.Duration {
	if b.next == 0 {
		b.next = b.base
	} else if b.next = time.Duration(float64(b.next) * b.factor); b.next > b.max {
		b.next = b.max
	}
	return b.jittered(b.next)
}

// Reset forgets the schedule after a successful connection.
func (b *Backoff) Reset() { b.next = 0 }

// jittered spreads d by ±jitter so retries of many accounts do not align.
func (b *Backoff) jittered(d time.Duration) time.Duration {
	if b.jitter == 0 {
		return d
	}
	spread := float64(d) * b.jitter
	offset := (b.rand.Float64()*2 - 1) * spread
	if out := time.Duration(float64(d) + offset); out >= 0 {
		return out
	}
	return 0
}

// IsAuthFailed reports whether err is a rejected credential: an IMAP
// AUTHENTICATIONFAILED / AUTHORIZATIONFAILED response code, or the text NetEase
// and QQ use when an authorization code has been revoked.
func IsAuthFailed(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, ErrAuthFailed) {
		return true
	}
	var imapErr *imap.Error
	if errors.As(err, &imapErr) {
		switch imapErr.Code {
		case imap.ResponseCodeAuthenticationFailed, imap.ResponseCodeAuthorizationFailed:
			return true
		}
	}
	text := strings.ToLower(err.Error())
	for _, marker := range []string{
		"authenticationfailed", "authorizationfailed", "authentication failed",
		"invalid credentials", "unsafe login", "授权码",
	} {
		if strings.Contains(text, marker) {
			return true
		}
	}
	return false
}

// isConnBroken reports whether err means the connection is unusable.
func isConnBroken(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, net.ErrClosed) || errors.Is(err, ErrConnClosed) ||
		errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		return true
	}
	text := strings.ToLower(err.Error())
	return strings.Contains(text, "closed") || strings.Contains(text, "broken pipe") ||
		strings.Contains(text, "connection reset")
}

// dialAccount opens, identifies and logs in one IMAP connection. NetEase
// mailboxes need the RFC 2971 ID handshake, which is sent before LOGIN when
// SendIMAPID is set or the address belongs to a NetEase domain. onMail receives
// the unsolicited mailbox updates (EXISTS, EXPUNGE, FETCH) the IDLE slot relies
// on; it may be nil.
func dialAccount(ctx context.Context, cfg AccountConnConfig, onMail func()) (*imapclient.Client, error) {
	addr := net.JoinHostPort(cfg.IMAPHost, strconv.Itoa(portOf(cfg.IMAPPort, 993)))
	options := &imapclient.Options{
		TLSConfig:   &tls.Config{ServerName: cfg.IMAPHost, MinVersion: tls.VersionTLS12},
		WordDecoder: &mime.WordDecoder{CharsetReader: charsetReader},
	}
	if onMail != nil {
		options.UnilateralDataHandler = &imapclient.UnilateralDataHandler{
			Mailbox: func(data *imapclient.UnilateralDataMailbox) {
				if data != nil && data.NumMessages != nil {
					onMail()
				}
			},
			Expunge: func(uint32) { onMail() },
			Fetch:   func(*imapclient.FetchMessageData) { onMail() },
		}
	}
	conn, err := dialRawConn(ctx, addr, cfg.IMAPSecurity, options.TLSConfig)
	if err != nil {
		return nil, err
	}
	unhook := closeOnCancel(ctx, conn)
	defer unhook()
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	} else {
		_ = conn.SetDeadline(time.Now().Add(DialTimeout))
	}

	var client *imapclient.Client
	if strings.EqualFold(cfg.IMAPSecurity, "starttls") {
		if client, err = imapclient.NewStartTLS(conn, options); err != nil {
			_ = conn.Close()
			return nil, err
		}
	} else {
		client = imapclient.New(conn, options)
		if err := client.WaitGreeting(); err != nil {
			_ = conn.Close()
			return nil, err
		}
	}
	if cfg.SendIMAPID || isNeteaseAddress(cfg.EmailAddress) {
		if err := sendID(client); err != nil {
			_ = client.Close()
			return nil, err
		}
	}
	if err := loginAccount(ctx, client, cfg); err != nil {
		_ = client.Close()
		return nil, err
	}
	if !unhook() {
		// The dial context was cancelled first and is closing the connection.
		_ = client.Close()
		return nil, fmt.Errorf("imapengine: dial cancelled: %w", ctx.Err())
	}
	_ = conn.SetDeadline(time.Time{})
	return client, nil
}

func dialRawConn(ctx context.Context, addr, security string, tlsCfg *tls.Config) (net.Conn, error) {
	dialer := &net.Dialer{Timeout: DialTimeout}
	switch strings.ToLower(security) {
	case "starttls", "none":
		return dialer.DialContext(ctx, "tcp", addr)
	default:
		tlsDialer := &tls.Dialer{NetDialer: dialer, Config: tlsCfg}
		return tlsDialer.DialContext(ctx, "tcp", addr)
	}
}

func usernameOfConn(cfg AccountConnConfig) string {
	if cfg.IMAPUsername != "" {
		return cfg.IMAPUsername
	}
	return cfg.EmailAddress
}

// closeOnCancel closes c if ctx is cancelled before the returned unhook runs.
// Once unhook returns, c is never closed by this hook, even when ctx is
// cancelled right afterwards: dial cancels its context after handing the
// connection out, and a watcher goroutine that saw "done" and "cancelled" at
// once used to close the live worker connection at random. unhook reports
// false when the cancel won and c is being closed; calling it again is safe.
func closeOnCancel(ctx context.Context, c interface{ Close() error }) func() bool {
	return context.AfterFunc(ctx, func() { _ = c.Close() })
}
