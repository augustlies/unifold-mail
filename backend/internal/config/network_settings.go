package config

import (
	"errors"
	"fmt"
	"net/netip"
	"strings"
)

// Network settings decide how the HTTP layer treats the network in front of
// the process: whether session cookies carry the Secure flag, and which
// reverse proxies may be believed when they report the client address.
//
// Both defaults are the safe ones: cookies are Secure unless explicitly turned
// off, and no proxy is trusted until it is listed (AGENTS.md 铁律 5).
const (
	// EnvCookieSecure selects the Secure-cookie mode.
	EnvCookieSecure = "UNIFOLD_COOKIE_SECURE"
	// EnvTrustedProxies lists the reverse proxies whose forwarded headers count.
	EnvTrustedProxies = "UNIFOLD_TRUSTED_PROXIES"
)

// CookieSecureMode is the resolved value of EnvCookieSecure.
type CookieSecureMode string

const (
	// CookieSecureAlways marks every session cookie Secure (the default).
	CookieSecureAlways CookieSecureMode = "always"
	// CookieSecureAuto marks cookies Secure only on HTTPS requests.
	CookieSecureAuto CookieSecureMode = "auto"
	// CookieSecureOff never marks cookies Secure; plain-HTTP LAN testing only.
	CookieSecureOff CookieSecureMode = "off"
)

// NetworkSettings is the resolved network configuration.
type NetworkSettings struct {
	// CookieSecure is the Secure-cookie mode.
	CookieSecure CookieSecureMode
	// TrustedProxies holds the proxies allowed to report the client address.
	// An empty slice means no proxy is trusted.
	TrustedProxies []netip.Prefix
}

// ErrInvalidNetworkSetting is returned for an unusable network setting. The
// message names the variable but never echoes its value.
var ErrInvalidNetworkSetting = errors.New("config: invalid network setting")

// LoadNetworkSettings resolves the network settings from getenv. A nil getenv
// is treated as an empty environment, which yields the defaults.
func LoadNetworkSettings(getenv func(string) string) (NetworkSettings, error) {
	if getenv == nil {
		getenv = func(string) string { return "" }
	}

	mode, err := parseCookieSecureMode(getenv(EnvCookieSecure))
	if err != nil {
		return NetworkSettings{}, err
	}
	proxies, err := parseTrustedProxies(getenv(EnvTrustedProxies))
	if err != nil {
		return NetworkSettings{}, err
	}
	return NetworkSettings{CookieSecure: mode, TrustedProxies: proxies}, nil
}

// parseCookieSecureMode maps the accepted spellings onto a mode. Empty means
// the default (always), so an unset variable keeps cookies Secure.
func parseCookieSecureMode(raw string) (CookieSecureMode, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "true", "1", "always":
		return CookieSecureAlways, nil
	case "auto":
		return CookieSecureAuto, nil
	case "false", "0", "off":
		return CookieSecureOff, nil
	default:
		return "", fmt.Errorf("%s: %w: want always, auto or off", EnvCookieSecure, ErrInvalidNetworkSetting)
	}
}

// parseTrustedProxies accepts a comma-separated list of IPs and CIDRs. A bare
// IP becomes a single-host prefix (/32 or /128). Trusting every address is
// rejected: it would let any client forge the forwarded headers.
func parseTrustedProxies(raw string) ([]netip.Prefix, error) {
	prefixes := []netip.Prefix{}
	for _, item := range strings.Split(raw, ",") {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		prefix, err := parseProxyEntry(item)
		if err != nil {
			return nil, err
		}
		prefixes = append(prefixes, prefix)
	}
	return prefixes, nil
}

func parseProxyEntry(item string) (netip.Prefix, error) {
	if strings.Contains(item, "/") {
		prefix, err := netip.ParsePrefix(item)
		if err != nil {
			return netip.Prefix{}, fmt.Errorf("%s: %w: bad CIDR entry", EnvTrustedProxies, ErrInvalidNetworkSetting)
		}
		if prefix.Bits() == 0 {
			return netip.Prefix{}, fmt.Errorf("%s: %w: refusing to trust every address", EnvTrustedProxies, ErrInvalidNetworkSetting)
		}
		return prefix.Masked(), nil
	}
	addr, err := netip.ParseAddr(item)
	if err != nil {
		return netip.Prefix{}, fmt.Errorf("%s: %w: bad IP entry", EnvTrustedProxies, ErrInvalidNetworkSetting)
	}
	return netip.PrefixFrom(addr, addr.BitLen()), nil
}
