package handlers

import (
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
	if h.OnAccountReady != nil {
		h.OnAccountReady(userID, account.ID)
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
	account, apiErr := loadOwnedAccount(r, h.Repo, userID, accountID)
	if apiErr != nil {
		return apiErr
	}
	original := *account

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
	// Moving a mailbox to another server must not hand the stored credential
	// to that server: a host change needs a freshly supplied credential.
	if (hostChanged(original.IMAPHost, account.IMAPHost) ||
		hostChanged(original.SMTPHost, account.SMTPHost)) &&
		(req.Credential == nil || *req.Credential == "") {
		return fail(http.StatusBadRequest, "CREDENTIAL_REQUIRED",
			"changing imap.host or smtp.host requires a new credential")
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
	if h.OnAccountChanged != nil && (req.IMAP != nil || (req.Credential != nil && *req.Credential != "")) {
		h.OnAccountChanged(accountID)
	}
	if h.OnAccountReady != nil {
		h.OnAccountReady(userID, accountID)
	}
	h.audit(r, "account.updated", updated)
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"account": updated})
	return nil
}

// Delete removes one mailbox; folders, messages and bodies cascade away.
func (h *AccountHandler) Delete(w http.ResponseWriter, r *http.Request) *apiError {
	accountID := r.PathValue("id")
	userID := middleware.UserID(r)
	account, apiErr := loadOwnedAccount(r, h.Repo, userID, accountID)
	if apiErr != nil {
		return apiErr
	}
	if err := h.Repo.DeleteAccount(r.Context(), userID, accountID); err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return fail(http.StatusNotFound, "NOT_FOUND", "mailbox not found")
		}
		return fail(http.StatusInternalServerError, "INTERNAL_ERROR", "could not remove the mailbox")
	}
	if h.OnAccountChanged != nil {
		h.OnAccountChanged(accountID)
	}
	h.audit(r, "account.deleted", account)
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true, "id": accountID})
	return nil
}

// loadOwnedAccount resolves a mailbox of the signed-in user. The lookup is
// always filtered by userID, so another user's id looks missing (404) and the
// API never confirms that an id exists elsewhere. Shared by the mailbox and
// attachment handlers.
func loadOwnedAccount(r *http.Request, repo *repository.Repository, userID, accountID string) (*repository.Account, *apiError) {
	if strings.TrimSpace(accountID) == "" {
		return nil, fail(http.StatusBadRequest, "INVALID_REQUEST", "mailbox id is required")
	}
	account, err := repo.GetAccount(r.Context(), userID, accountID)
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

// hostChanged reports whether a patch points a mailbox at another server
// name; DNS names are case-insensitive, so only a real move counts.
func hostChanged(before, after string) bool {
	return !strings.EqualFold(strings.TrimSpace(before), strings.TrimSpace(after))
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
