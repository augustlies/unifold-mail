package mailoauth

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/oauth2"
)

func envMap(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func fullEnv() map[string]string {
	return map[string]string{
		EnvPublicURL:             "https://mail.example.com/",
		EnvGoogleClientID:        "g-id",
		EnvGoogleClientSecret:    "g-secret",
		EnvMicrosoftClientID:     "m-id",
		EnvMicrosoftClientSecret: "m-secret",
	}
}

func TestMailOAuthLoadProvidersEnabled(t *testing.T) {
	p := LoadProvidersFromEnv(envMap(fullEnv()))
	if p.PublicURL != "https://mail.example.com" {
		t.Fatalf("public url not trimmed: %q", p.PublicURL)
	}
	if p.MicrosoftTenant != DefaultMicrosoftTenant {
		t.Fatalf("tenant default = %q", p.MicrosoftTenant)
	}
	if got := p.Enabled(); !reflect.DeepEqual(got, []Provider{ProviderGoogle, ProviderMicrosoft}) {
		t.Fatalf("enabled = %v", got)
	}
}

func TestMailOAuthLoadProvidersDisabled(t *testing.T) {
	cases := map[string]map[string]string{
		"empty":         {},
		"no public url": {EnvGoogleClientID: "g", EnvMicrosoftClientID: "m"},
		"no client ids": {EnvPublicURL: "https://x.example", EnvGoogleClientSecret: "s"},
	}
	for name, env := range cases {
		p := LoadProvidersFromEnv(envMap(env))
		if got := p.Enabled(); len(got) != 0 {
			t.Fatalf("%s: enabled = %v", name, got)
		}
		if _, err := p.OAuth2Config(ProviderGoogle); !errors.Is(err, ErrProviderDisabled) {
			t.Fatalf("%s: want ErrProviderDisabled", name)
		}
	}
	only := fullEnv()
	delete(only, EnvMicrosoftClientID)
	if got := LoadProvidersFromEnv(envMap(only)).Enabled(); !reflect.DeepEqual(got, []Provider{ProviderGoogle}) {
		t.Fatalf("google only: enabled = %v", got)
	}
	var nilP *Providers
	if len(nilP.Enabled()) != 0 {
		t.Fatal("nil providers must enable nothing")
	}
	if _, err := nilP.OAuth2Config(ProviderMicrosoft); !errors.Is(err, ErrProviderDisabled) {
		t.Fatal("nil providers: want ErrProviderDisabled")
	}
	if _, err := LoadProvidersFromEnv(envMap(fullEnv())).OAuth2Config("yahoo"); !errors.Is(err, ErrProviderDisabled) {
		t.Fatal("unknown provider: want ErrProviderDisabled")
	}
}

func TestMailOAuthGoogleConfig(t *testing.T) {
	cfg, err := LoadProvidersFromEnv(envMap(fullEnv())).OAuth2Config(ProviderGoogle)
	if err != nil {
		t.Fatalf("config: %v", err)
	}
	if cfg.ClientID != "g-id" || cfg.ClientSecret != "g-secret" {
		t.Fatal("google client credentials mismatch")
	}
	if !reflect.DeepEqual(cfg.Scopes, []string{"https://mail.google.com/"}) {
		t.Fatalf("scopes = %v", cfg.Scopes)
	}
	if cfg.Endpoint.AuthURL != "https://accounts.google.com/o/oauth2/auth" ||
		cfg.Endpoint.TokenURL != "https://oauth2.googleapis.com/token" {
		t.Fatalf("endpoint = %+v", cfg.Endpoint)
	}
	if cfg.RedirectURL != "https://mail.example.com/api/v1/accounts/oauth2/callback" {
		t.Fatalf("redirect = %q", cfg.RedirectURL)
	}
}

func TestMailOAuthMicrosoftConfig(t *testing.T) {
	env := fullEnv()
	p := LoadProvidersFromEnv(envMap(env))
	cfg, err := p.OAuth2Config(ProviderMicrosoft)
	if err != nil {
		t.Fatalf("config: %v", err)
	}
	if cfg.ClientID != "m-id" || cfg.ClientSecret != "m-secret" {
		t.Fatal("microsoft client credentials mismatch")
	}
	want := []string{
		"https://outlook.office.com/IMAP.AccessAsUser.All",
		"https://outlook.office.com/SMTP.Send",
		"offline_access",
	}
	if !reflect.DeepEqual(cfg.Scopes, want) {
		t.Fatalf("scopes = %v", cfg.Scopes)
	}
	if cfg.Endpoint.AuthURL != "https://login.microsoftonline.com/common/oauth2/v2.0/authorize" ||
		cfg.Endpoint.TokenURL != "https://login.microsoftonline.com/common/oauth2/v2.0/token" {
		t.Fatalf("endpoint = %+v", cfg.Endpoint)
	}
	if cfg.RedirectURL != "https://mail.example.com/api/v1/accounts/oauth2/callback" {
		t.Fatalf("redirect = %q", cfg.RedirectURL)
	}
	env[EnvMicrosoftTenant] = "contoso.onmicrosoft.com"
	cfg, err = LoadProvidersFromEnv(envMap(env)).OAuth2Config(ProviderMicrosoft)
	if err != nil {
		t.Fatalf("tenant config: %v", err)
	}
	if cfg.Endpoint.TokenURL != "https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/token" {
		t.Fatalf("tenant token url = %q", cfg.Endpoint.TokenURL)
	}
	// Scopes must be a copy: mutating one config cannot leak into the next.
	cfg.Scopes[0] = "changed"
	if MicrosoftScopes[0] == "changed" {
		t.Fatal("scopes slice shared with package variable")
	}
}

func TestMailOAuthProviderForEmail(t *testing.T) {
	cases := []struct {
		email string
		want  Provider
		ok    bool
	}{
		{"a@gmail.com", ProviderGoogle, true},
		{"A@GMail.COM", ProviderGoogle, true},
		{"b@googlemail.com", ProviderGoogle, true},
		{"c@Outlook.com", ProviderMicrosoft, true},
		{"d@HOTMAIL.com", ProviderMicrosoft, true},
		{"e@live.com", ProviderMicrosoft, true},
		{"f@msn.com", ProviderMicrosoft, true},
		{"g@qq.com", "", false},
		{"h@mail.gmail.com", "", false},
		{"gmail.com", "", false},
		{"i@", "", false},
		{"", "", false},
	}
	for _, c := range cases {
		got, ok := ProviderForEmail(c.email)
		if got != c.want || ok != c.ok {
			t.Fatalf("ProviderForEmail(%q) = %q,%v want %q,%v", c.email, got, ok, c.want, c.ok)
		}
	}
}

func TestMailOAuthMailServers(t *testing.T) {
	imap, smtp, ok := MailServers(ProviderGoogle)
	if !ok || imap != (ServerEndpoint{"imap.gmail.com", 993, "tls"}) ||
		smtp != (ServerEndpoint{"smtp.gmail.com", 465, "tls"}) {
		t.Fatalf("google servers = %+v %+v %v", imap, smtp, ok)
	}
	imap, smtp, ok = MailServers(ProviderMicrosoft)
	if !ok || imap != (ServerEndpoint{"outlook.office365.com", 993, "tls"}) ||
		smtp != (ServerEndpoint{"smtp.office365.com", 587, "starttls"}) {
		t.Fatalf("microsoft servers = %+v %+v %v", imap, smtp, ok)
	}
	for _, s := range []string{imap.Security, smtp.Security} {
		if s == "ssl" {
			t.Fatal("security must never be ssl")
		}
	}
	if _, _, ok := MailServers("yahoo"); ok {
		t.Fatal("unknown provider must not have servers")
	}
}

func TestMailOAuthTokenJSONRoundTrip(t *testing.T) {
	exp := time.Date(2026, 11, 12, 8, 0, 0, 0, time.UTC)
	in := &Token{Provider: ProviderGoogle, AccessToken: "at-1", RefreshToken: "rt-1", TokenType: "Bearer", Expiry: exp}
	data, err := in.Marshal()
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	for _, key := range []string{`"provider"`, `"access_token"`, `"refresh_token"`, `"token_type"`, `"expiry"`} {
		if !strings.Contains(string(data), key) {
			t.Fatalf("json missing key %s", key)
		}
	}
	out, err := ParseToken(data)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if !reflect.DeepEqual(in.Provider, out.Provider) || in.AccessToken != out.AccessToken ||
		in.RefreshToken != out.RefreshToken || in.TokenType != out.TokenType || !in.Expiry.Equal(out.Expiry) {
		t.Fatal("round trip mismatch")
	}
	for _, bad := range []string{`not json`, `{}`, `{"provider":"google"}`, `{"access_token":"x"}`} {
		if _, err := ParseToken([]byte(bad)); err != ErrInvalidToken {
			t.Fatalf("bad input of %d bytes: want fixed ErrInvalidToken", len(bad))
		}
	}
	var nilTok *Token
	if _, err := nilTok.Marshal(); !errors.Is(err, ErrInvalidToken) {
		t.Fatal("nil marshal: want ErrInvalidToken")
	}
}

func TestMailOAuthNeedsRefresh(t *testing.T) {
	now := time.Date(2026, 11, 12, 8, 0, 0, 0, time.UTC)
	tok := &Token{Provider: ProviderGoogle, AccessToken: "at", RefreshToken: "rt"}
	if !tok.NeedsRefresh(now) {
		t.Fatal("zero expiry must refresh")
	}
	tok.Expiry = now.Add(4*time.Minute + 59*time.Second)
	if !tok.NeedsRefresh(now) {
		t.Fatal("4m59s left must refresh")
	}
	tok.Expiry = now.Add(6 * time.Minute)
	if tok.NeedsRefresh(now) {
		t.Fatal("6m left must not refresh")
	}
	tok.Expiry = now.Add(-time.Minute)
	if !tok.NeedsRefresh(now) {
		t.Fatal("expired must refresh")
	}
}

// fakeTokenServer answers refresh_token grants with the given status and body
// and records the refresh token it received.
func fakeTokenServer(t *testing.T, status int, body string, gotRT *atomic.Value) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseForm(); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if r.Form.Get("grant_type") != "refresh_token" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if gotRT != nil {
			gotRT.Store(r.Form.Get("refresh_token"))
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	return srv
}

func testConfig(tokenURL string) *oauth2.Config {
	return &oauth2.Config{
		ClientID:     "cid",
		ClientSecret: "csecret",
		Endpoint:     oauth2.Endpoint{TokenURL: tokenURL, AuthStyle: oauth2.AuthStyleInParams},
	}
}

func TestMailOAuthRefreshSuccess(t *testing.T) {
	var gotRT atomic.Value
	srv := fakeTokenServer(t, http.StatusOK,
		`{"access_token":"new-at","refresh_token":"new-rt","token_type":"Bearer","expires_in":3600}`, &gotRT)
	old := &Token{Provider: ProviderMicrosoft, AccessToken: "old-at", RefreshToken: "old-rt", TokenType: "Bearer"}
	before := time.Now()
	got, err := Refresh(context.Background(), testConfig(srv.URL), old)
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if gotRT.Load() != "old-rt" {
		t.Fatal("server did not receive the stored refresh token")
	}
	if got.AccessToken != "new-at" || got.RefreshToken != "new-rt" || got.Provider != ProviderMicrosoft {
		t.Fatal("refreshed token fields mismatch")
	}
	if got.Expiry.Before(before.Add(59*time.Minute)) || got.NeedsRefresh(before) {
		t.Fatal("expiry not set from expires_in")
	}
}

func TestMailOAuthRefreshKeepsOldRefreshToken(t *testing.T) {
	srv := fakeTokenServer(t, http.StatusOK,
		`{"access_token":"new-at","token_type":"Bearer","expires_in":3600}`, nil)
	old := &Token{Provider: ProviderGoogle, AccessToken: "old-at", RefreshToken: "keep-rt", TokenType: "Bearer"}
	got, err := Refresh(context.Background(), testConfig(srv.URL), old)
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if got.RefreshToken != "keep-rt" || got.AccessToken != "new-at" {
		t.Fatal("old refresh token not kept")
	}
}

func TestMailOAuthRefreshInvalidGrant(t *testing.T) {
	srv := fakeTokenServer(t, http.StatusBadRequest,
		`{"error":"invalid_grant","error_description":"secret-detail-xyz"}`, nil)
	old := &Token{Provider: ProviderGoogle, AccessToken: "old-at", RefreshToken: "dead-rt"}
	_, err := Refresh(context.Background(), testConfig(srv.URL), old)
	if !errors.Is(err, ErrInvalidGrant) {
		t.Fatal("want ErrInvalidGrant")
	}
	if strings.Contains(err.Error(), "secret-detail-xyz") || strings.Contains(err.Error(), "dead-rt") {
		t.Fatal("error leaks upstream detail or token")
	}
}

func TestMailOAuthRefreshOtherFailure(t *testing.T) {
	srv := fakeTokenServer(t, http.StatusInternalServerError,
		`{"error":"server_error","error_description":"boom-detail"}`, nil)
	old := &Token{Provider: ProviderGoogle, RefreshToken: "rt-x"}
	_, err := Refresh(context.Background(), testConfig(srv.URL), old)
	if !errors.Is(err, ErrRefreshFailed) || errors.Is(err, ErrInvalidGrant) {
		t.Fatal("want ErrRefreshFailed only")
	}
	for _, leak := range []string{"boom-detail", "server_error", "rt-x", "csecret", "500"} {
		if strings.Contains(err.Error(), leak) {
			t.Fatal("error leaks upstream text")
		}
	}
	if _, err := Refresh(context.Background(), testConfig(srv.URL), &Token{Provider: ProviderGoogle}); !errors.Is(err, ErrRefreshFailed) {
		t.Fatal("missing refresh token: want ErrRefreshFailed")
	}
	if _, err := Refresh(context.Background(), nil, old); !errors.Is(err, ErrRefreshFailed) {
		t.Fatal("nil config: want ErrRefreshFailed")
	}
}
