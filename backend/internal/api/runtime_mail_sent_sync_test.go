package api

import (
	"bytes"
	"context"
	"net"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

func TestPullSentFolderSyncsOnlyTheSentFolder(t *testing.T) {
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
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	credential, dek, _, err := crypto.SealCredential(kek, 1, []byte("app-password"))
	if err != nil {
		t.Fatalf("SealCredential: %v", err)
	}

	server, err := fakemail.New(fakemail.Config{Username: "alice@gmail.com", Password: "app-password"})
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = server.Close() })
	server.AddMailbox("INBOX", nil, 1)
	server.AddMailbox("Sent", []string{`\Sent`}, 1)
	server.AddMessage("INBOX", fakemail.Message{
		Raw:     []byte("Message-ID: <inbox-old@example.com>\r\nSubject: old\r\n\r\n"),
		Subject: "old", From: "Bob <bob@example.com>", To: "alice@gmail.com",
	})
	server.AddMessage("Sent", fakemail.Message{
		Raw:     []byte("Message-ID: <sent-old@example.com>\r\nSubject: old\r\n\r\n"),
		Subject: "old", From: "alice@gmail.com", To: "bob@example.com",
	})
	imapHost, imapPortText, err := net.SplitHostPort(server.IMAPAddr())
	if err != nil {
		t.Fatalf("split IMAP address: %v", err)
	}
	imapPort, err := strconv.Atoi(imapPortText)
	if err != nil {
		t.Fatalf("parse IMAP port: %v", err)
	}
	smtpHost, smtpPortText, err := net.SplitHostPort(server.SMTPAddr())
	if err != nil {
		t.Fatalf("split SMTP address: %v", err)
	}
	smtpPort, err := strconv.Atoi(smtpPortText)
	if err != nil {
		t.Fatalf("parse SMTP port: %v", err)
	}
	account, err := repo.CreateAccount(ctx, user.ID, repository.NewAccount{
		EmailAddress: "alice@gmail.com", DisplayName: "Alice", ProviderCode: "gmail",
		IMAPHost: imapHost, IMAPPort: imapPort, IMAPSecurity: "none", IMAPUsername: "alice@gmail.com",
		SMTPHost: smtpHost, SMTPPort: smtpPort, SMTPSecurity: "none", SMTPUsername: "alice@gmail.com",
		EncryptedCredential: credential, EncryptedDEK: dek, KeyVersion: 1, SyncDays: -1,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	runtime := newRuntimeMailServices(repo, kek)
	t.Cleanup(func() { _ = runtime.Close() })
	if err := runtime.SyncAccount(ctx, user.ID, account.ID); err != nil {
		t.Fatalf("initial SyncAccount: %v", err)
	}
	folders, err := repo.ListFoldersByAccount(ctx, user.ID, account.ID)
	if err != nil {
		t.Fatalf("ListFoldersByAccount: %v", err)
	}
	var sentID string
	for _, folder := range folders {
		if folder.Role == "sent" {
			sentID = folder.ID
		}
	}
	if sentID == "" {
		t.Fatalf("sent folder missing from %+v", folders)
	}

	server.AddMessage("INBOX", fakemail.Message{
		Raw:     []byte("Message-ID: <inbox-new@example.com>\r\nSubject: new\r\n\r\n"),
		Subject: "new", From: "Bob <bob@example.com>", To: "alice@gmail.com",
	})
	server.AddMessage("Sent", fakemail.Message{
		Raw:     []byte("Message-ID: <sent-now@example.com>\r\nSubject: new\r\n\r\n"),
		Subject: "new", From: "alice@gmail.com", To: "bob@example.com",
	})
	started := time.Now()
	if err := runtime.PullSentFolder(ctx, user.ID, account.ID, sentID); err != nil {
		t.Fatalf("immediate PullSentFolder: %v", err)
	}
	if elapsed := time.Since(started); elapsed >= 500*time.Millisecond {
		t.Fatalf("visible sent copy took %v to sync, want no fixed wait", elapsed)
	}
	go func() {
		time.Sleep(150 * time.Millisecond)
		server.AddMessage("Sent", fakemail.Message{
			Raw:     []byte("Message-ID: <sent-new@example.com>\r\nSubject: new\r\n\r\n"),
			Subject: "new", From: "alice@gmail.com", To: "bob@example.com",
		})
	}()
	started = time.Now()
	if err := runtime.PullSentFolder(ctx, user.ID, account.ID, sentID); err != nil {
		t.Fatalf("PullSentFolder: %v", err)
	}
	if elapsed := time.Since(started); elapsed >= time.Second {
		t.Fatalf("sent-folder wait took %v, want bounded state-based retry", elapsed)
	}
	folders, err = repo.ListFoldersByAccount(ctx, user.ID, account.ID)
	if err != nil {
		t.Fatalf("ListFoldersByAccount after sent pull: %v", err)
	}
	for _, folder := range folders {
		switch folder.Role {
		case "inbox":
			if folder.TotalCount != 1 {
				t.Fatalf("inbox count = %d, want unchanged at 1", folder.TotalCount)
			}
		case "sent":
			if folder.TotalCount != 3 {
				t.Fatalf("sent count = %d, want 3", folder.TotalCount)
			}
		}
	}
}
