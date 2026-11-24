package smtpengine

import (
	"bytes"
	"context"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func TestAutoSavedSentCopyHasNoArtificialDelay(t *testing.T) {
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	account := newTestAccount(t, kek, "acc-gmail", testFromEmail, "gmail", "smtp.gmail.com")
	folders := &fakeFolders{folders: []repository.Folder{
		{ID: "fld-sent", UserID: testUserID, AccountID: account.ID, RemoteName: testSentBox, Role: "sent"},
	}}
	puller := &fakePuller{}
	handler := NewSentCopyHandler(SentCopyOptions{Store: folders, Puller: puller})

	started := time.Now()
	if err := handler.HandleSentCopy(context.Background(), testUserID, account, []byte("Subject: Test\r\n\r\nBody\r\n")); err != nil {
		t.Fatalf("HandleSentCopy: %v", err)
	}
	if elapsed := time.Since(started); elapsed >= time.Second {
		t.Fatalf("sent-copy sync took %v, want no fixed delay", elapsed)
	}
	if got := puller.pulled(); len(got) != 1 || got[0] != "fld-sent" {
		t.Fatalf("pulled folders = %v, want only the sent folder", got)
	}
}
