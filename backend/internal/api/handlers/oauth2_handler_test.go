package handlers_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/mailoauth"
)

const oauthMailbox = "someone@gmail.com"

// fakeOAuth2 plays both the consent page (redirects straight back with a
// code) and the token endpoint (checks the PKCE verifier against the challenge).
type fakeOAuth2 struct {
	mu          sync.Mutex
	challenges  map[string]string // code -> code_challenge
	verifierOK  bool
	exchanges   int
	accessToken string
}

func (f *fakeOAuth2) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.Method == http.MethodGet { // consent page
		q := r.URL.Query()
		code := "code-" + q.Get("state")[:8]
		f.challenges[code] = q.Get("code_challenge")
		back := q.Get("redirect_uri") + "?code=" + url.QueryEscape(code) + "&state=" + url.QueryEscape(q.Get("state"))
		http.Redirect(w, r, back, http.StatusFound)
		return
	}
	_ = r.ParseForm()
	f.exchanges++
	sum := sha256.Sum256([]byte(r.PostForm.Get("code_verifier")))
	challenge, ok := f.challenges[r.PostForm.Get("code")]
	f.verifierOK = ok && challenge == base64.RawURLEncoding.EncodeToString(sum[:])
	w.Header().Set("Content-Type", "application/json")
	if !f.verifierOK {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":"invalid_grant"}`))
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"access_token": f.accessToken,
		"refresh_token": "refresh-secret", "token_type": "Bearer", "expires_in": 3600})
}

// stats reads the token endpoint results under the lock.
func (f *fakeOAuth2) stats() (verifierOK bool, exchanges int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.verifierOK, f.exchanges
}

// rewriteTransport sends every request to the fake provider.
type rewriteTransport struct{ target *url.URL }

func (t rewriteTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.URL.Scheme, r.URL.Host, r.Host = t.target.Scheme, t.target.Host, t.target.Host
	return http.DefaultTransport.RoundTrip(r)
}

type oauthEnv struct {
	t       *testing.T
	mux     *http.ServeMux
	repo    *repository.Repository
	kek     []byte
	userID  string
	fake    *fakeOAuth2
	client  *http.Client // reaches the fake provider, never follows redirects
	now     time.Time
	cookies []*http.Cookie
}

