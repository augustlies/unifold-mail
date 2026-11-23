package smtpengine

import (
	"bytes"
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// fakeServerAppender adapts fakemail.Server to SentAppender.
type fakeServerAppender struct {
	server *fakemail.Server
}

func (a *fakeServerAppender) AppendToMailbox(ctx context.Context, _, _, mailbox string, flags []string, raw []byte) (int64, error) {
	uid, err := a.server.AppendToMailbox(ctx, mailbox, flags, raw)
	return int64(uid), err
}

func TestShouldSkipImapAppend(t *testing.T) {
	cases := []struct {
		provider string
		host     string
		want     bool
	}{
		{"gmail", "smtp.gmail.com", true},
		{"qq", "smtp.qq.com", true},
		{"tencent_exmail", "smtp.exmail.qq.com", false},
		{"custom", "smtp.exmail.qq.com", false},
		{"outlook", "smtp.office365.com", true},
		{"custom", "smtp.gmail.com", true},
		{"custom", "smtp-mail.outlook.com", true},
		{"netease", "smtp.163.com", false},
		{"163", "smtp.163.com", false},
		{"126", "smtp.126.com", false},
		{"yeah", "smtp.yeah.net", false},
		{"netease_qiye", "smtp.qiye.163.com", false},
		{"icloud", "smtp.mail.me.com", false},
		{"aliyun", "smtp.aliyun.com", false},
		{"custom", "mail.school.edu.cn", false},
		{"custom", "", false},
	}
	for _, tc := range cases {
		if got := ShouldSkipImapAppend(tc.provider, tc.host); got != tc.want {
			t.Fatalf("ShouldSkipImapAppend(%q, %q) = %v, want %v", tc.provider, tc.host, got, tc.want)
		}
	}
}

func TestHandleSentCopySkipsAppendForGmailAndQQ(t *testing.T) {
	ctx := context.Background()
	server := newFakeServer(t)
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)

	for _, provider := range []struct {
		code string
		host string
	}{
		{"gmail", "smtp.gmail.com"},
		{"qq", "smtp.qq.com"},
	} {
		accID := "acc-" + provider.code
		account := newTestAccount(t, kek, accID, testFromEmail, provider.code, provider.host)
		folders := &fakeFolders{
			folders: []repository.Folder{
				{ID: "fld-sent-" + provider.code, UserID: testUserID, AccountID: accID, RemoteName: testSentBox, Role: "sent"},
			},
		}
		puller := &fakePuller{}
		local := &fakeLocal{}
		handler := NewSentCopyHandler(SentCopyOptions{
			Store:    folders,
			Appender: &fakeServerAppender{server: server},
			Local:    local,
			Puller:   puller,
			Delay:    -1,
		})

		raw := []byte("Subject: Test\r\n\r\nHello\r\n")
		if err := handler.HandleSentCopy(ctx, testUserID, account, raw); err != nil {
			t.Fatalf("HandleSentCopy(%s): %v", provider.code, err)
		}
		if server.AppendCount() != 0 {
			t.Fatalf("%s triggered %d IMAP APPEND commands, want 0", provider.code, server.AppendCount())
		}
		if local.count != 0 {
			t.Fatalf("%s stored %d local copies directly, want 0", provider.code, local.count)
		}
		pulled := puller.pulled()
		if len(pulled) != 1 || pulled[0] != "fld-sent-"+provider.code {
			t.Fatalf("%s pulled folders = %v, want [fld-sent-%s]", provider.code, pulled, provider.code)
		}
	}
}

func TestHandleSentCopyAppendsForNetEaseAndCustom(t *testing.T) {
	ctx := context.Background()
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)

	for _, provider := range []struct {
		code string
		host string
	}{
		{"netease", "smtp.163.com"},
		{"custom", "mail.university.edu.cn"},
		{"tencent_exmail", "smtp.exmail.qq.com"},
	} {
		server := newFakeServer(t)
		server.AddMailbox(testSentBox, []string{`\Sent`}, 1)
		accID := "acc-" + provider.code
		account := newTestAccount(t, kek, accID, testFromEmail, provider.code, provider.host)
		folders := &fakeFolders{
			folders: []repository.Folder{
				{ID: "fld-sent-" + provider.code, UserID: testUserID, AccountID: accID, RemoteName: testSentBox, Role: "sent"},
			},
		}
		puller := &fakePuller{}
		local := &fakeLocal{}
		handler := NewSentCopyHandler(SentCopyOptions{
			Store:    folders,
			Appender: &fakeServerAppender{server: server},
			Local:    local,
			Puller:   puller,
			Delay:    -1,
		})

		raw := []byte("Subject: Manual Copy\r\n\r\nBody\r\n")
		if err := handler.HandleSentCopy(ctx, testUserID, account, raw); err != nil {
			t.Fatalf("HandleSentCopy(%s): %v", provider.code, err)
		}
		if server.AppendCount() != 1 {
			t.Fatalf("%s AppendCount = %d, want 1", provider.code, server.AppendCount())
		}
		appended := server.AppendedMessages()[0]
		if appended.Mailbox != testSentBox {
			t.Fatalf("%s appended mailbox = %q, want %q", provider.code, appended.Mailbox, testSentBox)
		}
		if len(appended.Flags) != 1 || appended.Flags[0] != `\Seen` {
			t.Fatalf("%s appended flags = %v, want [\\Seen]", provider.code, appended.Flags)
		}
		if !bytes.Equal(appended.Data, raw) {
			t.Fatalf("%s appended data = %q, want %q", provider.code, appended.Data, raw)
		}
		if local.count != 1 {
			t.Fatalf("%s local.count = %d, want 1", provider.code, local.count)
		}
		if len(puller.pulled()) != 0 {
			t.Fatalf("%s unexpectedly triggered puller: %v", provider.code, puller.pulled())
		}
	}
}

