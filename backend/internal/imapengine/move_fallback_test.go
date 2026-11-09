package imapengine

import (
	"bytes"
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// The three server capability profiles of docs/DECISIONS.md D-15.
var moveFallbackProfiles = []struct {
	name  string
	cfg   fakemail.Config
	level MoveLevel
}{
	{name: "move", cfg: fakemail.Config{}, level: MoveLevelMove},
	{name: "uidplus", cfg: fakemail.Config{NoMove: true}, level: MoveLevelUIDPlus},
	{name: "expunge", cfg: fakemail.Config{NoMove: true, NoUIDPlus: true}, level: MoveLevelExpunge},
}

// moveFixture is one migrated database, one fake mailbox and the executor that
// replays the queued actions against it.
type moveFixture struct {
	repo     *repository.Repository
	sqlDB    *sql.DB
	userID   string
	account  *repository.Account
	server   *fakemail.Server
	manager  *AccountConnManager
	executor *ActionExecutor
}

func newMoveFixture(t *testing.T, cfg fakemail.Config) *moveFixture {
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
	repo := repository.New(database.SQLDB())
	user, err := repo.CreateUser(ctx, "alice", "argon2-hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}
	cred, dek, _, err := crypto.SealCredential(bytes.Repeat([]byte{7}, crypto.KeySize), 1, []byte("app-password"))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	if cfg.Username == "" {
		cfg.Username = "alice@example.com"
	}
	if cfg.Password == "" {
		cfg.Password = "app-password"
	}
	account, err := repo.CreateAccount(ctx, user.ID, repository.NewAccount{
		EmailAddress: "alice@example.com", DisplayName: "Mail", ProviderCode: "custom",
		IMAPHost: "127.0.0.1", IMAPUsername: cfg.Username,
		SMTPHost: "127.0.0.1", SMTPUsername: cfg.Username, SyncDays: -1,
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	server, err := fakemail.New(cfg)
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })

	connCfg := syncConnConfig(t, server)
	connCfg.UserID, connCfg.AccountID = user.ID, account.ID
	connCfg.EmailAddress, connCfg.IMAPUsername = "alice@example.com", cfg.Username
	manager := NewAccountConnManager(connCfg, ConnManagerOptions{WorkerIdle: 2 * time.Second})
	manager.Start()
	t.Cleanup(func() { _ = manager.Close() })
	return &moveFixture{repo: repo, sqlDB: database.SQLDB(), userID: user.ID,
		account: account, server: server, manager: manager,
		executor: NewActionExecutor(repo, manager, account)}
}

func (f *moveFixture) seedMailbox(t *testing.T, n int) []uint32 {
	t.Helper()
	f.server.AddMailbox("INBOX", nil, 1)
	f.server.AddMailbox("Archive", []string{`\Archive`}, 1)
	f.server.AddMailbox("Trash", []string{`\Trash`}, 1)
	uids := make([]uint32, 0, n)
	for i := 0; i < n; i++ {
		uids = append(uids, f.server.AddMessage("INBOX", fakemail.Message{
			Subject: "invoice", From: "billing@example.com", To: "alice@example.com",
			Raw: []byte("Subject: invoice\r\n\r\nbody\r\n"),
		}))
	}
	return uids
}

func (f *moveFixture) syncFolders(t *testing.T) map[string]repository.Folder {
	t.Helper()
	worker := NewSyncWorker(f.repo, f.manager, f.account)
	if err := worker.SyncAccount(context.Background(), f.userID, f.account.ID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}
	folders, err := f.repo.ListFoldersByAccount(context.Background(), f.userID, f.account.ID)
	if err != nil {
		t.Fatalf("ListFoldersByAccount: %v", err)
	}
	byName := make(map[string]repository.Folder, len(folders))
	for _, folder := range folders {
		byName[folder.RemoteName] = folder
	}
	return byName
}

func (f *moveFixture) messageIDs(t *testing.T, folderID string) []string {
	t.Helper()
	rows, err := f.sqlDB.Query(
		`SELECT id FROM messages WHERE user_id = ? AND folder_id = ? ORDER BY remote_uid`,
		f.userID, folderID)
	if err != nil {
		t.Fatalf("query messages: %v", err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("scan message: %v", err)
		}
		ids = append(ids, id)
	}
	return ids
}

func (f *moveFixture) hasRemoteFlag(t *testing.T, mailbox string, uid uint32, flag string) bool {
	t.Helper()
	box := f.server.Mailbox(mailbox)
	if box == nil {
		t.Fatalf("mailbox %q not found", mailbox)
	}
	for _, msg := range box.Messages {
		if msg.UID == uid {
			for _, got := range msg.Flags {
				if got == flag {
					return true
				}
			}
			return false
		}
	}
	t.Fatalf("uid %d not found in %s", uid, mailbox)
	return false
}

func (f *moveFixture) remoteUIDs(t *testing.T, mailbox string) []uint32 {
	t.Helper()
	box := f.server.Mailbox(mailbox)
	if box == nil {
		t.Fatalf("mailbox %q not found", mailbox)
	}
	uids := make([]uint32, 0, len(box.Messages))
	for _, msg := range box.Messages {
		uids = append(uids, msg.UID)
	}
	return uids
}

func (f *moveFixture) runActions(t *testing.T) int {
	t.Helper()
	done, err := f.executor.RunPendingActions(context.Background(), f.userID, f.account.ID)
	if err != nil {
		t.Fatalf("RunPendingActions: %v", err)
	}
	return done
}

func (f *moveFixture) pendingActions(t *testing.T) []repository.SyncAction {
	t.Helper()
	actions, err := f.repo.ListSyncActions(context.Background(), f.userID, f.account.ID, 0)
	if err != nil {
		t.Fatalf("ListSyncActions: %v", err)
	}
	return actions
}

// TestMoveFallbackProfiles proves that archiving, trashing and flag syncing work
// on all three server capability profiles.
func TestMoveFallbackProfiles(t *testing.T) {
	for _, profile := range moveFallbackProfiles {
		t.Run(profile.name, func(t *testing.T) {
			ctx := context.Background()
			f := newMoveFixture(t, profile.cfg)
			uids := f.seedMailbox(t, 3)
			folders := f.syncFolders(t)
			inbox, archive, trash := folders["INBOX"], folders["Archive"], folders["Trash"]
			ids := f.messageIDs(t, inbox.ID)
			if len(ids) != 3 {
				t.Fatalf("INBOX holds %d local messages, want 3", len(ids))
			}
			for _, op := range []struct {
				ids    []string
				action string
				target string
			}{
				{ids[:1], repository.ActionMarkRead, ""},
				{ids[:1], repository.ActionMarkAnswered, ""},
				{ids[1:2], repository.ActionStar, ""},
				{ids[2:], repository.ActionArchive, archive.ID},
			} {
				if err := f.repo.ApplyBatchAction(ctx, f.userID, op.ids, op.action, op.target); err != nil {
					t.Fatalf("ApplyBatchAction %s: %v", op.action, err)
				}
			}
			if done := f.runActions(t); done != 4 || len(f.pendingActions(t)) != 0 {
				t.Fatalf("delivered %d actions, pending %+v", done, f.pendingActions(t))
			}
			if !f.hasRemoteFlag(t, "INBOX", uids[0], `\Seen`) || !f.hasRemoteFlag(t, "INBOX", uids[0], `\Answered`) || !f.hasRemoteFlag(t, "INBOX", uids[1], `\Flagged`) {
				t.Fatalf("remote flags not synced on INBOX")
			}
			if len(f.remoteUIDs(t, "Archive")) != 1 || len(f.remoteUIDs(t, "INBOX")) != 2 {
				t.Fatalf("Archive=%v INBOX=%v", f.remoteUIDs(t, "Archive"), f.remoteUIDs(t, "INBOX"))
			}
			if err := f.repo.ApplyBatchAction(ctx, f.userID, ids[1:2], repository.ActionTrash, trash.ID); err != nil {
				t.Fatalf("ApplyBatchAction TRASH: %v", err)
			}
			if done := f.runActions(t); done != 1 || len(f.remoteUIDs(t, "Trash")) != 1 || len(f.remoteUIDs(t, "INBOX")) != 1 {
				t.Fatalf("done=%d Trash=%v INBOX=%v", done, f.remoteUIDs(t, "Trash"), f.remoteUIDs(t, "INBOX"))
			}
		})
	}
}

// TestMoveFallbackLevelSelection checks the level each capability profile picks
// and that the Level 3 guard skips the global EXPUNGE when another client has
// already marked a message \Deleted.
func TestMoveFallbackLevelSelection(t *testing.T) {
	for _, profile := range moveFallbackProfiles {
		t.Run(profile.name, func(t *testing.T) {
			f := newMoveFixture(t, profile.cfg)
			uids := f.seedMailbox(t, 1)
			f.server.AddMailbox("Archive", []string{`\Archive`}, 1)
			foreign := f.server.AddMessage("INBOX", fakemail.Message{
				Subject: "other client", Flags: []string{`\Deleted`},
				Raw: []byte("Subject: other client\r\n\r\n"),
			})
			var uidSet imap.UIDSet
			uidSet.AddNum(imap.UID(uids[0]))

			var result *MoveResult
			err := f.manager.WithWorker(context.Background(), func(client *imapclient.Client) error {
				if _, err := client.Select("INBOX", selectOptions(client)).Wait(); err != nil {
					return err
				}
				moved, err := MoveMessagesWithFallback(context.Background(), client, uidSet, "INBOX", "Archive")
				result = moved
				return err
			})
			if err != nil {
				t.Fatalf("MoveMessagesWithFallback: %v", err)
			}
			if result == nil || result.Level != profile.level {
				t.Fatalf("level = %v, want %v", result, profile.level)
			}
			if got := f.remoteUIDs(t, "Archive"); len(got) != 1 {
				t.Fatalf("Archive holds %v, want the moved message", got)
			}
			inbox := f.remoteUIDs(t, "INBOX")
			if profile.level == MoveLevelExpunge {
				if result.Expunged || len(inbox) != 2 || !f.hasRemoteFlag(t, "INBOX", uids[0], `\Deleted`) {
					t.Fatalf("Level 3 expunged=%v inbox=%v", result.Expunged, inbox)
				}
				return
			}
			if !result.Expunged || len(inbox) != 1 || inbox[0] != foreign {
				t.Fatalf("level %v expunged=%v inbox=%v, want [%d]", result.Level, result.Expunged, inbox, foreign)
			}
		})
	}
}

// TestMoveFallbackDeletePermanently checks that DELETE_PERMANENTLY clears the
// message on every profile and keeps a foreign \Deleted message on Level 3.
func TestMoveFallbackDeletePermanently(t *testing.T) {
	for _, profile := range moveFallbackProfiles {
		t.Run(profile.name, func(t *testing.T) {
			ctx := context.Background()
			f := newMoveFixture(t, profile.cfg)
			uids := f.seedMailbox(t, 1)
			foreign := f.server.AddMessage("INBOX", fakemail.Message{
				Subject: "other client", Flags: []string{`\Deleted`},
				Raw: []byte("Subject: other client\r\n\r\n"),
			})
			folders := f.syncFolders(t)
			ids := f.messageIDs(t, folders["INBOX"].ID)
			if err := f.repo.ApplyBatchAction(ctx, f.userID, ids[:1], repository.ActionDeletePermanently, ""); err != nil {
				t.Fatalf("ApplyBatchAction DELETE_PERMANENTLY: %v", err)
			}
			if done := f.runActions(t); done != 1 {
				t.Fatalf("delivered %d actions, want 1", done)
			}
			inbox := f.remoteUIDs(t, "INBOX")
			if profile.level == MoveLevelExpunge {
				if len(inbox) != 2 || !f.hasRemoteFlag(t, "INBOX", uids[0], `\Deleted`) {
					t.Fatalf("INBOX holds %v, want both kept with \\Deleted", inbox)
				}
				return
			}
			if len(inbox) != 1 || inbox[0] != foreign {
				t.Fatalf("INBOX holds %v, want only the foreign message %d", inbox, foreign)
			}
		})
	}
}

// TestMoveFallbackFailureAndIsolation checks failed action retry and isolation.
func TestMoveFallbackFailureAndIsolation(t *testing.T) {
	ctx := context.Background()
	f := newMoveFixture(t, fakemail.Config{})
	f.seedMailbox(t, 1)
	folders := f.syncFolders(t)
	ids := f.messageIDs(t, folders["INBOX"].ID)
	if err := f.repo.ApplyBatchAction(ctx, f.userID, ids, repository.ActionArchive, folders["Trash"].ID); err != nil {
		t.Fatalf("ApplyBatchAction ARCHIVE: %v", err)
	}
	if _, err := f.sqlDB.Exec(`UPDATE sync_actions SET target_remote_folder = 'Missing' WHERE user_id = ?`, f.userID); err != nil {
		t.Fatalf("rewrite target folder: %v", err)
	}
	if done := f.runActions(t); done != 0 {
		t.Fatalf("delivered %d actions, want 0", done)
	}
	actions := f.pendingActions(t)
	if len(actions) != 1 || actions[0].Status != repository.SyncActionFailed || actions[0].RetryCount != 1 || actions[0].LastError == "" {
		t.Fatalf("actions = %+v, want 1 failed action with retry_count=1", actions)
	}
	if _, err := f.executor.RunPendingActions(ctx, "user-other", f.account.ID); err == nil {
		t.Fatalf("RunPendingActions accepted a foreign user id")
	}
}
