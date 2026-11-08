package middleware

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Cookie and token constants (docs/BLUEPRINT.md §3.2).
const (
	SessionCookieName = "unifold_session"
	CSRFCookieName    = "unifold_csrf"

	TokenTypeAccess     = "access"
	TokenTypeTOTPTicket = "totp_ticket"
	TokenTypeTOTPSetup  = "totp_setup"

	AccessTokenTTL     = 15 * time.Minute
	TOTPTicketTTL      = 5 * time.Minute
	TOTPSetupTicketTTL = 10 * time.Minute
)

// ErrUnauthorized covers every rejected credential: expired, malformed or
// revoked. Callers never learn which one applied.
var ErrUnauthorized = errors.New("middleware: unauthorized")

// Claims is the signed token payload.
type Claims struct {
	Subject string
	Role    string
	Type    string
	Extra   map[string]string
}

type jwtPayload struct {
	Subject   string            `json:"sub"`
	Role      string            `json:"role,omitempty"`
	Type      string            `json:"typ"`
	IssuedAt  int64             `json:"iat"`
	ExpiresAt int64             `json:"exp"`
	Extra     map[string]string `json:"extra,omitempty"`
}

// TokenIssuer signs and verifies HS256 JWTs with one server secret.
type TokenIssuer struct {
	secret []byte
	Now    func() time.Time
}

// NewTokenIssuer wraps a signing secret; it must be at least 32 bytes.
func NewTokenIssuer(secret []byte) (*TokenIssuer, error) {
	if len(secret) < 32 {
		return nil, errors.New("middleware: signing secret must be at least 32 bytes")
	}
	return &TokenIssuer{secret: secret, Now: time.Now}, nil
}

// Issue renders a signed token valid for ttl.
func (i *TokenIssuer) Issue(c Claims, ttl time.Duration) (string, error) {
	if strings.TrimSpace(c.Subject) == "" || c.Type == "" || ttl <= 0 {
		return "", errors.New("middleware: incomplete token claims")
	}
	now := i.Now()
	body, err := json.Marshal(jwtPayload{Subject: c.Subject, Role: c.Role, Type: c.Type,
		IssuedAt: now.Unix(), ExpiresAt: now.Add(ttl).Unix(), Extra: c.Extra})
	if err != nil {
		return "", fmt.Errorf("middleware: encode token: %w", err)
	}
	input := encodeSegment([]byte(`{"alg":"HS256","typ":"JWT"}`)) + "." + encodeSegment(body)
	return input + "." + encodeSegment(i.sign(input)), nil
}

// Verify checks the signature, expiry and token type.
func (i *TokenIssuer) Verify(token, wantType string) (*Claims, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return nil, ErrUnauthorized
	}
	input := parts[0] + "." + parts[1]
	signature, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || subtle.ConstantTimeCompare(signature, i.sign(input)) != 1 {
		return nil, ErrUnauthorized
	}
	header, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil || !strings.Contains(string(header), `"HS256"`) {
		return nil, ErrUnauthorized
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, ErrUnauthorized
	}
	var payload jwtPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil, ErrUnauthorized
	}
	if payload.Type != wantType || payload.Subject == "" || payload.ExpiresAt <= i.Now().Unix() {
		return nil, ErrUnauthorized
	}
	return &Claims{Subject: payload.Subject, Role: payload.Role,
		Type: payload.Type, Extra: payload.Extra}, nil
}
func (i *TokenIssuer) sign(input string) []byte {
	mac := hmac.New(sha256.New, i.secret)
	mac.Write([]byte(input))
	return mac.Sum(nil)
}
func encodeSegment(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

type identity struct {
	userID    string
	role      string
	sessionID string
}

type identityKey struct{}

func UserID(r *http.Request) string { return identityOf(r).userID }

func Role(r *http.Request) string { return identityOf(r).role }

func SessionID(r *http.Request) string { return identityOf(r).sessionID }

func IsAdmin(r *http.Request) bool { return identityOf(r).role == repository.RoleAdmin }

func identityOf(r *http.Request) identity {
	id, _ := r.Context().Value(identityKey{}).(identity)
	return id
}

func withIdentity(r *http.Request, id identity) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), identityKey{}, id))
}

