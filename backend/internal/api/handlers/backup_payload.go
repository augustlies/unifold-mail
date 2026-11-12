package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// backupPayloadVersion is the layout version of the plaintext payload sealed
// inside a backup package (docs/BLUEPRINT.md 2.9).
const backupPayloadVersion = 1

// backupPayload is the plaintext configuration of one user. It only lives in
// memory: assembled right before crypto.EncryptBackupPayload and consumed right
// after crypto.DecryptBackupPayload. It never carries encrypted_credential,
// encrypted_dek, key_version, token_hash or any key material of the old host.
type backupPayload struct {
	Version     int               `json:"version"`
	ExportedAt  int64             `json:"exported_at"`
	Accounts    []backupAccount   `json:"accounts"`
	AgentTokens []backupTokenMeta `json:"agent_tokens"`
}

// backupAccount is the full mailbox configuration plus its plaintext
// credential, which the restoring host seals again with its own KEK.
type backupAccount struct {
	EmailAddress string         `json:"email_address"`
	DisplayName  string         `json:"display_name"`
	Color        string         `json:"color"`
	ProviderCode string         `json:"provider_code"`
	AuthType     string         `json:"auth_type"`
	IMAPHost     string         `json:"imap_host"`
	IMAPPort     int            `json:"imap_port"`
	IMAPSecurity string         `json:"imap_security"`
	IMAPUsername string         `json:"imap_username"`
	SMTPHost     string         `json:"smtp_host"`
	SMTPPort     int            `json:"smtp_port"`
	SMTPSecurity string         `json:"smtp_security"`
	SMTPUsername string         `json:"smtp_username"`
	SendIMAPID   bool           `json:"send_imap_id"`
	ReceiveOnly  bool           `json:"receive_only"`
	SyncDays     int            `json:"sync_days"`
	SyncEnabled  bool           `json:"sync_enabled"`
	Credential   string         `json:"credential"`
	Folders      []backupFolder `json:"folders"`
}

// backupFolder keeps the role and sync flag the user chose for one folder.
type backupFolder struct {
	RemoteName  string `json:"remote_name"`
	DisplayName string `json:"display_name"`
	Role        string `json:"role"`
	SyncEnabled bool   `json:"sync_enabled"`
}

// backupTokenMeta describes an AI token for the user's reference only. The
// hash is not exported, so tokens are never recreated on the new host.
type backupTokenMeta struct {
	Name                 string   `json:"name"`
	TokenPrefix          string   `json:"token_prefix"`
	PermissionLevel      string   `json:"permission_level"`
	AllowedAccountEmails []string `json:"allowed_account_emails"`
	RequireSendApproval  bool     `json:"require_send_approval"`
	DailySendLimit       int      `json:"daily_send_limit"`
	ExpiresAt            int64    `json:"expires_at"`
	Revoked              bool     `json:"revoked"`
}

// backupRestoreResult counts what restoreBackupPayload did. Skipped lists the
// email addresses that already existed for the user and were left untouched.
type backupRestoreResult struct {
	Imported               int
	Skipped                []string
	AgentTokensNotRestored int
}

// errBackupPayload marks a payload that decrypted fine but is not usable.
var errBackupPayload = errors.New("backup: invalid payload")

