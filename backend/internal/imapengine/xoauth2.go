package imapengine

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"
	"github.com/emersion/go-sasl"

	"github.com/unifold-project/unifold/backend/internal/mailoauth"
)

// SASL mechanism names used for OAuth2 mailboxes.
const (
	mechXOAuth2     = "XOAUTH2"
	mechOAuthBearer = sasl.OAuthBearer
)

// ErrNoOAuthMechanism means the server advertises neither AUTH=XOAUTH2 nor
// AUTH=OAUTHBEARER, so an OAuth2 mailbox cannot log in.
var ErrNoOAuthMechanism = errors.New("imapengine: server supports neither XOAUTH2 nor OAUTHBEARER")

// xoauth2Client is a sasl.Client for Google/Microsoft XOAUTH2. go-sasl no
// longer ships it. The token is a secret and never appears in errors.
type xoauth2Client struct {
	username, token string
	failed          bool
}

func newXOAuth2Client(username, token string) sasl.Client {
	return &xoauth2Client{username: username, token: token}
}

// Start returns the initial response
// "user=<name>\x01auth=Bearer <token>\x01\x01".
func (c *xoauth2Client) Start() (string, []byte, error) {
	ir := "user=" + c.username + "\x01auth=Bearer " + c.token + "\x01\x01"
	return mechXOAuth2, []byte(ir), nil
}

// Next answers the server's JSON error challenge with an empty response so
// the server can finish the exchange with its tagged NO.
func (c *xoauth2Client) Next(challenge []byte) ([]byte, error) {
	if c.failed {
		return nil, fmt.Errorf("%w: unexpected XOAUTH2 challenge", ErrAuthFailed)
	}
	c.failed = true
	return []byte{}, nil
}

// chooseOAuthMechanism picks XOAUTH2 first, then OAUTHBEARER.
func chooseOAuthMechanism(caps imap.CapSet) (string, error) {
	var bearer bool
	for _, mech := range caps.AuthMechanisms() {
		switch {
		case strings.EqualFold(mech, mechXOAuth2):
			return mechXOAuth2, nil
		case strings.EqualFold(mech, mechOAuthBearer):
			bearer = true
		}
	}
	if bearer {
		return mechOAuthBearer, nil
	}
	return "", ErrNoOAuthMechanism
}

// authenticateOAuth logs client in with an OAuth2 access token, using
// XOAUTH2 when advertised and OAUTHBEARER otherwise. A tagged NO from the
// server is wrapped in ErrAuthFailed so the manager latches auth_error.
func authenticateOAuth(client *imapclient.Client, username, token string) error {
	mech, err := chooseOAuthMechanism(client.Caps())
	if err != nil {
		return err
	}
	xoauth := &xoauth2Client{username: username, token: token}
	var saslClient sasl.Client = xoauth
	if mech == mechOAuthBearer {
		saslClient = sasl.NewOAuthBearerClient(&sasl.OAuthBearerOptions{Username: username, Token: token})
	}
	err = client.Authenticate(saslClient)
	if err == nil {
		return nil
	}
	// After an XOAUTH2 error challenge the server may close with NO or BAD;
	// either way the token was refused.
	var imapErr *imap.Error
	var bearerErr *sasl.OAuthBearerError
	if xoauth.failed || errors.As(err, &bearerErr) ||
		(errors.As(err, &imapErr) && imapErr.Type == imap.StatusResponseTypeNo) {
		return fmt.Errorf("%w: %s rejected: %v", ErrAuthFailed, mech, err)
	}
	return err
}

// loginAccount sends LOGIN, or for OAuth2 fetches a token and runs SASL.
func loginAccount(ctx context.Context, client *imapclient.Client, cfg AccountConnConfig) error {
	if cfg.AccessToken == nil {
		return client.Login(usernameOfConn(cfg), cfg.Credential).Wait()
	}
	token, err := cfg.AccessToken(ctx)
	if errors.Is(err, mailoauth.ErrInvalidGrant) {
		return fmt.Errorf("%w: %w", ErrAuthFailed, err) // latch auth_error like a bad password
	} else if err != nil {
		return err
	}
	return authenticateOAuth(client, usernameOfConn(cfg), token)
}
