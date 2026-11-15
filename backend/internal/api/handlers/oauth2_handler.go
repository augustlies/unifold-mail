package handlers

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"golang.org/x/oauth2"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/autodiscover"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/mailoauth"
)

const (
	oauth2StateTTL       = 10 * time.Minute
	oauth2MaxStates      = 200
	oauth2ReturnAccounts = "/?view=accounts&oauth2="
)

// OAuth2Handler binds Gmail / Microsoft mailboxes through the OAuth2
// authorization-code flow with PKCE. Pending states live in process memory:
// one-shot, 10-minute TTL, at most 200 at a time.
type OAuth2Handler struct {
	Repo       *repository.Repository
	KEK        []byte
	Authn      *middleware.Authenticator
	Providers  *mailoauth.Providers // nil enables nothing
	Now        func() time.Time
	HTTPClient *http.Client // token exchange client; nil uses http.DefaultClient
	Limiter    *middleware.Limiter
	// OnAccountChanged drops cached IMAP connections after re-authorization; nil = no-op.
	OnAccountChanged func(accountID string)
	// OnAccountReady is called after an account is created or re-authorized to start background sync; nil = no-op.
	OnAccountReady func(userID, accountID string)

	mu     sync.Mutex
	states map[string]oauth2State
}

type oauth2State struct {
	userID, email, displayName, verifier string
	provider                             mailoauth.Provider
	expires                              time.Time
}

// NewOAuth2Handler wires the production defaults.
func NewOAuth2Handler(repo *repository.Repository, kek []byte, authn *middleware.Authenticator,
	providers *mailoauth.Providers) *OAuth2Handler {
	return &OAuth2Handler{Repo: repo, KEK: kek, Authn: authn, Providers: providers,
		Now: time.Now, Limiter: middleware.NewGeneralLimiter(), states: map[string]oauth2State{}}
}

// RegisterProtected mounts the provider list and authorize routes behind the session.
func (h *OAuth2Handler) RegisterProtected(mux *http.ServeMux) {
	protect := func(fn func(http.ResponseWriter, *http.Request) *apiError) http.Handler {
		return h.Authn.Middleware(h.Limiter.Middleware(handle(fn)))
	}
	mux.Handle("GET /api/v1/accounts/oauth2/providers", protect(h.ListProviders))
	mux.Handle("POST /api/v1/accounts/oauth2/authorize", protect(h.Authorize))
}

// RegisterPublic mounts the redirect target; identity comes only from the state.
func (h *OAuth2Handler) RegisterPublic(mux *http.ServeMux) {
	mux.Handle("GET "+mailoauth.CallbackPath, h.Limiter.Middleware(http.HandlerFunc(h.Callback)))
}

// ListProviders returns the enabled providers.
func (h *OAuth2Handler) ListProviders(w http.ResponseWriter, _ *http.Request) *apiError {
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"providers": h.Providers.Enabled()})
	return nil
}

// Authorize records a one-shot state and returns the provider consent URL.
func (h *OAuth2Handler) Authorize(w http.ResponseWriter, r *http.Request) *apiError {
	var req struct {
		Provider     string `json:"provider"`
		EmailAddress string `json:"email_address"`
		DisplayName  string `json:"display_name"`
	}
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	provider := mailoauth.Provider(strings.TrimSpace(req.Provider))
	cfg, err := h.Providers.OAuth2Config(provider)
	if err != nil {
		return fail(http.StatusBadRequest, "ERR_OAUTH2_PROVIDER_DISABLED", "this OAuth2 provider is not enabled")
	}
	email := strings.TrimSpace(req.EmailAddress)
	if _, _, err := autodiscover.SplitEmail(email); err != nil {
		return fail(http.StatusBadRequest, "INVALID_EMAIL", "the email address is not valid")
	}
	state, err := randomState()
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not start authorization")
	}
	verifier := oauth2.GenerateVerifier()
	if !h.putState(state, oauth2State{userID: middleware.UserID(r), email: email,
		displayName: strings.TrimSpace(req.DisplayName), verifier: verifier, provider: provider,
		expires: h.Now().Add(oauth2StateTTL)}) {
		return fail(http.StatusTooManyRequests, "ERR_OAUTH2_TOO_MANY_PENDING",
			"too many pending authorizations, please try again later")
	}
	opts := []oauth2.AuthCodeOption{oauth2.S256ChallengeOption(verifier),
		oauth2.AccessTypeOffline, oauth2.SetAuthURLParam("login_hint", email)}
	if provider == mailoauth.ProviderGoogle {
		opts = append(opts, oauth2.SetAuthURLParam("prompt", "consent"))
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]string{"authorize_url": cfg.AuthCodeURL(state, opts...)})
	return nil
}

