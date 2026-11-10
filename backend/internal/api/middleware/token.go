package middleware

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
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
