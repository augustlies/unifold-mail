package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/config"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// The M5 end-to-end test (M5-T08a): a backup package exported on machine A
// with the backup password restores every mailbox on machine B, whose master
// key differs, and the restored credentials log in to the fake IMAP servers.

const m5BackupPassword = "MySecretBackup#2026"

// m5Mailboxes are the three mailboxes machine A owns.
var m5Mailboxes = []struct{ Address, MessageID, Subject string }{
	{"migrate-one@example.com", "<m5-one@example.com>", "M5 迁移邮件一"},
	{"migrate-two@example.com", "<m5-two@example.com>", "M5 迁移邮件二"},
	{"migrate-three@example.com", "<m5-three@example.com>", "M5 迁移邮件三"},
}

func TestMilestone5BackupMigration(t *testing.T) {
	ctx := context.Background()
	machineA, machineB := newM2Env(t), newM2Env(t)
	kekA, kekB := m5MasterKeys(t)
	if bytes.Equal(kekA, kekB) {
		t.Fatal("both machines share one master key")
	}

	// Machine A: three mailboxes, one synced, one folder role changed.
	ids := make([]string, len(m5Mailboxes))
	for i, mb := range m5Mailboxes {
		box := m3StartMailbox(t, mb.Address, "custom", fakemail.Config{})
		box.Server.AddMailbox("INBOX", nil, 1)
		box.Server.AddMailbox("Projects", []string{`\HasNoChildren`}, 1)
		box.Server.AddMessage("INBOX", fakemail.Message{
			Raw:     []byte("Message-ID: " + mb.MessageID + "\r\nSubject: M5\r\n\r\n"),
			Subject: mb.Subject, From: "Sender <sender@example.com>", To: mb.Address,
			Date: "09-Nov-2026 10:00:00 +0800",
		})
		ids[i] = machineA.m3CreateAccount(t, box)
	}
	machineA.syncAccount(ids[0])
	projectsID := m5FolderByName(t, machineA, ids[0], "Projects")["id"].(string)
	patched := machineA.data(machineA.call(http.MethodPatch,
		"/api/v1/accounts/"+ids[0]+"/folders/"+projectsID,
		map[string]any{"role": "archive"}, nil), http.StatusOK)
	if folder, _ := patched["folder"].(map[string]any); folder["role"] != "archive" {
		t.Fatalf("PATCH folder = %v", patched)
	}
	exported := machineA.data(machineA.call(http.MethodPost, "/api/v1/system/backup/export",
		map[string]any{"current_password": m2AdminPassword, "backup_password": m5BackupPassword}, nil),
		http.StatusOK)
	pkg, ok := exported["package"].(map[string]any)
	if !ok || !strings.HasSuffix(exported["filename"].(string), ".unifold.enc") {
		t.Fatalf("export = %v", exported)
	}
	if raw, _ := json.Marshal(pkg); bytes.Contains(raw, []byte(m2MailboxSecret)) {
		t.Fatal("the backup package carries a plaintext credential")
	}

	// A's sealed row copied straight into B's database cannot be opened with B's key.
	m5AssertCiphertextBound(t, ctx, machineA, machineB, ids[0], kekA, kekB)

	// Machine B: restore, then every mailbox logs in and syncs its mail.
	importBody := map[string]any{"backup_password": m5BackupPassword, "package": pkg}
	restored := machineB.data(machineB.call(http.MethodPost, "/api/v1/system/backup/import",
		importBody, nil), http.StatusOK)
	if restored["imported"] != float64(3) || len(restored["skipped"].([]any)) != 0 {
		t.Fatalf("import = %v", restored)
	}
	accounts, err := machineB.repo.ListAccounts(ctx, machineB.userID)
	if err != nil || len(accounts) != 3 {
		t.Fatalf("restored accounts = %d, err %v", len(accounts), err)
	}
	byAddress := map[string]string{}
	for _, account := range accounts {
		byAddress[account.EmailAddress] = account.ID
		plain, err := crypto.OpenCredential(kekB, account.EncryptedCredential, account.EncryptedDEK)
		if err != nil || string(plain) != m2MailboxSecret {
			t.Fatalf("restored credential of %s does not open with B's key: %v", account.EmailAddress, err)
		}
	}
	for _, mb := range m5Mailboxes {
		id := byAddress[mb.Address]
		if id == "" {
			t.Fatalf("mailbox %s was not restored", mb.Address)
		}
		machineB.syncAccount(id)
		list := machineB.data(machineB.call(http.MethodGet,
			"/api/v1/messages?account_id="+id+"&folder_role=inbox", nil, nil), http.StatusOK)
		if !hasSubject(list["messages"], mb.Subject) {
			t.Fatalf("mailbox %s after restore = %v", mb.Address, list["messages"])
		}
	}
	machineB.m3WaitMessageCount(t, 3)
	if role := m5FolderByName(t, machineB, byAddress[m5Mailboxes[0].Address], "Projects")["role"]; role != "archive" {
		t.Fatalf("restored Projects role = %v, want archive", role)
	}

	// Wrong backup password, then a second import skips everything.
	wrong := map[string]any{"backup_password": "NotTheBackup#2026", "package": pkg}
	if code := m4ErrorCode(t, machineB.call(http.MethodPost, "/api/v1/system/backup/import", wrong, nil),
		http.StatusBadRequest); code != "ERR_BACKUP_DECRYPT_FAILED" {
		t.Fatalf("wrong backup password = %s", code)
	}
	again := machineB.data(machineB.call(http.MethodPost, "/api/v1/system/backup/import",
		importBody, nil), http.StatusOK)
	if again["imported"] != float64(0) || len(again["skipped"].([]any)) != 3 {
		t.Fatalf("second import = %v", again)
	}

	// Whole-database snapshot: POST with the login password and CSRF; GET is 405.
	if rec := machineB.call(http.MethodGet, "/api/v1/system/backup/snapshot", nil, nil); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET snapshot = %d, want 405", rec.Code)
	}
	snap := machineB.call(http.MethodPost, "/api/v1/system/backup/snapshot",
		map[string]any{"current_password": m2AdminPassword}, nil)
	if snap.Code != http.StatusOK || !bytes.HasPrefix(snap.Body.Bytes(), []byte("SQLite format 3\x00")) {
		t.Fatalf("snapshot = %d, %d bytes", snap.Code, snap.Body.Len())
	}

	// Audit: export on A, import and snapshot on B, and no secret in any row.
	m5AssertBackupAudit(t, machineA, "backup.export")
	m5AssertBackupAudit(t, machineB, "backup.import", "backup.snapshot")
}

