package crypto

import (
	"bytes"
	"encoding/base32"
	"encoding/base64"
	"errors"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestGenerateDEK(t *testing.T) {
	a, err := GenerateDEK()
	if err != nil {
		t.Fatalf("GenerateDEK: %v", err)
	}
	b, err := GenerateDEK()
	if err != nil {
		t.Fatalf("GenerateDEK: %v", err)
	}
	if len(a) != KeySize {
		t.Fatalf("len(DEK) = %d, want %d", len(a), KeySize)
	}
	if bytes.Equal(a, b) {
		t.Fatal("two generated DEKs are identical")
	}
}

func TestSealOpenRoundTrip(t *testing.T) {
	key, _ := GenerateDEK()
	cases := map[string][]byte{
		"empty":      {},
		"ascii":      []byte("app-password-123"),
		"unicode":    []byte("授权码：中文与 emoji 🔐"),
		"binary":     {0x00, 0xff, 0x10, 0x00, 0x7f},
		"large-4kib": bytes.Repeat([]byte("A"), 4096),
	}
	for name, plaintext := range cases {
		t.Run(name, func(t *testing.T) {
			encoded, err := SealWithKey(key, plaintext)
			if err != nil {
				t.Fatalf("SealWithKey: %v", err)
			}
			got, err := OpenWithKey(key, encoded)
			if err != nil {
				t.Fatalf("OpenWithKey: %v", err)
			}
			if !bytes.Equal(got, plaintext) {
				t.Fatalf("round trip mismatch: got %q want %q", got, plaintext)
			}
		})
	}
}

func TestSealWithKeyFormat(t *testing.T) {
	key, _ := GenerateDEK()
	encoded, err := SealWithKey(key, []byte("hello"))
	if err != nil {
		t.Fatalf("SealWithKey: %v", err)
	}
	parts := strings.Split(encoded, ":")
	if len(parts) != 3 || parts[0] != "v1" {
		t.Fatalf("envelope = %q, want v1:<nonce>:<payload>", encoded)
	}
	nonce, err := base64.StdEncoding.DecodeString(parts[1])
	if err != nil || len(nonce) != NonceSize {
		t.Fatalf("nonce length = %d, err = %v, want %d", len(nonce), err, NonceSize)
	}
	payload, err := base64.StdEncoding.DecodeString(parts[2])
	if err != nil || len(payload) != len("hello")+TagSize {
		t.Fatalf("payload length = %d, err = %v, want %d", len(payload), err, len("hello")+TagSize)
	}

	other, _ := SealWithKey(key, []byte("hello"))
	if other == encoded {
		t.Fatal("two seals of the same plaintext reused the nonce")
	}
}

func TestOpenWithKeyRejectsBadInput(t *testing.T) {
	key, _ := GenerateDEK()
	wrongKey, _ := GenerateDEK()
	encoded, err := SealWithKey(key, []byte("secret"))
	if err != nil {
		t.Fatalf("SealWithKey: %v", err)
	}
	parts := strings.Split(encoded, ":")

	tampered, _ := base64.StdEncoding.DecodeString(parts[2])
	tampered[len(tampered)-1] ^= 0xff
	tamperedEnvelope := parts[0] + ":" + parts[1] + ":" + base64.StdEncoding.EncodeToString(tampered)

	cases := []struct {
		name string
		key  []byte
		enc  string
		want error
	}{
		{"wrong key", wrongKey, encoded, ErrDecrypt},
		{"tampered tag", key, tamperedEnvelope, ErrDecrypt},
		{"short key", key[:16], encoded, ErrInvalidKey},
		{"unknown version", key, "v2:" + parts[1] + ":" + parts[2], ErrUnsupportedVersion},
		{"missing field", key, "v1:" + parts[1], ErrMalformedEnvelope},
		{"bad base64", key, "v1:!!!:???", ErrMalformedEnvelope},
		{"short nonce", key, "v1:" + base64.StdEncoding.EncodeToString([]byte("short")) + ":" + parts[2], ErrMalformedEnvelope},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := OpenWithKey(tc.key, tc.enc); !errors.Is(err, tc.want) {
				t.Fatalf("err = %v, want errors.Is %v", err, tc.want)
			}
		})
	}
}

