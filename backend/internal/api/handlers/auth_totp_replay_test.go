package handlers

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/crypto"
)

// enrolTOTP turns 2FA on for admin through the public API and returns the
// secret plus the one-time recovery codes. The web client is left logged out.
func enrolTOTP(t *testing.T, web *testClient) (string, []string) {
	t.Helper()
	wantStatus(t, web.login(nil), http.StatusOK)
	env := wantStatus(t, web.post("/api/v1/auth/totp/setup", nil), http.StatusOK)
	secret, _ := env.Data["secret"].(string)
	setupTicket, _ := env.Data["setup_ticket"].(string)
	if secret == "" || setupTicket == "" {
		t.Fatal("TOTP setup returned no secret or ticket")
	}
	code, err := crypto.GenerateTOTPCode(secret, time.Now())
	if err != nil {
		t.Fatalf("GenerateTOTPCode: %v", err)
	}
	env = wantStatus(t, web.post("/api/v1/auth/totp/enable",
		map[string]any{"setup_ticket": setupTicket, "code": code}), http.StatusOK)
	raw, _ := env.Data["recovery_codes"].([]any)
	codes := make([]string, 0, len(raw))
	for _, item := range raw {
		codes = append(codes, item.(string))
	}
	wantStatus(t, web.post("/api/v1/auth/logout", map[string]any{}), http.StatusOK)
	return secret, codes
}

func totpTicket(t *testing.T, c *testClient) string {
	t.Helper()
	env := wantStatus(t, c.login(nil), http.StatusOK)
	ticket, _ := env.Data["totp_ticket"].(string)
	if ticket == "" {
		t.Fatal("login did not return a totp_ticket")
	}
	return ticket
}

// TestReviewTOTPCodeCannotBeReplayedWithinWindow: a 6-digit code that has
// already completed one login must be refused for the rest of its window.
func TestReviewTOTPCodeCannotBeReplayedWithinWindow(t *testing.T) {
	api := newTestAPI(t)
	secret, _ := enrolTOTP(t, api.client("10.3.0.1"))

	// Use a code one step ahead so enrolment's step does not interfere.
	code, err := crypto.GenerateTOTPCode(secret, time.Now().Add(crypto.TOTPPeriod*time.Second))
	if err != nil {
		t.Fatalf("GenerateTOTPCode: %v", err)
	}
	first := api.client("10.3.0.2")
	wantStatus(t, first.post("/api/v1/auth/totp/verify",
		map[string]any{"totp_ticket": totpTicket(t, first), "code": code}), http.StatusOK)

	replay := api.client("10.3.0.3")
	wantErrorCode(t, replay.post("/api/v1/auth/totp/verify",
		map[string]any{"totp_ticket": totpTicket(t, replay), "code": code}),
		http.StatusUnauthorized, "INVALID_TOTP")
}

// TestReviewRecoveryCodeConcurrentRedeemOnlyOnce simulates two concurrent
// verify requests that loaded the same user row before either wrote back:
// only one of them may redeem the recovery code.
func TestReviewRecoveryCodeConcurrentRedeemOnlyOnce(t *testing.T) {
	api := newTestAPI(t)
	secret, codes := enrolTOTP(t, api.client("10.4.0.1"))
	ctx := context.Background()
	user, err := api.auth.Repo.GetUserByUsername(ctx, "admin")
	if err != nil {
		t.Fatalf("GetUserByUsername: %v", err)
	}
	stale := *user

	ok1, rec1, err1 := api.auth.checkTOTPCode(ctx, user, secret, codes[0])
	ok2, rec2, err2 := api.auth.checkTOTPCode(ctx, &stale, secret, codes[0])
	if !ok1 || !rec1 || err1 != nil {
		t.Fatalf("first redeem: ok=%v recovery=%v err=%v, want success", ok1, rec1, err1)
	}
	if ok2 && err2 == nil {
		t.Fatalf("second redeem with the same recovery code succeeded (recovery=%v)", rec2)
	}

	// The unused codes survive the rejected race.
	fresh, err := api.auth.Repo.GetUserByUsername(ctx, "admin")
	if err != nil {
		t.Fatalf("GetUserByUsername: %v", err)
	}
	ok, _, err := api.auth.checkTOTPCode(ctx, fresh, secret, codes[1])
	if !ok || err != nil {
		t.Fatalf("unused recovery code rejected: ok=%v err=%v", ok, err)
	}
}