// m5MasterKeys reads the two master keys newM2Env generated. Each newM2Env
// writes its key to <test temp dir>/<seq>/secrets/master.key, so the sorted
// glob yields machine A's key first.
func m5MasterKeys(t *testing.T) (kekA, kekB []byte) {
	t.Helper()
	paths, err := filepath.Glob(filepath.Join(filepath.Dir(t.TempDir()), "*", "secrets", "master.key"))
	if err != nil || len(paths) != 2 {
		t.Fatalf("master key files = %v, err %v", paths, err)
	}
	if kekA, err = config.ReadMasterKeyFile(paths[0]); err != nil {
		t.Fatalf("read key A: %v", err)
	}
	if kekB, err = config.ReadMasterKeyFile(paths[1]); err != nil {
		t.Fatalf("read key B: %v", err)
	}
	return kekA, kekB
}

// m5FolderByName returns the folder JSON of one mailbox by its remote name.
func m5FolderByName(t *testing.T, env *m2Env, accountID, name string) map[string]any {
	t.Helper()
	list := env.data(env.call(http.MethodGet, "/api/v1/accounts/"+accountID+"/folders", nil, nil), http.StatusOK)
	items, _ := list["folders"].([]any)
	for _, item := range items {
		if folder, ok := item.(map[string]any); ok && folder["remote_name"] == name {
			return folder
		}
	}
	t.Fatalf("folder %s not found in %v", name, items)
	return nil
}

// m5AssertCiphertextBound writes A's sealed credential row into B's database
// and checks that only A's master key opens it.
func m5AssertCiphertextBound(t *testing.T, ctx context.Context, a, b *m2Env, accountID string, kekA, kekB []byte) {
	t.Helper()
	src, err := a.repo.GetAccount(ctx, a.userID, accountID)
	if err != nil {
		t.Fatalf("GetAccount on A: %v", err)
	}
	copied, err := b.repo.CreateAccount(ctx, b.userID, repository.NewAccount{
		EmailAddress: "ciphertext-copy@example.com", ProviderCode: src.ProviderCode, AuthType: src.AuthType,
		IMAPHost: src.IMAPHost, IMAPPort: src.IMAPPort, IMAPSecurity: src.IMAPSecurity, IMAPUsername: src.IMAPUsername,
		SMTPHost: src.SMTPHost, SMTPPort: src.SMTPPort, SMTPSecurity: src.SMTPSecurity, SMTPUsername: src.SMTPUsername,
		EncryptedCredential: src.EncryptedCredential, EncryptedDEK: src.EncryptedDEK,
		KeyVersion: src.KeyVersion, SyncDays: src.SyncDays,
	})
	if err != nil {
		t.Fatalf("copy row into B: %v", err)
	}
	stored, err := b.repo.GetAccount(ctx, b.userID, copied.ID)
	if err != nil {
		t.Fatalf("GetAccount on B: %v", err)
	}
	if _, err := crypto.OpenCredential(kekB, stored.EncryptedCredential, stored.EncryptedDEK); err == nil {
		t.Fatal("B's master key opened A's sealed credential")
	}
	if plain, err := crypto.OpenCredential(kekA, stored.EncryptedCredential, stored.EncryptedDEK); err != nil || string(plain) != m2MailboxSecret {
		t.Fatalf("A's master key no longer opens its own row: %v", err)
	}
	if err := b.repo.DeleteAccount(ctx, b.userID, copied.ID); err != nil {
		t.Fatalf("remove copied row: %v", err)
	}
}

// m5AssertBackupAudit checks each action is audited and no audit row carries
// the backup password, the login password or a mailbox credential.
func m5AssertBackupAudit(t *testing.T, env *m2Env, actions ...string) {
	t.Helper()
	rows := env.m4AuditTrail(t)
	seen := map[string]bool{}
	for _, row := range rows {
		seen[row.Action] = true
		raw, _ := json.Marshal(row)
		secrets := []struct{ kind, value string }{
			{"backup password", m5BackupPassword},
			{"login password", m2AdminPassword},
			{"mailbox credential", m2MailboxSecret},
		}
		for _, secret := range secrets {
			if strings.Contains(string(raw), secret.value) || strings.Contains(row.DetailJSON, secret.value) {
				// Name only the action and the kind of secret; never echo the row.
				t.Fatalf("audit row %s leaks the %s", row.Action, secret.kind)
			}
		}
	}
	for _, action := range actions {
		if !seen[action] {
			t.Fatalf("audit trail misses %s", action)
		}
	}
}
