package imapengine

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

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

func TestThreadZstdBodyRoundTrip(t *testing.T) {
	ctx := context.Background()
	f := newThreadFixture(t)
	msg := f.store(t, MessageHeader{MessageID: "body@example.com", Subject: "增值税电子普通发票"}, 1)

	// A body that compresses well: repeated Chinese invoice boilerplate.
	plain := strings.Repeat("增值税电子普通发票 价税合计 人民币壹佰元整 开票日期 2026-11-08\n", 400)
	html := "<html><body><p>" + strings.Repeat("劳务合同 甲方 乙方 ", 300) + "</p></body></html>"

	if _, _, found, err := f.repo.GetMessageBody(ctx, f.userID, msg.ID); err != nil || found {
		t.Fatalf("GetMessageBody before save = found %v, err %v", found, err)
	}
	if err := f.repo.SaveMessageBody(ctx, f.userID, msg.ID, plain, html); err != nil {
		t.Fatalf("SaveMessageBody: %v", err)
	}

	gotPlain, gotHTML, found, err := f.repo.GetMessageBody(ctx, f.userID, msg.ID)
	if err != nil || !found {
		t.Fatalf("GetMessageBody = found %v, err %v", found, err)
	}
	if gotPlain != plain || gotHTML != html {
		t.Fatalf("round trip mismatch: plain %d/%d bytes, html %d/%d bytes",
			len(gotPlain), len(plain), len(gotHTML), len(html))
	}

	// The stored blobs must be zstd frames and must actually be smaller.
	var plainBlob, htmlBlob []byte
	var compression string
	if err := f.sqlDB.QueryRowContext(ctx,
		`SELECT compression, body_plain_zstd, body_html_zstd FROM message_bodies
		 WHERE user_id = ? AND message_id = ?`, f.userID, msg.ID).
		Scan(&compression, &plainBlob, &htmlBlob); err != nil {
		t.Fatalf("read message_bodies: %v", err)
	}
	if compression != "zstd" {
		t.Fatalf("compression = %q, want zstd", compression)
	}
	if !bytes.HasPrefix(plainBlob, []byte{0x28, 0xb5, 0x2f, 0xfd}) {
		t.Fatalf("stored plain body is not a zstd frame: %x", plainBlob[:4])
	}
	if len(plainBlob) >= len(plain)/2 {
		t.Fatalf("zstd must shrink the repetitive body: %d -> %d bytes", len(plain), len(plainBlob))
	}
	if ratio := float64(len(plain)) / float64(len(plainBlob)); ratio < 5 {
		t.Fatalf("compression ratio %.1fx is below the expected 5x", ratio)
	}

	// body_fetched flips to 1 and the plain text lands in the FTS index.
	stored, err := f.repo.GetMessage(ctx, f.userID, msg.ID)
	if err != nil || !stored.BodyFetched {
		t.Fatalf("body_fetched = %v, err %v", stored.BodyFetched, err)
	}
	var hits int
	if err := f.sqlDB.QueryRowContext(ctx,
		`SELECT count(*) FROM messages_fts WHERE messages_fts MATCH ?`, "增值税电子普通发票").
		Scan(&hits); err != nil {
		t.Fatalf("query messages_fts: %v", err)
	}
	if hits != 1 {
		t.Fatalf("messages_fts hits = %d, want 1", hits)
	}

	// Saving again replaces the index row instead of duplicating it.
	if err := f.repo.SaveMessageBody(ctx, f.userID, msg.ID, "劳务合同 已更新", ""); err != nil {
		t.Fatalf("second SaveMessageBody: %v", err)
	}
	if err := f.sqlDB.QueryRowContext(ctx,
		`SELECT count(*) FROM messages_fts WHERE messages_fts MATCH ?`, "劳务合同").
		Scan(&hits); err != nil || hits != 1 {
		t.Fatalf("messages_fts after re-save = %d, %v", hits, err)
	}
	if plain, html, found, err := f.repo.GetMessageBody(ctx, f.userID, msg.ID); err != nil ||
		!found || plain != "劳务合同 已更新" || html != "" {
		t.Fatalf("re-saved body = %q/%q found %v err %v", plain, html, found, err)
	}
}

