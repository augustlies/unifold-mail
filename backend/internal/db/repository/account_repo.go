package repository

import (
	"bytes"
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/crypto"
)

// Account is a row of email_accounts with its IMAP/SMTP settings. The two
// ciphertext columns are tagged json:"-" so no API, SSE event or MCP response
// can serialise a mailbox credential (docs/BLUEPRINT.md 3.1).
// LastSyncedAt is 0 when the mailbox has never been synchronised.
type Account struct {
	ID                  string `json:"id"`
	UserID              string `json:"user_id"`
	EmailAddress        string `json:"email_address"`
	DisplayName         string `json:"display_name"`
	Color               string `json:"color"`
	ProviderCode        string `json:"provider_code"`
	AuthType            string `json:"auth_type"`
	IMAPHost            string `json:"imap_host"`
	IMAPPort            int    `json:"imap_port"`
	IMAPSecurity        string `json:"imap_security"`
	IMAPUsername        string `json:"imap_username"`
	SendIMAPID          bool   `json:"send_imap_id"`
	ReceiveOnly         bool   `json:"receive_only"`
	SMTPHost            string `json:"smtp_host"`
	SMTPPort            int    `json:"smtp_port"`
	SMTPSecurity        string `json:"smtp_security"`
	SMTPUsername        string `json:"smtp_username"`
	EncryptedCredential string `json:"-"`
	EncryptedDEK        string `json:"-"`
	KeyVersion          int    `json:"key_version"`
	SyncDays            int    `json:"sync_days"`
	SyncEnabled         bool   `json:"sync_enabled"`
	Status              string `json:"status"`
	LastError           string `json:"last_error"`
	LastSyncedAt        int64  `json:"last_synced_at"`
	CreatedAt           int64  `json:"created_at"`
	UpdatedAt           int64  `json:"updated_at"`
}

// NewAccount is the input of CreateAccount. The sealed fields must come from
// crypto.SealCredential, never from plaintext. SyncDays -1 means the 30-day
// default, 0 means "everything".
type NewAccount struct {
	EmailAddress, DisplayName, Color, ProviderCode, AuthType string
	IMAPHost, IMAPSecurity, IMAPUsername                     string
	SMTPHost, SMTPSecurity, SMTPUsername                     string
	EncryptedCredential, EncryptedDEK                        string
	IMAPPort, SMTPPort, KeyVersion, SyncDays                 int
	SendIMAPID, ReceiveOnly                                  bool
}

const accountColumns = `id, user_id, email_address, display_name, color,
	provider_code, auth_type, imap_host, imap_port, imap_security,
	imap_username, send_imap_id, receive_only, smtp_host, smtp_port,
	smtp_security, smtp_username, encrypted_credential, encrypted_dek,
	key_version, sync_days, sync_enabled, status, last_error, last_synced_at,
	created_at, updated_at`

// CreateAccount inserts one mailbox for userID and returns the stored row.
func (r *Repository) CreateAccount(ctx context.Context, userID string, in NewAccount) (*Account, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	email := strings.TrimSpace(in.EmailAddress)
	if email == "" || strings.TrimSpace(in.IMAPHost) == "" ||
		in.EncryptedCredential == "" || in.EncryptedDEK == "" {
		return nil, fmt.Errorf("%w: email address, IMAP host and sealed credential are required", ErrInvalidArgument)
	}
	if in.KeyVersion <= 0 {
		in.KeyVersion = crypto.DefaultKeyVersion
	}
	now := nowMillis()
	account := &Account{
		ID: newID(), UserID: userID, EmailAddress: email,
		DisplayName:  strings.TrimSpace(in.DisplayName),
		Color:        defaultString(in.Color, "#3B82F6"),
		ProviderCode: defaultString(in.ProviderCode, "custom"),
		AuthType:     defaultString(in.AuthType, "password"),
		IMAPHost:     strings.TrimSpace(in.IMAPHost),
		IMAPPort:     defaultInt(in.IMAPPort, 993),
		IMAPSecurity: defaultString(in.IMAPSecurity, "tls"),
		IMAPUsername: defaultString(in.IMAPUsername, email),
		SendIMAPID:   in.SendIMAPID, ReceiveOnly: in.ReceiveOnly,
		SMTPHost:     strings.TrimSpace(in.SMTPHost),
		SMTPPort:     defaultInt(in.SMTPPort, 465),
		SMTPSecurity: defaultString(in.SMTPSecurity, "tls"),
		SMTPUsername: strings.TrimSpace(in.SMTPUsername),

		EncryptedCredential: in.EncryptedCredential,
		EncryptedDEK:        in.EncryptedDEK,
		KeyVersion:          in.KeyVersion,
		SyncDays:            in.SyncDays,
		SyncEnabled:         true,
		Status:              "active",
		CreatedAt:           now,
		UpdatedAt:           now,
	}
	if account.SyncDays < 0 {
		account.SyncDays = 30
	}

	_, err := r.db.ExecContext(ctx, `
		INSERT INTO email_accounts (id, user_id, email_address, display_name, color,
			provider_code, auth_type, imap_host, imap_port, imap_security,
			imap_username, send_imap_id, receive_only, smtp_host, smtp_port,
			smtp_security, smtp_username, encrypted_credential, encrypted_dek,
			key_version, sync_days, sync_enabled, status, last_error, last_synced_at,
			created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1,
			?, '', NULL, ?, ?)`,
		account.ID, account.UserID, account.EmailAddress, account.DisplayName,
		account.Color, account.ProviderCode, account.AuthType, account.IMAPHost,
		account.IMAPPort, account.IMAPSecurity, account.IMAPUsername,
		boolToInt(account.SendIMAPID), boolToInt(account.ReceiveOnly),
		account.SMTPHost, account.SMTPPort, account.SMTPSecurity,
		account.SMTPUsername, account.EncryptedCredential, account.EncryptedDEK,
		account.KeyVersion, account.SyncDays, account.Status,
		account.CreatedAt, account.UpdatedAt)
	if err != nil {
		return nil, fmt.Errorf("repository: create account: %w", err)
	}
	return account, nil
}

