package mailoauth

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// accountStatusAuthError is the email_accounts.status set when the provider
// rejects the refresh token; the user must authorize the mailbox again.
const accountStatusAuthError = "auth_error"

// AccountStore is the slice of *repository.Repository that Source needs.
type AccountStore interface {
	GetAccount(ctx context.Context, userID, accountID string) (*repository.Account, error)
	UpdateAccount(ctx context.Context, userID string, account *repository.Account) (*repository.Account, error)
	UpdateAccountCredential(ctx context.Context, userID, accountID, encryptedCredential, encryptedDEK string, keyVersion int) error
}

// Source hands out valid access tokens for OAuth2 mailboxes. It opens the
// sealed token JSON, refreshes it when it expires within RefreshLeeway and
// writes the re-sealed token back. The zero value plus Store and KEK is
// usable; the token endpoint HTTP client can be set via ctx (oauth2.HTTPClient).
type Source struct {
	Store     AccountStore
	KEK       []byte
	Providers *Providers
	Now       func() time.Time

	mu    sync.Mutex
	locks map[string]*sync.Mutex
}

// accountLock returns the mutex serialising refreshes of one account.
func (s *Source) accountLock(accountID string) *sync.Mutex {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.locks == nil {
		s.locks = make(map[string]*sync.Mutex)
	}
	lk, ok := s.locks[accountID]
	if !ok {
		lk = &sync.Mutex{}
		s.locks[accountID] = lk
	}
	return lk
}

func (s *Source) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

// AccessToken returns a usable access token for the account. Concurrent
// callers for the same account share one refresh: the second caller reads
// the token the first one stored. invalid_grant marks the account
// auth_error and returns an error wrapping ErrInvalidGrant. Errors never
// contain token material.
func (s *Source) AccessToken(ctx context.Context, userID, accountID string) (string, error) {
	if s == nil || s.Store == nil {
		return "", errors.New("mailoauth: token source not configured")
	}
	lk := s.accountLock(accountID)
	lk.Lock()
	defer lk.Unlock()

	acc, err := s.Store.GetAccount(ctx, userID, accountID)
	if err != nil {
		return "", err
	}
	plain, err := crypto.OpenCredential(s.KEK, acc.EncryptedCredential, acc.EncryptedDEK)
	if err != nil {
		return "", fmt.Errorf("mailoauth: open credential: %w", err)
	}
	tok, err := ParseToken(plain)
	if err != nil {
		return "", err
	}
	if !tok.NeedsRefresh(s.now()) {
		return tok.AccessToken, nil
	}
	cfg, err := s.Providers.OAuth2Config(tok.Provider)
	if err != nil {
		return "", err
	}
	fresh, err := Refresh(ctx, cfg, tok)
	if errors.Is(err, ErrInvalidGrant) {
		s.markAuthError(ctx, userID, acc)
		return "", fmt.Errorf("mailoauth: account %s needs re-authorization: %w", accountID, ErrInvalidGrant)
	}
	if err != nil {
		return "", err
	}
	if err := s.store(ctx, userID, acc, fresh); err != nil {
		return "", err
	}
	return fresh.AccessToken, nil
}

// store seals the refreshed token under the account's current key version
// and writes it back.
func (s *Source) store(ctx context.Context, userID string, acc *repository.Account, tok *Token) error {
	raw, err := tok.Marshal()
	if err != nil {
		return err
	}
	sealed, wrapped, version, err := crypto.SealCredential(s.KEK, acc.KeyVersion, raw)
	if err != nil {
		return fmt.Errorf("mailoauth: seal credential: %w", err)
	}
	if err := s.Store.UpdateAccountCredential(ctx, userID, acc.ID, sealed, wrapped, version); err != nil {
		return fmt.Errorf("mailoauth: store refreshed token: %w", err)
	}
	return nil
}

// markAuthError flags the account so the UI asks for a new authorization.
// A failure here is not fatal: the caller still gets ErrInvalidGrant.
func (s *Source) markAuthError(ctx context.Context, userID string, acc *repository.Account) {
	acc.Status = accountStatusAuthError
	acc.LastError = "OAuth2 refresh token rejected; re-authorize this mailbox"
	_, _ = s.Store.UpdateAccount(ctx, userID, acc)
}
