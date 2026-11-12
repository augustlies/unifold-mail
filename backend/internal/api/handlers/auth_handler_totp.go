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
	ip := middleware.ClientIP(r)
	ok, err := crypto.VerifyPassword(req.Password, user.PasswordHash)
	if err != nil || !ok {
		h.TOTPLimiter.Failure(ip)
		return fail(http.StatusUnauthorized, "INVALID_CREDENTIALS", "invalid password")
	}
	secret, err := h.totpSecret(user)
	if err != nil {
		h.TOTPLimiter.Failure(ip)
		return fail(http.StatusUnauthorized, "INVALID_TOTP", "invalid two-factor code")
	}
	ok, err = h.consumeTOTPCode(r.Context(), user.ID, secret, req.Code)
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not verify the two-factor code")
	}
	if !ok {
		h.TOTPLimiter.Failure(ip)
		return fail(http.StatusUnauthorized, "INVALID_TOTP", "invalid two-factor code")
	}
	if err := h.Repo.DisableTOTP(r.Context(), userID); err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not disable two-factor authentication")
	}
	h.TOTPLimiter.Success(ip)
	h.audit(r, userID, "auth.totp.disabled", nil)
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"totp_enabled": false})
	return nil
}

// checkTOTPCode accepts a 6-digit code or a recovery code. A 6-digit code's
// time step is recorded so it cannot be replayed inside the drift window; a
// used recovery hash is removed with a compare-and-set before the session is
// issued, so concurrent requests cannot redeem it twice.
func (h *AuthHandler) checkTOTPCode(ctx context.Context, user *repository.User,
	secret, code string) (ok bool, recovery bool, err error) {
	code = strings.TrimSpace(code)
	if _, isCode := crypto.MatchTOTPStep(secret, code, time.Now()); isCode {
		ok, err := h.consumeTOTPCode(ctx, user.ID, secret, code)
		return ok, false, err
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
		err = h.Repo.UpdateTOTPRecoveryHashes(ctx, user.ID, user.TOTPRecoveryHashes, string(remaining))
		if errors.Is(err, repository.ErrConflict) {
			return false, false, nil
		}
		if err != nil {
			return false, false, err
		}
		return true, true, nil
	}
	return false, false, nil
}

// consumeTOTPCode validates a 6-digit code and atomically marks its time step
// used; a step at or before the last accepted one is refused.
func (h *AuthHandler) consumeTOTPCode(ctx context.Context, userID, secret, code string) (bool, error) {
	step, ok := crypto.MatchTOTPStep(secret, code, time.Now())
	if !ok {
		return false, nil
	}
	err := h.Repo.ConsumeTOTPStep(ctx, userID, step)
	if errors.Is(err, repository.ErrConflict) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, nil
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
