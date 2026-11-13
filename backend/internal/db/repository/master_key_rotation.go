package repository

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/unifold-project/unifold/backend/internal/crypto"
)

// MasterKeyRotation reports how many KEK-sealed values were re-encrypted.
type MasterKeyRotation struct {
	Accounts      int
	TOTPSecrets   int
	AIKeys        int
	AIProfileKeys int
}

// RotateMasterKey re-encrypts every value sealed directly with the master key
// (KEK) inside one transaction: all email_accounts.encrypted_dek wraps and
// every non-empty users.totp_secret_enc. Any unreadable value or concurrent
// change rolls the whole rotation back, so the database is never left with a
// mix of old and new keys. It is a system-wide maintenance operation and
// therefore not user-scoped.
func (r *Repository) RotateMasterKey(ctx context.Context, oldKEK, newKEK []byte) (MasterKeyRotation, error) {
	var result MasterKeyRotation
	if len(oldKEK) != crypto.KeySize || len(newKEK) != crypto.KeySize {
		return result, fmt.Errorf("%w: both KEKs must be %d bytes", ErrInvalidArgument, crypto.KeySize)
	}
	if bytes.Equal(oldKEK, newKEK) {
		return result, fmt.Errorf("%w: new master key equals the old one", ErrInvalidArgument)
	}

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return result, fmt.Errorf("repository: begin rotation: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	accounts, err := rotateAccountDEKsTx(ctx, tx, oldKEK, newKEK)
	if err != nil {
		return result, err
	}
	secrets, err := rotateTOTPSecretsTx(ctx, tx, oldKEK, newKEK)
	if err != nil {
		return result, err
	}
	aiKeys, err := rotateAIKeysTx(ctx, tx, oldKEK, newKEK)
	if err != nil {
		return result, err
	}
	profileKeys, err := rotateAIProfileKeysTx(ctx, tx, oldKEK, newKEK)
	if err != nil {
		return result, err
	}
	if err := tx.Commit(); err != nil {
		return result, fmt.Errorf("repository: commit rotation: %w", err)
	}
	return MasterKeyRotation{Accounts: accounts, TOTPSecrets: secrets, AIKeys: aiKeys, AIProfileKeys: profileKeys}, nil
}

// rotateTOTPSecretsTx opens each stored TOTP secret with oldKEK, seals it
// again with newKEK and stores it with an optimistic lock on the old
// ciphertext. Plaintext buffers are zeroed as soon as they are no longer used.
func rotateTOTPSecretsTx(ctx context.Context, tx *sql.Tx, oldKEK, newKEK []byte) (int, error) {
	type sealedSecret struct{ id, enc string }
	rows, err := tx.QueryContext(ctx,
		`SELECT id, totp_secret_enc FROM users WHERE totp_secret_enc <> '' ORDER BY id ASC`)
	if err != nil {
		return 0, fmt.Errorf("repository: list TOTP secrets: %w", err)
	}
	var pending []sealedSecret
	for err == nil && rows.Next() {
		var item sealedSecret
		if err = rows.Scan(&item.id, &item.enc); err == nil {
			pending = append(pending, item)
		}
	}
	if err = errors.Join(err, rows.Err(), rows.Close()); err != nil {
		return 0, fmt.Errorf("repository: list TOTP secrets: %w", err)
	}

	now := nowMillis()
	for _, item := range pending {
		resealed, err := resealWithNewKEK(oldKEK, newKEK, item.enc)
		if err != nil {
			return 0, fmt.Errorf("repository: rotate TOTP secret of user %s: %w", item.id, err)
		}
		res, err := tx.ExecContext(ctx, `
			UPDATE users SET totp_secret_enc = ?, updated_at = ?
			WHERE id = ? AND totp_secret_enc = ?`,
			resealed, now, item.id, item.enc)
		if err != nil {
			return 0, fmt.Errorf("repository: store rotated TOTP secret: %w", err)
		}
		if err := requireOneRow(res, "user", item.id); err != nil {
			return 0, err
		}
	}
	return len(pending), nil
}

func rotateAIKeysTx(ctx context.Context, tx *sql.Tx, oldKEK, newKEK []byte) (int, error) {
	type aiDEKRow struct{ userID, classifyDEK, translateDEK string }
	rows, err := tx.QueryContext(ctx, `
		SELECT user_id, classify_encrypted_dek, translate_encrypted_dek
		FROM ai_settings WHERE classify_encrypted_dek <> '' OR translate_encrypted_dek <> ''
		ORDER BY user_id ASC`)
	if err != nil {
		return 0, fmt.Errorf("repository: list ai DEKs: %w", err)
	}
	var pending []aiDEKRow
	for err == nil && rows.Next() {
		var item aiDEKRow
		if err = rows.Scan(&item.userID, &item.classifyDEK, &item.translateDEK); err == nil {
			pending = append(pending, item)
		}
	}
	if err = errors.Join(err, rows.Err(), rows.Close()); err != nil {
		return 0, fmt.Errorf("repository: list ai DEKs: %w", err)
	}
	now, count := nowMillis(), 0
	for _, item := range pending {
		newClassify, newTranslate := item.classifyDEK, item.translateDEK
		if item.classifyDEK != "" {
			if newClassify, err = crypto.RewrapDEK(oldKEK, newKEK, item.classifyDEK); err != nil {
				return 0, fmt.Errorf("repository: rotate classify DEK of %s: %w", item.userID, err)
			}
			if err = verifySealed(newKEK, newClassify, nil); err != nil {
				return 0, fmt.Errorf("repository: verify classify DEK of %s: %w", item.userID, err)
			}
			count++
		}
		if item.translateDEK != "" {
			if newTranslate, err = crypto.RewrapDEK(oldKEK, newKEK, item.translateDEK); err != nil {
				return 0, fmt.Errorf("repository: rotate translate DEK of %s: %w", item.userID, err)
			}
			if err = verifySealed(newKEK, newTranslate, nil); err != nil {
				return 0, fmt.Errorf("repository: verify translate DEK of %s: %w", item.userID, err)
			}
			count++
		}
		res, err := tx.ExecContext(ctx, `
			UPDATE ai_settings SET classify_encrypted_dek = ?, translate_encrypted_dek = ?,
				key_version = key_version + 1, updated_at = ?
			WHERE user_id = ? AND classify_encrypted_dek = ? AND translate_encrypted_dek = ?`,
			newClassify, newTranslate, now, item.userID, item.classifyDEK, item.translateDEK)
		if err != nil {
			return 0, fmt.Errorf("repository: store rotated ai DEKs: %w", err)
		}
		if err := requireOneRow(res, "ai_settings", item.userID); err != nil {
			return 0, err
		}
	}
	return count, nil
}

// rotateAIProfileKeysTx re-wraps every ai_profiles DEK (system-wide, optimistic lock).
func rotateAIProfileKeysTx(ctx context.Context, tx *sql.Tx, oldKEK, newKEK []byte) (int, error) {
	rows, err := tx.QueryContext(ctx, `SELECT user_id, id, encrypted_dek FROM ai_profiles WHERE encrypted_dek <> ''`)
	if err != nil {
		return 0, fmt.Errorf("repository: list ai profile DEKs: %w", err)
	}
	var pending [][3]string // user_id, id, encrypted_dek
	for err == nil && rows.Next() {
		var w [3]string
		if err = rows.Scan(&w[0], &w[1], &w[2]); err == nil {
			pending = append(pending, w)
		}
	}
	if err = errors.Join(err, rows.Err(), rows.Close()); err != nil {
		return 0, fmt.Errorf("repository: list ai profile DEKs: %w", err)
	}
	for _, w := range pending {
		dek, err := crypto.RewrapDEK(oldKEK, newKEK, w[2])
		if err == nil {
			err = verifySealed(newKEK, dek, nil)
		}
		if err == nil { // RETURNING: a row changed since the read yields sql.ErrNoRows
			err = tx.QueryRowContext(ctx, `UPDATE ai_profiles SET encrypted_dek = ?, key_version = key_version + 1,
				updated_at = ? WHERE user_id = ? AND id = ? AND encrypted_dek = ? RETURNING id`,
				dek, nowMillis(), w[0], w[1], w[2]).Scan(new(string))
		}
		if err != nil {
			return 0, fmt.Errorf("repository: rotate DEK of ai profile %s: %w", w[1], err)
		}
	}
	return len(pending), nil
}

// resealWithNewKEK decrypts encoded with oldKEK, encrypts it with newKEK and
// verifies the new ciphertext opens back to the same plaintext.
func resealWithNewKEK(oldKEK, newKEK []byte, encoded string) (string, error) {
	plain, err := crypto.OpenWithKey(oldKEK, encoded)
	if err != nil {
		return "", err
	}
	defer zero(plain)
	resealed, err := crypto.SealWithKey(newKEK, plain)
	if err != nil {
		return "", err
	}
	if err := verifySealed(newKEK, resealed, plain); err != nil {
		return "", err
	}
	return resealed, nil
}

// verifySealed test-opens encoded with key; when want is non-nil the
// plaintext must also match it. The recovered plaintext is zeroed.
func verifySealed(key []byte, encoded string, want []byte) error {
	got, err := crypto.OpenWithKey(key, encoded)
	if err != nil {
		return fmt.Errorf("new ciphertext does not open with the new key: %w", err)
	}
	defer zero(got)
	if want != nil && !bytes.Equal(got, want) {
		return fmt.Errorf("new ciphertext does not round-trip")
	}
	return nil
}

// requireOneRow fails unless exactly one row changed, which detects a row
// that was modified or deleted between the read and the optimistic update.
func requireOneRow(res sql.Result, what, id string) error {
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("repository: rotate %s %s: %w", what, id, err)
	}
	if affected != 1 {
		return fmt.Errorf("repository: %s %s changed during rotation: %w", what, id, ErrNotFound)
	}
	return nil
}

func zero(buf []byte) {
	for i := range buf {
		buf[i] = 0
	}
}