// buildBackupPayload opens every credential of userID with kek and serialises
// the plaintext configuration. It returns the JSON and the mailbox count.
func buildBackupPayload(ctx context.Context, repo *repository.Repository, kek []byte, userID string) ([]byte, int, error) {
	accounts, err := repo.ListAccounts(ctx, userID)
	if err != nil {
		return nil, 0, fmt.Errorf("backup: list accounts: %w", err)
	}
	payload := backupPayload{
		Version: backupPayloadVersion, ExportedAt: time.Now().UnixMilli(),
		Accounts:    make([]backupAccount, 0, len(accounts)),
		AgentTokens: []backupTokenMeta{},
	}
	emailByID := make(map[string]string, len(accounts))
	for i := range accounts {
		account := &accounts[i]
		emailByID[account.ID] = account.EmailAddress
		plain, err := crypto.OpenCredential(kek, account.EncryptedCredential, account.EncryptedDEK)
		if err != nil {
			// The cause is the crypto error only; no ciphertext or plaintext.
			return nil, 0, fmt.Errorf("backup: open credential of %s: %w", account.EmailAddress, err)
		}
		entry := backupAccountFrom(account, string(plain))
		clear(plain)
		folders, err := repo.ListFoldersByAccount(ctx, userID, account.ID)
		if err != nil {
			return nil, 0, fmt.Errorf("backup: list folders of %s: %w", account.EmailAddress, err)
		}
		entry.Folders = make([]backupFolder, 0, len(folders))
		for _, f := range folders {
			entry.Folders = append(entry.Folders, backupFolder{
				RemoteName: f.RemoteName, DisplayName: f.DisplayName,
				Role: f.Role, SyncEnabled: f.SyncEnabled,
			})
		}
		payload.Accounts = append(payload.Accounts, entry)
	}
	tokens, err := repo.ListAgentTokens(ctx, userID)
	if err != nil {
		return nil, 0, fmt.Errorf("backup: list agent tokens: %w", err)
	}
	for i := range tokens {
		payload.AgentTokens = append(payload.AgentTokens, backupTokenFrom(&tokens[i], emailByID))
	}
	out, err := json.Marshal(payload)
	if err != nil {
		return nil, 0, fmt.Errorf("backup: encode payload: %w", err)
	}
	return out, len(accounts), nil
}

// restoreBackupPayload seals every mailbox credential with this host's kek
// (a fresh random DEK per account) and recreates the accounts and folders of
// userID. Mailboxes whose address already exists are skipped, never
// overwritten. Agent tokens are only counted: they must be issued again.
func restoreBackupPayload(ctx context.Context, repo *repository.Repository, kek []byte, userID string, payloadJSON []byte) (backupRestoreResult, error) {
	result := backupRestoreResult{Skipped: []string{}}
	var payload backupPayload
	if err := json.Unmarshal(payloadJSON, &payload); err != nil {
		return result, fmt.Errorf("%w: not JSON", errBackupPayload)
	}
	if payload.Version != backupPayloadVersion {
		return result, fmt.Errorf("%w: unsupported version %d", errBackupPayload, payload.Version)
	}
	existing, err := repo.ListAccounts(ctx, userID)
	if err != nil {
		return result, fmt.Errorf("backup: list accounts: %w", err)
	}
	seen := make(map[string]bool, len(existing)+len(payload.Accounts))
	for _, account := range existing {
		seen[strings.ToLower(strings.TrimSpace(account.EmailAddress))] = true
	}
	for i := range payload.Accounts {
		entry := &payload.Accounts[i]
		key := strings.ToLower(strings.TrimSpace(entry.EmailAddress))
		if key == "" {
			return result, fmt.Errorf("%w: account without email address", errBackupPayload)
		}
		if seen[key] {
			result.Skipped = append(result.Skipped, entry.EmailAddress)
			continue
		}
		if err := restoreBackupAccount(ctx, repo, kek, userID, entry); err != nil {
			return result, err
		}
		seen[key] = true
		result.Imported++
	}
	result.AgentTokensNotRestored = len(payload.AgentTokens)
	return result, nil
}

// restoreBackupAccount creates one mailbox and its folders. A failure after
// the account row exists removes it again so no half-restored mailbox stays.
func restoreBackupAccount(ctx context.Context, repo *repository.Repository, kek []byte, userID string, entry *backupAccount) error {
	plain := []byte(entry.Credential)
	encCred, encDEK, version, err := crypto.SealCredential(kek, crypto.DefaultKeyVersion, plain)
	clear(plain)
	if err != nil {
		return fmt.Errorf("backup: seal credential of %s: %w", entry.EmailAddress, err)
	}
	account, err := repo.CreateAccount(ctx, userID, repository.NewAccount{
		EmailAddress: entry.EmailAddress, DisplayName: entry.DisplayName,
		Color: entry.Color, ProviderCode: entry.ProviderCode, AuthType: entry.AuthType,
		IMAPHost: entry.IMAPHost, IMAPPort: entry.IMAPPort,
		IMAPSecurity: entry.IMAPSecurity, IMAPUsername: entry.IMAPUsername,
		SMTPHost: entry.SMTPHost, SMTPPort: entry.SMTPPort,
		SMTPSecurity: entry.SMTPSecurity, SMTPUsername: entry.SMTPUsername,
		EncryptedCredential: encCred, EncryptedDEK: encDEK, KeyVersion: version,
		SyncDays: entry.SyncDays, SendIMAPID: entry.SendIMAPID, ReceiveOnly: entry.ReceiveOnly,
	})
	if err != nil {
		return fmt.Errorf("backup: create account %s: %w", entry.EmailAddress, err)
	}
	if err := restoreBackupAccountState(ctx, repo, userID, account, entry); err != nil {
		_ = repo.DeleteAccount(ctx, userID, account.ID)
		return err
	}
	return nil
}

