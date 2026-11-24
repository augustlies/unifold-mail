package smtpengine

import (
	"bytes"
	"context"
	"errors"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func TestHandleSentCopyValidationAndErrors(t *testing.T) {
	ctx := context.Background()
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	account := newTestAccount(t, kek, "acc-1", testFromEmail, "netease", "smtp.163.com")
	handler := NewSentCopyHandler(SentCopyOptions{
		Store: &fakeFolders{},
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
