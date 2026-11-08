// Package crypto implements Unifold's credential vault primitives:
// AES-256-GCM envelope encryption (DEK + KEK), Argon2id password hashing and
// RFC 6238 TOTP with one-time recovery codes.
//
// Secrets handled here are never logged or embedded in error messages
// (AGENTS.md 铁律 6).
package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"strings"
)

const (
	// KeySize is the AES-256 key length in bytes.
	KeySize = 32
	// NonceSize is the GCM nonce length mandated by the blueprint.
	NonceSize = 12
	// TagSize is the GCM authentication tag length.
	TagSize = 16
	// DefaultKeyVersion is stored for a freshly wrapped DEK.
	DefaultKeyVersion = 1

	envelopeVersion   = "v1"
	envelopeSeparator = ":"
)

var (
	// ErrInvalidKey means the supplied KEK/DEK is not 32 bytes.
	ErrInvalidKey = errors.New("crypto: key must be 32 bytes")
	// ErrMalformedEnvelope means the encoded value is not v1:nonce:payload.
	ErrMalformedEnvelope = errors.New("crypto: malformed envelope")
	// ErrUnsupportedVersion means the envelope prefix is unknown.
	ErrUnsupportedVersion = errors.New("crypto: unsupported envelope version")
	// ErrDecrypt means authentication failed: wrong key or tampered data.
	ErrDecrypt = errors.New("crypto: decryption failed")
)

// GenerateDEK returns a fresh 32-byte data encryption key from crypto/rand.
func GenerateDEK() ([]byte, error) {
	dek := make([]byte, KeySize)
	if _, err := io.ReadFull(rand.Reader, dek); err != nil {
		return nil, fmt.Errorf("crypto: generate DEK: %w", err)
	}
	return dek, nil
}

// SealWithKey encrypts plaintext with AES-256-GCM and a random 12-byte nonce.
// The returned string is "v1:<base64(nonce)>:<base64(ciphertext+tag)>".
func SealWithKey(key, plaintext []byte) (string, error) {
	gcm, err := newGCM(key)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, NonceSize)
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", fmt.Errorf("crypto: generate nonce: %w", err)
	}
	sealed := gcm.Seal(nil, nonce, plaintext, nil)
	return envelopeVersion + envelopeSeparator +
		base64.StdEncoding.EncodeToString(nonce) + envelopeSeparator +
		base64.StdEncoding.EncodeToString(sealed), nil
}

// OpenWithKey decrypts a value produced by SealWithKey.
func OpenWithKey(key []byte, encoded string) ([]byte, error) {
	gcm, err := newGCM(key)
	if err != nil {
		return nil, err
	}
	nonce, payload, err := splitEnvelope(encoded)
	if err != nil {
		return nil, err
	}
	plaintext, err := gcm.Open(nil, nonce, payload, nil)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrDecrypt, err)
	}
	return plaintext, nil
}

// SealCredential performs envelope encryption: a random DEK encrypts the
// mailbox credential and the KEK wraps that DEK. keyVersion <= 0 is stored as
// DefaultKeyVersion.
func SealCredential(kek []byte, keyVersion int, plainCredential []byte) (encryptedCred string, encryptedDEK string, ver int, err error) {
	if _, err := newGCM(kek); err != nil {
		return "", "", 0, err
	}
	if keyVersion <= 0 {
		keyVersion = DefaultKeyVersion
	}

	dek, err := GenerateDEK()
	if err != nil {
		return "", "", 0, err
	}
	defer clear(dek)

	encryptedCred, err = SealWithKey(dek, plainCredential)
	if err != nil {
		return "", "", 0, fmt.Errorf("crypto: encrypt credential: %w", err)
	}
	encryptedDEK, err = SealWithKey(kek, dek)
	if err != nil {
		return "", "", 0, fmt.Errorf("crypto: wrap DEK: %w", err)
	}
	return encryptedCred, encryptedDEK, keyVersion, nil
}

// OpenCredential unwraps the DEK with the KEK and then decrypts the
// credential. The plaintext DEK is wiped before returning.
func OpenCredential(kek []byte, encryptedCred, encryptedDEK string) ([]byte, error) {
	if _, err := newGCM(kek); err != nil {
		return nil, err
	}
	dek, err := OpenWithKey(kek, encryptedDEK)
	if err != nil {
		return nil, fmt.Errorf("crypto: unwrap DEK: %w", err)
	}
	defer clear(dek)

	plaintext, err := OpenWithKey(dek, encryptedCred)
	if err != nil {
		return nil, fmt.Errorf("crypto: decrypt credential: %w", err)
	}
	return plaintext, nil
}

// RewrapDEK re-encrypts an existing wrapped DEK under a new KEK. It never
// touches the encrypted credential, which is what makes master-key rotation
// lossless (docs/BLUEPRINT.md 3.1).
func RewrapDEK(oldKEK, newKEK []byte, encryptedDEK string) (string, error) {
	if _, err := newGCM(newKEK); err != nil {
		return "", err
	}
	dek, err := OpenWithKey(oldKEK, encryptedDEK)
	if err != nil {
		return "", fmt.Errorf("crypto: unwrap DEK with old KEK: %w", err)
	}
	defer clear(dek)

	rewrapped, err := SealWithKey(newKEK, dek)
	if err != nil {
		return "", fmt.Errorf("crypto: rewrap DEK: %w", err)
	}
	return rewrapped, nil
}

func newGCM(key []byte) (cipher.AEAD, error) {
	if len(key) != KeySize {
		return nil, ErrInvalidKey
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("crypto: init AES: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("crypto: init GCM: %w", err)
	}
	return gcm, nil
}

func splitEnvelope(encoded string) (nonce, payload []byte, err error) {
	parts := strings.Split(strings.TrimSpace(encoded), envelopeSeparator)
	if len(parts) != 3 {
		return nil, nil, ErrMalformedEnvelope
	}
	if parts[0] != envelopeVersion {
		return nil, nil, fmt.Errorf("%w: %q", ErrUnsupportedVersion, parts[0])
	}
	nonce, err = base64.StdEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, nil, fmt.Errorf("%w: nonce is not base64", ErrMalformedEnvelope)
	}
	payload, err = base64.StdEncoding.DecodeString(parts[2])
	if err != nil {
		return nil, nil, fmt.Errorf("%w: payload is not base64", ErrMalformedEnvelope)
	}
	if len(nonce) != NonceSize || len(payload) < TagSize {
		return nil, nil, ErrMalformedEnvelope
	}
	return nonce, payload, nil
}
