package mailoauth

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/oauth2"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// memAccountStore is an in-memory AccountStore keyed by user and account id.
type memAccountStore struct {
	mu       sync.Mutex
	accounts map[string]repository.Account
	credSets int
}

func (m *memAccountStore) GetAccount(_ context.Context, userID, accountID string) (*repository.Account, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	acc, ok := m.accounts[userID+"/"+accountID]
	if !ok {
		return nil, repository.ErrNotFound
	}
	return &acc, nil
}

func (m *memAccountStore) UpdateAccount(_ context.Context, userID string, acc *repository.Account) (*repository.Account, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	key := userID + "/" + acc.ID
	cur, ok := m.accounts[key]
	if !ok {
		return nil, repository.ErrNotFound
	}
	// Like the repository, UpdateAccount never touches the credential columns.
	next := *acc
	next.EncryptedCredential, next.EncryptedDEK, next.KeyVersion = cur.EncryptedCredential, cur.EncryptedDEK, cur.KeyVersion
	m.accounts[key] = next
	return &next, nil
}

func (m *memAccountStore) UpdateAccountCredential(_ context.Context, userID, accountID, cred, dek string, ver int) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	key := userID + "/" + accountID
	cur, ok := m.accounts[key]
	if !ok {
		return repository.ErrNotFound
	}
	cur.EncryptedCredential, cur.EncryptedDEK, cur.KeyVersion = cred, dek, ver
	m.accounts[key] = cur
	m.credSets++
	return nil
}

func (m *memAccountStore) snapshot(t *testing.T) (repository.Account, int) {
	t.Helper()
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.accounts["u1/a1"], m.credSets
}

// hostRewrite sends every token request to the fake endpoint.
type hostRewrite struct{ target *url.URL }

func (h hostRewrite) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.URL.Scheme, r.URL.Host, r.Host = h.target.Scheme, h.target.Host, h.target.Host
	return http.DefaultTransport.RoundTrip(r)
}

type credEnv struct {
	src   *Source
	store *memAccountStore
	kek   []byte
	now   time.Time
	hits  *atomic.Int32
	ctx   context.Context
}