// Callback exchanges the code, seals the token, creates or re-binds the
// mailbox and redirects to the accounts page. Code and tokens are never logged.
func (h *OAuth2Handler) Callback(w http.ResponseWriter, r *http.Request) {
	st, ok := h.takeState(r.URL.Query().Get("state"))
	if !ok {
		h.redirect(w, r, "error&reason=state")
		return
	}
	cfg, err := h.Providers.OAuth2Config(st.provider)
	if code := r.URL.Query().Get("code"); err != nil || code == "" {
		h.redirect(w, r, "error&reason=exchange")
		return
	}
	ctx := r.Context()
	if h.HTTPClient != nil {
		ctx = context.WithValue(ctx, oauth2.HTTPClient, h.HTTPClient)
	}
	tok, err := cfg.Exchange(ctx, r.URL.Query().Get("code"), oauth2.VerifierOption(st.verifier))
	if err != nil || tok.AccessToken == "" {
		slog.Warn("oauth2: code exchange failed", "provider", string(st.provider))
		h.redirect(w, r, "error&reason=exchange")
		return
	}
	accountID, err := h.store(ctx, st, tok)
	if err != nil {
		slog.Warn("oauth2: could not store mailbox", "provider", string(st.provider))
		h.redirect(w, r, "error&reason=store")
		return
	}
	h.redirect(w, r, "success&account="+url.QueryEscape(accountID))
}

// store seals the token JSON into the user's mailbox with the same address, or creates one.
func (h *OAuth2Handler) store(ctx context.Context, st oauth2State, tok *oauth2.Token) (string, error) {
	raw, err := (&mailoauth.Token{Provider: st.provider, AccessToken: tok.AccessToken,
		RefreshToken: tok.RefreshToken, TokenType: tok.TokenType, Expiry: tok.Expiry}).Marshal()
	if err != nil {
		return "", err
	}
	sealed, wrapped, version, err := crypto.SealCredential(h.KEK, crypto.DefaultKeyVersion, raw)
	if err != nil {
		return "", err
	}
	accounts, err := h.Repo.ListAccounts(ctx, st.userID)
	if err != nil {
		return "", err
	}
	for i := range accounts {
		acc := &accounts[i]
		if !strings.EqualFold(acc.EmailAddress, st.email) {
			continue
		}
		if err := h.Repo.UpdateAccountCredential(ctx, st.userID, acc.ID, sealed, wrapped, version); err != nil {
			return "", err
		}
		acc.AuthType, acc.Status, acc.LastError = "oauth2", "active", ""
		if _, err := h.Repo.UpdateAccount(ctx, st.userID, acc); err != nil {
			return "", err
		}
		if h.OnAccountChanged != nil {
			h.OnAccountChanged(acc.ID)
		}
		if h.OnAccountReady != nil {
			h.OnAccountReady(st.userID, acc.ID)
		}
		h.audit(ctx, st.userID, "account.oauth2_rebound", acc.ID, st.provider)
		return acc.ID, nil
	}
	imap, smtp, ok := mailoauth.MailServers(st.provider)
	if !ok {
		return "", mailoauth.ErrProviderDisabled
	}
	code := autodiscover.ProviderGmail
	if st.provider == mailoauth.ProviderMicrosoft {
		code = autodiscover.ProviderOutlook
	}
	acc, err := h.Repo.CreateAccount(ctx, st.userID, repository.NewAccount{
		EmailAddress: st.email, DisplayName: st.displayName, ProviderCode: code, AuthType: "oauth2",
		IMAPHost: imap.Host, IMAPPort: imap.Port, IMAPSecurity: imap.Security, IMAPUsername: st.email,
		SMTPHost: smtp.Host, SMTPPort: smtp.Port, SMTPSecurity: smtp.Security, SMTPUsername: st.email,
		EncryptedCredential: sealed, EncryptedDEK: wrapped, KeyVersion: version, SyncDays: -1,
	})
	if err != nil {
		return "", err
	}
	if h.OnAccountReady != nil {
		h.OnAccountReady(st.userID, acc.ID)
	}
	h.audit(ctx, st.userID, "account.created", acc.ID, st.provider)
	return acc.ID, nil
}

// audit records the binding without any token material.
func (h *OAuth2Handler) audit(ctx context.Context, userID, action, accountID string, p mailoauth.Provider) {
	_, _ = h.Repo.InsertAuditLog(ctx, userID, repository.NewAuditLog{
		ActorType: repository.ActorUser, Action: action, TargetType: "email_account",
		TargetID: accountID, DetailJSON: `{"auth_type":"oauth2","provider":"` + string(p) + `"}`})
}

func (h *OAuth2Handler) redirect(w http.ResponseWriter, r *http.Request, outcome string) {
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, oauth2ReturnAccounts+outcome, http.StatusFound)
}

// putState stores st; when full it first drops expired entries, then refuses.
func (h *OAuth2Handler) putState(key string, st oauth2State) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.states == nil {
		h.states = map[string]oauth2State{}
	}
	if len(h.states) >= oauth2MaxStates {
		now := h.Now()
		for k, v := range h.states {
			if !now.Before(v.expires) {
				delete(h.states, k)
			}
		}
		if len(h.states) >= oauth2MaxStates {
			return false
		}
	}
	h.states[key] = st
	return true
}

// takeState removes and returns a live state.
func (h *OAuth2Handler) takeState(key string) (oauth2State, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	st, ok := h.states[key]
	delete(h.states, key)
	if !ok || !h.Now().Before(st.expires) {
		return oauth2State{}, false
	}
	return st, true
}

func randomState() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}
