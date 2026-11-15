package handlers

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/autodiscover"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
)

// AccountHandler serves the mailbox management API: three-level discovery,
// pre-save connectivity tests and CRUD over email_accounts. Credentials are
// sealed with envelope encryption on write and never serialised back
// (docs/BLUEPRINT.md §3.1).
type AccountHandler struct {
	Repo      *repository.Repository
	KEK       []byte
	Auth      *middleware.Authenticator
	Discovery *autodiscover.Service
	Limiter   *middleware.Limiter
	Probe     func(context.Context, imapengine.Config) *imapengine.Result
	// OnAccountChanged drops cached IMAP connections after a credential/IMAP change or delete; nil = no-op.
	OnAccountChanged func(accountID string)
	// OnAccountReady is called after an account is created or updated to start/stop background sync; nil = no-op.
	OnAccountReady func(userID, accountID string)
}

// NewAccountHandler wires the production defaults; tests may replace Probe.
func NewAccountHandler(repo *repository.Repository, kek []byte, auth *middleware.Authenticator,
	discovery *autodiscover.Service) *AccountHandler {
	if discovery == nil {
		discovery = autodiscover.New(nil, nil)
	}
	return &AccountHandler{Repo: repo, KEK: kek, Auth: auth, Discovery: discovery,
		Limiter: middleware.NewGeneralLimiter(), Probe: imapengine.TestAccountConnection}
}

// RegisterProtected mounts the account routes behind session/JWT auth.
func (h *AccountHandler) RegisterProtected(mux *http.ServeMux) {
	protect := func(fn func(http.ResponseWriter, *http.Request) *apiError) http.Handler {
		return h.Auth.Middleware(h.Limiter.Middleware(handle(fn)))
	}
	mux.Handle("POST /api/v1/accounts/autodiscover", protect(h.Autodiscover))
	mux.Handle("POST /api/v1/accounts/test", protect(h.TestConnection))
	mux.Handle("GET /api/v1/accounts", protect(h.List))
	mux.Handle("POST /api/v1/accounts", protect(h.Create))
	mux.Handle("PATCH /api/v1/accounts/{id}", protect(h.Update))
	mux.Handle("DELETE /api/v1/accounts/{id}", protect(h.Delete))
}

type serverInput struct {
	Host     string `json:"host"`
	Port     int    `json:"port"`
	Security string `json:"security"`
	Username string `json:"username"`
}

// connectionRequest is what the wizard sends for discovery, testing or saving.
type connectionRequest struct {
	EmailAddress string      `json:"email_address"`
	ProviderCode string      `json:"provider_code"`
	Credential   string      `json:"credential"`
	IMAP         serverInput `json:"imap"`
	SMTP         serverInput `json:"smtp"`
	SendIMAPID   bool        `json:"send_imap_id"`
	ReceiveOnly  bool        `json:"receive_only"`
}

type createAccountRequest struct {
	connectionRequest
	DisplayName string `json:"display_name"`
	Color       string `json:"color"`
	SyncDays    *int   `json:"sync_days"`
}

type patchAccountRequest struct {
	DisplayName  *string      `json:"display_name"`
	Color        *string      `json:"color"`
	ProviderCode *string      `json:"provider_code"`
	Credential   *string      `json:"credential"`
	IMAP         *serverInput `json:"imap"`
	SMTP         *serverInput `json:"smtp"`
	SendIMAPID   *bool        `json:"send_imap_id"`
	ReceiveOnly  *bool        `json:"receive_only"`
	SyncEnabled  *bool        `json:"sync_enabled"`
	SyncDays     *int         `json:"sync_days"`
}

// Autodiscover resolves IMAP/SMTP settings without touching the network when
// the domain is in the built-in table.
func (h *AccountHandler) Autodiscover(w http.ResponseWriter, r *http.Request) *apiError {
	var req struct {
		EmailAddress string `json:"email_address"`
	}
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	cfg, err := h.Discovery.Discover(r.Context(), req.EmailAddress)
	if err != nil {
		if errors.Is(err, autodiscover.ErrInvalidEmail) {
			return fail(http.StatusBadRequest, "INVALID_EMAIL", "the email address is not valid")
		}
		return fail(http.StatusBadGateway, "DISCOVERY_FAILED", "mailbox discovery failed")
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"config": cfg})
	return nil
}

// TestConnection probes the supplied servers with the supplied app password.
func (h *AccountHandler) TestConnection(w http.ResponseWriter, r *http.Request) *apiError {
	var req connectionRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	if strings.TrimSpace(req.EmailAddress) == "" || req.Credential == "" {
		return fail(http.StatusBadRequest, "INVALID_REQUEST", "email_address and credential are required")
	}
	result := h.Probe(r.Context(), req.probeConfig())
	middleware.WriteJSON(w, http.StatusOK, result)
	return nil
}

// List returns the caller's mailboxes; the ciphertext columns are json:"-"
// on repository.Account so nothing secret can leak here.
func (h *AccountHandler) List(w http.ResponseWriter, r *http.Request) *apiError {
	accounts, err := h.Repo.ListAccounts(r.Context(), middleware.UserID(r))
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not list mailboxes")
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"accounts": accounts, "total": len(accounts)})
	return nil
}