func newOAuthEnv(t *testing.T) *oauthEnv {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "oauth.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	hash, _ := crypto.HashPassword(adminPassword)
	user, err := repo.CreateUser(ctx, "admin", hash, repository.RoleAdmin)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	issuer, err := middleware.NewTokenIssuer(bytes.Repeat([]byte{0x42}, 32))
	if err != nil {
		t.Fatalf("NewTokenIssuer: %v", err)
	}
	authn := middleware.NewAuthenticator(repo, issuer)
	kek := bytes.Repeat([]byte{0x24}, crypto.KeySize)

	fake := &fakeOAuth2{challenges: map[string]string{}, accessToken: "access-1"}
	srv := httptest.NewServer(fake)
	t.Cleanup(srv.Close)
	target, _ := url.Parse(srv.URL)
	client := &http.Client{Transport: rewriteTransport{target},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

	env := &oauthEnv{t: t, mux: http.NewServeMux(), repo: repo, kek: kek, userID: user.ID,
		fake: fake, client: client, now: time.Now()}
	h := handlers.NewOAuth2Handler(repo, kek, authn, &mailoauth.Providers{
		PublicURL: "https://mail.example.test",
		Google:    mailoauth.ClientCredentials{ClientID: "gid", ClientSecret: "gsecret"}})
	h.HTTPClient, h.Limiter = client, middleware.NewLimiter(1000, 0, 0)
	h.Now = func() time.Time { return env.now }
	handlers.NewAuthHandler(repo, kek, authn).RegisterPublic(env.mux)
	h.RegisterPublic(env.mux)
	h.RegisterProtected(env.mux)

	rec := env.call(http.MethodPost, "/api/v1/auth/login",
		map[string]any{"username": "admin", "password": adminPassword}, false)
	if rec.Code != http.StatusOK {
		t.Fatalf("login status = %d", rec.Code)
	}
	env.cookies = rec.Result().Cookies()
	return env
}

func (e *oauthEnv) call(method, path string, body any, withSession bool) *httptest.ResponseRecorder {
	e.t.Helper()
	raw, _ := json.Marshal(body)
	req := httptest.NewRequest(method, path, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	if withSession {
		for _, c := range e.cookies {
			req.AddCookie(c)
			if c.Name == middleware.CSRFCookieName {
				req.Header.Set("X-CSRF-Token", c.Value)
			}
		}
	}
	rec := httptest.NewRecorder()
	e.mux.ServeHTTP(rec, req)
	return rec
}

// authorize returns the parsed consent URL for the mailbox.
func (e *oauthEnv) authorize(email string) *url.URL {
	e.t.Helper()
	data := dataOf(e.t, e.call(http.MethodPost, "/api/v1/accounts/oauth2/authorize",
		map[string]any{"provider": "google", "email_address": email, "display_name": "谷歌"}, true), http.StatusOK)
	u, err := url.Parse(data["authorize_url"].(string))
	if err != nil {
		e.t.Fatalf("parse authorize_url: %v", err)
	}
	return u
}

// consent visits the fake consent page and returns the callback path it redirects to.
func (e *oauthEnv) consent(u *url.URL) string {
	e.t.Helper()
	resp, err := e.client.Get(u.String())
	if err != nil {
		e.t.Fatalf("consent: %v", err)
	}
	_ = resp.Body.Close()
	back, err := url.Parse(resp.Header.Get("Location"))
	if err != nil || back.Path != mailoauth.CallbackPath {
		e.t.Fatalf("consent redirect path = %q", back.Path)
	}
	return back.RequestURI()
}

// callback hits the public route without any session cookie and returns Location.
func (e *oauthEnv) callback(path string) string {
	e.t.Helper()
	rec := httptest.NewRecorder()
	e.mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	if rec.Code != http.StatusFound {
		e.t.Fatalf("callback status = %d, want 302", rec.Code)
	}
	return rec.Header().Get("Location")
}

func (e *oauthEnv) accounts() []repository.Account {
	e.t.Helper()
	list, err := e.repo.ListAccounts(context.Background(), e.userID)
	if err != nil {
		e.t.Fatalf("ListAccounts: %v", err)
	}
	return list
}

func (e *oauthEnv) storedToken(acc repository.Account) *mailoauth.Token {
	e.t.Helper()
	plain, err := crypto.OpenCredential(e.kek, acc.EncryptedCredential, acc.EncryptedDEK)
	if err != nil {
		e.t.Fatalf("OpenCredential failed")
	}
	tok, err := mailoauth.ParseToken(plain)
	if err != nil {
		e.t.Fatalf("stored credential is not token JSON")
	}
	return tok
}

func TestOAuth2ProvidersAndAuthorizeURL(t *testing.T) {
	env := newOAuthEnv(t)
	data := dataOf(t, env.call(http.MethodGet, "/api/v1/accounts/oauth2/providers", nil, true), http.StatusOK)
	if got := data["providers"].([]any); len(got) != 1 || got[0] != "google" {
		t.Fatalf("providers = %v, want [google]", got)
	}
	if rec := env.call(http.MethodGet, "/api/v1/accounts/oauth2/providers", nil, false); rec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous providers status = %d, want 401", rec.Code)
	}

	q := env.authorize(oauthMailbox).Query()
	if q.Get("code_challenge_method") != "S256" || q.Get("code_challenge") == "" {
		t.Fatalf("missing PKCE S256 challenge: %v", q)
	}
	if len(q.Get("state")) < 43 || q.Get("login_hint") != oauthMailbox {
		t.Fatalf("state/login_hint wrong: %v", q)
	}
	if q.Get("access_type") != "offline" || q.Get("prompt") != "consent" ||
		q.Get("redirect_uri") != "https://mail.example.test"+mailoauth.CallbackPath {
		t.Fatalf("authorize params wrong: %v", q)
	}

	for _, body := range []map[string]any{{"provider": "microsoft", "email_address": "a@outlook.com"},
		{"provider": "google", "email_address": "not-an-email"}} {
		dataOf(t, env.call(http.MethodPost, "/api/v1/accounts/oauth2/authorize", body, true), http.StatusBadRequest)
	}
}

func TestOAuth2CallbackCreatesSealedAccount(t *testing.T) {
	env := newOAuthEnv(t)
	back := env.consent(env.authorize(oauthMailbox))
	loc := env.callback(back)
	if ok, _ := env.fake.stats(); !ok {
		t.Fatal("token endpoint did not receive a code_verifier matching the challenge")
	}
	list := env.accounts()
	if len(list) != 1 {
		t.Fatalf("accounts = %d, want 1", len(list))
	}
	acc := list[0]
	if loc != "/?view=accounts&oauth2=success&account="+acc.ID {
		t.Fatalf("redirect = %q", loc)
	}
	if acc.AuthType != "oauth2" || acc.IMAPHost != "imap.gmail.com" || acc.SMTPHost != "smtp.gmail.com" ||
		acc.IMAPUsername != oauthMailbox || acc.SMTPUsername != oauthMailbox || acc.DisplayName != "谷歌" {
		t.Fatalf("account row = %+v", acc)
	}
	tok := env.storedToken(acc)
	if tok.Provider != mailoauth.ProviderGoogle || tok.AccessToken != "access-1" ||
		tok.RefreshToken != "refresh-secret" || tok.Expiry.IsZero() {
		t.Fatal("sealed token JSON does not match the exchanged token")
	}

	// The state is one-shot: replaying the same callback fails without a new exchange.
	if loc := env.callback(back); loc != "/?view=accounts&oauth2=error&reason=state" {
		t.Fatalf("replayed callback redirect = %q", loc)
	}
	if _, n := env.fake.stats(); n != 1 {
		t.Fatalf("token exchanges = %d, want 1", n)
	}
	if loc := env.callback(mailoauth.CallbackPath + "?code=x"); !strings.HasSuffix(loc, "reason=state") {
		t.Fatalf("missing state redirect = %q", loc)
	}
}

func TestOAuth2StateExpires(t *testing.T) {
	env := newOAuthEnv(t)
	back := env.consent(env.authorize(oauthMailbox))
	env.now = env.now.Add(10*time.Minute + time.Second)
	if loc := env.callback(back); loc != "/?view=accounts&oauth2=error&reason=state" {
		t.Fatalf("expired callback redirect = %q", loc)
	}
	if _, n := env.fake.stats(); n != 0 || len(env.accounts()) != 0 {
		t.Fatal("expired state must not exchange or create a mailbox")
	}
}

func TestOAuth2ExchangeFailureRedirects(t *testing.T) {
	env := newOAuthEnv(t)
	u := env.authorize(oauthMailbox)
	state := u.Query().Get("state")
	if loc := env.callback(mailoauth.CallbackPath + "?code=forged&state=" + url.QueryEscape(state)); loc != "/?view=accounts&oauth2=error&reason=exchange" {
		t.Fatalf("bad code redirect = %q", loc)
	}
	if len(env.accounts()) != 0 {
		t.Fatal("failed exchange must not create a mailbox")
	}
}

func TestOAuth2ReauthorizeUpdatesExistingAccount(t *testing.T) {
	env := newOAuthEnv(t)
	ctx := context.Background()
	env.callback(env.consent(env.authorize(oauthMailbox)))
	first := env.accounts()[0]
	first.Status, first.LastError = "auth_error", "token revoked"
	if _, err := env.repo.UpdateAccount(ctx, env.userID, &first); err != nil {
		t.Fatalf("UpdateAccount: %v", err)
	}

	env.fake.mu.Lock()
	env.fake.accessToken = "access-2"
	env.fake.mu.Unlock()
	loc := env.callback(env.consent(env.authorize(strings.ToUpper(oauthMailbox[:1]) + oauthMailbox[1:])))
	list := env.accounts()
	if len(list) != 1 || list[0].ID != first.ID {
		t.Fatalf("re-authorization must update, not create (accounts = %d)", len(list))
	}
	if loc != "/?view=accounts&oauth2=success&account="+first.ID {
		t.Fatalf("redirect = %q", loc)
	}
	acc := list[0]
	if acc.AuthType != "oauth2" || acc.Status != "active" || acc.LastError != "" {
		t.Fatalf("account not restored: auth_type=%s status=%s", acc.AuthType, acc.Status)
	}
	if env.storedToken(acc).AccessToken != "access-2" {
		t.Fatal("credential was not replaced by the new token")
	}
}

func TestOAuth2PendingStateCap(t *testing.T) {
	env := newOAuthEnv(t)
	for i := 0; i < 200; i++ {
		env.authorize(oauthMailbox)
	}
	rec := env.call(http.MethodPost, "/api/v1/accounts/oauth2/authorize",
		map[string]any{"provider": "google", "email_address": oauthMailbox}, true)
	dataOf(t, rec, http.StatusTooManyRequests)
	env.now = env.now.Add(11 * time.Minute) // expired entries are purged first
	env.authorize(oauthMailbox)
}
