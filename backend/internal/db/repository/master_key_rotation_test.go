package repository

import (
	"bytes"
	"context"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/crypto"
)

const rotationTOTPSeed = "JBSWY3DPEHPK3PXP"

func enableTestTOTP(t *testing.T, repo *Repository, userID string, kek []byte) string {
	t.Helper()
	enc, err := crypto.SealWithKey(kek, []byte(rotationTOTPSeed))
	if err != nil {
		t.Fatalf("SealWithKey: %v", err)
	}
	if err := repo.EnableTOTP(context.Background(), userID, enc, "[]"); err != nil {
		t.Fatalf("EnableTOTP: %v", err)
	}
	return enc
}

func TestMasterKeyRotationReencryptsDEKsAndTOTP(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	oldKEK := bytes.Repeat([]byte{5}, crypto.KeySize)
	newKEK := bytes.Repeat([]byte{6}, crypto.KeySize)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")
	mustUser(t, repo, "carol") // no TOTP: must be skipped
	account, err := repo.CreateAccount(ctx, alice.ID, sampleAccount(t, oldKEK, "a@163.com"))
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	enableTestTOTP(t, repo, alice.ID, oldKEK)
	enableTestTOTP(t, repo, bob.ID, oldKEK)

	got, err := repo.RotateMasterKey(ctx, oldKEK, newKEK)
	if err != nil || got != (MasterKeyRotation{Accounts: 1, TOTPSecrets: 2}) {
		t.Fatalf("RotateMasterKey = %+v, %v", got, err)
	}
	for _, id := range []string{alice.ID, bob.ID} {
		user, err := repo.GetUserByID(ctx, id)
		if err != nil {
			t.Fatalf("GetUserByID: %v", err)
		}
		plain, err := crypto.OpenWithKey(newKEK, user.TOTPSecretEnc)
		if err != nil || string(plain) != rotationTOTPSeed {
			t.Fatalf("new KEK must open the same TOTP seed: %q %v", plain, err)
		}
		if _, err := crypto.OpenWithKey(oldKEK, user.TOTPSecretEnc); err == nil {
			t.Fatal("old KEK must no longer open the TOTP secret")
		}
	}
	after, err := repo.GetAccount(ctx, alice.ID, account.ID)
	if err != nil {
		t.Fatalf("GetAccount: %v", err)
	}
	if plain, err := crypto.OpenCredential(newKEK, after.EncryptedCredential, after.EncryptedDEK); err != nil ||
		string(plain) != "app-password" {
		t.Fatalf("new KEK cannot open credential: %q %v", plain, err)
	}
}

func TestMasterKeyRotationRejectsBadKeys(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	key := bytes.Repeat([]byte{7}, crypto.KeySize)
	_, err := repo.RotateMasterKey(ctx, key, key)
	wantErr(t, err, ErrInvalidArgument)
	_, err = repo.RotateMasterKey(ctx, []byte("short"), key)
	wantErr(t, err, ErrInvalidArgument)
}

func TestMasterKeyRotationRollsBackOnBrokenTOTP(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	oldKEK := bytes.Repeat([]byte{8}, crypto.KeySize)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")
	account, err := repo.CreateAccount(ctx, alice.ID, sampleAccount(t, oldKEK, "a@163.com"))
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	goodTOTP := enableTestTOTP(t, repo, alice.ID, oldKEK)
	// Bob's secret is sealed with another key, so it cannot be opened.
	enableTestTOTP(t, repo, bob.ID, bytes.Repeat([]byte{9}, crypto.KeySize))

	if _, err := repo.RotateMasterKey(ctx, oldKEK, bytes.Repeat([]byte{10}, crypto.KeySize)); err == nil {
		t.Fatal("rotation must fail on an unreadable TOTP secret")
	}
	assertNotRotated(t, repo, alice.ID, account, goodTOTP, oldKEK)
}

