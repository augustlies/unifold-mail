package repository

import (
	"context"
	"database/sql"
	"fmt"

	"github.com/unifold-project/unifold/backend/internal/crypto"
)

// rotateAccountDEKsTx re-wraps every account DEK under newKEK inside tx
// (docs/BLUEPRINT.md 3.1); credentials are never decrypted. Any unreadable
// DEK or concurrent change returns an error so the caller rolls back and the
// database is never half-rotated. Each new wrap is test-opened with newKEK
// before it is stored. It is system-wide and therefore not user-scoped.
func rotateAccountDEKsTx(ctx context.Context, tx *sql.Tx, oldKEK, newKEK []byte) (int, error) {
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
		if err := verifySealed(newKEK, rewrapped, nil); err != nil {
			return 0, fmt.Errorf("repository: verify DEK of account %s: %w", item.id, err)
		}
		res, err := tx.ExecContext(ctx, `
			UPDATE email_accounts SET encrypted_dek = ?, key_version = key_version + 1,
				updated_at = ?
			WHERE id = ? AND encrypted_dek = ?`,
			rewrapped, now, item.id, item.dek)
		if err != nil {
			return 0, fmt.Errorf("repository: store rotated DEK: %w", err)
		}
		if err := requireOneRow(res, "account", item.id); err != nil {
			return 0, err
		}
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
