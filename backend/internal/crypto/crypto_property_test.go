package crypto

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand"
	"strings"
	"testing"
	"testing/quick"
	"time"
)

// Property-based tests for the credential vault. Every property takes a seed
// and derives all of its inputs from a math/rand source, so a failure prints
// the exact seed that reproduces it. testing/quick runs with a fixed Rand, so
// the whole file is deterministic.

const pbtSeed = 20260131

// pbtConfig returns a deterministic quick.Config.
func pbtConfig(maxCount int) *quick.Config {
	return &quick.Config{MaxCount: maxCount, Rand: rand.New(rand.NewSource(pbtSeed))}
}

func pbtBytes(r *rand.Rand, n int) []byte {
	b := make([]byte, n)
	r.Read(b)
	return b
}

// pbtPlaintext covers empty, tiny, medium and large (up to 128 KiB) inputs.
func pbtPlaintext(r *rand.Rand) []byte {
	switch r.Intn(5) {
	case 0:
		return []byte{}
	case 1:
		return pbtBytes(r, 1+r.Intn(16))
	case 2:
		return pbtBytes(r, r.Intn(512))
	case 3:
		return pbtBytes(r, r.Intn(8192))
	default:
		return pbtBytes(r, 65536+r.Intn(65536))
	}
}

func pbtKey(r *rand.Rand) []byte { return pbtBytes(r, KeySize) }

// pbtOtherKey returns a 32-byte key that differs from key.
func pbtOtherKey(r *rand.Rand, key []byte) []byte {
	for {
		other := pbtKey(r)
		if !bytes.Equal(other, key) {
			return other
		}
	}
}

func pbtCheck(t *testing.T, name string, maxCount int, prop any) {
	t.Helper()
	if err := quick.Check(prop, pbtConfig(maxCount)); err != nil {
		t.Errorf("%s: %v", name, err)
	}
}

func splitSealed(t *testing.T, sealed string) (nonce, payload []byte) {
	t.Helper()
	nonce, payload, err := splitEnvelope(sealed)
	if err != nil {
		t.Fatalf("splitEnvelope(%q): %v", sealed, err)
	}
	return nonce, payload
}

func joinSealed(nonce, payload []byte) string {
	return envelopeVersion + envelopeSeparator +
		base64.StdEncoding.EncodeToString(nonce) + envelopeSeparator +
		base64.StdEncoding.EncodeToString(payload)
}

func flipBit(r *rand.Rand, b []byte) []byte {
	out := append([]byte(nil), b...)
	i := r.Intn(len(out))
	out[i] ^= 1 << uint(r.Intn(8))
	return out
}

// P-CRYPTO-1: OpenWithKey(k, SealWithKey(k, p)) == p for any p.
func TestPropertySealOpenRoundTrip(t *testing.T) {
	pbtCheck(t, "roundtrip", 200, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		key, plain := pbtKey(r), pbtPlaintext(r)
		sealed, err := SealWithKey(key, plain)
		if err != nil {
			t.Logf("seal: %v", err)
			return false
		}
		got, err := OpenWithKey(key, sealed)
		return err == nil && bytes.Equal(got, plain)
	})
}

// P-CRYPTO-2: sealing the same plaintext twice never repeats nonce or
// ciphertext, and the plaintext does not appear verbatim in the output.
func TestPropertySealIsRandomized(t *testing.T) {
	pbtCheck(t, "randomized", 200, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		key := pbtKey(r)
		plain := pbtBytes(r, 16+r.Intn(256))
		a, errA := SealWithKey(key, plain)
		b, errB := SealWithKey(key, plain)
		if errA != nil || errB != nil || a == b {
			return false
		}
		nonceA, payloadA := splitSealed(t, a)
		nonceB, payloadB := splitSealed(t, b)
		return !bytes.Equal(nonceA, nonceB) && !bytes.Equal(payloadA, payloadB) &&
			!bytes.Contains(payloadA, plain)
	})
}

// P-CRYPTO-3: a wrong key never yields plaintext.
func TestPropertyOpenRejectsWrongKey(t *testing.T) {
	pbtCheck(t, "wrong key", 200, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		key, plain := pbtKey(r), pbtPlaintext(r)
		sealed, err := SealWithKey(key, plain)
		if err != nil {
			return false
		}
		got, err := OpenWithKey(pbtOtherKey(r, key), sealed)
		return errors.Is(err, ErrDecrypt) && got == nil
	})
}

