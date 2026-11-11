package middleware

import (
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync/atomic"
)

// trustedProxies holds the reverse proxies whose forwarded headers count.
// A nil pointer or empty list means no proxy is trusted.
var trustedProxies atomic.Pointer[[]netip.Prefix]

// ConfigureTrustedProxies sets the reverse proxies allowed to report the
// client address (CF-Connecting-IP) and scheme (X-Forwarded-Proto). The
// process configures it once at start-up; tests may call it repeatedly.
// nil trusts no proxy.
func ConfigureTrustedProxies(prefixes []netip.Prefix) {
	if len(prefixes) == 0 {
		trustedProxies.Store(nil)
		return
	}
	copied := append([]netip.Prefix(nil), prefixes...)
	trustedProxies.Store(&copied)
}

// remoteHost returns the host part of r.RemoteAddr, or the raw value when it
// carries no port.
func remoteHost(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// fromTrustedProxy reports whether the direct peer is a configured proxy.
func fromTrustedProxy(r *http.Request) bool {
	list := trustedProxies.Load()
	if list == nil {
		return false
	}
	addr, err := netip.ParseAddr(remoteHost(r))
	if err != nil {
		return false
	}
	addr = addr.Unmap()
	for _, prefix := range *list {
		if prefix.Contains(addr) {
			return true
		}
	}
	return false
}

// ClientIP is the rate-limit and audit key. CF-Connecting-IP is believed only
// when the direct peer is a trusted proxy and the header is a valid IP;
// X-Forwarded-For is never read, so a spoofed header cannot reset a lockout.
func ClientIP(r *http.Request) string {
	if fromTrustedProxy(r) {
		if addr, err := netip.ParseAddr(strings.TrimSpace(r.Header.Get("CF-Connecting-IP"))); err == nil {
			return addr.Unmap().String()
		}
	}
	return remoteHost(r)
}

// IsHTTPSRequest reports whether the client reached us over HTTPS: either TLS
// terminated here, or a trusted proxy says so via X-Forwarded-Proto.
func IsHTTPSRequest(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	return fromTrustedProxy(r) &&
		strings.ToLower(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto"))) == "https"
}
