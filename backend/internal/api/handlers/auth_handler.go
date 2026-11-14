// Package handlers implements the Unifold HTTP API. Routing is assembled in
// M1-T07; each handler exposes its own routes for a shared mux.
package handlers

import (
	"net/http"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

type AuthHandler struct {
	Repo           *repository.Repository
	KEK            []byte
	Auth           *middleware.Authenticator
	LoginLimiter   *middleware.Limiter
	TOTPLimiter    *middleware.Limiter
	GeneralLimiter *middleware.Limiter
}

func NewAuthHandler(repo *repository.Repository, kek []byte, auth *middleware.Authenticator) *AuthHandler {
	return &AuthHandler{Repo: repo, KEK: kek, Auth: auth,
		LoginLimiter: middleware.NewLoginLimiter(), TOTPLimiter: middleware.NewLoginLimiter(),
		GeneralLimiter: middleware.NewGeneralLimiter()}
}
func (h *AuthHandler) RegisterPublic(mux *http.ServeMux) {
	mux.Handle("POST /api/v1/auth/login", h.LoginLimiter.Middleware(handle(h.Login)))
	mux.Handle("POST /api/v1/auth/totp/verify", h.TOTPLimiter.Middleware(handle(h.VerifyTOTP)))
	mux.Handle("POST /api/v1/auth/refresh", h.GeneralLimiter.Middleware(handle(h.Refresh)))
}
func (h *AuthHandler) RegisterProtected(mux *http.ServeMux) {
	protect := func(fn func(http.ResponseWriter, *http.Request) *apiError) http.Handler {
		return h.Auth.Middleware(handle(fn))
	}
	mux.Handle("POST /api/v1/auth/totp/setup", protect(h.SetupTOTP))
	mux.Handle("POST /api/v1/auth/totp/enable", protect(h.EnableTOTP))
	mux.Handle("POST /api/v1/auth/totp/disable", h.TOTPLimiter.Middleware(protect(h.DisableTOTP)))
	mux.Handle("POST /api/v1/auth/logout", protect(h.Logout))
	mux.Handle("GET /api/v1/auth/session", h.GeneralLimiter.Middleware(protect(h.Session)))
	mux.Handle("POST /api/v1/auth/password", h.LoginLimiter.Middleware(protect(h.ChangePassword)))
	mux.Handle("POST /api/v1/auth/username", h.LoginLimiter.Middleware(protect(h.ChangeUsername)))
	mux.Handle("POST /api/v1/auth/sessions/revoke-all", protect(h.RevokeAllSessions))
}

// Login checks the password; with TOTP enabled it returns a ticket instead
// of a session.
func (h *AuthHandler) Login(w http.ResponseWriter, r *http.Request) *apiError {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
		Client   string `json:"client"`
	}
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	req.Username = strings.TrimSpace(req.Username)
	if req.Username == "" || req.Password == "" {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "username and password are required")
	}
	ip := middleware.ClientIP(r)
	user, err := h.Repo.GetUserByUsername(r.Context(), req.Username)
	if err != nil {
		verifyDummyPassword(req.Password)
		h.LoginLimiter.Failure(ip)
		return fail(http.StatusUnauthorized, "INVALID_CREDENTIALS", "invalid username or password")
	}
	ok, err := crypto.VerifyPassword(req.Password, user.PasswordHash)
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "stored password hash is unreadable")
	}
	if !ok {
		h.LoginLimiter.Failure(ip)
		h.audit(r, user.ID, "auth.login.failed", map[string]any{"reason": "bad_password"})
		return fail(http.StatusUnauthorized, "INVALID_CREDENTIALS", "invalid username or password")
	}
	h.LoginLimiter.Success(ip)

	if user.TOTPEnabled {
		ticket, err := h.Auth.Issuer.Issue(middleware.Claims{
			Subject: user.ID, Role: user.Role, Type: middleware.TokenTypeTOTPTicket,
		}, middleware.TOTPTicketTTL)
		if err != nil {
			return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not issue ticket")
		}
		middleware.WriteJSON(w, http.StatusOK, map[string]any{
			"require_totp": true, "totp_ticket": ticket})
		return nil
	}
	h.finishLogin(w, r, user, req.Client, "auth.login", nil)
	return nil
}

// VerifyTOTP completes a login with a 6-digit or one-time recovery code.
func (h *AuthHandler) VerifyTOTP(w http.ResponseWriter, r *http.Request) *apiError {
	var req struct {
		TOTPTicket string `json:"totp_ticket"`
		Code       string `json:"code"`
		Client     string `json:"client"`
	}
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	ip := middleware.ClientIP(r)
	claims, err := h.Auth.Issuer.Verify(req.TOTPTicket, middleware.TokenTypeTOTPTicket)
	if err != nil {
		return fail(http.StatusUnauthorized, "TOTP_TICKET_INVALID", "the two-factor ticket is invalid or expired")
	}
	user, err := h.Repo.GetUserByID(r.Context(), claims.Subject)
	if err != nil || !user.TOTPEnabled {
		return fail(http.StatusUnauthorized, "TOTP_TICKET_INVALID", "the two-factor ticket is invalid or expired")
	}
	secret, err := h.totpSecret(user)
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "two-factor secret is unavailable")
	}
	ok, usedRecovery, err := h.checkTOTPCode(r.Context(), user, secret, req.Code)
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not verify the two-factor code")
	}
	if !ok {
		h.TOTPLimiter.Failure(ip)
		h.audit(r, user.ID, "auth.totp.failed", map[string]any{"reason": "bad_code"})
		return fail(http.StatusUnauthorized, "INVALID_TOTP", "invalid two-factor code")
	}
	h.TOTPLimiter.Success(ip)
	h.finishLogin(w, r, user, req.Client, "auth.login.totp",
		map[string]any{"recovery_code": usedRecovery})
	return nil
}

func (h *AuthHandler) finishLogin(w http.ResponseWriter, r *http.Request,
	user *repository.User, client, action string, detail map[string]any) {
	tokens, err := h.Auth.StartSession(r.Context(), w, r, user, client)
	if err != nil {
		middleware.WriteError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "could not create session")
		return
	}
	if detail == nil {
		detail = map[string]any{}
	}
	detail["client"] = tokens.Client
	h.audit(r, user.ID, action, detail)
	middleware.WriteJSON(w, http.StatusOK, tokenPayload(tokens))
}
func tokenPayload(tokens *middleware.SessionTokens) map[string]any {
	data := map[string]any{"require_totp": false, "client": tokens.Client,
		"expires_at": tokens.ExpiresAt}
	if tokens.CSRFToken != "" {
		data["csrf_token"] = tokens.CSRFToken
	}
	if tokens.AccessToken != "" {
		data["access_token"] = tokens.AccessToken
	}
	if tokens.RefreshToken != "" {
		data["refresh_token"] = tokens.RefreshToken
		data["refresh_expires_at"] = tokens.RefreshExpiresAt
	}
	return data
}