// P-CRYPTO-4: flipping any single bit of the nonce or the ciphertext+tag is
// detected.
func TestPropertyOpenRejectsBitFlip(t *testing.T) {
	pbtCheck(t, "bit flip", 300, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		key := pbtKey(r)
		sealed, err := SealWithKey(key, pbtBytes(r, r.Intn(1024)))
		if err != nil {
			return false
		}
		nonce, payload := splitSealed(t, sealed)
		var tampered string
		if r.Intn(4) == 0 {
			tampered = joinSealed(flipBit(r, nonce), payload)
		} else {
			tampered = joinSealed(nonce, flipBit(r, payload))
		}
		got, err := OpenWithKey(key, tampered)
		return err != nil && got == nil
	})
}

// P-CRYPTO-5: truncating or extending the ciphertext is detected.
func TestPropertyOpenRejectsTruncationAndExtension(t *testing.T) {
	pbtCheck(t, "truncate/extend", 300, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		key := pbtKey(r)
		sealed, err := SealWithKey(key, pbtBytes(r, r.Intn(1024)))
		if err != nil {
			return false
		}
		nonce, payload := splitSealed(t, sealed)
		cut := 1 + r.Intn(len(payload)) // drop 1..len(payload) trailing bytes
		truncated := joinSealed(nonce, payload[:len(payload)-cut])
		extended := joinSealed(nonce, append(append([]byte(nil), payload...), pbtBytes(r, 1+r.Intn(32))...))
		shortNonce := joinSealed(nonce[:r.Intn(NonceSize)], payload)
		for _, in := range []string{truncated, extended, shortNonce} {
			if got, err := OpenWithKey(key, in); err == nil || got != nil {
				return false
			}
		}
		return true
	})
}

// P-CRYPTO-6: any single-character mutation of the encoded string either
// fails or decodes to the original plaintext (non-canonical Base64 padding
// bits can alias the same bytes). It never returns different plaintext.
func TestPropertyOpenNeverReturnsWrongPlaintext(t *testing.T) {
	const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=: \x00é"
	pbtCheck(t, "mutated string", 400, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		key := pbtKey(r)
		plain := pbtBytes(r, r.Intn(256))
		sealed, err := SealWithKey(key, plain)
		if err != nil {
			return false
		}
		runes := []rune(sealed)
		i := r.Intn(len(runes))
		old := runes[i]
		repl := []rune(alphabet)[r.Intn(len([]rune(alphabet)))]
		if repl == old {
			return true
		}
		runes[i] = repl
		got, err := OpenWithKey(key, string(runes))
		return err != nil || bytes.Equal(got, plain)
	})
}

// P-CRYPTO-7: arbitrary garbage never panics and is never accepted.
func TestPropertyOpenRejectsGarbage(t *testing.T) {
	pbtCheck(t, "garbage", 300, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		key := pbtKey(r)
		garbage := string(pbtBytes(r, r.Intn(200)))
		if r.Intn(2) == 0 { // plausible shape, random content
			garbage = "v1:" + base64.StdEncoding.EncodeToString(pbtBytes(r, NonceSize)) +
				":" + base64.StdEncoding.EncodeToString(pbtBytes(r, TagSize+r.Intn(64)))
		}
		got, err := OpenWithKey(key, garbage)
		return err != nil && got == nil
	})
}

// P-CRYPTO-8: every public API rejects keys that are not exactly 32 bytes.
func TestPropertyRejectsInvalidKeyLength(t *testing.T) {
	pbtCheck(t, "key length", 200, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		n := r.Intn(100)
		if n == KeySize {
			n++
		}
		bad, good := pbtBytes(r, n), pbtKey(r)
		sealed, _ := SealWithKey(good, []byte("x"))
		_, errSeal := SealWithKey(bad, []byte("x"))
		_, errOpen := OpenWithKey(bad, sealed)
		_, _, _, errCred := SealCredential(bad, 1, []byte("x"))
		_, errRewrap := RewrapDEK(good, bad, sealed)
		return errors.Is(errSeal, ErrInvalidKey) && errors.Is(errOpen, ErrInvalidKey) &&
			errors.Is(errCred, ErrInvalidKey) && errors.Is(errRewrap, ErrInvalidKey)
	})
}

