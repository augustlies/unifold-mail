package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// backupMachine is one host: its own in-memory database, KEK and admin user.
type backupMachine struct {
	repo   *repository.Repository
	kek    []byte
	userID string
}

func newBackupMachine(t *testing.T, kekByte byte) *backupMachine {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, ":memory:")
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	user, err := repo.CreateUser(ctx, "admin", "unused-hash", repository.RoleAdmin)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	return &backupMachine{repo: repo, kek: bytes.Repeat([]byte{kekByte}, crypto.KeySize), userID: user.ID}
}

// backupSeedAccounts creates three mailboxes with folders on machine A; the
// second one has sync disabled and a user-picked archive role.
func backupSeedAccounts(t *testing.T, m *backupMachine) []repository.Account {
	t.Helper()
	ctx := context.Background()
	out := make([]repository.Account, 0, 3)
	for i := 1; i <= 3; i++ {
		cred := []byte(fmt.Sprintf("auth-code-%d-秘密", i))
		encCred, encDEK, ver, err := crypto.SealCredential(m.kek, crypto.DefaultKeyVersion, cred)
		if err != nil {
			t.Fatalf("SealCredential: %v", err)
		}
		account, err := m.repo.CreateAccount(ctx, m.userID, repository.NewAccount{
			EmailAddress: fmt.Sprintf("user%d@example.com", i), DisplayName: fmt.Sprintf("邮箱 %d", i),
			Color: "#10B981", ProviderCode: "qq", AuthType: "password",
			IMAPHost: "imap.example.com", IMAPPort: 993, IMAPSecurity: "tls",
			SMTPHost: "smtp.example.com", SMTPPort: 465, SMTPSecurity: "tls",
			SMTPUsername:        fmt.Sprintf("user%d@example.com", i),
			EncryptedCredential: encCred, EncryptedDEK: encDEK, KeyVersion: ver,
			SyncDays: 7 * i, SendIMAPID: i == 1, ReceiveOnly: i == 3,
		})
		if err != nil {
			t.Fatalf("CreateAccount: %v", err)
		}
		folders, err := m.repo.UpsertFolders(ctx, m.userID, account.ID, []repository.NewFolder{
			{RemoteName: "INBOX", DisplayName: "收件箱", Role: "inbox", SyncEnabled: true},
			{RemoteName: "&XfJT0ZAB-", DisplayName: "已发送", Role: "sent", SyncEnabled: true},
			{RemoteName: "Old", DisplayName: "旧邮件", Role: "custom", SyncEnabled: false},
		})
		if err != nil {
			t.Fatalf("UpsertFolders: %v", err)
		}
		if i == 2 {
			archive := "archive"
			for _, f := range folders {
				if f.RemoteName == "Old" {
					if _, err := m.repo.UpdateFolderOptions(ctx, m.userID, account.ID, f.ID, &archive, nil); err != nil {
						t.Fatalf("UpdateFolderOptions: %v", err)
					}
				}
			}
			account.SyncEnabled = false
			if account, err = m.repo.UpdateAccount(ctx, m.userID, account); err != nil {
				t.Fatalf("UpdateAccount: %v", err)
			}
		}
		out = append(out, *account)
	}
	return out
}

func backupFolderRoles(t *testing.T, m *backupMachine, accountID string) map[string]string {
	t.Helper()
	folders, err := m.repo.ListFoldersByAccount(context.Background(), m.userID, accountID)
	if err != nil {
		t.Fatalf("ListFoldersByAccount: %v", err)
	}
	roles := make(map[string]string, len(folders))
	for _, f := range folders {
		roles[f.RemoteName] = fmt.Sprintf("%s/%s/%v", f.Role, f.DisplayName, f.SyncEnabled)
	}
	return roles
}

