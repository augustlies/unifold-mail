package crypto

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

const backupTestPassword = "MySecretBackup#2026"

var backupTestPayload = []byte(`{"accounts":[{"email":"alice@example.com","credential":"imap-auth-code-XYZ"}]}`)

func mustEncryptBackup(t *testing.T, password string, payload []byte) []byte {
	t.Helper()
	out, err := EncryptBackupPayload(password, payload)
	if err != nil {
		t.Fatalf("EncryptBackupPayload: %v", err)
	}
	return out
}

func decodeBackupPackage(t *testing.T, raw []byte) BackupPackage {
	t.Helper()
	var pkg BackupPackage
	if err := json.Unmarshal(raw, &pkg); err != nil {
		t.Fatalf("unmarshal package: %v", err)
	}
	return pkg
}

func encodeBackupPackage(t *testing.T, pkg BackupPackage) []byte {
	t.Helper()
	raw, err := json.Marshal(pkg)
	if err != nil {
		t.Fatalf("marshal package: %v", err)
	}
	return raw
}

func TestBackupCipherRoundTrip(t *testing.T) {
	raw := mustEncryptBackup(t, backupTestPassword, backupTestPayload)
	got, err := DecryptBackupPayload(backupTestPassword, raw)
	if err != nil {
		t.Fatalf("DecryptBackupPayload: %v", err)
	}
	if !bytes.Equal(got, backupTestPayload) {
		t.Fatalf("payload mismatch: %q", got)
	}
}

func TestBackupCipherPackageShape(t *testing.T) {
	raw := mustEncryptBackup(t, backupTestPassword, backupTestPayload)
	var fields map[string]any
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	want := []string{"format", "kdf", "salt", "nonce", "ciphertext"}
	if len(fields) != len(want) {
		t.Fatalf("unexpected fields: %v", fields)
	}
	for _, k := range want {
		if _, ok := fields[k]; !ok {
			t.Fatalf("missing field %q", k)
		}
	}
	pkg := decodeBackupPackage(t, raw)
	if pkg.Format != BackupFormatV1 || pkg.KDF != BackupKDFArgon2id {
		t.Fatalf("format/kdf = %q/%q", pkg.Format, pkg.KDF)
	}
	salt, err := base64.StdEncoding.DecodeString(pkg.Salt)
	if err != nil || len(salt) != 16 {
		t.Fatalf("salt invalid: len=%d err=%v", len(salt), err)
	}
	nonce, err := base64.StdEncoding.DecodeString(pkg.Nonce)
	if err != nil || len(nonce) != NonceSize {
		t.Fatalf("nonce invalid: len=%d err=%v", len(nonce), err)
	}
	if _, err := base64.StdEncoding.DecodeString(pkg.Ciphertext); err != nil {
		t.Fatalf("ciphertext not base64: %v", err)
	}
}

func TestBackupCipherNoPlaintextInOutput(t *testing.T) {
	raw := mustEncryptBackup(t, backupTestPassword, backupTestPayload)
	for _, frag := range []string{"alice@example.com", "imap-auth-code-XYZ", "accounts", "credential", backupTestPassword} {
		if strings.Contains(string(raw), frag) {
			t.Fatalf("output leaks %q", frag)
		}
	}
}

func TestBackupCipherRandomizedEachTime(t *testing.T) {
	a := decodeBackupPackage(t, mustEncryptBackup(t, backupTestPassword, backupTestPayload))
	b := decodeBackupPackage(t, mustEncryptBackup(t, backupTestPassword, backupTestPayload))
	if a.Salt == b.Salt {
		t.Fatal("salt reused")
	}
	if a.Nonce == b.Nonce {
		t.Fatal("nonce reused")
	}
	if a.Ciphertext == b.Ciphertext {
		t.Fatal("ciphertext identical")
	}
}

func TestBackupCipherWrongPassword(t *testing.T) {
	raw := mustEncryptBackup(t, backupTestPassword, backupTestPayload)
	_, err := DecryptBackupPayload("WrongBackup#2026", raw)
	if !errors.Is(err, ErrBackupDecrypt) {
		t.Fatalf("err = %v, want ErrBackupDecrypt", err)
	}
	if strings.Contains(err.Error(), "WrongBackup") || strings.Contains(err.Error(), backupTestPassword) {
		t.Fatalf("error leaks password: %v", err)
	}
}

func TestBackupCipherTamperedCiphertext(t *testing.T) {
	pkg := decodeBackupPackage(t, mustEncryptBackup(t, backupTestPassword, backupTestPayload))
	sealed, _ := base64.StdEncoding.DecodeString(pkg.Ciphertext)
	sealed[0] ^= 0x01
	pkg.Ciphertext = base64.StdEncoding.EncodeToString(sealed)
	_, err := DecryptBackupPayload(backupTestPassword, encodeBackupPackage(t, pkg))
	if !errors.Is(err, ErrBackupDecrypt) {
		t.Fatalf("err = %v, want ErrBackupDecrypt", err)
	}
}

