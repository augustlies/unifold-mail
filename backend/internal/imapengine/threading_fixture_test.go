package imapengine

import (
	"bytes"
	"context"
	"database/sql"
	"path/filepath"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// threadFixture is one migrated SQLite database with a user, a mailbox and an
// INBOX folder, i.e. the minimum the repository needs to store a message.
type threadFixture struct {
	repo      *repository.Repository
	sqlDB     *sql.DB
	userID    string
	accountID string
	folderID  string
}

func newThreadFixture(t *testing.T) *threadFixture {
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
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	cred, dek, _, err := crypto.SealCredential(kek, 1, []byte("app-password"))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	account, err := repo.CreateAccount(ctx, user.ID, repository.NewAccount{
		EmailAddress: "alice@163.com", DisplayName: "Personal", ProviderCode: "netease",
		IMAPHost: "imap.163.com", IMAPUsername: "alice@163.com", SyncDays: -1,
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	folders, err := repo.UpsertFolders(ctx, user.ID, account.ID, []repository.NewFolder{
		{RemoteName: "INBOX", DisplayName: "INBOX", Role: "inbox", SyncEnabled: true},
	})
	if err != nil || len(folders) != 1 {
		t.Fatalf("UpsertFolders = %+v, %v", folders, err)
	}
	return &threadFixture{repo: repo, sqlDB: database.SQLDB(),
		userID: user.ID, accountID: account.ID, folderID: folders[0].ID}
}

// threadRepo adapts the repository to ThreadRepository. The two candidate
// structs are deliberately separate types (the engine must not import the
// database package), so the adapter copies the fields the resolver reads.
type threadRepo struct{ repo *repository.Repository }

func (a threadRepo) ListThreadCandidates(ctx context.Context, userID, accountID string, limit int) ([]ThreadCandidate, error) {
	rows, err := a.repo.ListThreadCandidates(ctx, userID, accountID, limit)
	return toThreadCandidates(rows), err
}

func (a threadRepo) ListThreadCandidatesByMessageIDs(ctx context.Context, userID string, ids []string) ([]ThreadCandidate, error) {
	rows, err := a.repo.ListThreadCandidatesByMessageIDs(ctx, userID, ids)
	return toThreadCandidates(rows), err
}

func toThreadCandidates(rows []repository.ThreadCandidate) []ThreadCandidate {
	out := make([]ThreadCandidate, 0, len(rows))
	for _, row := range rows {
		out = append(out, ThreadCandidate{
			MessageID: row.MessageID, XGMThrid: row.XGMThrid, ThreadID: row.ThreadID,
			InReplyTo: row.InReplyTo, ReferencesHeader: row.ReferencesHeader,
			Subject: row.Subject, ReceivedAt: row.ReceivedAt,
		})
	}
	return out
}

// store resolves the thread of msg and inserts it, returning the stored row.
func (f *threadFixture) store(t *testing.T, msg MessageHeader, uid int64) *repository.MessageHeader {
	t.Helper()
	ctx := context.Background()
	threadID, err := ResolveThreadID(ctx, threadRepo{f.repo}, f.userID, f.accountID, &msg)
	if err != nil {
		t.Fatalf("ResolveThreadID(%q): %v", msg.Subject, err)
	}
	stored, err := f.repo.InsertMessage(ctx, f.userID, repository.MessageHeader{
		AccountID: f.accountID, FolderID: f.folderID, RemoteUID: uid,
		MessageID: msg.MessageID, XGMMsgID: msg.XGMMsgID, XGMThrid: msg.XGMThrid,
		ThreadID: threadID, InReplyTo: msg.InReplyTo,
		ReferencesHeader: msg.ReferencesHeader, Subject: msg.Subject,
		FromName: "张三", FromAddress: "zhangsan@163.com",
		ToJSON:  `[{"name":"李四","address":"lisi@163.com"}]`,
		Snippet: "摘要", ReceivedAt: msg.ReceivedAt,
	})
	if err != nil {
		t.Fatalf("InsertMessage(%q): %v", msg.Subject, err)
	}
	return stored
}
