package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/autodiscover"
	"github.com/unifold-project/unifold/backend/internal/crypto"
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

// Create seals the credential with a fresh DEK and stores the mailbox.
func (h *AccountHandler) Create(w http.ResponseWriter, r *http.Request) *apiError {
	var req createAccountRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	email := strings.TrimSpace(req.EmailAddress)
	if email == "" || strings.TrimSpace(req.IMAP.Host) == "" || req.Credential == "" {
		return fail(http.StatusBadRequest, "INVALID_REQUEST",
			"email_address, imap.host and credential are required")
	}
	if _, _, err := autodiscover.SplitEmail(email); err != nil {
		return fail(http.StatusBadRequest, "INVALID_EMAIL", "the email address is not valid")
	}
	sealed, wrapped, version, err := crypto.SealCredential(h.KEK,
		crypto.DefaultKeyVersion, []byte(req.Credential))
	if err != nil {
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not encrypt the credential")
	}

	syncDays := -1 // repository default: the last 30 days
	if req.SyncDays != nil && *req.SyncDays >= 0 {
		syncDays = *req.SyncDays
	}
	userID := middleware.UserID(r)
	account, err := h.Repo.CreateAccount(r.Context(), userID, repository.NewAccount{
		EmailAddress: email, DisplayName: req.DisplayName, Color: req.Color,
		ProviderCode: req.ProviderCode, AuthType: "password",
		IMAPHost: req.IMAP.Host, IMAPPort: req.IMAP.Port,
		IMAPSecurity: req.IMAP.Security, IMAPUsername: req.IMAP.Username,
		SMTPHost: req.SMTP.Host, SMTPPort: req.SMTP.Port,
		SMTPSecurity: req.SMTP.Security, SMTPUsername: req.SMTP.Username,
		EncryptedCredential: sealed, EncryptedDEK: wrapped,
		KeyVersion: version, SyncDays: syncDays,
		SendIMAPID: req.SendIMAPID, ReceiveOnly: req.ReceiveOnly,
	})
	if err != nil {
		if errors.Is(err, repository.ErrInvalidArgument) {
			return fail(http.StatusBadRequest, "INVALID_REQUEST", "the mailbox settings are incomplete")
		}
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not save the mailbox")
	}
	h.audit(r, "account.created", account)
	middleware.WriteJSON(w, http.StatusCreated, map[string]any{"account": account})
	return nil
}

// Update patches names, colours, servers, switches and optionally the
// credential of one mailbox owned by the caller.
func (h *AccountHandler) Update(w http.ResponseWriter, r *http.Request) *apiError {
	accountID := r.PathValue("id")
	var req patchAccountRequest
	if !middleware.DecodeJSON(w, r, &req) {
		return nil
	}
	userID := middleware.UserID(r)
	account, apiErr := h.load(r, userID, accountID)
	if apiErr != nil {
		return apiErr
	}

	if req.DisplayName != nil {
		account.DisplayName = *req.DisplayName
	}
	if req.Color != nil {
		account.Color = *req.Color
	}
	if req.ProviderCode != nil {
		account.ProviderCode = *req.ProviderCode
	}
	if req.SendIMAPID != nil {
		account.SendIMAPID = *req.SendIMAPID
	}
	if req.ReceiveOnly != nil {
		account.ReceiveOnly = *req.ReceiveOnly
	}
	if req.SyncEnabled != nil {
		account.SyncEnabled = *req.SyncEnabled
	}
	if req.SyncDays != nil {
		account.SyncDays = *req.SyncDays
	}
	if req.IMAP != nil {
		applyServer(req.IMAP, &account.IMAPHost, &account.IMAPPort,
			&account.IMAPSecurity, &account.IMAPUsername)
	}
	if req.SMTP != nil {
		applyServer(req.SMTP, &account.SMTPHost, &account.SMTPPort,
			&account.SMTPSecurity, &account.SMTPUsername)
	}

	updated, err := h.Repo.UpdateAccount(r.Context(), userID, account)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return fail(http.StatusNotFound, "NOT_FOUND", "mailbox not found")
		}
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not update the mailbox")
	}
	if req.Credential != nil && *req.Credential != "" {
		sealed, wrapped, version, err := crypto.SealCredential(h.KEK,
			crypto.DefaultKeyVersion, []byte(*req.Credential))
		if err != nil {
			return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not encrypt the credential")
		}
		if err := h.Repo.UpdateAccountCredential(r.Context(), userID, accountID,
			sealed, wrapped, version); err != nil {
			return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not store the credential")
		}
		if updated, err = h.Repo.GetAccount(r.Context(), userID, accountID); err != nil {
			return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not reload the mailbox")
		}
	}
	h.audit(r, "account.updated", updated)
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"account": updated})
	return nil
}

// Delete removes one mailbox; folders, messages and bodies cascade away.
func (h *AccountHandler) Delete(w http.ResponseWriter, r *http.Request) *apiError {
	accountID := r.PathValue("id")
	userID := middleware.UserID(r)
	account, apiErr := h.load(r, userID, accountID)
	if apiErr != nil {
		return apiErr
	}
	if err := h.Repo.DeleteAccount(r.Context(), userID, accountID); err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return fail(http.StatusNotFound, "NOT_FOUND", "mailbox not found")
		}
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not remove the mailbox")
	}
	h.audit(r, "account.deleted", account)
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true, "id": accountID})
	return nil
}

// load resolves a mailbox for the caller; another user's id looks missing.
func (h *AccountHandler) load(r *http.Request, userID, accountID string) (*repository.Account, *apiError) {
	if strings.TrimSpace(accountID) == "" {
		return nil, fail(http.StatusBadRequest, "INVALID_REQUEST", "mailbox id is required")
	}
	account, err := h.Repo.GetAccount(r.Context(), userID, accountID)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return nil, fail(http.StatusNotFound, "NOT_FOUND", "mailbox not found")
		}
		return nil, fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not load the mailbox")
	}
	return account, nil
}

// audit records a mailbox change without any credential material.
func (h *AccountHandler) audit(r *http.Request, action string, account *repository.Account) {
	detail, err := json.Marshal(map[string]string{
		"account_id": account.ID, "provider": account.ProviderCode})
	if err != nil {
		detail = []byte("{}")
	}
	_, _ = h.Repo.InsertAuditLog(r.Context(), middleware.UserID(r), repository.NewAuditLog{
		ActorType: repository.ActorUser, Action: action,
		TargetType: "email_account", TargetID: account.ID,
		IPAddress: middleware.ClientIP(r), DetailJSON: string(detail)})
}

func applyServer(in *serverInput, host *string, port *int, security, username *string) {
	if in.Host != "" {
		*host = in.Host
	}
	if in.Port > 0 {
		*port = in.Port
	}
	if in.Security != "" {
		*security = in.Security
	}
	if in.Username != "" {
		*username = in.Username
	}
}

func (req connectionRequest) probeConfig() imapengine.Config {
	return imapengine.Config{
		EmailAddress: req.EmailAddress,
		IMAPHost:     req.IMAP.Host, IMAPPort: req.IMAP.Port,
		IMAPSecurity: req.IMAP.Security, IMAPUsername: req.IMAP.Username,
		SMTPHost: req.SMTP.Host, SMTPPort: req.SMTP.Port,
		SMTPSecurity: req.SMTP.Security, SMTPUsername: req.SMTP.Username,
		Credential: req.Credential, SendIMAPID: req.SendIMAPID,
		ReceiveOnly: req.ReceiveOnly,
	}
}
