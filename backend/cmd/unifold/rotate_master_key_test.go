package main

import (
	"bytes"
	"context"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/config"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

const testTOTPSeed = "JBSWY3DPEHPK3PXP"

type rotateFixture struct {
	dir, dbPath, keyFile string
	oldHex, newHex       string
	oldKEK, newKEK       []byte
	userID, accountID    string
}

func newRotateFixture(t *testing.T) *rotateFixture {
	t.Helper()
	ctx := context.Background()
	dir := t.TempDir()
	f := &rotateFixture{
		dir:     dir,
		dbPath:  filepath.Join(dir, "unifold.db"),
		keyFile: filepath.Join(dir, "master.key"),
		oldKEK:  bytes.Repeat([]byte{0x11}, crypto.KeySize),
		newKEK:  bytes.Repeat([]byte{0x22}, crypto.KeySize),
	}
	f.oldHex, f.newHex = hex.EncodeToString(f.oldKEK), hex.EncodeToString(f.newKEK)
	if err := os.WriteFile(f.keyFile, []byte(f.oldHex+"\n"), 0o600); err != nil {
		t.Fatalf("write key file: %v", err)
	}
	database, err := db.Open(ctx, f.dbPath)
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	defer database.Close()
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	user, err := repo.CreateUser(ctx, "alice", "hash", repository.RoleAdmin)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	f.userID = user.ID
	totpEnc, err := crypto.SealWithKey(f.oldKEK, []byte(testTOTPSeed))
	if err != nil {
		t.Fatalf("SealWithKey: %v", err)
	}
	if err := repo.EnableTOTP(ctx, user.ID, totpEnc, "[]"); err != nil {
		t.Fatalf("EnableTOTP: %v", err)
	}
	cred, dek, _, err := crypto.SealCredential(f.oldKEK, 1, []byte("app-password"))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	account, err := repo.CreateAccount(ctx, user.ID, repository.NewAccount{
		EmailAddress: "a@163.com", DisplayName: "A", ProviderCode: "netease",
		IMAPHost: "imap.163.com", IMAPUsername: "a@163.com",
		SMTPHost: "smtp.163.com", SMTPUsername: "a@163.com", SyncDays: -1,
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	f.accountID = account.ID
	return f
}

func (f *rotateFixture) run(t *testing.T, lookup map[string]string, extra ...string) (string, error) {
	t.Helper()
	args := append([]string{"--db", f.dbPath, "--old-key", f.oldHex, "--new-key", f.newHex}, extra...)
	var out bytes.Buffer
	err := rotateMasterKey(context.Background(), args, &out, rotateEnv{
		lookupEnv:      func(k string) (string, bool) { v, ok := lookup[k]; return v, ok },
		defaultKeyFile: filepath.Join(f.dir, "absent-default.key"),
	})
	text := out.String()
	if err != nil {
		text += err.Error()
	}
	for _, secret := range []string{f.oldHex, f.newHex} {
		if strings.Contains(text, secret) {
			t.Fatal("command output must never contain a key")
		}
	}
	return out.String(), err
}

// state opens the database and reports which KEK opens the DEK and TOTP.
func (f *rotateFixture) state(t *testing.T) (dekKey, totpKey string) {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, f.dbPath)
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	defer database.Close()
	repo := repository.New(database.SQLDB())
	account, err := repo.GetAccount(ctx, f.userID, f.accountID)
	if err != nil {
		t.Fatalf("GetAccount: %v", err)
	}
	user, err := repo.GetUserByID(ctx, f.userID)
	if err != nil {
		t.Fatalf("GetUserByID: %v", err)
	}
	for name, kek := range map[string][]byte{"old": f.oldKEK, "new": f.newKEK} {
		if plain, err := crypto.OpenCredential(kek, account.EncryptedCredential, account.EncryptedDEK); err == nil &&
			string(plain) == "app-password" {
			dekKey = name
		}
		if plain, err := crypto.OpenWithKey(kek, user.TOTPSecretEnc); err == nil && string(plain) == testTOTPSeed {
			totpKey = name
		}
	}
	return dekKey, totpKey
}

func (f *rotateFixture) fileKey(t *testing.T) []byte {
	t.Helper()
	key, err := config.ReadMasterKeyFile(f.keyFile)
	if err != nil {
		t.Fatalf("ReadMasterKeyFile: %v", err)
	}
	return key
}

func TestRotateMasterKeyCommandReplacesKeyFile(t *testing.T) {
	f := newRotateFixture(t)
	out, err := f.run(t, nil, "--key-file", f.keyFile)
	if err != nil {
		t.Fatalf("rotate: %v\n%s", err, out)
	}
	if dek, totp := f.state(t); dek != "new" || totp != "new" {
		t.Fatalf("after rotation DEK=%q TOTP=%q, want new/new", dek, totp)
	}
	if !bytes.Equal(f.fileKey(t), f.newKEK) {
		t.Fatal("key file must hold the new key")
	}
	if info, err := os.Stat(f.keyFile); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("key file mode: %v %v", info, err)
	}
	backups, _ := filepath.Glob(f.keyFile + ".old-*")
	if len(backups) != 1 {
		t.Fatalf("want one .old-* backup, got %v", backups)
	}
	if key, err := config.ReadMasterKeyFile(backups[0]); err != nil || !bytes.Equal(key, f.oldKEK) {
		t.Fatal("backup must hold the old key")
	}
	for _, want := range []string{"1 mailbox DEK(s) and 1 TOTP secret(s)", backups[0], "重新登录", "旧的整库快照"} {
		if !strings.Contains(out, want) {
			t.Fatalf("output missing %q:\n%s", want, out)
		}
	}
}

func TestRotateMasterKeyCommandUsesKeyFileEnv(t *testing.T) {
	f := newRotateFixture(t)
	out, err := f.run(t, map[string]string{config.EnvMasterKeyFile: f.keyFile})
	if err != nil {
		t.Fatalf("rotate: %v\n%s", err, out)
	}
	if !bytes.Equal(f.fileKey(t), f.newKEK) {
		t.Fatal("UNIFOLD_MASTER_KEY_FILE must be replaced")
	}
}

func TestRotateMasterKeyCommandRejectsMismatchedKeyFile(t *testing.T) {
	f := newRotateFixture(t)
	other := hex.EncodeToString(bytes.Repeat([]byte{0x33}, crypto.KeySize))
	if err := os.WriteFile(f.keyFile, []byte(other+"\n"), 0o600); err != nil {
		t.Fatalf("write key file: %v", err)
	}
	out, err := f.run(t, nil, "--key-file", f.keyFile)
	if err == nil || strings.Contains(out+err.Error(), other) {
		t.Fatalf("mismatched key file must be rejected without echoing it: %v", err)
	}
	if dek, totp := f.state(t); dek != "old" || totp != "old" {
		t.Fatalf("database must be unchanged, DEK=%q TOTP=%q", dek, totp)
	}
	if _, err := os.Stat(f.keyFile + ".new"); !os.IsNotExist(err) {
		t.Fatal("no staged file may be left behind")
	}
}

func TestRotateMasterKeyCommandCleansUpOnDatabaseFailure(t *testing.T) {
	f := newRotateFixture(t)
	ctx := context.Background()
	database, err := db.Open(ctx, f.dbPath)
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	if _, err := database.SQLDB().ExecContext(ctx,
		`UPDATE email_accounts SET encrypted_dek = 'v1:broken:broken' WHERE id = ?`, f.accountID); err != nil {
		t.Fatalf("corrupt DEK: %v", err)
	}
	database.Close()

	if _, err := f.run(t, nil, "--key-file", f.keyFile); err == nil {
		t.Fatal("rotation must fail on a broken DEK")
	}
	if _, err := os.Stat(f.keyFile + ".new"); !os.IsNotExist(err) {
		t.Fatal("staged key must be removed after a database failure")
	}
	if !bytes.Equal(f.fileKey(t), f.oldKEK) {
		t.Fatal("original key file must be untouched")
	}
	if _, totp := f.state(t); totp != "old" {
		t.Fatalf("TOTP must stay on the old key, got %q", totp)
	}
	if backups, _ := filepath.Glob(f.keyFile + ".old-*"); len(backups) != 0 {
		t.Fatalf("no backup expected, got %v", backups)
	}
}

func TestRotateMasterKeyCommandEnvOnly(t *testing.T) {
	f := newRotateFixture(t)
	out, err := f.run(t, map[string]string{config.EnvMasterKey: f.oldHex})
	if err != nil {
		t.Fatalf("rotate: %v\n%s", err, out)
	}
	if !strings.Contains(out, ".env 的 "+config.EnvMasterKey) {
		t.Fatalf("env-only rotation must tell the user to update .env:\n%s", out)
	}
	if !bytes.Equal(f.fileKey(t), f.oldKEK) {
		t.Fatal("an unrelated key file must not be written")
	}
	if dek, totp := f.state(t); dek != "new" || totp != "new" {
		t.Fatalf("after rotation DEK=%q TOTP=%q", dek, totp)
	}
}

func TestRotateMasterKeyCommandArgumentErrors(t *testing.T) {
	f := newRotateFixture(t)
	if _, err := f.run(t, nil, "--key-file", filepath.Join(f.dir, "missing.key")); err == nil {
		t.Fatal("a missing explicit key file must be an error")
	}
	var out bytes.Buffer
	if err := rotateMasterKey(context.Background(), []string{"--old-key", f.oldHex}, &out, rotateEnv{}); err == nil {
		t.Fatal("--new-key is required")
	}
	if err := rotateMasterKey(context.Background(), []string{"--old-key", "nope", "--new-key", f.newHex}, &out, rotateEnv{}); err == nil ||
		strings.Contains(err.Error(), f.newHex) {
		t.Fatalf("invalid key must fail without echoing keys: %v", err)
	}
	if dek, _ := f.state(t); dek != "old" {
		t.Fatal("argument errors must not touch the database")
	}
}