// P-CRYPTO-9: envelope encryption roundtrips, key version defaults to 1, and
// two seals of one credential use distinct DEKs and ciphertexts.
func TestPropertyCredentialEnvelopeRoundTrip(t *testing.T) {
	pbtCheck(t, "credential roundtrip", 150, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		kek, plain := pbtKey(r), pbtPlaintext(r)
		version := r.Intn(5) - 1 // -1..3
		cred, wrapped, ver, err := SealCredential(kek, version, plain)
		if err != nil {
			return false
		}
		want := version
		if want <= 0 {
			want = DefaultKeyVersion
		}
		got, err := OpenCredential(kek, cred, wrapped)
		if err != nil || !bytes.Equal(got, plain) || ver != want {
			return false
		}
		cred2, wrapped2, _, err := SealCredential(kek, version, plain)
		return err == nil && cred != cred2 && wrapped != wrapped2
	})
}

// P-CRYPTO-10: OpenCredential fails for a wrong KEK, for a bit flip in either
// half of the envelope, and when halves from two credentials are mixed.
func TestPropertyCredentialEnvelopeRejectsTampering(t *testing.T) {
	pbtCheck(t, "credential tamper", 150, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		kek := pbtKey(r)
		cred, wrapped, _, err := SealCredential(kek, 1, pbtBytes(r, r.Intn(512)))
		if err != nil {
			return false
		}
		cred2, wrapped2, _, err := SealCredential(kek, 1, pbtBytes(r, r.Intn(512)))
		if err != nil {
			return false
		}
		credNonce, credPayload := splitSealed(t, cred)
		dekNonce, dekPayload := splitSealed(t, wrapped)
		bad := [][2]string{
			{cred, wrapped2},
			{cred2, wrapped},
			{joinSealed(credNonce, flipBit(r, credPayload)), wrapped},
			{cred, joinSealed(dekNonce, flipBit(r, dekPayload))},
			{cred, joinSealed(flipBit(r, dekNonce), dekPayload)},
		}
		for _, c := range bad {
			if got, err := OpenCredential(kek, c[0], c[1]); err == nil || got != nil {
				return false
			}
		}
		got, err := OpenCredential(pbtOtherKey(r, kek), cred, wrapped)
		return err != nil && got == nil
	})
}

// P-CRYPTO-11: RewrapDEK preserves the credential, leaves the encrypted
// credential untouched, and revokes the old KEK.
func TestPropertyRewrapDEKPreservesCredential(t *testing.T) {
	pbtCheck(t, "rewrap", 150, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		oldKEK := pbtKey(r)
		newKEK := pbtOtherKey(r, oldKEK)
		plain := pbtPlaintext(r)
		cred, wrapped, _, err := SealCredential(oldKEK, 1, plain)
		if err != nil {
			return false
		}
		rewrapped, err := RewrapDEK(oldKEK, newKEK, wrapped)
		if err != nil || rewrapped == wrapped {
			return false
		}
		got, err := OpenCredential(newKEK, cred, rewrapped)
		if err != nil || !bytes.Equal(got, plain) {
			return false
		}
		if _, err := OpenCredential(oldKEK, cred, rewrapped); err == nil {
			return false
		}
		_, err = RewrapDEK(newKEK, pbtKey(r), wrapped) // wrapped is still under oldKEK
		return err != nil
	})
}

// P-CRYPTO-12: HashPassword/VerifyPassword accept the right password and
// reject any other one. Argon2id costs ~64 MiB per call, so the count is low.
func TestPropertyPasswordHashVerify(t *testing.T) {
	randomPassword := func(r *rand.Rand) string {
		switch r.Intn(3) {
		case 0:
			return string(pbtBytes(r, r.Intn(64))) // arbitrary bytes, maybe invalid UTF-8
		case 1:
			runes := make([]rune, r.Intn(32))
			for i := range runes {
				runes[i] = rune(0x4e00 + r.Intn(0x500)) // CJK
			}
			return string(runes)
		default:
			return strings.Repeat("p4ss", 1+r.Intn(40)) // long
		}
	}
	pbtCheck(t, "password", 4, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		plain := randomPassword(r)
		other := randomPassword(r)
		if other == plain {
			other += "!"
		}
		hash, err := HashPassword(plain)
		if err != nil || strings.Contains(hash, plain) && plain != "" {
			return false
		}
		if _, err := parsePasswordHash(hash); err != nil {
			return false
		}
		okRight, err := VerifyPassword(plain, hash)
		if err != nil || !okRight {
			return false
		}
		okOther, err := VerifyPassword(other, hash)
		return err == nil && !okOther
	})
}

