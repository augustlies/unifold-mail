// Package middleware holds the HTTP guards shared by every Unifold route:
// per-IP rate limiting, session/JWT authentication and the JSON envelope.
package middleware

import (
	"encoding/json"
	"net"
	"net/http"
	"strconv"
	"sync"
	"time"

	"golang.org/x/time/rate"
)

// maxJSONBody caps request bodies so a malicious client cannot exhaust the
// 1GB memory budget.
const maxJSONBody = 1 << 20

const (
	// LoginAttemptsPerMinute is the token bucket size for login and TOTP
	// endpoints (docs/BLUEPRINT.md §3.2).
	LoginAttemptsPerMinute = 5
	// GeneralRequestsPerMinute is the bucket size for ordinary API calls.
	GeneralRequestsPerMinute = 120
	// FailureThreshold is how many consecutive failures lock an IP.
	FailureThreshold = 5
	// FailureLockout is how long a locked IP stays blocked.
	FailureLockout = 15 * time.Minute

	// limiterSweepThreshold bounds the memory held by idle IP entries.
	limiterSweepThreshold = 512
	idleEntryTTL          = 30 * time.Minute
)

// limiterEntry is one client's bucket plus its failure bookkeeping.
type limiterEntry struct {
	bucket      *rate.Limiter
	failures    int
	lockedUntil time.Time
	lastSeen    time.Time
}

// Limiter is an in-memory, per-key token bucket with a consecutive-failure
// lockout. Nothing is shared between processes, which is all a single
// container needs and keeps Redis out of the 1GB memory budget.
type Limiter struct {
	mu        sync.Mutex
	entries   map[string]*limiterEntry
	limit     rate.Limit
	burst     int
	threshold int
	lockout   time.Duration
	now       func() time.Time
	lastSweep time.Time
}

// NewLimiter builds a limiter allowing perMinute requests with a bucket of
// the same size. threshold <= 0 disables the failure lockout.
func NewLimiter(perMinute, threshold int, lockout time.Duration) *Limiter {
	if perMinute <= 0 {
		perMinute = GeneralRequestsPerMinute
	}
	return &Limiter{
		entries:   make(map[string]*limiterEntry),
		limit:     rate.Limit(float64(perMinute) / 60.0),
		burst:     perMinute,
		threshold: threshold,
		lockout:   lockout,
		now:       time.Now,
	}
}

// NewLoginLimiter returns the strict bucket used by /auth/login and
// /auth/totp/verify: 5 attempts a minute, then a 15 minute lockout.
func NewLoginLimiter() *Limiter {
	return NewLimiter(LoginAttemptsPerMinute, FailureThreshold, FailureLockout)
}

// NewGeneralLimiter returns the 120 requests per minute bucket for the rest
// of the API.
func NewGeneralLimiter() *Limiter {
	return NewLimiter(GeneralRequestsPerMinute, 0, 0)
}

// Allow consumes one token for key. When the request must be rejected it
// returns how long the client should wait before retrying.
func (l *Limiter) Allow(key string) (time.Duration, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := l.now()
	entry := l.entry(key, now)
	if now.Before(entry.lockedUntil) {
		return entry.lockedUntil.Sub(now), false
	}
	if !entry.bucket.AllowN(now, 1) {
		retry := time.Duration(float64(time.Second) / float64(l.limit))
		return retry, false
	}
	return 0, true
}

// Failure records one failed credential attempt for key and locks the key
// once FailureThreshold consecutive failures are reached.
func (l *Limiter) Failure(key string) {
	if l.threshold <= 0 {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()

	now := l.now()
	entry := l.entry(key, now)
	entry.failures++
	if entry.failures >= l.threshold {
		entry.lockedUntil = now.Add(l.lockout)
	}
}

// Success clears the consecutive-failure counter after a valid login.
func (l *Limiter) Success(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()

	if entry, ok := l.entries[key]; ok {
		entry.failures = 0
		entry.lockedUntil = time.Time{}
	}
}

// Middleware rejects the request with 429 when key has no token left or is
// locked out. It does not know whether the handler later succeeds, so the
// handler reports outcomes through Failure and Success.
func (l *Limiter) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		retry, ok := l.Allow(ClientIP(r))
		if !ok {
			seconds := int(retry.Seconds())
			if seconds < 1 {
				seconds = 1
			}
			w.Header().Set("Retry-After", strconv.Itoa(seconds))
			WriteError(w, http.StatusTooManyRequests, "RATE_LIMITED",
				"too many attempts, please try again later")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// entry returns the bucket for key, creating it on first use and pruning
// idle buckets once the map grows large.
func (l *Limiter) entry(key string, now time.Time) *limiterEntry {
	if entry, ok := l.entries[key]; ok {
		entry.lastSeen = now
		return entry
	}
	entry := &limiterEntry{bucket: rate.NewLimiter(l.limit, l.burst), lastSeen: now}
	l.entries[key] = entry
	if len(l.entries) > limiterSweepThreshold && now.Sub(l.lastSweep) > idleEntryTTL {
		for k, v := range l.entries {
			if now.Sub(v.lastSeen) > idleEntryTTL && !now.Before(v.lockedUntil) {
				delete(l.entries, k)
			}
		}
		l.lastSweep = now
	}
	return entry
}

// ClientIP is the rate-limit and audit key. It deliberately ignores
// X-Forwarded-For: a spoofable header must not be able to reset a lockout.
func ClientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// envelope is the uniform JSON shape of docs/BLUEPRINT.md §5.2.
type envelope struct {
	Data  any        `json:"data"`
	Error *errorBody `json:"error"`
}

type errorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

// WriteJSON writes the success envelope.
func WriteJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(envelope{Data: data})
}

// WriteError writes the error envelope. Messages must stay free of
// credentials and internal detail (AGENTS.md 铁律 6).
func WriteError(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(envelope{Error: &errorBody{Code: code, Message: message}})
}

// DecodeJSON reads a size-limited JSON body, answering 400 on failure.
func DecodeJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBody)
	if err := json.NewDecoder(r.Body).Decode(dst); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_REQUEST", "request body must be valid JSON")
		return false
	}
	return true
}
