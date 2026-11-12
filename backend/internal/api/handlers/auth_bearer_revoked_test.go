package handlers

import (
	"net/http"
	"testing"
)

// TestReviewBearerAccessTokenRejectedAfterSessionRevoked: once the session
// behind a mobile access token is revoked ("log out all devices" or a
// password change), the still-unexpired JWT must stop working.
func TestReviewBearerAccessTokenRejectedAfterSessionRevoked(t *testing.T) {
	api := newTestAPI(t)
	mobile := api.client("10.5.0.1")
	env := wantStatus(t, mobile.login(map[string]any{"client": "mobile"}), http.StatusOK)
	access, _ := env.Data["access_token"].(string)
	if access == "" {
		t.Fatal("mobile login returned no access token")
	}
	bearer := map[string]string{"Authorization": "Bearer " + access}

	wantStatus(t, mobile.do(http.MethodGet, "/api/v1/system/status", nil, bearer), http.StatusOK)
	wantStatus(t, mobile.do(http.MethodPost, "/api/v1/auth/sessions/revoke-all",
		map[string]any{}, bearer), http.StatusOK)

	wantErrorCode(t, mobile.do(http.MethodGet, "/api/v1/system/status", nil, bearer),
		http.StatusUnauthorized, "UNAUTHORIZED")
}
