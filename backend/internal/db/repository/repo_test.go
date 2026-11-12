package repository

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func newTestRepo(t *testing.T) *Repository {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "unifold.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	return New(database.SQLDB())
}

func mustUser(t *testing.T, repo *Repository, name string) *User {
	t.Helper()
	user, err := repo.CreateUser(context.Background(), name, "hash-"+name, RoleMember)
	if err != nil {
		t.Fatalf("CreateUser(%s): %v", name, err)
	}
	return user
}

func wantErr(t *testing.T, err, target error) {
	t.Helper()
	if !errors.Is(err, target) {
		t.Fatalf("error = %v, want %v", err, target)
	}
}

func seal(t *testing.T, kek []byte, plain string) (string, string) {
	t.Helper()
	cred, dek, _, err := crypto.SealCredential(kek, 1, []byte(plain))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	return cred, dek
}

func sampleAccount(t *testing.T, kek []byte, email string) NewAccount {
	t.Helper()
	cred, dek := seal(t, kek, "app-password")
	return NewAccount{
		EmailAddress: email, DisplayName: "Personal", ProviderCode: "netease",
		IMAPHost: "imap.163.com", IMAPUsername: email, SendIMAPID: true,
		SMTPHost: "smtp.163.com", SMTPUsername: email, SyncDays: -1,
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1,
	}
}

func TestEnsureAdminBootstrap(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	if has, err := repo.HasUsers(ctx); err != nil || has {
		t.Fatalf("HasUsers before bootstrap = %v, %v", has, err)
	}
	admin, created, err := repo.EnsureAdmin(ctx, " admin ", "argon2-hash")
	if err != nil || !created {
		t.Fatalf("EnsureAdmin: created=%v err=%v", created, err)
	}
	if admin.Role != RoleAdmin || admin.Username != "admin" || len(admin.ID) != 36 || admin.TOTPEnabled {
		t.Fatalf("unexpected admin: %+v", admin)
	}
	again, created, err := repo.EnsureAdmin(ctx, "admin", "other-hash")
	if err != nil || created || again.ID != admin.ID || again.PasswordHash != "argon2-hash" {
		t.Fatalf("second bootstrap is not a no-op: %+v %v %v", again, created, err)
	}
	_, _, err = repo.EnsureAdmin(ctx, "", "x")
	wantErr(t, err, ErrInvalidArgument)
}

func TestUserLookupsTOTPAndPassword(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	mustUser(t, repo, "bob")
	byID, err := repo.GetUserByID(ctx, alice.ID)
	if err != nil || byID.Username != "alice" || byID.Role != RoleMember {
		t.Fatalf("GetUserByID = %+v, %v", byID, err)
	}
	if byName, err := repo.GetUserByUsername(ctx, " alice "); err != nil || byName.ID != alice.ID {
		t.Fatalf("GetUserByUsername = %+v, %v", byName, err)
	}
	_, err = repo.GetUserByID(ctx, "missing")
	wantErr(t, err, ErrNotFound)
	_, err = repo.GetUserByID(ctx, "")
	wantErr(t, err, ErrInvalidArgument)
	if err := repo.UpdatePassword(ctx, alice.ID, "new-hash"); err != nil {
		t.Fatalf("UpdatePassword: %v", err)
	}
	wantErr(t, repo.UpdatePassword(ctx, "missing", "new-hash"), ErrNotFound)
	if err := repo.EnableTOTP(ctx, alice.ID, "sealed-secret", `["h1","h2"]`); err != nil {
		t.Fatalf("EnableTOTP: %v", err)
	}
	updated, _ := repo.GetUserByID(ctx, alice.ID)
	if !updated.TOTPEnabled || updated.TOTPSecretEnc != "sealed-secret" || updated.PasswordHash != "new-hash" {
		t.Fatalf("user after TOTP enable = %+v", updated)
	}
	wantErr(t, repo.EnableTOTP(ctx, alice.ID, "s", "not-json"), ErrInvalidArgument)
	if err := repo.UpdateTOTPRecoveryHashes(ctx, alice.ID, `["h1","h2"]`, `["h2"]`); err != nil {
		t.Fatalf("UpdateTOTPRecoveryHashes: %v", err)
	}
	if err := repo.DisableTOTP(ctx, alice.ID); err != nil {
		t.Fatalf("DisableTOTP: %v", err)
	}
	updated, _ = repo.GetUserByID(ctx, alice.ID)
	if updated.TOTPEnabled || updated.TOTPSecretEnc != "" || updated.TOTPRecoveryHashes != "[]" {
		t.Fatalf("TOTP not cleared: %+v", updated)
	}
}