func TestThreadBodyIsolationAndValidation(t *testing.T) {
	ctx := context.Background()
	f := newThreadFixture(t)
	msg := f.store(t, MessageHeader{MessageID: "iso@example.com", Subject: "合同"}, 1)
	if err := f.repo.SaveMessageBody(ctx, f.userID, msg.ID, "机密正文", ""); err != nil {
		t.Fatalf("SaveMessageBody: %v", err)
	}
	bob, err := f.repo.CreateUser(ctx, "bob", "argon2-hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser(bob): %v", err)
	}
	if _, _, found, err := f.repo.GetMessageBody(ctx, bob.ID, msg.ID); err != nil || found {
		t.Fatalf("bob must not read alice's body: found %v, err %v", found, err)
	}
	if err := f.repo.SaveMessageBody(ctx, bob.ID, msg.ID, "篡改", ""); !errors.Is(err, repository.ErrNotFound) {
		t.Fatalf("bob SaveMessageBody error = %v, want ErrNotFound", err)
	}
	if err := f.repo.SaveMessageBody(ctx, "", msg.ID, "x", ""); !errors.Is(err, repository.ErrInvalidArgument) {
		t.Fatalf("empty user error = %v, want ErrInvalidArgument", err)
	}
	if _, _, _, err := f.repo.GetMessageBody(ctx, f.userID, ""); !errors.Is(err, repository.ErrInvalidArgument) {
		t.Fatalf("empty message error = %v, want ErrInvalidArgument", err)
	}
}

func TestThreadGmailThridMerge(t *testing.T) {
	f := newThreadFixture(t)
	first := f.store(t, MessageHeader{
		MessageID: "gm-1@mail.gmail.com", XGMThrid: "1800000000000000001",
		Subject: "Quarterly report", ReceivedAt: time.Now().UnixMilli(),
	}, 1)
	// A different subject and no reference chain: only X-GM-THRID can merge it.
	second := f.store(t, MessageHeader{
		MessageID: "gm-2@mail.gmail.com", XGMThrid: "1800000000000000001",
		Subject: "Re: something else entirely", ReceivedAt: time.Now().UnixMilli(),
	}, 2)
	if first.ThreadID != second.ThreadID {
		t.Fatalf("X-GM-THRID must merge: %q != %q", first.ThreadID, second.ThreadID)
	}
	// A different Gmail thread stays separate. The subject is unrelated too, so
	// the subject fallback cannot merge it either.
	other := f.store(t, MessageHeader{
		MessageID: "gm-3@mail.gmail.com", XGMThrid: "1800000000000000002",
		Subject: "Unrelated subject", ReceivedAt: time.Now().UnixMilli(),
	}, 3)
	if other.ThreadID == first.ThreadID {
		t.Fatalf("distinct X-GM-THRID must not merge: %q", other.ThreadID)
	}
	// The resolved id is a UUID v7.
	if len(first.ThreadID) != 36 || first.ThreadID[14] != '7' {
		t.Fatalf("thread id %q is not a UUID v7", first.ThreadID)
	}
}

func TestThreadReferenceChainMerge(t *testing.T) {
	f := newThreadFixture(t)
	now := time.Now().UnixMilli()
	root := f.store(t, MessageHeader{
		MessageID: "root@example.com", Subject: "合同评审", ReceivedAt: now,
	}, 1)
	reply := f.store(t, MessageHeader{
		MessageID: "reply@example.com", Subject: "Re: 合同评审",
		InReplyTo: "<root@example.com>", ReceivedAt: now,
	}, 2)
	deep := f.store(t, MessageHeader{
		MessageID: "deep@example.com", Subject: "Re: Re: 合同评审",
		ReferencesHeader: "<root@example.com> <reply@example.com>", ReceivedAt: now,
	}, 3)
	if reply.ThreadID != root.ThreadID || deep.ThreadID != root.ThreadID {
		t.Fatalf("reference chain must merge: %q / %q / %q",
			root.ThreadID, reply.ThreadID, deep.ThreadID)
	}
	// A reply whose parent is unknown falls back to the subject window.
	orphan := f.store(t, MessageHeader{
		MessageID: "orphan@example.com", Subject: "回复：合同评审",
		InReplyTo: "<missing@example.com>", ReceivedAt: now,
	}, 4)
	if orphan.ThreadID != root.ThreadID {
		t.Fatalf("orphan reply must fall back to the subject: %q != %q",
			orphan.ThreadID, root.ThreadID)
	}
	// A message with no identifiers at all starts a new thread.
	lonely := f.store(t, MessageHeader{Subject: "无关话题", ReceivedAt: now}, 5)
	if lonely.ThreadID == root.ThreadID {
		t.Fatalf("unrelated message must not merge: %q", lonely.ThreadID)
	}
}