func TestBackupPayloadCrossKEKRestore(t *testing.T) {
	ctx := context.Background()
	a := newBackupMachine(t, 0xA1)
	b := newBackupMachine(t, 0xB2)
	source := backupSeedAccounts(t, a)
	if _, err := a.repo.CreateAgentToken(ctx, a.userID, repository.NewAgentToken{
		Name: "Claude", PermissionLevel: repository.AgentPermissionSend,
		AllowedAccountIDs: []string{source[0].ID}, RequireSendApproval: true, DailySendLimit: 9,
	}); err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}

	payload, count, err := buildBackupPayload(ctx, a.repo, a.kek, a.userID)
	if err != nil {
		t.Fatalf("buildBackupPayload: %v", err)
	}
	if count != 3 {
		t.Fatalf("account count = %d, want 3", count)
	}
	for _, banned := range []string{"token_hash", "encrypted_dek", "encrypted_credential", "key_version"} {
		if bytes.Contains(payload, []byte(banned)) {
			t.Fatalf("payload contains field %q", banned)
		}
	}
	var decoded backupPayload
	if err := json.Unmarshal(payload, &decoded); err != nil {
		t.Fatalf("payload is not JSON: %v", err)
	}
	if len(decoded.AgentTokens) != 1 || decoded.AgentTokens[0].AllowedAccountEmails[0] != "user1@example.com" {
		t.Fatalf("token meta = %+v, want one token scoped to user1@example.com", decoded.AgentTokens)
	}

	result, err := restoreBackupPayload(ctx, b.repo, b.kek, b.userID, payload)
	if err != nil {
		t.Fatalf("restoreBackupPayload: %v", err)
	}
	if result.Imported != 3 || len(result.Skipped) != 0 || result.AgentTokensNotRestored != 1 {
		t.Fatalf("result = %+v, want 3 imported, none skipped, 1 token not restored", result)
	}
	restored, err := b.repo.ListAccounts(ctx, b.userID)
	if err != nil || len(restored) != 3 {
		t.Fatalf("ListAccounts on B = %d, %v; want 3", len(restored), err)
	}
	for i, got := range restored {
		want := source[i]
		if got.EmailAddress != want.EmailAddress || got.DisplayName != want.DisplayName ||
			got.IMAPUsername != want.IMAPUsername || got.SMTPUsername != want.SMTPUsername ||
			got.SyncDays != want.SyncDays || got.SyncEnabled != want.SyncEnabled ||
			got.SendIMAPID != want.SendIMAPID || got.ReceiveOnly != want.ReceiveOnly ||
			got.ProviderCode != want.ProviderCode || got.Color != want.Color {
			t.Fatalf("account %d config differs:\n got %+v\nwant %+v", i, got, want)
		}
		if got.EncryptedDEK == want.EncryptedDEK || got.EncryptedCredential == want.EncryptedCredential {
			t.Fatalf("account %s kept the old envelope", got.EmailAddress)
		}
		plain, err := crypto.OpenCredential(b.kek, got.EncryptedCredential, got.EncryptedDEK)
		if err != nil || string(plain) != fmt.Sprintf("auth-code-%d-秘密", i+1) {
			t.Fatalf("B KEK opened %q, %v", plain, err)
		}
		if _, err := crypto.OpenCredential(a.kek, got.EncryptedCredential, got.EncryptedDEK); err == nil {
			t.Fatalf("A KEK must not open B's ciphertext of %s", got.EmailAddress)
		}
		wantRoles := backupFolderRoles(t, a, want.ID)
		gotRoles := backupFolderRoles(t, b, got.ID)
		if fmt.Sprint(wantRoles) != fmt.Sprint(gotRoles) {
			t.Fatalf("folders of %s: got %v, want %v", got.EmailAddress, gotRoles, wantRoles)
		}
	}
	if roles := backupFolderRoles(t, b, restored[1].ID); !strings.HasPrefix(roles["Old"], "archive/") {
		t.Fatalf("user-picked role lost: %v", roles)
	}
	tokens, err := b.repo.ListAgentTokens(ctx, b.userID)
	if err != nil || len(tokens) != 0 {
		t.Fatalf("B tokens = %d, %v; want none recreated", len(tokens), err)
	}

	again, err := restoreBackupPayload(ctx, b.repo, b.kek, b.userID, payload)
	if err != nil {
		t.Fatalf("second restore: %v", err)
	}
	if again.Imported != 0 || len(again.Skipped) != 3 || again.AgentTokensNotRestored != 1 {
		t.Fatalf("second restore = %+v, want all 3 skipped", again)
	}
	after, _ := b.repo.ListAccounts(ctx, b.userID)
	if len(after) != 3 || after[0].EncryptedDEK != restored[0].EncryptedDEK {
		t.Fatalf("second restore must not add or overwrite accounts")
	}
}