func TestSessionLifecycle(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice, bob := mustUser(t, repo, "alice"), mustUser(t, repo, "bob")
	future := time.Now().Add(time.Hour).UnixMilli()
	session, err := repo.CreateSession(ctx, alice.ID, NewSession{TokenHash: "hash-1", ExpiresAt: future})
	if err != nil {
		t.Fatalf("CreateSession: %v", err)
	}
	if session.ClientType != ClientWeb || session.UserID != alice.ID {
		t.Fatalf("unexpected session: %+v", session)
	}
	found, err := repo.SessionByTokenHash(ctx, "hash-1")
	if err != nil || found.ID != session.ID || found.UserID != alice.ID {
		t.Fatalf("SessionByTokenHash = %+v, %v", found, err)
	}
	for _, in := range []NewSession{
		{TokenHash: "", ExpiresAt: future},
		{TokenHash: "h", ExpiresAt: time.Now().Add(-time.Minute).UnixMilli()},
	} {
		_, err := repo.CreateSession(ctx, alice.ID, in)
		wantErr(t, err, ErrInvalidArgument)
	}
	_, err = repo.CreateSession(ctx, "", NewSession{TokenHash: "h", ExpiresAt: future})
	wantErr(t, err, ErrInvalidArgument)
	wantErr(t, repo.RevokeSession(ctx, bob.ID, session.ID), ErrNotFound)
	if err := repo.RevokeSession(ctx, alice.ID, session.ID); err != nil {
		t.Fatalf("RevokeSession: %v", err)
	}
	_, err = repo.SessionByTokenHash(ctx, "hash-1")
	wantErr(t, err, ErrNotFound)
	for _, hash := range []string{"bulk-a", "bulk-b"} {
		if _, err := repo.CreateSession(ctx, alice.ID, NewSession{TokenHash: hash, ExpiresAt: future}); err != nil {
			t.Fatalf("CreateSession(%s): %v", hash, err)
		}
	}
	if n, err := repo.RevokeAllSessions(ctx, alice.ID); err != nil || n != 2 {
		t.Fatalf("RevokeAllSessions = %d, %v", n, err)
	}
}