// newCredEnv seals a Google token expiring expiresIn from now for account
// u1/a1 under key version 3 and points the token endpoint at a fake that
// answers with status and body.
func newCredEnv(t *testing.T, expiresIn time.Duration, status int, body string) *credEnv {
	t.Helper()
	now := time.Now().Truncate(time.Second)
	tok := baseToken(now.Add(expiresIn))
	hits := &atomic.Int32{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		_ = r.ParseForm()
		if r.Form.Get("grant_type") != "refresh_token" || r.Form.Get("refresh_token") != tok.RefreshToken {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		time.Sleep(30 * time.Millisecond) // widen the window for concurrent callers
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	target, _ := url.Parse(srv.URL)

	kek := bytes.Repeat([]byte{7}, 32)
	raw, err := tok.Marshal()
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	sealed, wrapped, ver, err := crypto.SealCredential(kek, 3, raw)
	if err != nil {
		t.Fatalf("seal: %v", err)
	}
	store := &memAccountStore{accounts: map[string]repository.Account{"u1/a1": {
		ID: "a1", UserID: "u1", EmailAddress: "alice@gmail.com", AuthType: "oauth2",
		IMAPHost: "imap.gmail.com", Status: "active",
		EncryptedCredential: sealed, EncryptedDEK: wrapped, KeyVersion: ver,
	}}}
	providers := &Providers{PublicURL: "https://mail.example.test", Google: ClientCredentials{"cid", "csecret"}}
	ctx := context.WithValue(context.Background(), oauth2.HTTPClient,
		&http.Client{Transport: hostRewrite{target}, Timeout: 5 * time.Second})
	return &credEnv{
		src:   &Source{Store: store, KEK: kek, Providers: providers, Now: func() time.Time { return now }},
		store: store, kek: kek, now: now, hits: hits, ctx: ctx,
	}
}

func (e *credEnv) stored(t *testing.T) *Token {
	t.Helper()
	acc, _ := e.store.snapshot(t)
	plain, err := crypto.OpenCredential(e.kek, acc.EncryptedCredential, acc.EncryptedDEK)
	if err != nil {
		t.Fatalf("stored credential does not open: %v", err)
	}
	tok, err := ParseToken(plain)
	if err != nil {
		t.Fatalf("stored credential is not token JSON: %v", err)
	}
	return tok
}

const refreshedBody = `{"access_token":"at-new","token_type":"Bearer","expires_in":3600}`

func baseToken(expiry time.Time) Token {
	return Token{Provider: ProviderGoogle, AccessToken: "at-old", RefreshToken: "rt-1", TokenType: "Bearer", Expiry: expiry}
}

func TestXOAuth2CredentialFreshTokenNotRefreshed(t *testing.T) {
	e := newCredEnv(t, time.Hour, http.StatusOK, refreshedBody)
	got, err := e.src.AccessToken(e.ctx, "u1", "a1")
	if err != nil || got != "at-old" {
		t.Fatalf("AccessToken err = %v, stored token returned = %t; want the stored token", err, got == "at-old")
	}
	if n := e.hits.Load(); n != 0 {
		t.Fatalf("token endpoint called %d times for a fresh token", n)
	}
	if _, sets := e.store.snapshot(t); sets != 0 {
		t.Fatalf("credential rewritten %d times without a refresh", sets)
	}
}

func TestXOAuth2CredentialRefreshesWithinLeeway(t *testing.T) {
	e := newCredEnv(t, 4*time.Minute, http.StatusOK, refreshedBody)
	got, err := e.src.AccessToken(e.ctx, "u1", "a1")
	if err != nil || got != "at-new" {
		t.Fatalf("AccessToken err = %v, refreshed token returned = %t; want the refreshed token", err, got == "at-new")
	}
	acc, sets := e.store.snapshot(t)
	if sets != 1 || acc.KeyVersion != 3 {
		t.Fatalf("credential sets = %d, key version = %d; want 1 write under version 3", sets, acc.KeyVersion)
	}
	tok := e.stored(t)
	if bad := storedTokenMismatches(*tok); len(bad) != 0 {
		t.Fatalf("stored token fields wrong: %v; want new access token with the old refresh token kept", bad)
	}
	// The written-back token is now fresh: the next call does not refresh.
	if got, err := e.src.AccessToken(e.ctx, "u1", "a1"); err != nil || got != "at-new" || e.hits.Load() != 1 {
		t.Fatalf("second AccessToken err = %v, cached token returned = %t, hits %d; want cached token",
			err, got == "at-new", e.hits.Load())
	}
}

func TestXOAuth2CredentialConcurrentRefreshOnce(t *testing.T) {
	e := newCredEnv(t, -time.Minute, http.StatusOK, refreshedBody)
	var wg sync.WaitGroup
	results := make([]string, 10)
	errs := make([]error, 10)
	for i := range results {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			results[i], errs[i] = e.src.AccessToken(e.ctx, "u1", "a1")
		}(i)
	}
	wg.Wait()
	for i := range results {
		if errs[i] != nil || results[i] != "at-new" {
			t.Fatalf("caller %d: err = %v, refreshed token returned = %t", i, errs[i], results[i] == "at-new")
		}
	}
	if n := e.hits.Load(); n != 1 {
		t.Fatalf("token endpoint called %d times, want exactly 1", n)
	}
	if _, sets := e.store.snapshot(t); sets != 1 {
		t.Fatalf("credential written %d times, want 1", sets)
	}
}

func TestXOAuth2CredentialInvalidGrantMarksAuthError(t *testing.T) {
	e := newCredEnv(t, -time.Hour, http.StatusBadRequest,
		`{"error":"invalid_grant","error_description":"Token has been expired or revoked."}`)
	before, _ := e.store.snapshot(t)
	_, err := e.src.AccessToken(e.ctx, "u1", "a1")
	if !errors.Is(err, ErrInvalidGrant) {
		t.Fatalf("AccessToken = %v, want ErrInvalidGrant", err)
	}
	if strings.Contains(err.Error(), "rt-1") || strings.Contains(err.Error(), "revoked") {
		t.Fatal("error leaks secrets or upstream text")
	}
	acc, sets := e.store.snapshot(t)
	if acc.Status != "auth_error" || acc.LastError == "" {
		t.Fatalf("status = %q, last_error = %q; want auth_error with a reason", acc.Status, acc.LastError)
	}
	if sets != 0 || acc.EncryptedCredential != before.EncryptedCredential {
		t.Fatal("credential must stay untouched after invalid_grant")
	}
}

func TestXOAuth2CredentialOtherFailures(t *testing.T) {
	e := newCredEnv(t, -time.Hour, http.StatusInternalServerError, `{"error":"server_error"}`)
	if _, err := e.src.AccessToken(e.ctx, "u1", "a1"); !errors.Is(err, ErrRefreshFailed) {
		t.Fatalf("AccessToken = %v, want ErrRefreshFailed", err)
	}
	if acc, _ := e.store.snapshot(t); acc.Status != "active" {
		t.Fatalf("status = %q; a transient failure must not mark auth_error", acc.Status)
	}
	e.src.Providers = nil
	if _, err := e.src.AccessToken(e.ctx, "u1", "a1"); !errors.Is(err, ErrProviderDisabled) {
		t.Fatalf("AccessToken without providers = %v, want ErrProviderDisabled", err)
	}
	if _, err := e.src.AccessToken(e.ctx, "u1", "missing"); !errors.Is(err, repository.ErrNotFound) {
		t.Fatalf("AccessToken for unknown account = %v, want ErrNotFound", err)
	}
	var nilSource *Source
	if _, err := nilSource.AccessToken(e.ctx, "u1", "a1"); err == nil {
		t.Fatal("nil Source must return an error")
	}
}

// storedTokenMismatches names the fields of the written-back token that are
// wrong, without ever including token values in the test output.
func storedTokenMismatches(tok Token) []string {
	var bad []string
	if tok.AccessToken != "at-new" {
		bad = append(bad, "access_token not replaced")
	}
	if tok.RefreshToken != "rt-1" {
		bad = append(bad, "refresh_token not kept")
	}
	if tok.Provider != ProviderGoogle {
		bad = append(bad, "provider = "+string(tok.Provider))
	}
	if tok.Expiry.IsZero() {
		bad = append(bad, "expiry is zero")
	}
	return bad
}

func TestXOAuth2CredentialMismatchReportHidesSecrets(t *testing.T) {
	leaky := Token{Provider: ProviderMicrosoft, AccessToken: "at-secret-x", RefreshToken: "rt-secret-y"}
	bad := storedTokenMismatches(leaky)
	if len(bad) != 4 {
		t.Fatalf("mismatches = %d, want 4", len(bad))
	}
	for _, msg := range bad {
		if strings.Contains(msg, "secret") {
			t.Fatal("mismatch report contains a token value")
		}
	}
	if len(storedTokenMismatches(Token{Provider: ProviderGoogle, AccessToken: "at-new",
		RefreshToken: "rt-1", Expiry: time.Unix(1, 0)})) != 0 {
		t.Fatal("expected token reported as mismatched")
	}
}
