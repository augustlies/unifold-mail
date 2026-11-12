package middleware

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHumanAuthRejectsAgentTokenWithClearError(t *testing.T) {
	issuer, err := NewTokenIssuer([]byte("test-secret-key-at-least-32-bytes!"))
	if err != nil {
		t.Fatalf("NewTokenIssuer: %v", err)
	}
	auth := NewAuthenticator(nil, issuer)
	handler := auth.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatal("next handler must not be called")
	}))

	req := httptest.NewRequest(http.MethodGet, "/api/v1/accounts", nil)
	req.Header.Set("Authorization", "Bearer gy_pat_testtoken123")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", rec.Code)
	}
	var body struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if body.Error.Code != "AGENT_TOKEN_NOT_ALLOWED" {
		t.Fatalf("code = %q, want AGENT_TOKEN_NOT_ALLOWED", body.Error.Code)
	}
}

func TestHumanAuthInvalidJWTStillReturnsUnauthorized(t *testing.T) {
	issuer, err := NewTokenIssuer([]byte("test-secret-key-at-least-32-bytes!"))
	if err != nil {
		t.Fatalf("NewTokenIssuer: %v", err)
	}
	auth := NewAuthenticator(nil, issuer)
	handler := auth.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Fatal("next handler must not be called")
	}))

	req := httptest.NewRequest(http.MethodGet, "/api/v1/accounts", nil)
	req.Header.Set("Authorization", "Bearer invalid.jwt.token")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", rec.Code)
	}
	var body struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if body.Error.Code != "UNAUTHORIZED" {
		t.Fatalf("code = %q, want UNAUTHORIZED", body.Error.Code)
	}
}
