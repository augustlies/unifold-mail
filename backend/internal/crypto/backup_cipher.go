package crypto

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"
)

const (
	// BackupFormatV1 identifies the outer backup package layout. It is also
	// bound to the ciphertext as GCM additional data.
	BackupFormatV1 = "unifold-backup-v1"
	// BackupKDFArgon2id names the key-derivation function for the backup key.
	BackupKDFArgon2id = "argon2id"
	// BackupPasswordMinLen is the minimum backup password length in runes.
	BackupPasswordMinLen = 8
)

var (
	// ErrBackupPasswordTooShort means the backup password has fewer than
	// BackupPasswordMinLen characters.
	ErrBackupPasswordTooShort = errors.New("crypto: backup password too short")
	// ErrBackupFormat means the backup file is not a recognised package.
	ErrBackupFormat = errors.New("crypto: invalid backup package format")
	// ErrBackupDecrypt means the backup password is wrong or the package was
	// tampered with.
	ErrBackupDecrypt = errors.New("crypto: backup decryption failed")
)

// BackupPackage is the JSON outer layer of an exported configuration backup.
// Salt, Nonce and Ciphertext are standard Base64.
type BackupPackage struct {
	Format     string `json:"format"`
	KDF        string `json:"kdf"`
	Salt       string `json:"salt"`
	Nonce      string `json:"nonce"`
	Ciphertext string `json:"ciphertext"`
}

// EncryptBackupPayload derives a key from backupPassword with Argon2id and a
// fresh random salt, seals payloadJSON with AES-256-GCM and returns the
// BackupPackage as JSON.
func EncryptBackupPayload(backupPassword string, payloadJSON []byte) ([]byte, error) {
	if err := checkBackupPassword(backupPassword); err != nil {
		return nil, err
	}
	salt := make([]byte, argonSaltLen)
	if _, err := io.ReadFull(rand.Reader, salt); err != nil {
		return nil, fmt.Errorf("crypto: generate backup salt: %w", err)
	}
	nonce := make([]byte, NonceSize)
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, fmt.Errorf("crypto: generate backup nonce: %w", err)
	}

	key := deriveBackupKey(backupPassword, salt)
	defer clear(key)
	gcm, err := newGCM(key)
	if err != nil {
		return nil, err
	}
	sealed := gcm.Seal(nil, nonce, payloadJSON, []byte(BackupFormatV1))

	enc := base64.StdEncoding
	out, err := json.Marshal(BackupPackage{
		Format:     BackupFormatV1,
		KDF:        BackupKDFArgon2id,
		Salt:       enc.EncodeToString(salt),
		Nonce:      enc.EncodeToString(nonce),
		Ciphertext: enc.EncodeToString(sealed),
	})
	if err != nil {
		return nil, fmt.Errorf("crypto: encode backup package: %w", err)
	}
	return out, nil
}

// DecryptBackupPayload parses a BackupPackage JSON, re-derives the key from
// backupPassword and returns the decrypted payload JSON.
func DecryptBackupPayload(backupPassword string, fileBytes []byte) ([]byte, error) {
	if err := checkBackupPassword(backupPassword); err != nil {
		return nil, err
	}
	var pkg BackupPackage
	if err := json.Unmarshal(fileBytes, &pkg); err != nil {
		return nil, ErrBackupFormat
	}
	if pkg.Format != BackupFormatV1 || pkg.KDF != BackupKDFArgon2id {
		return nil, ErrBackupFormat
	}
	enc := base64.StdEncoding
	salt, err := enc.DecodeString(pkg.Salt)
	if err != nil || len(salt) != argonSaltLen {
		return nil, ErrBackupFormat
	}
	nonce, err := enc.DecodeString(pkg.Nonce)
	if err != nil || len(nonce) != NonceSize {
		return nil, ErrBackupFormat
	}
	sealed, err := enc.DecodeString(pkg.Ciphertext)
	if err != nil {
		return nil, ErrBackupFormat
	}
	if len(sealed) < TagSize {
		return nil, ErrBackupDecrypt
	}

	key := deriveBackupKey(backupPassword, salt)
	defer clear(key)
	gcm, err := newGCM(key)
	if err != nil {
		return nil, err
	}
	plaintext, err := gcm.Open(nil, nonce, sealed, []byte(pkg.Format))
	if err != nil {
		return nil, ErrBackupDecrypt
	}
	return plaintext, nil
}

func checkBackupPassword(backupPassword string) error {
	if utf8.RuneCountInString(backupPassword) < BackupPasswordMinLen {
		return ErrBackupPasswordTooShort
	}
	return nil
}

// deriveBackupKey uses the same Argon2id parameters as HashPassword. The
// caller must clear the returned key.
func deriveBackupKey(backupPassword string, salt []byte) []byte {
	pw := []byte(backupPassword)
	defer clear(pw)
	return argon2.IDKey(pw, salt, argonTime, argonMemory, argonThreads, argonKeyLen)
}