func TestHandleSentCopyValidationAndErrors(t *testing.T) {
	ctx := context.Background()
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	account := newTestAccount(t, kek, "acc-1", testFromEmail, "netease", "smtp.163.com")
	handler := NewSentCopyHandler(SentCopyOptions{
		Store: &fakeFolders{},
		Delay: -1,
	})

	if err := handler.HandleSentCopy(ctx, "other-user", account, []byte("hi")); !errors.Is(err, repository.ErrNotFound) {
		t.Fatalf("foreign user err = %v, want ErrNotFound", err)
	}
	if err := handler.HandleSentCopy(ctx, testUserID, account, nil); !errors.Is(err, repository.ErrInvalidArgument) {
		t.Fatalf("empty raw err = %v, want ErrInvalidArgument", err)
	}
	if err := handler.HandleSentCopy(ctx, testUserID, account, []byte("hi")); !errors.Is(err, ErrSentFolderMissing) {
		t.Fatalf("missing sent folder err = %v, want ErrSentFolderMissing", err)
	}
}

func TestHandleSentCopyWithWorkerAppenderAndSQLite(t *testing.T) {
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
	user, err := repo.CreateUser(ctx, "alice", "hash", repository.RoleMember)
	if err != nil {
		t.Fatalf("CreateUser: %v", err)
	}

	server := newFakeServer(t)
	server.AddMailbox(testSentBox, []string{`\Sent`}, 1)
	imapHost, imapPort, err := splitHostPort(server.IMAPAddr())
	if err != nil {
		t.Fatalf("split IMAPAddr: %v", err)
	}
	smtpHost, smtpPort := smtpHostPort(t, server)

	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	cred, dek, _, err := crypto.SealCredential(kek, 1, []byte(testPassword))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}
	account, err := repo.CreateAccount(ctx, user.ID, repository.NewAccount{
		EmailAddress: testFromEmail, DisplayName: "Alice", ProviderCode: "netease",
		IMAPHost: imapHost, IMAPPort: imapPort, IMAPSecurity: "none", IMAPUsername: testFromEmail,
		SMTPHost: smtpHost, SMTPPort: smtpPort, SMTPSecurity: "none", SMTPUsername: testFromEmail,
		EncryptedCredential: cred, EncryptedDEK: dek, KeyVersion: 1,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	folders, err := repo.UpsertFolders(ctx, user.ID, account.ID, []repository.NewFolder{
		{RemoteName: testSentBox, DisplayName: "已发送", Role: "sent", SyncEnabled: true},
	})
	if err != nil || len(folders) != 1 {
		t.Fatalf("UpsertFolders: %v, len=%d", err, len(folders))
	}

	mgr := imapengine.NewAccountConnManager(imapengine.AccountConnConfig{
		UserID: user.ID, AccountID: account.ID, EmailAddress: account.EmailAddress,
		IMAPHost: imapHost, IMAPPort: imapPort, IMAPSecurity: "none",
		IMAPUsername: testFromEmail, Credential: testPassword,
	}, imapengine.ConnManagerOptions{})
	t.Cleanup(func() { _ = mgr.Close() })

	sender := NewSender(repo, repo, kek)
	origMsg, err := repo.InsertMessage(ctx, user.ID, repository.MessageHeader{
		AccountID: account.ID, FolderID: folders[0].ID, RemoteUID: 100,
		MessageID: "orig-rfc-id@example.org", ThreadID: "thread-conv-1",
		ReferencesHeader: "<root-id@example.org>", Subject: "季度汇总",
		FromAddress: "bob@example.org", ToJSON: "[]", CcJSON: "[]", BccJSON: "[]", ReplyToJSON: "[]",
	})
	if err != nil {
		t.Fatalf("InsertMessage(orig): %v", err)
	}
	if err := repo.UpdateFolderSyncState(ctx, user.ID, folders[0].ID, 1, 1, 0); err != nil {
		t.Fatalf("UpdateFolderSyncState: %v", err)
	}
	res, err := sender.SendEmail(ctx, user.ID, SendRequest{
		AccountID: account.ID,
		To:        []string{"bob@example.org"},
		Subject:   "Re: 网易已发送副本测试",
		BodyText:  "纯文本内容",
		BodyHTML:  "<p>HTML内容</p>",
		InReplyToMessageID: origMsg.ID,
	})
	if err != nil {
		t.Fatalf("SendEmail: %v", err)
	}
	rawStr := string(res.Raw)
	if !strings.Contains(rawStr, "In-Reply-To: <orig-rfc-id@example.org>") {
		t.Fatalf("reply missing RFC 5322 In-Reply-To:\n%s", rawStr)
	}
	if !strings.Contains(rawStr, "References: <root-id@example.org> <orig-rfc-id@example.org>") {
		t.Fatalf("reply missing chained References:\n%s", rawStr)
	}
	updatedOrig, err := repo.GetMessage(ctx, user.ID, origMsg.ID)
	if err != nil || !updatedOrig.IsAnswered {
		t.Fatalf("orig message IsAnswered = %v, err = %v", updatedOrig.IsAnswered, err)
	}
	actions, err := repo.ListSyncActions(ctx, user.ID, account.ID, 10)
	if err != nil || len(actions) != 1 || actions[0].MessageID != origMsg.ID {
		t.Fatalf("sync_actions = %+v, err = %v", actions, err)
	}

	handler := NewSentCopyHandler(SentCopyOptions{
		Store:    repo,
		Appender: &WorkerAppender{Managers: map[string]imapengine.BodyFetcher{account.ID: mgr}},
		Delay:    -1,
	})
	if err := handler.HandleSentCopy(ctx, user.ID, account, res.Raw); err != nil {
		t.Fatalf("HandleSentCopy: %v", err)
	}
	res2, err := sender.SendEmail(ctx, user.ID, SendRequest{
		AccountID: account.ID, To: []string{"bob@example.org"}, Subject: "第二封信", BodyText: "第二封",
	})
	if err != nil {
		t.Fatalf("SendEmail(2): %v", err)
	}
	if err := handler.HandleSentCopy(ctx, user.ID, account, res2.Raw); err != nil {
		t.Fatalf("HandleSentCopy(2): %v", err)
	}
	if server.AppendCount() != 2 {
		t.Fatalf("AppendCount = %d, want 2", server.AppendCount())
	}

	list, err := repo.ListMessages(ctx, user.ID, repository.MessageFilter{
		AccountID: account.ID, FolderID: folders[0].ID, Limit: 10, Dedup: new(bool),
	})
	if err != nil {
		t.Fatalf("ListMessages: %v", err)
	}
	if len(list.Messages) != 3 {
		t.Fatalf("stored sent messages = %d, want 3", len(list.Messages))
	}
	var stored *repository.MessageSummary
	for i := range list.Messages {
		if list.Messages[i].MessageID == res.MessageID {
			stored = &list.Messages[i]
		}
	}
	if stored == nil || !stored.IsRead || !stored.BodyFetched || stored.ThreadID != "thread-conv-1" {
		t.Fatalf("unexpected stored message: %+v", stored)
	}
	plain, html, found, err := repo.GetMessageBody(ctx, user.ID, stored.ID)
	if err != nil || !found {
		t.Fatalf("GetMessageBody: found=%v, err=%v", found, err)
	}
	if !strings.Contains(plain, "纯文本内容") || !strings.Contains(html, "<p>HTML内容</p>") {
		t.Fatalf("stored body plain=%q html=%q", plain, html)
	}
}


type failingAppender struct{}

func (f *failingAppender) AppendToMailbox(ctx context.Context, _, _, mailbox string, flags []string, raw []byte) (int64, error) {
	return 0, errors.New("imap append disconnected")
}

func TestHandleSentCopyFallsBackToLocalStoreWhenAppendFails(t *testing.T) {
	ctx := context.Background()
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	accID := "acc-fallback"
	account := newTestAccount(t, kek, accID, testFromEmail, "tencent_exmail", "smtp.exmail.qq.com")
	folders := &fakeFolders{
		folders: []repository.Folder{
			{ID: "fld-sent", UserID: testUserID, AccountID: accID, RemoteName: testSentBox, Role: "sent"},
		},
	}
	local := &fakeLocal{}
	handler := NewSentCopyHandler(SentCopyOptions{
		Store:    folders,
		Appender: &failingAppender{},
		Local:    local,
		Delay:    -1,
	})

	raw := []byte("Subject: Fallback\r\n\r\nTest body\r\n")
	err := handler.HandleSentCopy(ctx, testUserID, account, raw)
	if err == nil {
		t.Fatalf("HandleSentCopy expected append error, got nil")
	}
	if local.count != 1 {
		t.Fatalf("local.count = %d, want 1 (should store local copy as fallback)", local.count)
	}
}
