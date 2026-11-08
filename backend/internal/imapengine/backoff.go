package imapengine

import (
	"errors"
	"math/rand"
	"strings"
	"time"

	"github.com/emersion/go-imap/v2"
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

// Backoff produces the delay before the next reconnect attempt. It is not safe
// for concurrent use; each connection slot owns one.
type Backoff struct {
	base   time.Duration
	max    time.Duration
	factor float64
	jitter float64
	rand   *rand.Rand
	next   time.Duration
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
// The first call returns roughly the base delay, then 2x, 4x ... capped at max.
func (b *Backoff) Next() time.Duration {
	if b.next == 0 {
		b.next = b.base
	} else {
		b.next = time.Duration(float64(b.next) * b.factor)
		if b.next > b.max {
			b.next = b.max
		}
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
	out := time.Duration(float64(d) + offset)
	if out < 0 {
		out = 0
	}
	return out
}

// IsAuthError reports whether err is a rejected credential: an IMAP
// AUTHENTICATIONFAILED / AUTHORIZATIONFAILED response code, or the text NetEase
// and QQ use when an authorization code has been revoked.
func IsAuthError(err error) bool {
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