func TestAccountIsolationAndCRUD(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice, bob := mustUser(t, repo, "alice"), mustUser(t, repo, "bob")
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	created, err := repo.CreateAccount(ctx, alice.ID, sampleAccount(t, kek, "alice@163.com"))
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	if created.UserID != alice.ID || created.IMAPPort != 993 || created.SMTPPort != 465 ||
		created.Color != "#3B82F6" || created.SyncDays != 30 || created.KeyVersion != 1 ||
		created.Status != "active" || !created.SyncEnabled {
		t.Fatalf("unexpected defaults: %+v", created)
	}
	_, err = repo.CreateAccount(ctx, alice.ID, sampleAccount(t, kek, "alice@163.com"))
	if err == nil {
		t.Fatal("duplicate mailbox must violate UNIQUE(user_id, email_address)")
	}
	_, err = repo.CreateAccount(ctx, alice.ID, NewAccount{EmailAddress: "x@y"})
	wantErr(t, err, ErrInvalidArgument)
	if _, err := repo.CreateAccount(ctx, bob.ID, sampleAccount(t, kek, "alice@163.com")); err != nil {
		t.Fatalf("same address for another user must be allowed: %v", err)
	}
	listed, err := repo.ListAccounts(ctx, alice.ID)
	if err != nil || len(listed) != 1 || listed[0].ID != created.ID {
		t.Fatalf("ListAccounts = %+v, %v", listed, err)
	}
	// Cross-user access must look exactly like a missing row.
	_, err = repo.GetAccount(ctx, bob.ID, created.ID)
	wantErr(t, err, ErrNotFound)
	stolen := *created
	stolen.DisplayName = "hijacked"
	_, err = repo.UpdateAccount(ctx, bob.ID, &stolen)
	wantErr(t, err, ErrNotFound)
	wantErr(t, repo.UpdateAccountCredential(ctx, bob.ID, created.ID, "c", "d", 2), ErrNotFound)
	wantErr(t, repo.DeleteAccount(ctx, bob.ID, created.ID), ErrNotFound)
	edited := *created
	edited.DisplayName, edited.SyncDays, edited.ReceiveOnly = "Work", 90, true
	updated, err := repo.UpdateAccount(ctx, alice.ID, &edited)
	if err != nil || updated.DisplayName != "Work" || updated.SyncDays != 90 || !updated.ReceiveOnly {
		t.Fatalf("UpdateAccount = %+v, %v", updated, err)
	}
	if updated.EncryptedDEK != created.EncryptedDEK {
		t.Fatal("settings update must not touch the sealed DEK")
	}
	newCred, newDEK := seal(t, kek, "rotated-password")
	if err := repo.UpdateAccountCredential(ctx, alice.ID, created.ID, newCred, newDEK, 2); err != nil {
		t.Fatalf("UpdateAccountCredential: %v", err)
	}
	updated, _ = repo.GetAccount(ctx, alice.ID, created.ID)
	if updated.KeyVersion != 2 || updated.EncryptedCredential != newCred {
		t.Fatalf("credential not replaced: %+v", updated)
	}
	plain, err := crypto.OpenCredential(kek, updated.EncryptedCredential, updated.EncryptedDEK)
	if err != nil || string(plain) != "rotated-password" {
		t.Fatalf("stored credential does not decrypt: %q %v", plain, err)
	}
	raw, _ := json.Marshal(updated)
	for _, secret := range []string{"encrypted_credential", "encrypted_dek", "v1:"} {
		if strings.Contains(string(raw), secret) {
			t.Fatalf("account JSON leaks %q: %s", secret, raw)
		}
	}
	if err := repo.DeleteAccount(ctx, alice.ID, created.ID); err != nil {
		t.Fatalf("DeleteAccount: %v", err)
	}
	_, err = repo.GetAccount(ctx, alice.ID, created.ID)
	wantErr(t, err, ErrNotFound)
}

func TestRotateMasterKeyAccountDEKs(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	oldKEK := bytes.Repeat([]byte{1}, crypto.KeySize)
	newKEK := bytes.Repeat([]byte{2}, crypto.KeySize)
	first, err := repo.CreateAccount(ctx, alice.ID, sampleAccount(t, oldKEK, "one@163.com"))
	if err != nil {
		t.Fatalf("CreateAccount 1: %v", err)
	}
	if _, err := repo.CreateAccount(ctx, alice.ID, sampleAccount(t, oldKEK, "two@126.com")); err != nil {
		t.Fatalf("CreateAccount 2: %v", err)
	}
	rotated, err := repo.RotateMasterKey(ctx, oldKEK, newKEK)
	if err != nil || rotated.Accounts != 2 {
		t.Fatalf("RotateMasterKey = %+v, %v", rotated, err)
	}
	after, err := repo.GetAccount(ctx, alice.ID, first.ID)
	if err != nil || after.KeyVersion != 2 {
		t.Fatalf("GetAccount after rotation = %+v, %v", after, err)
	}
	if plain, err := crypto.OpenCredential(newKEK, after.EncryptedCredential, after.EncryptedDEK); err != nil ||
		string(plain) != "app-password" {
		t.Fatalf("new KEK cannot open credential: %q %v", plain, err)
	}
	if _, err := crypto.OpenCredential(oldKEK, after.EncryptedCredential, after.EncryptedDEK); err == nil {
		t.Fatal("old KEK must no longer open the rotated DEK")
	}
	_, err = repo.RotateMasterKey(ctx, bytes.Repeat([]byte{9}, crypto.KeySize), newKEK)
	if err == nil {
		t.Fatal("rotation with a wrong old KEK must fail")
	}
	_, err = repo.RotateMasterKey(ctx, newKEK, newKEK)
	wantErr(t, err, ErrInvalidArgument)
	_, err = repo.RotateMasterKey(ctx, []byte("short"), newKEK)
	wantErr(t, err, ErrInvalidArgument)
}