func TestBackupCipherTruncatedCiphertext(t *testing.T) {
	pkg := decodeBackupPackage(t, mustEncryptBackup(t, backupTestPassword, backupTestPayload))
	pkg.Ciphertext = base64.StdEncoding.EncodeToString([]byte("short"))
	_, err := DecryptBackupPayload(backupTestPassword, encodeBackupPackage(t, pkg))
	if !errors.Is(err, ErrBackupDecrypt) {
		t.Fatalf("err = %v, want ErrBackupDecrypt", err)
	}
}

func TestBackupCipherPasswordLength(t *testing.T) {
	cases := []struct {
		name     string
		password string
		short    bool
	}{
		{"empty", "", true},
		{"seven ascii", "abcdefg", true},
		{"seven han", "一二三四五六七", true},
		{"eight ascii", "abcdefgh", false},
		{"eight han", "一二三四五六七八", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			raw, err := EncryptBackupPayload(tc.password, backupTestPayload)
			if tc.short {
				if !errors.Is(err, ErrBackupPasswordTooShort) {
					t.Fatalf("encrypt err = %v, want ErrBackupPasswordTooShort", err)
				}
				_, derr := DecryptBackupPayload(tc.password, []byte(`{}`))
				if !errors.Is(derr, ErrBackupPasswordTooShort) {
					t.Fatalf("decrypt err = %v, want ErrBackupPasswordTooShort", derr)
				}
				return
			}
			if err != nil {
				t.Fatalf("encrypt: %v", err)
			}
			got, err := DecryptBackupPayload(tc.password, raw)
			if err != nil || !bytes.Equal(got, backupTestPayload) {
				t.Fatalf("decrypt: %v", err)
			}
		})
	}
}

func TestBackupCipherFormatErrors(t *testing.T) {
	good := decodeBackupPackage(t, mustEncryptBackup(t, backupTestPassword, backupTestPayload))
	mutate := func(f func(p *BackupPackage)) []byte {
		p := good
		f(&p)
		return encodeBackupPackage(t, p)
	}
	cases := map[string][]byte{
		"not json":          []byte("this is not json"),
		"json array":        []byte(`[1,2,3]`),
		"format changed":    mutate(func(p *BackupPackage) { p.Format = "unifold-backup-v2" }),
		"format empty":      mutate(func(p *BackupPackage) { p.Format = "" }),
		"kdf changed":       mutate(func(p *BackupPackage) { p.KDF = "scrypt" }),
		"salt bad base64":   mutate(func(p *BackupPackage) { p.Salt = "!!!not-base64!!!" }),
		"salt wrong length": mutate(func(p *BackupPackage) { p.Salt = base64.StdEncoding.EncodeToString(make([]byte, 8)) }),
		"nonce bad base64":  mutate(func(p *BackupPackage) { p.Nonce = "%%%" }),
		"nonce wrong len":   mutate(func(p *BackupPackage) { p.Nonce = base64.StdEncoding.EncodeToString(make([]byte, 16)) }),
		"ciphertext bad":    mutate(func(p *BackupPackage) { p.Ciphertext = "@@@@" }),
	}
	for name, raw := range cases {
		t.Run(name, func(t *testing.T) {
			_, err := DecryptBackupPayload(backupTestPassword, raw)
			if !errors.Is(err, ErrBackupFormat) {
				t.Fatalf("err = %v, want ErrBackupFormat", err)
			}
		})
	}
}

func TestBackupCipherFormatBoundAsAAD(t *testing.T) {
	// The format string is GCM additional data: sealing under a different
	// AAD must not open as a v1 package even with the right password.
	pkg := decodeBackupPackage(t, mustEncryptBackup(t, backupTestPassword, backupTestPayload))
	salt, _ := base64.StdEncoding.DecodeString(pkg.Salt)
	nonce, _ := base64.StdEncoding.DecodeString(pkg.Nonce)
	key := deriveBackupKey(backupTestPassword, salt)
	defer clear(key)
	gcm, err := newGCM(key)
	if err != nil {
		t.Fatalf("newGCM: %v", err)
	}
	pkg.Ciphertext = base64.StdEncoding.EncodeToString(gcm.Seal(nil, nonce, backupTestPayload, nil))
	_, err = DecryptBackupPayload(backupTestPassword, encodeBackupPackage(t, pkg))
	if !errors.Is(err, ErrBackupDecrypt) {
		t.Fatalf("err = %v, want ErrBackupDecrypt", err)
	}
}