// dayMillis is one day in the millisecond timestamps the schema stores.
const dayMillis = 24 * 3600 * 1000

func TestThreadChineseSubjectWindow(t *testing.T) {
	f := newThreadFixture(t)
	now := time.Now().UnixMilli()
	base := f.store(t, MessageHeader{Subject: "关于发票的通知", ReceivedAt: now}, 1)

	for _, subject := range []string{
		"回复：关于发票的通知", "答复: 关于发票的通知", "转发：关于发票的通知",
		"RE: 关于发票的通知", "Fwd: 关于发票的通知", "回复[2]：关于发票的通知",
		"Re: Fwd: 回复：关于发票的通知",
	} {
		merged := f.store(t, MessageHeader{Subject: subject, ReceivedAt: now}, int64(len(subject)+10))
		if merged.ThreadID != base.ThreadID {
			t.Fatalf("subject %q must merge into %q, got %q", subject, base.ThreadID, merged.ThreadID)
		}
	}

	// Six days later still merges; a reply more than seven days away from every
	// stored message must not.
	sixDays := f.store(t, MessageHeader{
		Subject: "回复：关于发票的通知", ReceivedAt: now + 6*dayMillis,
	}, 100)
	if sixDays.ThreadID != base.ThreadID {
		t.Fatalf("a reply within 7 days must merge: %q != %q", sixDays.ThreadID, base.ThreadID)
	}
	eightDays := f.store(t, MessageHeader{
		Subject: "回复：关于发票的通知", ReceivedAt: now + 20*dayMillis,
	}, 101)
	if eightDays.ThreadID == base.ThreadID {
		t.Fatalf("a reply older than 7 days must not merge: %q", eightDays.ThreadID)
	}
}

func TestThreadSubjectNormalization(t *testing.T) {
	cases := map[string]string{
		"Re: 合同":            "合同",
		"回复：合同":             "合同",
		"答复: 合同":            "合同",
		"转发：合同":             "合同",
		"Fwd: 合同":           "合同",
		"FW: 合同":            "合同",
		"回复[3]：合同":          "合同",
		"Re: Fwd: 回复： 合同 ":  "合同",
		"  GitHub   Alert ": "github alert",
		"":                  "",
		"Re:":               "",
	}
	for in, want := range cases {
		if got := NormalizeThreadSubject(in); got != want {
			t.Fatalf("NormalizeThreadSubject(%q) = %q, want %q", in, got, want)
		}
	}
	ids := ReferenceMessageIDs("<a@x> <b@x>", "<b@x> <c@x>")
	if strings.Join(ids, ",") != "a@x,b@x,c@x" {
		t.Fatalf("ReferenceMessageIDs = %v", ids)
	}
	if got := ReferenceMessageIDs("", ""); len(got) != 0 {
		t.Fatalf("empty headers must yield no ids: %v", got)
	}
	if got := NormalizeMessageID(" <a@x> (comment)"); got != "a@x" {
		t.Fatalf("NormalizeMessageID = %q", got)
	}
}

func TestThreadResolveErrors(t *testing.T) {
	ctx := context.Background()
	f := newThreadFixture(t)
	if _, err := ResolveThreadID(ctx, nil, f.userID, f.accountID, &MessageHeader{}); err == nil {
		t.Fatal("a nil repository must be rejected")
	}
	if _, err := ResolveThreadID(ctx, threadRepo{f.repo}, "", f.accountID, &MessageHeader{}); err == nil {
		t.Fatal("an empty user id must be rejected")
	}
	if _, err := ResolveThreadID(ctx, threadRepo{f.repo}, f.userID, f.accountID, nil); err == nil {
		t.Fatal("a nil message must be rejected")
	}
}