func TestMasterKeyRotationRollsBackOnBrokenDEK(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	oldKEK := bytes.Repeat([]byte{11}, crypto.KeySize)
	alice := mustUser(t, repo, "alice")
	good, err := repo.CreateAccount(ctx, alice.ID, sampleAccount(t, oldKEK, "good@163.com"))
	if err != nil {
		t.Fatalf("CreateAccount good: %v", err)
	}
	bad, err := repo.CreateAccount(ctx, alice.ID, sampleAccount(t, oldKEK, "bad@163.com"))
	if err != nil {
		t.Fatalf("CreateAccount bad: %v", err)
	}
	goodTOTP := enableTestTOTP(t, repo, alice.ID, oldKEK)
	if _, err := repo.db.ExecContext(ctx,
		`UPDATE email_accounts SET encrypted_dek = 'v1:broken:broken' WHERE id = ?`, bad.ID); err != nil {
		t.Fatalf("corrupt DEK: %v", err)
	}

	if _, err := repo.RotateMasterKey(ctx, oldKEK, bytes.Repeat([]byte{12}, crypto.KeySize)); err == nil {
		t.Fatal("rotation must fail on an unreadable DEK")
	}
	assertNotRotated(t, repo, alice.ID, good, goodTOTP, oldKEK)
}

func assertNotRotated(t *testing.T, repo *Repository, userID string, account *Account, totpEnc string, oldKEK []byte) {
	t.Helper()
	ctx := context.Background()
	after, err := repo.GetAccount(ctx, userID, account.ID)
	if err != nil || after.EncryptedDEK != account.EncryptedDEK || after.KeyVersion != account.KeyVersion {
		t.Fatalf("failed rotation must keep the old DEK: %+v, %v", after, err)
	}
	if _, err := crypto.OpenCredential(oldKEK, after.EncryptedCredential, after.EncryptedDEK); err != nil {
		t.Fatalf("old KEK must still open the credential: %v", err)
	}
	user, err := repo.GetUserByID(ctx, userID)
	if err != nil || user.TOTPSecretEnc != totpEnc {
		t.Fatalf("failed rotation must keep the old TOTP ciphertext: %v", err)
	}
}

func TestRotateMasterKeyAIKeys(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	oldKEK := bytes.Repeat([]byte{13}, crypto.KeySize)
	newKEK := bytes.Repeat([]byte{14}, crypto.KeySize)
	alice := mustUser(t, repo, "alice")

	cKey, cDEK, _, err := crypto.SealCredential(oldKEK, 1, []byte("classify-secret"))
	if err != nil {
		t.Fatalf("SealCredential classify: %v", err)
	}
	tKey, tDEK, _, err := crypto.SealCredential(oldKEK, 1, []byte("translate-secret"))
	if err != nil {
		t.Fatalf("SealCredential translate: %v", err)
	}
	if err := repo.UpsertAISettings(ctx, alice.ID, &AISettings{
		Classify:  AIGroupSettings{Provider: "openai", EncryptedKey: cKey, EncryptedDEK: cDEK, Configured: true},
		Translate: AIGroupSettings{Provider: "openai", EncryptedKey: tKey, EncryptedDEK: tDEK, Configured: true},
	}); err != nil {
		t.Fatalf("UpsertAISettings: %v", err)
	}

	got, err := repo.RotateMasterKey(ctx, oldKEK, newKEK)
	if err != nil || got.AIKeys != 2 {
		t.Fatalf("RotateMasterKey = %+v, %v; want AIKeys=2", got, err)
	}
	after, err := repo.GetAISettings(ctx, alice.ID)
	if err != nil {
		t.Fatalf("GetAISettings: %v", err)
	}
	if plain, err := crypto.OpenCredential(newKEK, after.Classify.EncryptedKey, after.Classify.EncryptedDEK); err != nil || string(plain) != "classify-secret" {
		t.Fatalf("new KEK cannot open classify key: %q %v", plain, err)
	}
	if plain, err := crypto.OpenCredential(newKEK, after.Translate.EncryptedKey, after.Translate.EncryptedDEK); err != nil || string(plain) != "translate-secret" {
		t.Fatalf("new KEK cannot open translate key: %q %v", plain, err)
	}
	if _, err := crypto.OpenCredential(oldKEK, after.Classify.EncryptedKey, after.Classify.EncryptedDEK); err == nil {
		t.Fatal("old KEK must no longer open classify key")
	}
	if _, err := crypto.OpenCredential(oldKEK, after.Translate.EncryptedKey, after.Translate.EncryptedDEK); err == nil {
		t.Fatal("old KEK must no longer open translate key")
	}
}