// Authenticator validates either the Web session cookie or a mobile JWT.
type Authenticator struct {
	Repo           *repository.Repository
	Issuer         *TokenIssuer
	CookieName     string
	CSRFCookieName string
	SecureCookies  bool
	SessionTTL     time.Duration
	RefreshTTL     time.Duration
	Now            func() time.Time
}

// NewAuthenticator wires the production defaults.
func NewAuthenticator(repo *repository.Repository, issuer *TokenIssuer) *Authenticator {
	return &Authenticator{
		Repo: repo, Issuer: issuer,
		CookieName: SessionCookieName, CSRFCookieName: CSRFCookieName,
		SessionTTL: 30 * 24 * time.Hour, RefreshTTL: 30 * 24 * time.Hour,
		Now: time.Now,
	}
}

// Middleware resolves the caller into the request context; cookie requests
// with unsafe methods must also present the double-submit CSRF token.
func (a *Authenticator) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if raw := bearerToken(r); raw != "" {
			claims, err := a.Issuer.Verify(raw, TokenTypeAccess)
			if err != nil {
				WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "invalid or expired access token")
				return
			}
			next.ServeHTTP(w, withIdentity(r, identity{userID: claims.Subject,
				role: claims.Role, sessionID: claims.Extra["sid"]}))
			return
		}

		cookie, err := r.Cookie(a.CookieName)
		if err != nil || cookie.Value == "" {
			WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "authentication required")
			return
		}
		session, err := a.Repo.SessionByTokenHash(r.Context(), hashToken(cookie.Value))
		if err != nil || session.ExpiresAt <= a.Now().UnixMilli() {
			WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "session expired or revoked")
			return
		}
		if unsafeMethod(r.Method) && !a.validCSRF(r) {
			WriteError(w, http.StatusForbidden, "CSRF_INVALID", "missing or invalid X-CSRF-Token")
			return
		}
		user, err := a.Repo.GetUserByID(r.Context(), session.UserID)
		if err != nil {
			WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "session user no longer exists")
			return
		}
		next.ServeHTTP(w, withIdentity(r, identity{
			userID: user.ID, role: user.Role, sessionID: session.ID,
		}))
	})
}

func (a *Authenticator) validCSRF(r *http.Request) bool {
	header := r.Header.Get("X-CSRF-Token")
	cookie, err := r.Cookie(a.CSRFCookieName)
	if header == "" || err != nil || cookie.Value == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(header), []byte(cookie.Value)) == 1
}

// SessionTokens is what a successful authentication hands back.
type SessionTokens struct {
	SessionID        string `json:"-"`
	Client           string `json:"client"`
	AccessToken      string `json:"access_token,omitempty"`
	RefreshToken     string `json:"refresh_token,omitempty"`
	CSRFToken        string `json:"csrf_token,omitempty"`
	ExpiresAt        int64  `json:"expires_at"`
	RefreshExpiresAt int64  `json:"refresh_expires_at,omitempty"`
}