func TestSealCredentialRoundTrip(t *testing.T) {
	kek, _ := GenerateDEK()
	credential := []byte("mailbox-app-password")

	encCred, encDEK, ver, err := SealCredential(kek, 0, credential)
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	if ver != DefaultKeyVersion {
		t.Fatalf("ver = %d, want %d", ver, DefaultKeyVersion)
	}
	if encCred == string(credential) || strings.Contains(encCred, string(credential)) {
		t.Fatal("credential was not encrypted")
	}
	if !strings.HasPrefix(encDEK, "v1:") {
		t.Fatalf("encrypted DEK = %q, want v1 envelope", encDEK)
	}

	got, err := OpenCredential(kek, encCred, encDEK)
	if err != nil {
		t.Fatalf("OpenCredential: %v", err)
	}
	if !bytes.Equal(got, credential) {
		t.Fatalf("credential = %q, want %q", got, credential)
	}

	if _, _, ver7, err := SealCredential(kek, 7, credential); err != nil || ver7 != 7 {
		t.Fatalf("explicit key version = %d, err = %v, want 7", ver7, err)
	}
}

func TestOpenCredentialWrongKEK(t *testing.T) {
	kek, _ := GenerateDEK()
	wrongKEK, _ := GenerateDEK()
	encCred, encDEK, _, err := SealCredential(kek, 1, []byte("pw"))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	if _, err := OpenCredential(wrongKEK, encCred, encDEK); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("err = %v, want ErrDecrypt", err)
	}
}

func TestRewrapDEK(t *testing.T) {
	oldKEK, _ := GenerateDEK()
	newKEK, _ := GenerateDEK()
	credential := []byte("rotate-me-without-retyping")
	encCred, encDEK, _, err := SealCredential(oldKEK, 3, credential)
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}

	rewrapped, err := RewrapDEK(oldKEK, newKEK, encDEK)
	if err != nil {
		t.Fatalf("RewrapDEK: %v", err)
	}
	if rewrapped == encDEK {
		t.Fatal("RewrapDEK returned the original envelope")
	}

	got, err := OpenCredential(newKEK, encCred, rewrapped)
	if err != nil {
		t.Fatalf("OpenCredential with new KEK: %v", err)
	}
	if !bytes.Equal(got, credential) {
		t.Fatalf("credential = %q, want %q", got, credential)
	}
	if _, err := OpenCredential(oldKEK, encCred, rewrapped); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("old KEK still unwraps: err = %v, want ErrDecrypt", err)
	}
}

func TestHashPassword(t *testing.T) {
	const plain = "correct horse battery staple"
	hash, err := HashPassword(plain)
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}
	if !strings.HasPrefix(hash, "$argon2id$v=19$m=65536,t=3,p=2$") {
		t.Fatalf("hash = %q, want PHC argon2id parameters", hash)
	}
	if strings.Contains(hash, plain) {
		t.Fatal("hash contains the plaintext password")
	}

	ok, err := VerifyPassword(plain, hash)
	if err != nil || !ok {
		t.Fatalf("VerifyPassword(correct) = %v, %v; want true, nil", ok, err)
	}
	ok, err = VerifyPassword(plain+"x", hash)
	if err != nil || ok {
		t.Fatalf("VerifyPassword(wrong) = %v, %v; want false, nil", ok, err)
	}

	second, _ := HashPassword(plain)
	if second == hash {
		t.Fatal("hashes are identical, salt is not random")
	}
}

func TestVerifyPasswordRejectsMalformedHash(t *testing.T) {
	cases := map[string]string{
		"empty":        "",
		"not argon2":   "$argon2i$v=19$m=65536,t=3,p=2$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo",
		"bad version":  "$argon2id$v=16$m=65536,t=3,p=2$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo",
		"huge memory":  "$argon2id$v=19$m=999999999,t=3,p=2$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo",
		"missing part": "$argon2id$v=19$m=65536,t=3,p=2$c2FsdHNhbHQ",
		"bad base64":   "$argon2id$v=19$m=65536,t=3,p=2$!!!$!!!",
	}
	for name, hash := range cases {
		t.Run(name, func(t *testing.T) {
			ok, err := VerifyPassword("whatever", hash)
			if ok || !errors.Is(err, ErrInvalidPasswordHash) {
				t.Fatalf("VerifyPassword = %v, %v; want false, ErrInvalidPasswordHash", ok, err)
			}
		})
	}
}