func TestBackupPayloadEmptyUser(t *testing.T) {
	ctx := context.Background()
	a := newBackupMachine(t, 0x11)
	payload, count, err := buildBackupPayload(ctx, a.repo, a.kek, a.userID)
	if err != nil || count != 0 {
		t.Fatalf("buildBackupPayload = %d, %v", count, err)
	}
	if !bytes.Contains(payload, []byte(`"accounts":[]`)) || !bytes.Contains(payload, []byte(`"agent_tokens":[]`)) {
		t.Fatalf("empty payload = %s", payload)
	}
	result, err := restoreBackupPayload(ctx, a.repo, a.kek, a.userID, payload)
	if err != nil || result.Imported != 0 || result.Skipped == nil {
		t.Fatalf("restore empty = %+v, %v", result, err)
	}
}

func TestBackupPayloadWrongKEKOnExport(t *testing.T) {
	ctx := context.Background()
	a := newBackupMachine(t, 0x21)
	backupSeedAccounts(t, a)
	_, _, err := buildBackupPayload(ctx, a.repo, bytes.Repeat([]byte{0x99}, crypto.KeySize), a.userID)
	if err == nil {
		t.Fatal("export with the wrong KEK must fail")
	}
	if strings.Contains(err.Error(), "auth-code") {
		t.Fatalf("error leaks a credential: %v", err)
	}
}

func TestBackupPayloadRejectsBadPayload(t *testing.T) {
	ctx := context.Background()
	b := newBackupMachine(t, 0x31)
	cases := map[string]string{
		"not json":      `{{{`,
		"wrong version": `{"version":99,"accounts":[]}`,
		"no email":      `{"version":1,"accounts":[{"imap_host":"h","credential":"secret-x"}]}`,
	}
	for name, body := range cases {
		_, err := restoreBackupPayload(ctx, b.repo, b.kek, b.userID, []byte(body))
		if !errors.Is(err, errBackupPayload) {
			t.Fatalf("%s: err = %v, want errBackupPayload", name, err)
		}
	}
	// A repository rejection (missing IMAP host) must not echo the credential.
	_, err := restoreBackupPayload(ctx, b.repo, b.kek, b.userID,
		[]byte(`{"version":1,"accounts":[{"email_address":"x@example.com","credential":"secret-x"}]}`))
	if err == nil || strings.Contains(err.Error(), "secret-x") {
		t.Fatalf("missing host: err = %v", err)
	}
	if accounts, _ := b.repo.ListAccounts(ctx, b.userID); len(accounts) != 0 {
		t.Fatalf("failed restore left %d accounts", len(accounts))
	}
}

func TestBackupPayloadSkipsDuplicateWithinPayload(t *testing.T) {
	ctx := context.Background()
	b := newBackupMachine(t, 0x41)
	body := `{"version":1,"accounts":[
		{"email_address":"dup@example.com","imap_host":"h","credential":"c1","sync_enabled":true},
		{"email_address":"DUP@example.com","imap_host":"h","credential":"c2","sync_enabled":true}]}`
	result, err := restoreBackupPayload(ctx, b.repo, b.kek, b.userID, []byte(body))
	if err != nil || result.Imported != 1 || len(result.Skipped) != 1 || result.Skipped[0] != "DUP@example.com" {
		t.Fatalf("result = %+v, %v", result, err)
	}
}
