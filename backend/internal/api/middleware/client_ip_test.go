package middleware

import (
	"context"
	"crypto/tls"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// trustProxies configures the trusted list for one test and resets it after.
func trustProxies(t *testing.T, entries ...string) {
	t.Helper()
	prefixes := make([]netip.Prefix, 0, len(entries))
	for _, e := range entries {
		prefixes = append(prefixes, netip.MustParsePrefix(e))
	}
	ConfigureTrustedProxies(prefixes)
	t.Cleanup(func() { ConfigureTrustedProxies(nil) })
}

func requestFrom(remote string, headers map[string]string) *http.Request {
	r := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", nil)
	r.RemoteAddr = remote
	for k, v := range headers {
		r.Header.Set(k, v)
	}
	return r
}

func TestClientIPUntrustedSourceIgnoresCFHeader(t *testing.T) {
	trustProxies(t, "172.30.53.53/32")
	r := requestFrom("203.0.113.9:4444", map[string]string{"CF-Connecting-IP": "198.51.100.7"})
	if got := ClientIP(r); got != "203.0.113.9" {
		t.Fatalf("ClientIP = %q, want RemoteAddr host", got)
	}
}

func TestClientIPNoTrustedProxiesIgnoresCFHeader(t *testing.T) {
	ConfigureTrustedProxies(nil)
	r := requestFrom("172.30.53.53:4444", map[string]string{"CF-Connecting-IP": "198.51.100.7"})
	if got := ClientIP(r); got != "172.30.53.53" {
		t.Fatalf("ClientIP = %q, want RemoteAddr host", got)
	}
}

func TestClientIPTrustedSourceUsesCFHeader(t *testing.T) {
	trustProxies(t, "172.30.53.0/24", "fd00::/64")
	cases := []struct{ remote, header, want string }{
		{"172.30.53.53:4444", "198.51.100.7", "198.51.100.7"},
		{"172.30.53.53:4444", " 2001:db8::1 ", "2001:db8::1"},
		{"[fd00::5]:4444", "198.51.100.8", "198.51.100.8"},
		{"[::ffff:172.30.53.53]:4444", "198.51.100.9", "198.51.100.9"},
	}
	for _, tc := range cases {
		r := requestFrom(tc.remote, map[string]string{"CF-Connecting-IP": tc.header})
		if got := ClientIP(r); got != tc.want {
			t.Errorf("ClientIP(%s, %q) = %q, want %q", tc.remote, tc.header, got, tc.want)
		}
	}
}

func TestClientIPTrustedSourceInvalidHeaderFallsBack(t *testing.T) {
	trustProxies(t, "172.30.53.53/32")
	for _, header := range []string{"", "not-an-ip", "198.51.100.7, 10.0.0.1", "198.51.100.7:80"} {
		r := requestFrom("172.30.53.53:4444", map[string]string{"CF-Connecting-IP": header})
		if got := ClientIP(r); got != "172.30.53.53" {
			t.Errorf("ClientIP(header %q) = %q, want RemoteAddr host", header, got)
		}
	}
}

func TestClientIPNeverReadsXForwardedFor(t *testing.T) {
	trustProxies(t, "172.30.53.53/32")
	for _, remote := range []string{"172.30.53.53:4444", "203.0.113.9:4444"} {
		r := requestFrom(remote, map[string]string{"X-Forwarded-For": "198.51.100.7"})
		host := remote[:len(remote)-len(":4444")]
		if got := ClientIP(r); got != host {
			t.Errorf("ClientIP(%s with XFF) = %q, want %q", remote, got, host)
		}
	}
}

func TestClientIPRemoteAddrWithoutPort(t *testing.T) {
	ConfigureTrustedProxies(nil)
	r := requestFrom("203.0.113.9", nil)
	if got := ClientIP(r); got != "203.0.113.9" {
		t.Fatalf("ClientIP = %q", got)
	}
}

func TestClientIPIsHTTPSRequest(t *testing.T) {
	trustProxies(t, "172.30.53.53/32")
	cases := []struct {
		name   string
		remote string
		proto  string
		tls    bool
		want   bool
	}{
		{"tls direct", "203.0.113.9:1", "", true, true},
		{"plain untrusted forged proto", "203.0.113.9:1", "https", false, false},
		{"plain trusted https proto", "172.30.53.53:1", " HTTPS ", false, true},
		{"plain trusted http proto", "172.30.53.53:1", "http", false, false},
		{"plain trusted no proto", "172.30.53.53:1", "", false, false},
	}
	for _, tc := range cases {
		r := requestFrom(tc.remote, map[string]string{"X-Forwarded-Proto": tc.proto})
		if tc.tls {
			r.TLS = &tls.ConnectionState{}
		}
		if got := IsHTTPSRequest(r); got != tc.want {
			t.Errorf("%s: IsHTTPSRequest = %v, want %v", tc.name, got, tc.want)
		}
	}
}

// loginCookies runs StartSession for a Web client and returns the cookies set.
func loginCookies(t *testing.T, a *Authenticator, user *repository.User, r *http.Request) []*http.Cookie {
	t.Helper()
	rec := httptest.NewRecorder()
	if _, err := a.StartSession(context.Background(), rec, r, user, repository.ClientWeb); err != nil {
		t.Fatalf("StartSession: %v", err)
	}
	cookies := rec.Result().Cookies()
	if len(cookies) != 2 {
		t.Fatalf("got %d cookies, want session + csrf", len(cookies))
	}
	return cookies
}

func newCookieAuth(t *testing.T) (*Authenticator, *repository.User) {
	t.Helper()
	repo := newAgentTestRepo(t)
	issuer, err := NewTokenIssuer([]byte("0123456789abcdef0123456789abcdef"))
	if err != nil {
		t.Fatalf("NewTokenIssuer: %v", err)
	}
	return NewAuthenticator(repo, issuer), newAgentTestUser(t, repo, "cookie-user")
}

func assertSecure(t *testing.T, label string, cookies []*http.Cookie, want bool) {
	t.Helper()
	for _, c := range cookies {
		if c.Secure != want {
			t.Errorf("%s: cookie %s Secure = %v, want %v", label, c.Name, c.Secure, want)
		}
	}
}

func TestClientIPAutoModeSecureCookieOnlyViaTrustedProxy(t *testing.T) {
	trustProxies(t, "172.30.53.53/32")
	a, user := newCookieAuth(t)
	a.SecureCookiesAuto = true

	trusted := requestFrom("172.30.53.53:4444", map[string]string{"X-Forwarded-Proto": "https"})
	assertSecure(t, "trusted proxy https", loginCookies(t, a, user, trusted), true)

	forged := requestFrom("203.0.113.9:4444", map[string]string{"X-Forwarded-Proto": "https"})
	assertSecure(t, "untrusted forged proto", loginCookies(t, a, user, forged), false)

	plain := requestFrom("172.30.53.53:4444", nil)
	assertSecure(t, "trusted proxy plain", loginCookies(t, a, user, plain), false)
}

func TestClientIPAlwaysModeSecureOnPlainRequest(t *testing.T) {
	ConfigureTrustedProxies(nil)
	a, user := newCookieAuth(t)
	a.SecureCookies = true
	plain := requestFrom("203.0.113.9:4444", nil)
	assertSecure(t, "always plain", loginCookies(t, a, user, plain), true)

	rec := httptest.NewRecorder()
	a.ClearCookies(rec)
	assertSecure(t, "always clear", rec.Result().Cookies(), true)
}

func TestClientIPOffModeNeverSecure(t *testing.T) {
	trustProxies(t, "172.30.53.53/32")
	a, user := newCookieAuth(t)
	r := requestFrom("172.30.53.53:4444", map[string]string{"X-Forwarded-Proto": "https"})
	assertSecure(t, "off mode", loginCookies(t, a, user, r), false)
}

func TestClientIPSessionRecordsTrustedClientIP(t *testing.T) {
	trustProxies(t, "172.30.53.53/32")
	a, user := newCookieAuth(t)
	r := requestFrom("172.30.53.53:4444", map[string]string{"CF-Connecting-IP": "198.51.100.7"})
	rec := httptest.NewRecorder()
	tokens, err := a.StartSession(context.Background(), rec, r, user, repository.ClientMobile)
	if err != nil {
		t.Fatalf("StartSession: %v", err)
	}
	session, err := a.Repo.SessionByTokenHash(context.Background(), hashToken(tokens.RefreshToken))
	if err != nil {
		t.Fatalf("SessionByTokenHash: %v", err)
	}
	if session.IPAddress != "198.51.100.7" {
		t.Fatalf("session IP = %q, want CF-Connecting-IP", session.IPAddress)
	}
}
