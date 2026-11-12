package handlers

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
)

// totpDisableAttempts is one more than the TOTP bucket size, so the last
// attempt must be refused by the limiter instead of reaching Argon2id. The
// bucket is shared with /auth/totp/verify, which the login already spent one
// token on.
const totpDisableAttempts = middleware.LoginAttemptsPerMinute

// enableTOTPForTest turns 2FA on for the seeded admin and returns the live
// secret so the test can mint valid codes.
func enableTOTPForTest(t *testing.T, api *testAPI) string {
	t.Helper()
	ctx := context.Background()
	user, err := api.auth.Repo.GetUserByUsername(ctx, "admin")
	if err != nil {
		t.Fatalf("GetUserByUsername: %v", err)
	}
	secret, err := crypto.GenerateTOTPSecret()
	if err != nil {
		t.Fatalf("GenerateTOTPSecret: %v", err)
	}
	enc, err := crypto.SealWithKey(api.auth.KEK, []byte(secret))
	if err != nil {
		t.Fatalf("SealWithKey: %v", err)
	}
	if err := api.auth.Repo.EnableTOTP(ctx, user.ID, enc, "[]"); err != nil {
		t.Fatalf("EnableTOTP: %v", err)
	}
	return secret
}

// loginWithTOTPForTest completes the two-factor login so the client holds a
// session cookie for the protected routes.
func loginWithTOTPForTest(t *testing.T, web *testClient, secret string) {
	t.Helper()
	env := wantStatus(t, web.login(nil), http.StatusOK)
	ticket, _ := env.Data["totp_ticket"].(string)
	if ticket == "" {
		t.Fatal("login did not return a totp_ticket")
	}
	code, err := crypto.GenerateTOTPCode(secret, time.Now())
	if err != nil {
		t.Fatalf("GenerateTOTPCode: %v", err)
	}
	wantStatus(t, web.post("/api/v1/auth/totp/verify",
		map[string]any{"totp_ticket": ticket, "code": code}), http.StatusOK)
	if web.cookies[middleware.SessionCookieName] == "" {
		t.Fatal("two-factor login did not issue a session")
	}
}

// TestReviewTOTPDisableIsRateLimited pins that POST /auth/totp/disable sits
// behind the TOTP limiter: without it the route can be brute-forced with
// unlimited Argon2id runs.
func TestReviewTOTPDisableIsRateLimited(t *testing.T) {
	api := newTestAPI(t)
	secret := enableTOTPForTest(t, api)

	web := api.client("10.20.0.1")
	loginWithTOTPForTest(t, web, secret)

	// The first attempt succeeds and turns 2FA off; the rest are refused by
	// the limiter before the handler runs. The login above already spent the
	// current time step (codes are single-use since P2-05), so use the next one.
	code, err := crypto.GenerateTOTPCode(secret, time.Now().Add(30*time.Second))
	if err != nil {
		t.Fatalf("GenerateTOTPCode: %v", err)
	}
	wantStatus(t, web.post("/api/v1/auth/totp/disable",
		map[string]any{"password": testPassword, "code": code}), http.StatusOK)
	for attempt := 2; attempt <= totpDisableAttempts; attempt++ {
		rec := web.post("/api/v1/auth/totp/disable",
			map[string]any{"password": testPassword, "code": code})
		if attempt < totpDisableAttempts {
			if rec.Code == http.StatusTooManyRequests {
				t.Fatalf("attempt %d was throttled too early", attempt)
			}
			continue
		}
		wantErrorCode(t, rec, http.StatusTooManyRequests, "RATE_LIMITED")
		if rec.Header().Get("Retry-After") == "" {
			t.Fatal("429 response is missing Retry-After")
		}
	}
	// The limiter, not the handler, produced the refusal: 2FA is still off
	// because the first attempt really disabled it.
	user, err := api.auth.Repo.GetUserByUsername(context.Background(), "admin")
	if err != nil {
		t.Fatalf("GetUserByUsername: %v", err)
	}
	if user.TOTPEnabled {
		t.Fatal("the successful attempt did not disable two-factor authentication")
	}
}

// TestReviewTOTPDisableFailureLocksIP pins that a wrong password on
// /auth/totp/disable counts against the TOTP limiter, so the lockout also
// stops the Argon2id work instead of only throttling the bucket.
func TestReviewTOTPDisableFailureLocksIP(t *testing.T) {
	api := newTestAPI(t)
	secret := enableTOTPForTest(t, api)

	web := api.client("10.20.0.2")
	loginWithTOTPForTest(t, web, secret)

	// A wrong password and a wrong code both count as failures.
	bad := []struct {
		body map[string]any
		code string
	}{
		{map[string]any{"password": "wrong-password", "code": "000000"}, "INVALID_CREDENTIALS"},
		{map[string]any{"password": testPassword, "code": "000000"}, "INVALID_TOTP"},
	}
	for attempt := 1; attempt <= middleware.FailureThreshold; attempt++ {
		entry := bad[attempt%2]
		rec := web.post("/api/v1/auth/totp/disable", entry.body)
		if rec.Code == http.StatusTooManyRequests {
			break // the bucket ran out first; the lockout is what matters
		}
		wantErrorCode(t, rec, http.StatusUnauthorized, entry.code)
	}
	// The IP is locked now: even a correct password is refused before the
	// handler runs.
	code, err := crypto.GenerateTOTPCode(secret, time.Now())
	if err != nil {
		t.Fatalf("GenerateTOTPCode: %v", err)
	}
	rec := web.post("/api/v1/auth/totp/disable",
		map[string]any{"password": testPassword, "code": code})
	wantErrorCode(t, rec, http.StatusTooManyRequests, "RATE_LIMITED")

	user, err := api.auth.Repo.GetUserByUsername(context.Background(), "admin")
	if err != nil {
		t.Fatalf("GetUserByUsername: %v", err)
	}
	if !user.TOTPEnabled {
		t.Fatal("two-factor authentication was disabled by a locked-out client")
	}
}

// TestReviewTOTPDisableLimiterIsSharedWithVerify pins that the disable route
// uses the same TOTP bucket as /auth/totp/verify, so a client cannot double
// its attempts by alternating between the two routes.
func TestReviewTOTPDisableLimiterIsSharedWithVerify(t *testing.T) {
	api := newTestAPI(t)
	secret := enableTOTPForTest(t, api)

	web := api.client("10.20.0.3")
	loginWithTOTPForTest(t, web, secret)

	bad := map[string]any{"password": "wrong-password", "code": "000000"}
	for attempt := 1; attempt <= middleware.FailureThreshold; attempt++ {
		rec := web.post("/api/v1/auth/totp/disable", bad)
		if rec.Code == http.StatusTooManyRequests {
			break // the bucket ran out first; the lockout is what matters
		}
		wantErrorCode(t, rec, http.StatusUnauthorized, "INVALID_CREDENTIALS")
	}
	wantErrorCode(t, web.post("/api/v1/auth/totp/verify",
		map[string]any{"totp_ticket": "irrelevant", "code": "000000"}),
		http.StatusTooManyRequests, "RATE_LIMITED")
}
