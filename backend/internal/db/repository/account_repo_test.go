package repository

import (
	"context"
	"testing"
)

func TestMarkAccountSyncedClearsNetworkError(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	user := mustUser(t, repo, "network-error-user")
	account := createAccountForSyncStatusTest(t, repo, ctx, user.ID, "network@example.com")
	setAccountSyncStatus(t, repo, ctx, user.ID, account.ID, "network_error", "dial timeout")

	const syncedAt int64 = 1730000000000
	if err := repo.MarkAccountSynced(ctx, user.ID, account.ID, syncedAt); err != nil {
		t.Fatalf("MarkAccountSynced(network_error): %v", err)
	}
	got, err := repo.GetAccount(ctx, user.ID, account.ID)
	if err != nil {
		t.Fatalf("GetAccount(network_error): %v", err)
	}
	if got.Status != "active" || got.LastError != "" || got.LastSyncedAt != syncedAt {
		t.Fatalf("after successful sync: status=%q last_error=%q last_synced_at=%d, want active, empty, %d", got.Status, got.LastError, got.LastSyncedAt, syncedAt)
	}
}

func TestMarkAccountSyncedRetainsAuthError(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	user := mustUser(t, repo, "auth-error-user")
	account := createAccountForSyncStatusTest(t, repo, ctx, user.ID, "auth@example.com")
	setAccountSyncStatus(t, repo, ctx, user.ID, account.ID, "auth_error", "invalid credentials")

	const syncedAt int64 = 1730000000000
	if err := repo.MarkAccountSynced(ctx, user.ID, account.ID, syncedAt); err != nil {
		t.Fatalf("MarkAccountSynced(auth_error): %v", err)
	}
	got, err := repo.GetAccount(ctx, user.ID, account.ID)
	if err != nil {
		t.Fatalf("GetAccount(auth_error): %v", err)
	}
	if got.Status != "auth_error" || got.LastError != "invalid credentials" || got.LastSyncedAt != syncedAt {
		t.Fatalf("after successful sync: status=%q last_error=%q last_synced_at=%d, want auth_error, preserved error, %d", got.Status, got.LastError, got.LastSyncedAt, syncedAt)
	}
}

func createAccountForSyncStatusTest(t *testing.T, repo *Repository, ctx context.Context, userID, email string) *Account {
	t.Helper()
	account, err := repo.CreateAccount(ctx, userID, NewAccount{
		EmailAddress: email, ProviderCode: "custom", AuthType: "password",
		IMAPHost: "imap.example.com", IMAPPort: 993, IMAPSecurity: "tls", IMAPUsername: email,
		SMTPHost: "smtp.example.com", SMTPPort: 465, SMTPSecurity: "tls", SMTPUsername: email,
		EncryptedCredential: "test-credential", EncryptedDEK: "test-dek", KeyVersion: 1,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	return account
}

func setAccountSyncStatus(t *testing.T, repo *Repository, ctx context.Context, userID, accountID, status, lastError string) {
	t.Helper()
	_, err := repo.db.ExecContext(ctx, `UPDATE email_accounts SET status = ?, last_error = ? WHERE user_id = ? AND id = ?`, status, lastError, userID, accountID)
	if err != nil {
		t.Fatalf("set account status %q: %v", status, err)
	}
}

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
