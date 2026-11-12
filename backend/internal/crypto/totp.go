package crypto

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/url"
	"strings"
	"time"
)

const (
	// TOTPSecretSize is the RFC 4226 recommended shared-secret length.
	TOTPSecretSize = 20
	// TOTPPeriod is the time step in seconds.
	TOTPPeriod = 30
	// TOTPDigits is the number of decimal digits in a code.
	TOTPDigits = 6
	// TOTPSkew is the accepted +/- time-step tolerance.
	TOTPSkew = 1
	// RecoveryCodeCount is how many one-time codes are issued at enrolment.
	RecoveryCodeCount = 8
	// RecoveryCodeLength is the number of symbols per code (XXXX-XXXX).
	RecoveryCodeLength = 8

	recoveryAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	totpIssuer       = "Unifold"
)

// ErrInvalidTOTPSecret means the Base32 secret cannot be decoded.
var ErrInvalidTOTPSecret = errors.New("crypto: invalid TOTP secret")

var totpBase32 = base32.StdEncoding.WithPadding(base32.NoPadding)

// GenerateTOTPSecret returns a new 20-byte secret encoded as Base32 without
// padding, the form expected by authenticator apps.
func GenerateTOTPSecret() (string, error) {
	raw := make([]byte, TOTPSecretSize)
	if _, err := io.ReadFull(rand.Reader, raw); err != nil {
		return "", fmt.Errorf("crypto: generate TOTP secret: %w", err)
	}
	return totpBase32.EncodeToString(raw), nil
}

// TOTPURI builds the otpauth:// URI used to render the enrolment QR code:
// otpauth://totp/Unifold:<username>?secret=<base32>&issuer=Unifold.
func TOTPURI(username, secret string) string {
	label := url.PathEscape(totpIssuer + ":" + username)
	return "otpauth://totp/" + label +
		"?secret=" + url.QueryEscape(normalizeSecret(secret)) +
		"&issuer=" + totpIssuer
}

// GenerateTOTPCode returns the 6-digit code for the step containing at.
func GenerateTOTPCode(secret string, at time.Time) (string, error) {
	key, err := decodeTOTPSecret(secret)
	if err != nil {
		return "", err
	}
	return hotp(key, uint64(at.Unix()/TOTPPeriod)), nil
}

// ValidateTOTP checks code against the current step and its immediate
// neighbours, allowing for clock drift of one step in either direction.
func ValidateTOTP(secret, code string, at time.Time) bool {
	_, ok := MatchTOTPStep(secret, code, at)
	return ok
}

// MatchTOTPStep is ValidateTOTP that also returns the matched time step, so
// callers can refuse a step that was already used (replay within the window).
func MatchTOTPStep(secret, code string, at time.Time) (int64, bool) {
	code = strings.TrimSpace(code)
	if len(code) != TOTPDigits || !isDigits(code) {
		return 0, false
	}
	key, err := decodeTOTPSecret(secret)
	if err != nil {
		return 0, false
	}
	counter := at.Unix() / TOTPPeriod
	ok := 0
	var matched int64
	for delta := -TOTPSkew; delta <= TOTPSkew; delta++ {
		step := counter + int64(delta)
		if step < 0 {
			continue
		}
		candidate := hotp(key, uint64(step))
		hit := subtle.ConstantTimeCompare([]byte(candidate), []byte(code))
		matched = int64(subtle.ConstantTimeSelect(hit, int(step), int(matched)))
		ok |= hit
	}
	return matched, ok == 1
}

// GenerateRecoveryCodes returns RecoveryCodeCount one-time codes in
// XXXX-XXXX form. They are shown once and stored only as SHA-256 hashes.
func GenerateRecoveryCodes() ([]string, error) {
	codes := make([]string, 0, RecoveryCodeCount)
	buf := make([]byte, RecoveryCodeLength)
	for len(codes) < RecoveryCodeCount {
		if _, err := io.ReadFull(rand.Reader, buf); err != nil {
			return nil, fmt.Errorf("crypto: generate recovery code: %w", err)
		}
		var b strings.Builder
		for i, v := range buf {
			if i == RecoveryCodeLength/2 {
				b.WriteByte('-')
			}
			// len(recoveryAlphabet) == 32, so the modulo is unbiased.
			b.WriteByte(recoveryAlphabet[int(v)%len(recoveryAlphabet)])
		}
		codes = append(codes, b.String())
	}
	return codes, nil
}

// HashRecoveryCode returns the lowercase hex SHA-256 of a normalized code.
func HashRecoveryCode(code string) string {
	sum := sha256.Sum256([]byte(normalizeRecoveryCode(code)))
	return hex.EncodeToString(sum[:])
}

// VerifyRecoveryCode compares a user-supplied code with a stored hash in
// constant time. Dashes, spaces and letter case are ignored.
func VerifyRecoveryCode(code, encodedHash string) bool {
	expected := strings.ToLower(strings.TrimSpace(encodedHash))
	if len(expected) != sha256.Size*2 {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(HashRecoveryCode(code)), []byte(expected)) == 1
}

func hotp(key []byte, counter uint64) string {
	var buf [8]byte
	binary.BigEndian.PutUint64(buf[:], counter)

	mac := hmac.New(sha1.New, key)
	mac.Write(buf[:])
	sum := mac.Sum(nil)

	offset := sum[len(sum)-1] & 0x0f
	value := binary.BigEndian.Uint32(sum[offset:offset+4]) & 0x7fffffff
	mod := uint32(1)
	for i := 0; i < TOTPDigits; i++ {
		mod *= 10
	}
	return fmt.Sprintf("%0*d", TOTPDigits, value%mod)
}

func decodeTOTPSecret(secret string) ([]byte, error) {
	s := normalizeSecret(secret)
	if s == "" {
		return nil, ErrInvalidTOTPSecret
	}
	key, err := totpBase32.DecodeString(s)
	if err != nil {
		// Tolerate padded secrets pasted from other tools.
		key, err = base32.StdEncoding.DecodeString(s)
		if err != nil {
			return nil, ErrInvalidTOTPSecret
		}
	}
	if len(key) == 0 {
		return nil, ErrInvalidTOTPSecret
	}
	return key, nil
}

func normalizeSecret(secret string) string {
	replacer := strings.NewReplacer(" ", "", "-", "", "\t", "")
	return strings.ToUpper(replacer.Replace(strings.TrimSpace(secret)))
}

func normalizeRecoveryCode(code string) string {
	replacer := strings.NewReplacer("-", "", " ", "", "\t", "")
	return strings.ToUpper(replacer.Replace(strings.TrimSpace(code)))
}

func isDigits(s string) bool {
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}
