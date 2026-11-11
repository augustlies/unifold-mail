package middleware

import (
	"net/http"
	"strconv"
)

// MCPIPRequestsPerMinute caps total MCP requests from a single client IP per
// minute so spraying forged tokens is throttled before authentication or
// audit logging.
const MCPIPRequestsPerMinute = 600

// tokenRateKeyHexLen is the number of SHA-256 hex digits kept in rate-limit
// bucket keys (64 bits), avoiding storing plaintext tokens in memory.
const tokenRateKeyHexLen = 16

// KeyedMiddleware rejects the request with 429 + Retry-After + RATE_LIMITED
// when the bucket selected by key(r) has no token left or is locked out.
func (l *Limiter) KeyedMiddleware(key func(*http.Request) string) func(http.Handler) http.Handler {
	if key == nil {
		key = ClientIP
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			retry, ok := l.Allow(key(r))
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
}

// AgentTokenRateKey builds a per-token rate-limit key from Authorization:
// Bearer <x> as "tok:" + the first 16 hex digits of sha256(x), without storing
// or logging the raw token. Requests without a non-empty Bearer token fall
// back to "ip:" + ClientIP(r).
func AgentTokenRateKey(r *http.Request) string {
	if r == nil {
		return "ip:"
	}
	if raw := bearerToken(r); raw != "" {
		return "tok:" + hashToken(raw)[:tokenRateKeyHexLen]
	}
	return "ip:" + ClientIP(r)
}