// StartSession creates the database session and returns either the Web
// cookie (already set on w) or the mobile access/refresh pair.
func (a *Authenticator) StartSession(ctx context.Context, w http.ResponseWriter,
	r *http.Request, user *repository.User, client string) (*SessionTokens, error) {
	if client == "" {
		client = repository.ClientWeb
	}
	now := a.Now()
	in := repository.NewSession{UserAgent: r.UserAgent(), IPAddress: ClientIP(r)}

	if client == repository.ClientWeb {
		raw, err := randomToken()
		if err != nil {
			return nil, err
		}
		in.TokenHash, in.ClientType = hashToken(raw), repository.ClientWeb
		in.ExpiresAt = now.Add(a.SessionTTL).UnixMilli()
		session, err := a.Repo.CreateSession(ctx, user.ID, in)
		if err != nil {
			return nil, err
		}
		csrf, err := randomToken()
		if err != nil {
			return nil, err
		}
		a.setCookie(w, a.CookieName, raw, true, a.SessionTTL)
		a.setCookie(w, a.CSRFCookieName, csrf, false, a.SessionTTL)
		return &SessionTokens{SessionID: session.ID, Client: client,
			CSRFToken: csrf, ExpiresAt: session.ExpiresAt}, nil
	}
	if client != repository.ClientMobile {
		return nil, fmt.Errorf("middleware: unknown client %q", client)
	}

	refresh, err := randomToken()
	if err != nil {
		return nil, err
	}
	in.TokenHash, in.ClientType = hashToken(refresh), repository.ClientMobile
	in.ExpiresAt = now.Add(a.RefreshTTL).UnixMilli()
	session, err := a.Repo.CreateSession(ctx, user.ID, in)
	if err != nil {
		return nil, err
	}
	access, err := a.Issuer.Issue(Claims{Subject: user.ID, Role: user.Role, Type: TokenTypeAccess,
		Extra: map[string]string{"sid": session.ID}}, AccessTokenTTL)
	if err != nil {
		return nil, err
	}
	return &SessionTokens{SessionID: session.ID, Client: client, AccessToken: access,
		RefreshToken: refresh, ExpiresAt: now.Add(AccessTokenTTL).UnixMilli(),
		RefreshExpiresAt: session.ExpiresAt}, nil
}

// Refresh exchanges a mobile refresh token for a fresh 15 minute access
// token. The refresh token itself is not rotated.
func (a *Authenticator) Refresh(ctx context.Context, refreshToken string) (*SessionTokens, error) {
	if strings.TrimSpace(refreshToken) == "" {
		return nil, ErrUnauthorized
	}
	session, err := a.Repo.SessionByTokenHash(ctx, hashToken(refreshToken))
	if err != nil || session.ClientType != repository.ClientMobile ||
		session.ExpiresAt <= a.Now().UnixMilli() {
		return nil, ErrUnauthorized
	}
	user, err := a.Repo.GetUserByID(ctx, session.UserID)
	if err != nil {
		return nil, ErrUnauthorized
	}
	access, err := a.Issuer.Issue(Claims{Subject: user.ID, Role: user.Role, Type: TokenTypeAccess,
		Extra: map[string]string{"sid": session.ID}}, AccessTokenTTL)
	if err != nil {
		return nil, err
	}
	return &SessionTokens{SessionID: session.ID, Client: repository.ClientMobile,
		AccessToken: access, RefreshToken: refreshToken,
		ExpiresAt:        a.Now().Add(AccessTokenTTL).UnixMilli(),
		RefreshExpiresAt: session.ExpiresAt}, nil
}

func (a *Authenticator) ClearCookies(w http.ResponseWriter) {
	a.setCookie(w, a.CookieName, "", true, -time.Second)
	a.setCookie(w, a.CSRFCookieName, "", false, -time.Second)
}

func (a *Authenticator) setCookie(w http.ResponseWriter, name, value string, httpOnly bool, ttl time.Duration) {
	cookie := &http.Cookie{Name: name, Value: value, Path: "/", HttpOnly: httpOnly,
		Secure: a.SecureCookies, SameSite: http.SameSiteLaxMode, MaxAge: -1}
	if ttl > 0 {
		cookie.MaxAge = int(ttl.Seconds())
	}
	http.SetCookie(w, cookie)
}
func unsafeMethod(method string) bool {
	switch method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return false
	}
	return true
}

func bearerToken(r *http.Request) string {
	value := r.Header.Get("Authorization")
	const prefix = "Bearer "
	if len(value) <= len(prefix) || !strings.EqualFold(value[:len(prefix)], prefix) {
		return ""
	}
	return strings.TrimSpace(value[len(prefix):])
}

func hashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func randomToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, buf); err != nil {
		return "", fmt.Errorf("middleware: generate token: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}
