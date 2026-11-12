package smtpengine

import (
	"context"
	"errors"
	"fmt"

	"github.com/wneessen/go-mail"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// authTypeOAuth2 is the email_accounts.auth_type of Gmail / Microsoft 365
// mailboxes bound through OAuth2; their sealed credential is a token JSON.
const authTypeOAuth2 = "oauth2"

// ErrOAuth2NotConfigured maps onto a send failure when an OAuth2 mailbox has
// no token source wired; the message never carries token material.
var ErrOAuth2NotConfigured = errors.New("smtpengine: OAuth2 token source not configured")

// TokenSource hands out a fresh access token for one OAuth2 mailbox. The
// production implementation is mailoauth.Source, which refreshes the token
// before it expires and flags the account auth_error on invalid_grant.
type TokenSource interface {
	AccessToken(ctx context.Context, userID, accountID string) (string, error)
}

// authOptions picks the SMTP AUTH mechanism of the account. OAuth2 mailboxes
// authenticate with XOAUTH2 and carry the access token in the password slot;
// every other account keeps PLAIN with its app password.
func authOptions(account *repository.Account, credential string) []mail.Option {
	if account != nil && account.AuthType == authTypeOAuth2 {
		return []mail.Option{mail.WithSMTPAuth(mail.SMTPAuthXOAUTH2), mail.WithPassword(credential)}
	}
	return []mail.Option{mail.WithSMTPAuth(mail.SMTPAuthPlain), mail.WithPassword(credential)}
}

// oauthCredential asks the token source for a usable access token. A nil
// source is a wiring error, not a credential problem.
func (s *Sender) oauthCredential(ctx context.Context, account *repository.Account) (string, error) {
	if s.OAuth == nil {
		return "", fmt.Errorf("%w: account %s", ErrOAuth2NotConfigured, account.ID)
	}
	token, err := s.OAuth.AccessToken(ctx, account.UserID, account.ID)
	if err != nil {
		return "", fmt.Errorf("smtpengine: access token of account %s: %w", account.ID, err)
	}
	return token, nil
}