// ListAccounts returns every mailbox owned by userID, oldest first.
func (r *Repository) ListAccounts(ctx context.Context, userID string) ([]Account, error) {
	if userID == "" {
		return nil, fmt.Errorf("%w: user id is required", ErrInvalidArgument)
	}
	return r.queryAccounts(ctx,
		`SELECT `+accountColumns+` FROM email_accounts WHERE user_id = ?
		 ORDER BY created_at ASC, id ASC`, userID)
}

// GetAccount loads one mailbox of userID; another user's id looks missing.
func (r *Repository) GetAccount(ctx context.Context, userID, accountID string) (*Account, error) {
	if userID == "" || accountID == "" {
		return nil, fmt.Errorf("%w: user id and account id are required", ErrInvalidArgument)
	}
	accounts, err := r.queryAccounts(ctx,
		`SELECT `+accountColumns+` FROM email_accounts WHERE user_id = ? AND id = ?`,
		userID, accountID)
	if err != nil {
		return nil, err
	}
	if len(accounts) == 0 {
		return nil, fmt.Errorf("account %s: %w", accountID, ErrNotFound)
	}
	return &accounts[0], nil
}

func (r *Repository) queryAccounts(ctx context.Context, query string, args ...any) ([]Account, error) {
	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("repository: query accounts: %w", err)
	}
	defer rows.Close()

	accounts := make([]Account, 0, 4)
	for rows.Next() {
		account, err := scanAccount(rows)
		if err != nil {
			return nil, fmt.Errorf("repository: scan account: %w", err)
		}
		accounts = append(accounts, *account)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("repository: query accounts: %w", err)
	}
	return accounts, nil
}

