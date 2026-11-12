package middleware

import (
	"context"
	"crypto/subtle"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Authenticator validates either the Web session cookie or a mobile JWT.
type Authenticator struct {
	Repo           *repository.Repository
	Issuer         *TokenIssuer
	CookieName     string
	CSRFCookieName string
	SecureCookies  bool
	// SecureCookiesAuto marks cookies Secure only on HTTPS requests
	// (IsHTTPSRequest); SecureCookies wins when both are set.
	SecureCookiesAuto bool
	SessionTTL        time.Duration
	RefreshTTL        time.Duration
	Now               func() time.Time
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
			if strings.HasPrefix(raw, "gy_pat_") {
				WriteError(w, http.StatusUnauthorized, "AGENT_TOKEN_NOT_ALLOWED",
					"Agent 令牌不能访问此接口，请改用 /mcp 或 /api/v1/agent/…")
				return
			}
			claims, err := a.Issuer.Verify(raw, TokenTypeAccess)
			if err != nil {
				WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "invalid or expired access token")
				return
			}
			// The JWT alone outlives logout, revoke-all and password changes;
			// its backing session must still exist and be unexpired.
			sid := claims.Extra["sid"]
			if sid == "" {
				WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "session expired or revoked")
				return
			}
			session, err := a.Repo.SessionByID(r.Context(), claims.Subject, sid)
			if err != nil || session.ExpiresAt <= a.Now().UnixMilli() {
				WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "session expired or revoked")
				return
			}
			next.ServeHTTP(w, withIdentity(r, identity{userID: claims.Subject,
				role: claims.Role, sessionID: sid}))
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
		secure := a.SecureCookies || (a.SecureCookiesAuto && IsHTTPSRequest(r))
		a.setCookie(w, a.CookieName, raw, true, secure, a.SessionTTL)
		a.setCookie(w, a.CSRFCookieName, csrf, false, secure, a.SessionTTL)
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
	a.setCookie(w, a.CookieName, "", true, a.SecureCookies, -time.Second)
	a.setCookie(w, a.CSRFCookieName, "", false, a.SecureCookies, -time.Second)
}

func (a *Authenticator) setCookie(w http.ResponseWriter, name, value string, httpOnly, secure bool, ttl time.Duration) {
	cookie := &http.Cookie{Name: name, Value: value, Path: "/", HttpOnly: httpOnly,
		Secure: secure, SameSite: http.SameSiteLaxMode, MaxAge: -1}
	if ttl > 0 {
		cookie.MaxAge = int(ttl.Seconds())
	}
	http.SetCookie(w, cookie)
}