func TestRotateMasterKeyAIProfiles(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	oldKEK := bytes.Repeat([]byte{15}, crypto.KeySize)
	newKEK := bytes.Repeat([]byte{16}, crypto.KeySize)
	alice := mustUser(t, repo, "alice")
	bob := mustUser(t, repo, "bob")

	var ids []string
	for i, owner := range []string{alice.ID, alice.ID, bob.ID} {
		key, dek, _, err := crypto.SealCredential(oldKEK, 1, []byte("profile-secret"))
		if err != nil {
			t.Fatalf("SealCredential: %v", err)
		}
		grp := AIGroupClassify
		if i == 1 {
			grp = AIGroupTranslate
		}
		p, err := repo.CreateAIProfile(ctx, owner, &AIProfile{Group: grp, Name: "p", Provider: "openai",
			EncryptedKey: key, EncryptedDEK: dek})
		if err != nil {
			t.Fatalf("CreateAIProfile: %v", err)
		}
		ids = append(ids, owner+"/"+p.ID)
	}
	// A key-optional profile (e.g. local Ollama) has no DEK and is skipped.
	if _, err := repo.CreateAIProfile(ctx, bob.ID, &AIProfile{Group: AIGroupTranslate, Name: "ollama",
		Provider: "openai"}); err != nil {
		t.Fatalf("CreateAIProfile keyless: %v", err)
	}
	if err := repo.ActivateAIProfile(ctx, alice.ID, ids[0][len(alice.ID)+1:]); err != nil {
		t.Fatalf("ActivateAIProfile: %v", err)
	}

	got, err := repo.RotateMasterKey(ctx, oldKEK, newKEK)
	if err != nil || got.AIProfileKeys != 3 || got.AIKeys != 1 {
		t.Fatalf("RotateMasterKey = %+v, %v; want AIProfileKeys=3 AIKeys=1", got, err)
	}
	for _, ref := range ids {
		owner, id := ref[:len(alice.ID)], ref[len(alice.ID)+1:]
		p, err := repo.GetAIProfile(ctx, owner, id)
		if err != nil || p.KeyVersion != 2 {
			t.Fatalf("GetAIProfile: %v (version %d)", err, p.KeyVersion)
		}
		if plain, err := crypto.OpenCredential(newKEK, p.EncryptedKey, p.EncryptedDEK); err != nil || string(plain) != "profile-secret" {
			t.Fatalf("new KEK cannot open ai profile key: %v", err)
		}
		if _, err := crypto.OpenCredential(oldKEK, p.EncryptedKey, p.EncryptedDEK); err == nil {
			t.Fatal("old KEK must no longer open the ai profile key")
		}
	}
}

func TestRotateMasterKeyRollsBackOnBrokenAIProfile(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	oldKEK := bytes.Repeat([]byte{17}, crypto.KeySize)
	alice := mustUser(t, repo, "alice")
	account, err := repo.CreateAccount(ctx, alice.ID, sampleAccount(t, oldKEK, "a@163.com"))
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	goodTOTP := enableTestTOTP(t, repo, alice.ID, oldKEK)
	if _, err := repo.CreateAIProfile(ctx, alice.ID, &AIProfile{Group: AIGroupClassify, Name: "bad",
		Provider: "openai", EncryptedKey: "x", EncryptedDEK: "v1:broken:broken"}); err != nil {
		t.Fatalf("CreateAIProfile: %v", err)
	}
	if _, err := repo.RotateMasterKey(ctx, oldKEK, bytes.Repeat([]byte{18}, crypto.KeySize)); err == nil {
		t.Fatal("rotation must fail on an unreadable ai profile DEK")
	}
	assertNotRotated(t, repo, alice.ID, account, goodTOTP, oldKEK)
}