// P-CRYPTO-13: VerifyPassword never panics on arbitrary stored hashes and
// never accepts one that is not a well-formed PHC string.
func TestPropertyVerifyPasswordRejectsGarbageHash(t *testing.T) {
	pbtCheck(t, "garbage hash", 300, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		var garbage string
		switch r.Intn(3) {
		case 0:
			garbage = string(pbtBytes(r, r.Intn(120)))
		case 1: // right shape, absurd parameters
			garbage = fmt.Sprintf("$argon2id$v=19$m=%d,t=%d,p=%d$%s$%s",
				r.Uint32(), r.Uint32(), r.Intn(1000),
				base64.RawStdEncoding.EncodeToString(pbtBytes(r, 16)),
				base64.RawStdEncoding.EncodeToString(pbtBytes(r, 32)))
		default: // $-separated noise
			garbage = "$" + strings.Join([]string{"argon2id", "v=19", "m=x", "salt", "hash"}[:r.Intn(6)], "$")
		}
		ok, err := VerifyPassword("password", garbage)
		return !ok && err != nil
	})
}

// P-CRYPTO-14: backup payloads roundtrip under the same password, and the
// package never contains the payload or password in clear.
func TestPropertyBackupRoundTrip(t *testing.T) {
	pbtCheck(t, "backup roundtrip", 4, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		password := backupPassword(r)
		payload := pbtBytes(r, 16+r.Intn(4096))
		pkg, err := EncryptBackupPayload(password, payload)
		if err != nil || bytes.Contains(pkg, payload) || bytes.Contains(pkg, []byte(password)) {
			return false
		}
		got, err := DecryptBackupPayload(password, pkg)
		return err == nil && bytes.Equal(got, payload)
	})
}

func backupPassword(r *rand.Rand) string {
	runes := make([]rune, BackupPasswordMinLen+r.Intn(24))
	for i := range runes {
		runes[i] = rune(0x21 + r.Intn(0x5e0)) // printable, includes non-ASCII
		if runes[i] >= 0xd800 && runes[i] < 0xe000 {
			runes[i] = 'x'
		}
	}
	return string(runes)
}

// P-CRYPTO-15: a wrong password and a corrupted salt, nonce, ciphertext,
// truncation or extension of the backup are all rejected.
func TestPropertyBackupRejectsWrongPasswordAndTampering(t *testing.T) {
	pbtCheck(t, "backup tamper", 3, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		password := backupPassword(r)
		payload := pbtBytes(r, 1+r.Intn(1024))
		raw, err := EncryptBackupPayload(password, payload)
		if err != nil {
			return false
		}
		var pkg BackupPackage
		if err := json.Unmarshal(raw, &pkg); err != nil {
			return false
		}
		enc := base64.StdEncoding
		decode := func(s string) []byte { b, _ := enc.DecodeString(s); return b }
		salt, nonce, sealed := decode(pkg.Salt), decode(pkg.Nonce), decode(pkg.Ciphertext)
		mutate := func(f func(p *BackupPackage)) []byte {
			p := pkg
			f(&p)
			out, _ := json.Marshal(p)
			return out
		}
		cases := [][]byte{
			mutate(func(p *BackupPackage) { p.Salt = enc.EncodeToString(flipBit(r, salt)) }),
			mutate(func(p *BackupPackage) { p.Nonce = enc.EncodeToString(flipBit(r, nonce)) }),
			mutate(func(p *BackupPackage) { p.Ciphertext = enc.EncodeToString(flipBit(r, sealed)) }),
			mutate(func(p *BackupPackage) {
				p.Ciphertext = enc.EncodeToString(sealed[:len(sealed)-1-r.Intn(len(sealed)-1)])
			}),
			mutate(func(p *BackupPackage) { p.Ciphertext = enc.EncodeToString(append(append([]byte(nil), sealed...), 0)) }),
			mutate(func(p *BackupPackage) { p.Format = BackupFormatV1 + "x" }),
		}
		for _, c := range cases {
			if got, err := DecryptBackupPayload(password, c); err == nil || got != nil {
				return false
			}
		}
		got, err := DecryptBackupPayload(password+"x", raw)
		return errors.Is(err, ErrBackupDecrypt) && got == nil
	})
}

