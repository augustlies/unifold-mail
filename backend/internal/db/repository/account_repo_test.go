package repository

import (
	"context"
	"testing"
)

func TestUpdateAccountCredentialResetsAuthError(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")

	accAuthErr, err := repo.CreateAccount(ctx, alice.ID, NewAccount{
		EmailAddress: "err@example.com", ProviderCode: "custom", AuthType: "password",
		IMAPHost: "imap.example.com", IMAPPort: 993, IMAPSecurity: "tls", IMAPUsername: "err@example.com",
		SMTPHost: "smtp.example.com", SMTPPort: 465, SMTPSecurity: "tls", SMTPUsername: "err@example.com",
		EncryptedCredential: "old-cred", EncryptedDEK: "old-dek", KeyVersion: 1,
	})
	if err != nil {
		t.Fatalf("CreateAccount(err): %v", err)
	}
	if _, err := repo.db.ExecContext(ctx, `UPDATE email_accounts SET status = 'auth_error', last_error = 'bad password' WHERE id = ?`, accAuthErr.ID); err != nil {
		t.Fatalf("set auth_error: %v", err)
	}

	accActive, err := repo.CreateAccount(ctx, alice.ID, NewAccount{
		EmailAddress: "ok@example.com", ProviderCode: "custom", AuthType: "password",
		IMAPHost: "imap.example.com", IMAPPort: 993, IMAPSecurity: "tls", IMAPUsername: "ok@example.com",
		SMTPHost: "smtp.example.com", SMTPPort: 465, SMTPSecurity: "tls", SMTPUsername: "ok@example.com",
		EncryptedCredential: "old-cred", EncryptedDEK: "old-dek", KeyVersion: 1,
	})
	if err != nil {
		t.Fatalf("CreateAccount(ok): %v", err)
	}

	if err := repo.UpdateAccountCredential(ctx, alice.ID, accAuthErr.ID, "new-cred", "new-dek", 2); err != nil {
		t.Fatalf("UpdateAccountCredential(auth_error): %v", err)
	}
	gotErr, err := repo.GetAccount(ctx, alice.ID, accAuthErr.ID)
	if err != nil {
		t.Fatalf("GetAccount(auth_error): %v", err)
	}
	if gotErr.Status != "active" || gotErr.LastError != "" {
		t.Fatalf("auth_error account after credential update: status=%q last_error=%q, want active and empty", gotErr.Status, gotErr.LastError)
	}

	if err := repo.UpdateAccountCredential(ctx, alice.ID, accActive.ID, "new-cred", "new-dek", 2); err != nil {
		t.Fatalf("UpdateAccountCredential(active): %v", err)
	}
	gotActive, err := repo.GetAccount(ctx, alice.ID, accActive.ID)
	if err != nil {
		t.Fatalf("GetAccount(active): %v", err)
	}
	if gotActive.Status != "active" || gotActive.LastError != "" {
		t.Fatalf("active account after credential update: status=%q last_error=%q, want active and empty", gotActive.Status, gotActive.LastError)
	}
}
