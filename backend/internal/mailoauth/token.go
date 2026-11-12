package mailoauth

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"golang.org/x/oauth2"
)

// RefreshLeeway is how long before expiry a token is considered stale.
const RefreshLeeway = 5 * time.Minute

var (
	// ErrInvalidGrant means the provider rejected the refresh token
	// (revoked, expired or consent withdrawn); the user must re-authorize.
	ErrInvalidGrant = errors.New("mailoauth: refresh token rejected (invalid_grant)")
	// ErrRefreshFailed wraps every other refresh failure. Upstream bodies,
	// error codes and descriptions are deliberately not included.
	ErrRefreshFailed = errors.New("mailoauth: token refresh failed")
	// ErrInvalidToken is returned for malformed or incomplete token JSON.
	ErrInvalidToken = errors.New("mailoauth: invalid token data")
)

// Token is the OAuth2 credential sealed into email_accounts as JSON.
// Never log or return it: AccessToken and RefreshToken are secrets.
type Token struct {
	Provider     Provider  `json:"provider"`
	AccessToken  string    `json:"access_token"`
	RefreshToken string    `json:"refresh_token"`
	TokenType    string    `json:"token_type"`
	Expiry       time.Time `json:"expiry"`
}

// ParseToken decodes token JSON. Errors never echo the input.
func ParseToken(data []byte) (*Token, error) {
	var t Token
	if err := json.Unmarshal(data, &t); err != nil {
		return nil, ErrInvalidToken
	}
	if t.Provider == "" || (t.AccessToken == "" && t.RefreshToken == "") {
		return nil, ErrInvalidToken
	}
	return &t, nil
}

// Marshal encodes the token as JSON.
func (t *Token) Marshal() ([]byte, error) {
	if t == nil {
		return nil, ErrInvalidToken
	}
	return json.Marshal(t)
}

// NeedsRefresh reports whether the token has no expiry or expires within
// RefreshLeeway of now.
func (t *Token) NeedsRefresh(now time.Time) bool {
	if t == nil || t.AccessToken == "" || t.Expiry.IsZero() {
		return true
	}
	return t.Expiry.Sub(now) < RefreshLeeway
}

// Refresh exchanges tok.RefreshToken for a new access token at cfg's token
// endpoint. The HTTP client can be supplied via ctx (oauth2.HTTPClient). When
// the response carries no refresh_token, the old one is kept. invalid_grant
// yields an error wrapping ErrInvalidGrant; anything else wraps
// ErrRefreshFailed. The returned error never contains upstream text.
func Refresh(ctx context.Context, cfg *oauth2.Config, tok *Token) (*Token, error) {
	if cfg == nil || tok == nil || tok.RefreshToken == "" {
		return nil, ErrRefreshFailed
	}
	src := cfg.TokenSource(ctx, &oauth2.Token{RefreshToken: tok.RefreshToken})
	fresh, err := src.Token()
	if err != nil {
		var re *oauth2.RetrieveError
		if errors.As(err, &re) && re.ErrorCode == "invalid_grant" {
			return nil, ErrInvalidGrant
		}
		return nil, ErrRefreshFailed
	}
	if fresh == nil || fresh.AccessToken == "" {
		return nil, ErrRefreshFailed
	}
	out := &Token{
		Provider:     tok.Provider,
		AccessToken:  fresh.AccessToken,
		RefreshToken: fresh.RefreshToken,
		TokenType:    fresh.TokenType,
		Expiry:       fresh.Expiry,
	}
	if out.RefreshToken == "" {
		out.RefreshToken = tok.RefreshToken
	}
	if out.TokenType == "" {
		out.TokenType = tok.TokenType
	}
	return out, nil
}