// restoreBackupAccountState applies the sync flag (CreateAccount always
// enables sync) and upserts the folders with their saved role and flag.
// UpsertFolders only writes sync_enabled on insert, so a folder the backup
// stored as disabled is switched off explicitly afterwards.
func restoreBackupAccountState(ctx context.Context, repo *repository.Repository, userID string, account *repository.Account, entry *backupAccount) error {
	if !entry.SyncEnabled {
		account.SyncEnabled = false
		if _, err := repo.UpdateAccount(ctx, userID, account); err != nil {
			return fmt.Errorf("backup: disable sync of %s: %w", entry.EmailAddress, err)
		}
	}
	if len(entry.Folders) == 0 {
		return nil
	}
	folders := make([]repository.NewFolder, 0, len(entry.Folders))
	for _, f := range entry.Folders {
		folders = append(folders, repository.NewFolder{
			RemoteName: f.RemoteName, DisplayName: f.DisplayName,
			Role: f.Role, SyncEnabled: f.SyncEnabled,
		})
	}
	stored, err := repo.UpsertFolders(ctx, userID, account.ID, folders)
	if err != nil {
		return fmt.Errorf("backup: restore folders of %s: %w", entry.EmailAddress, err)
	}
	disabled := make(map[string]bool, len(entry.Folders))
	for _, f := range entry.Folders {
		if !f.SyncEnabled {
			disabled[f.RemoteName] = true
		}
	}
	for _, folder := range stored {
		if !disabled[folder.RemoteName] || !folder.SyncEnabled {
			continue
		}
		off := false
		if _, err := repo.UpdateFolderOptions(ctx, userID, account.ID, folder.ID, nil, &off); err != nil {
			return fmt.Errorf("backup: disable folder %s of %s: %w", folder.RemoteName, entry.EmailAddress, err)
		}
	}
	return nil
}

// backupAccountFrom copies the configuration columns of one mailbox.
func backupAccountFrom(a *repository.Account, credential string) backupAccount {
	return backupAccount{
		EmailAddress: a.EmailAddress, DisplayName: a.DisplayName, Color: a.Color,
		ProviderCode: a.ProviderCode, AuthType: a.AuthType,
		IMAPHost: a.IMAPHost, IMAPPort: a.IMAPPort,
		IMAPSecurity: a.IMAPSecurity, IMAPUsername: a.IMAPUsername,
		SMTPHost: a.SMTPHost, SMTPPort: a.SMTPPort,
		SMTPSecurity: a.SMTPSecurity, SMTPUsername: a.SMTPUsername,
		SendIMAPID: a.SendIMAPID, ReceiveOnly: a.ReceiveOnly,
		SyncDays: a.SyncDays, SyncEnabled: a.SyncEnabled, Credential: credential,
	}
}

// backupTokenFrom keeps the descriptive fields of a token and swaps account
// ids for email addresses; ids of deleted mailboxes are dropped, "*" is kept.
func backupTokenFrom(t *repository.AgentToken, emailByID map[string]string) backupTokenMeta {
	emails := make([]string, 0, len(t.AllowedAccountIDs))
	for _, id := range t.AllowedAccountIDs {
		if id == "*" {
			emails = append(emails, id)
		} else if email, ok := emailByID[id]; ok {
			emails = append(emails, email)
		}
	}
	return backupTokenMeta{
		Name: t.Name, TokenPrefix: t.TokenPrefix, PermissionLevel: t.PermissionLevel,
		AllowedAccountEmails: emails, RequireSendApproval: t.RequireSendApproval,
		DailySendLimit: t.DailySendLimit, ExpiresAt: t.ExpiresAt, Revoked: t.RevokedAt > 0,
	}
}