// P-CRYPTO-16: passwords shorter than BackupPasswordMinLen runes are refused
// for both encrypt and decrypt, before any key derivation. Length counts
// runes, not bytes.
func TestPropertyBackupPasswordMinimumLength(t *testing.T) {
	pbtCheck(t, "backup min length", 300, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		runes := make([]rune, r.Intn(BackupPasswordMinLen))
		for i := range runes {
			runes[i] = rune(0x4e00 + r.Intn(0x500)) // 3 bytes per rune: len(bytes) may be >= 8
		}
		short := string(runes)
		_, errEnc := EncryptBackupPayload(short, []byte("{}"))
		_, errDec := DecryptBackupPayload(short, []byte("{}"))
		return errors.Is(errEnc, ErrBackupPasswordTooShort) && errors.Is(errDec, ErrBackupPasswordTooShort)
	})
}

// P-CRYPTO-17: DecryptBackupPayload never panics on arbitrary bytes.
func TestPropertyBackupDecryptRejectsGarbage(t *testing.T) {
	pbtCheck(t, "backup garbage", 300, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		got, err := DecryptBackupPayload("a-long-enough-password", pbtBytes(r, r.Intn(300)))
		return err != nil && got == nil
	})
}

// P-CRYPTO-18: TOTP codes from GenerateTOTPCode validate within +/- TOTPSkew
// steps, a code from outside the window is rejected, and MatchTOTPStep
// reports the step that produced the code.
func TestPropertyTOTPWindow(t *testing.T) {
	pbtCheck(t, "totp", 300, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		secret := totpBase32.EncodeToString(pbtBytes(r, TOTPSecretSize))
		now := time.Unix(int64(TOTPPeriod*(10+r.Intn(1<<30))), 0)
		at := func(delta int) time.Time { return now.Add(time.Duration(delta*TOTPPeriod) * time.Second) }

		inWindow := map[string]bool{}
		for d := -TOTPSkew; d <= TOTPSkew; d++ {
			code, err := GenerateTOTPCode(secret, at(d))
			if err != nil {
				return false
			}
			inWindow[code] = true
			step, ok := MatchTOTPStep(secret, code, now)
			if !ok || step != now.Unix()/TOTPPeriod+int64(d) {
				// a collision with another in-window step may report a
				// different step, but it must still be an in-window one
				if !ok || step < now.Unix()/TOTPPeriod-TOTPSkew || step > now.Unix()/TOTPPeriod+TOTPSkew {
					return false
				}
			}
		}
		for _, d := range []int{-TOTPSkew - 1, TOTPSkew + 1} {
			far, _ := GenerateTOTPCode(secret, at(d))
			if !inWindow[far] && ValidateTOTP(secret, far, now) {
				return false
			}
		}
		random := fmt.Sprintf("%06d", r.Intn(1000000))
		return ValidateTOTP(secret, random, now) == inWindow[random]
	})
}

// P-CRYPTO-19: recovery codes verify against their own hash regardless of
// case, dashes and surrounding whitespace, and never against another code's
// hash.
func TestPropertyRecoveryCodeVerification(t *testing.T) {
	codes, err := GenerateRecoveryCodes()
	if err != nil || len(codes) != RecoveryCodeCount {
		t.Fatalf("GenerateRecoveryCodes: %v (%d codes)", err, len(codes))
	}
	pbtCheck(t, "recovery code", 300, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		i, j := r.Intn(len(codes)), r.Intn(len(codes))
		variant := strings.ToLower(codes[i])
		if r.Intn(2) == 0 {
			variant = strings.ReplaceAll(variant, "-", "")
		}
		variant = " " + variant + "\t"
		if !VerifyRecoveryCode(variant, HashRecoveryCode(codes[i])) {
			return false
		}
		return i == j || codes[i] == codes[j] || !VerifyRecoveryCode(codes[i], HashRecoveryCode(codes[j]))
	})
}
