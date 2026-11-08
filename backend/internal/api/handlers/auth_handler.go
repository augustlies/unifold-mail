// Package handlers implements the Unifold HTTP API. Routing is assembled in
// M1-T07; each handler exposes its own routes for a shared mux.
package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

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
	mux.Handle("POST /api/v1/auth/totp/disable", protect(h.DisableTOTP))
	mux.Handle("POST /api/v1/auth/logout", protect(h.Logout))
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

// SetupTOTP issues a secret and a signed ticket; nothing is persisted until
// EnableTOTP proves the authenticator works.
func (h *AuthHandler) SetupTOTP(w http.ResponseWriter, r *http.Request) *apiError {
	user, err := h.Repo.GetUserByID(r.Context(), middleware.UserID(r))
	if err != nil {
		return fail(http.StatusUnauthorized, "UNAUTHORIZED", "unknown user")
	}
	if user.TOTPEnabled {
		return fail(http.StatusConflict, "TOTP_ALREADY_ENABLED", "two-factor authentication is already enabled")
	}
	secret, err := crypto.GenerateTOTPSecret()
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not generate secret")
	}
	ticket, err := h.Auth.Issuer.Issue(middleware.Claims{
		Subject: user.ID, Role: user.Role, Type: middleware.TokenTypeTOTPSetup,
		Extra: map[string]string{"secret": secret}}, middleware.TOTPSetupTicketTTL)
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not issue ticket")
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"secret": secret, "otpauth_uri": crypto.TOTPURI(user.Username, secret),
		"setup_ticket": ticket})
	return nil
}

// EnableTOTP activates two-factor authentication and returns the recovery
// codes exactly once.
func (h *AuthHandler) EnableTOTP(w http.ResponseWriter, r *http.Request) *apiError {
	var req struct {
		SetupTicket string `json:"setup_ticket"`
		Code        string `json:"code"`
	}
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	claims, err := h.Auth.Issuer.Verify(req.SetupTicket, middleware.TokenTypeTOTPSetup)
	if err != nil || claims.Subject != middleware.UserID(r) {
		return fail(http.StatusBadRequest, "TOTP_SETUP_INVALID", "the setup ticket is invalid or expired")
	}
	secret := claims.Extra["secret"]
	if secret == "" {
		return fail(http.StatusBadRequest, "TOTP_SETUP_INVALID", "the setup ticket has no secret")
	}
	if !crypto.ValidateTOTP(secret, req.Code, time.Now()) {
		return fail(http.StatusBadRequest, "INVALID_TOTP", "the code does not match the new secret")
	}
	encrypted, err := crypto.SealWithKey(h.KEK, []byte(secret))
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not store the secret")
	}
	codes, err := crypto.GenerateRecoveryCodes()
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not generate recovery codes")
	}
	hashes := make([]string, len(codes))
	for i, code := range codes {
		hashes[i] = crypto.HashRecoveryCode(code)
	}
	raw, err := json.Marshal(hashes)
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not store recovery codes")
	}
	userID := middleware.UserID(r)
	if err := h.Repo.EnableTOTP(r.Context(), userID, encrypted, string(raw)); err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not enable two-factor authentication")
	}
	h.audit(r, userID, "auth.totp.enabled", nil)
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"totp_enabled": true, "recovery_codes": codes})
	return nil
}

// DisableTOTP turns two-factor authentication off after re-checking the
// password and a current code.
func (h *AuthHandler) DisableTOTP(w http.ResponseWriter, r *http.Request) *apiError {
	var req struct {
		Password string `json:"password"`
		Code     string `json:"code"`
	}
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	userID := middleware.UserID(r)
	user, err := h.Repo.GetUserByID(r.Context(), userID)
	if err != nil {
		return fail(http.StatusUnauthorized, "UNAUTHORIZED", "unknown user")
	}
	if !user.TOTPEnabled {
		return fail(http.StatusConflict, "TOTP_NOT_ENABLED", "two-factor authentication is not enabled")
	}
	ok, err := crypto.VerifyPassword(req.Password, user.PasswordHash)
	if err != nil || !ok {
		return fail(http.StatusUnauthorized, "INVALID_CREDENTIALS", "invalid password")
	}
	secret, err := h.totpSecret(user)
	if err != nil || !crypto.ValidateTOTP(secret, req.Code, time.Now()) {
		return fail(http.StatusUnauthorized, "INVALID_TOTP", "invalid two-factor code")
	}
	if err := h.Repo.DisableTOTP(r.Context(), userID); err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not disable two-factor authentication")
	}
	h.audit(r, userID, "auth.totp.disabled", nil)
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"totp_enabled": false})
	return nil
}
func (h *AuthHandler) Refresh(w http.ResponseWriter, r *http.Request) *apiError {
	var req struct {
		RefreshToken string `json:"refresh_token"`
	}
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	tokens, err := h.Auth.Refresh(r.Context(), req.RefreshToken)
	if err != nil {
		return fail(http.StatusUnauthorized, "INVALID_REFRESH_TOKEN",
			"the refresh token is invalid, expired or revoked")
	}
	middleware.WriteJSON(w, http.StatusOK, tokenPayload(tokens))
	return nil
}
func (h *AuthHandler) Logout(w http.ResponseWriter, r *http.Request) *apiError {
	userID := middleware.UserID(r)
	if sessionID := middleware.SessionID(r); sessionID != "" {
		err := h.Repo.RevokeSession(r.Context(), userID, sessionID)
		if err != nil && !errors.Is(err, repository.ErrNotFound) {
			return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not revoke session")
		}
	}
	h.Auth.ClearCookies(w)
	h.audit(r, userID, "auth.logout", nil)
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"logged_out": true})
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

// checkTOTPCode accepts a 6-digit code or a recovery code; a used recovery
// hash is deleted before the session is issued so it cannot be replayed.
func (h *AuthHandler) checkTOTPCode(ctx context.Context, user *repository.User,
	secret, code string) (ok bool, recovery bool, err error) {
	code = strings.TrimSpace(code)
	if crypto.ValidateTOTP(secret, code, time.Now()) {
		return true, false, nil
	}
	if len(code) < 8 {
		return false, false, nil
	}
	var hashes []string
	if err := json.Unmarshal([]byte(user.TOTPRecoveryHashes), &hashes); err != nil {
		return false, false, err
	}
	for i, hash := range hashes {
		if !crypto.VerifyRecoveryCode(code, hash) {
			continue
		}
		remaining, err := json.Marshal(append(append([]string{}, hashes[:i]...), hashes[i+1:]...))
		if err != nil {
			return false, false, err
		}
		if err := h.Repo.UpdateTOTPRecoveryHashes(ctx, user.ID, string(remaining)); err != nil {
			return false, false, err
		}
		return true, true, nil
	}
	return false, false, nil
}

func (h *AuthHandler) totpSecret(user *repository.User) (string, error) {
	if user.TOTPSecretEnc == "" {
		return "", errors.New("handlers: TOTP secret is missing")
	}
	plain, err := crypto.OpenWithKey(h.KEK, user.TOTPSecretEnc)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}

// audit records an authentication event; details carry no credentials.
func (h *AuthHandler) audit(r *http.Request, userID, action string, detail map[string]any) {
	raw := "{}"
	if len(detail) > 0 {
		if encoded, err := json.Marshal(detail); err == nil {
			raw = string(encoded)
		}
	}
	_, _ = h.Repo.InsertAuditLog(r.Context(), userID, repository.NewAuditLog{
		ActorType: repository.ActorUser, Action: action,
		IPAddress: middleware.ClientIP(r), DetailJSON: raw})
}