func TestRotateIsAtomic(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	oldKEK := bytes.Repeat([]byte{3}, crypto.KeySize)
	good, err := repo.CreateAccount(ctx, alice.ID, sampleAccount(t, oldKEK, "good@163.com"))
	if err != nil {
		t.Fatalf("CreateAccount good: %v", err)
	}
	bad, err := repo.CreateAccount(ctx, alice.ID, sampleAccount(t, oldKEK, "bad@163.com"))
	if err != nil {
		t.Fatalf("CreateAccount bad: %v", err)
	}
	if _, err := repo.db.ExecContext(ctx,
		`UPDATE email_accounts SET encrypted_dek = 'v1:broken:broken' WHERE id = ?`, bad.ID); err != nil {
		t.Fatalf("corrupt DEK: %v", err)
	}
	if _, err := repo.RotateMasterKey(ctx, oldKEK, bytes.Repeat([]byte{4}, crypto.KeySize)); err == nil {
		t.Fatal("rotation must fail on an unreadable DEK")
	}
	first, err := repo.GetAccount(ctx, alice.ID, good.ID)
	if err != nil || first.KeyVersion != 1 || first.EncryptedDEK != good.EncryptedDEK {
		t.Fatalf("failed rotation must roll back every account: %+v, %v", first, err)
	}
	if plain, err := crypto.OpenCredential(oldKEK, first.EncryptedCredential, first.EncryptedDEK); err != nil ||
		string(plain) != "app-password" {
		t.Fatalf("rolled-back credential unreadable: %q %v", plain, err)
	}
}

func TestAuditLogs(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice, bob := mustUser(t, repo, "alice"), mustUser(t, repo, "bob")
	for _, action := range []string{"auth.login", "account.create", "account.delete"} {
		if _, err := repo.InsertAuditLog(ctx, alice.ID, NewAuditLog{
			Action: action, TargetType: "system", IPAddress: "127.0.0.1"}); err != nil {
			t.Fatalf("InsertAuditLog(%s): %v", action, err)
		}
	}
	if _, err := repo.InsertAuditLog(ctx, bob.ID, NewAuditLog{
		ActorType: ActorSystem, ActorID: "cron", Action: "sync.run"}); err != nil {
		t.Fatalf("InsertAuditLog(bob): %v", err)
	}
	entries, err := repo.ListAuditLogs(ctx, alice.ID, 10, 0)
	if err != nil || len(entries) != 3 {
		t.Fatalf("ListAuditLogs = %d, %v", len(entries), err)
	}
	if entries[0].Action != "account.delete" || entries[2].Action != "auth.login" {
		t.Fatalf("audit logs are not newest-first: %+v", entries)
	}
	if entries[0].DetailJSON != "{}" || entries[0].ActorID != alice.ID || entries[0].ActorType != ActorUser {
		t.Fatalf("audit defaults not applied: %+v", entries[0])
	}
	page, err := repo.ListAuditLogs(ctx, alice.ID, 1, 1)
	if err != nil || len(page) != 1 || page[0].Action != "account.create" {
		t.Fatalf("paged ListAuditLogs = %+v, %v", page, err)
	}
	bobLogs, err := repo.ListAuditLogs(ctx, bob.ID, 10, 0)
	if err != nil || len(bobLogs) != 1 || bobLogs[0].ActorType != ActorSystem {
		t.Fatalf("bob audit logs = %+v, %v", bobLogs, err)
	}
	for _, in := range []NewAuditLog{
		{Action: ""}, {ActorType: "robot", Action: "x"}, {Action: "x", DetailJSON: "not-json"},
	} {
		_, err := repo.InsertAuditLog(ctx, alice.ID, in)
		wantErr(t, err, ErrInvalidArgument)
	}
	_, err = repo.InsertAuditLog(ctx, "", NewAuditLog{Action: "x"})
	wantErr(t, err, ErrInvalidArgument)
	_, err = repo.ListAuditLogs(ctx, "", 10, 0)
	wantErr(t, err, ErrInvalidArgument)
}