// UpdateAccount rewrites the editable settings of one mailbox. It never
// touches the credential columns; use UpdateAccountCredential for those.
func (r *Repository) UpdateAccount(ctx context.Context, userID string, account *Account) (*Account, error) {
	if account == nil || userID == "" || account.ID == "" {
		return nil, fmt.Errorf("%w: user id and account are required", ErrInvalidArgument)
	}
	email := strings.TrimSpace(account.EmailAddress)
	if email == "" || strings.TrimSpace(account.IMAPHost) == "" {
		return nil, fmt.Errorf("%w: email address and IMAP host are required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx, `
		UPDATE email_accounts SET email_address = ?, display_name = ?, color = ?,
			provider_code = ?, auth_type = ?, imap_host = ?, imap_port = ?,
			imap_security = ?, imap_username = ?, send_imap_id = ?,
			receive_only = ?, smtp_host = ?, smtp_port = ?, smtp_security = ?,
			smtp_username = ?, sync_days = ?, sync_enabled = ?, status = ?,
			last_error = ?, updated_at = ?
		WHERE user_id = ? AND id = ?`,
		email, account.DisplayName, defaultString(account.Color, "#3B82F6"),
		defaultString(account.ProviderCode, "custom"),
		defaultString(account.AuthType, "password"), account.IMAPHost,
		defaultInt(account.IMAPPort, 993),
		defaultString(account.IMAPSecurity, "tls"),
		defaultString(account.IMAPUsername, email),
		boolToInt(account.SendIMAPID), boolToInt(account.ReceiveOnly),
		account.SMTPHost, defaultInt(account.SMTPPort, 465),
		defaultString(account.SMTPSecurity, "tls"), account.SMTPUsername,
		account.SyncDays, boolToInt(account.SyncEnabled),
		defaultString(account.Status, "active"), account.LastError,
		nowMillis(), userID, account.ID)
	if err != nil {
		return nil, fmt.Errorf("repository: update account: %w", err)
	}
	if err := requireAffected(res, "update account"); err != nil {
		return nil, err
	}
	return r.GetAccount(ctx, userID, account.ID)
}

// UpdateAccountCredential stores a freshly sealed credential for a password
// change on an existing mailbox.
func (r *Repository) UpdateAccountCredential(ctx context.Context, userID, accountID, encryptedCredential, encryptedDEK string, keyVersion int) error {
	if userID == "" || accountID == "" || encryptedCredential == "" || encryptedDEK == "" {
		return fmt.Errorf("%w: account and sealed credential are required", ErrInvalidArgument)
	}
	if keyVersion <= 0 {
		keyVersion = crypto.DefaultKeyVersion
	}
	res, err := r.db.ExecContext(ctx, `
		UPDATE email_accounts SET encrypted_credential = ?, encrypted_dek = ?,
			key_version = ?, updated_at = ?
		WHERE user_id = ? AND id = ?`,
		encryptedCredential, encryptedDEK, keyVersion, nowMillis(), userID, accountID)
	if err != nil {
		return fmt.Errorf("repository: update account credential: %w", err)
	}
	return requireAffected(res, "update account credential")
}

// DeleteAccount removes one mailbox; child rows follow via ON DELETE CASCADE.
func (r *Repository) DeleteAccount(ctx context.Context, userID, accountID string) error {
	if userID == "" || accountID == "" {
		return fmt.Errorf("%w: user id and account id are required", ErrInvalidArgument)
	}
	res, err := r.db.ExecContext(ctx,
		`DELETE FROM email_accounts WHERE user_id = ? AND id = ?`, userID, accountID)
	if err != nil {
		return fmt.Errorf("repository: delete account: %w", err)
	}
	return requireAffected(res, "delete account")
}

// RotateAllAccountDEKs re-wraps every account DEK under newKEK inside one
// transaction (docs/BLUEPRINT.md 3.1); credentials are never decrypted. Any
// unreadable DEK or concurrent change aborts the rotation, so the database is
// never half-rotated. It is system-wide and therefore not user-scoped.
func (r *Repository) RotateAllAccountDEKs(ctx context.Context, oldKEK, newKEK []byte) (int, error) {
	if len(oldKEK) != crypto.KeySize || len(newKEK) != crypto.KeySize {
		return 0, fmt.Errorf("%w: both KEKs must be %d bytes", ErrInvalidArgument, crypto.KeySize)
	}
	if bytes.Equal(oldKEK, newKEK) {
		return 0, fmt.Errorf("%w: new master key equals the old one", ErrInvalidArgument)
	}

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("repository: begin rotation: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	type wrappedDEK struct{ id, dek string }
	rows, err := tx.QueryContext(ctx,
		`SELECT id, encrypted_dek FROM email_accounts ORDER BY id ASC`)
	if err != nil {
		return 0, fmt.Errorf("repository: list account DEKs: %w", err)
	}
	var pending []wrappedDEK
	for rows.Next() {
		var item wrappedDEK
		if err := rows.Scan(&item.id, &item.dek); err != nil {
			rows.Close()
			return 0, fmt.Errorf("repository: scan account DEK: %w", err)
		}
		pending = append(pending, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, fmt.Errorf("repository: list account DEKs: %w", err)
	}
	rows.Close()

	now := nowMillis()
	for _, item := range pending {
		rewrapped, err := crypto.RewrapDEK(oldKEK, newKEK, item.dek)
		if err != nil {
			return 0, fmt.Errorf("repository: rotate DEK of account %s: %w", item.id, err)
		}
		res, err := tx.ExecContext(ctx, `
			UPDATE email_accounts SET encrypted_dek = ?, key_version = key_version + 1,
				updated_at = ?
			WHERE id = ? AND encrypted_dek = ?`,
			rewrapped, now, item.id, item.dek)
		if err != nil {
			return 0, fmt.Errorf("repository: store rotated DEK: %w", err)
		}
		affected, err := res.RowsAffected()
		if err != nil {
			return 0, fmt.Errorf("repository: store rotated DEK: %w", err)
		}
		if affected != 1 {
			return 0, fmt.Errorf("repository: account %s changed during rotation: %w", item.id, ErrNotFound)
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("repository: commit rotation: %w", err)
	}
	return len(pending), nil
}

func scanAccount(row rowScanner) (*Account, error) {
	var account Account
	var sendIMAPID, receiveOnly, syncEnabled int
	var lastSyncedAt sql.NullInt64
	err := row.Scan(&account.ID, &account.UserID, &account.EmailAddress,
		&account.DisplayName, &account.Color, &account.ProviderCode,
		&account.AuthType, &account.IMAPHost, &account.IMAPPort,
		&account.IMAPSecurity, &account.IMAPUsername, &sendIMAPID,
		&receiveOnly, &account.SMTPHost, &account.SMTPPort,
		&account.SMTPSecurity, &account.SMTPUsername,
		&account.EncryptedCredential, &account.EncryptedDEK,
		&account.KeyVersion, &account.SyncDays, &syncEnabled,
		&account.Status, &account.LastError, &lastSyncedAt,
		&account.CreatedAt, &account.UpdatedAt)
	if err != nil {
		return nil, err
	}
	account.SendIMAPID = sendIMAPID != 0
	account.ReceiveOnly = receiveOnly != 0
	account.SyncEnabled = syncEnabled != 0
	if lastSyncedAt.Valid {
		account.LastSyncedAt = lastSyncedAt.Int64
	}
	return &account, nil
}