func TestTOTPKnownVectors(t *testing.T) {
	secret := base32.StdEncoding.WithPadding(base32.NoPadding).
		EncodeToString([]byte("12345678901234567890"))
	cases := []struct {
		unix int64
		code string
	}{
		{59, "287082"},
		{1111111109, "081804"},
		{1111111111, "050471"},
		{1234567890, "005924"},
		{2000000000, "279037"},
		{20000000000, "353130"},
	}
	for _, tc := range cases {
		at := time.Unix(tc.unix, 0)
		got, err := GenerateTOTPCode(secret, at)
		if err != nil {
			t.Fatalf("GenerateTOTPCode(%d): %v", tc.unix, err)
		}
		if got != tc.code {
			t.Fatalf("GenerateTOTPCode(%d) = %s, want %s", tc.unix, got, tc.code)
		}
		if !ValidateTOTP(secret, tc.code, at) {
			t.Fatalf("ValidateTOTP(%d) rejected a valid code", tc.unix)
		}
	}
}

func TestValidateTOTPWindow(t *testing.T) {
	secret, err := GenerateTOTPSecret()
	if err != nil {
		t.Fatalf("GenerateTOTPSecret: %v", err)
	}
	at := time.Unix(1234567890, 0)
	code, err := GenerateTOTPCode(secret, at)
	if err != nil {
		t.Fatalf("GenerateTOTPCode: %v", err)
	}
	if !ValidateTOTP(secret, code, at.Add(30*time.Second)) {
		t.Fatal("rejected code one step in the future")
	}
	if !ValidateTOTP(secret, code, at.Add(-30*time.Second)) {
		t.Fatal("rejected code one step in the past")
	}
	if ValidateTOTP(secret, code, at.Add(90*time.Second)) {
		t.Fatal("accepted code three steps in the future")
	}
	for _, bad := range []string{"", "12345", "1234567", "abcdef", " 12 34"} {
		if ValidateTOTP(secret, bad, at) {
			t.Fatalf("accepted malformed code %q", bad)
		}
	}
	if ValidateTOTP("not base32 !!", code, at) {
		t.Fatal("accepted a code for an invalid secret")
	}
}

func TestTOTPURIAndSecret(t *testing.T) {
	secret, err := GenerateTOTPSecret()
	if err != nil {
		t.Fatalf("GenerateTOTPSecret: %v", err)
	}
	if len(secret) != 32 {
		t.Fatalf("secret length = %d, want 32 base32 chars", len(secret))
	}
	uri := TOTPURI("admin", secret)
	want := "otpauth://totp/Unifold:admin?secret=" + secret + "&issuer=Unifold"
	if uri != want {
		t.Fatalf("uri = %q, want %q", uri, want)
	}
}

func TestRecoveryCodes(t *testing.T) {
	codes, err := GenerateRecoveryCodes()
	if err != nil {
		t.Fatalf("GenerateRecoveryCodes: %v", err)
	}
	if len(codes) != RecoveryCodeCount {
		t.Fatalf("len(codes) = %d, want %d", len(codes), RecoveryCodeCount)
	}
	pattern := regexp.MustCompile(`^[A-Z2-9]{4}-[A-Z2-9]{4}$`)
	seen := map[string]bool{}
	for _, code := range codes {
		if !pattern.MatchString(code) {
			t.Fatalf("code %q does not match XXXX-XXXX", code)
		}
		if seen[code] {
			t.Fatalf("duplicate recovery code %q", code)
		}
		seen[code] = true

		hash := HashRecoveryCode(code)
		if len(hash) != 64 {
			t.Fatalf("hash length = %d, want 64 hex chars", len(hash))
		}
		if !VerifyRecoveryCode(code, hash) {
			t.Fatalf("VerifyRecoveryCode rejected %q", code)
		}
		loose := strings.ToLower(strings.ReplaceAll(code, "-", ""))
		if !VerifyRecoveryCode(loose, hash) {
			t.Fatalf("VerifyRecoveryCode rejected normalized form of %q", code)
		}
		if VerifyRecoveryCode("AAAA-AAAA", hash) {
			t.Fatal("VerifyRecoveryCode accepted a wrong code")
		}
	}
	if VerifyRecoveryCode(codes[0], "not-a-hash") {
		t.Fatal("VerifyRecoveryCode accepted a malformed hash")
	}
}
