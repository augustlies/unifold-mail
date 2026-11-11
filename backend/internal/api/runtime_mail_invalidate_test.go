package api

import (
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/emersion/go-imap/v2/imapclient"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
)

// M5-S14: InvalidateAccount drops exactly one cached manager and its sync
// lock, closes it, and ignores accounts that were never cached.

func TestAccountRuntimeInvalidateUnknownAccountIsNoop(t *testing.T) {
	r := newRuntimeMailServices(nil, make([]byte, 32))
	keep := imapengine.NewAccountConnManager(imapengine.AccountConnConfig{AccountID: "keep"},
		imapengine.ConnManagerOptions{})
	r.managers["keep"] = keep
	r.syncLocks["keep"] = &sync.Mutex{}

	r.InvalidateAccount("missing")
	r.InvalidateAccount("")

	if r.managers["keep"] != keep || r.syncLocks["keep"] == nil || len(r.managers) != 1 || len(r.syncLocks) != 1 {
		t.Fatalf("unrelated cache entries changed: managers=%v locks=%v", r.managers, r.syncLocks)
	}
	_ = keep.Close()
}

func TestAccountRuntimeInvalidateClosesAndForgetsManager(t *testing.T) {
	r := newRuntimeMailServices(nil, make([]byte, 32))
	gone := imapengine.NewAccountConnManager(imapengine.AccountConnConfig{AccountID: "gone"},
		imapengine.ConnManagerOptions{})
	keep := imapengine.NewAccountConnManager(imapengine.AccountConnConfig{AccountID: "keep"},
		imapengine.ConnManagerOptions{})
	r.managers["gone"], r.managers["keep"] = gone, keep
	r.syncLock("gone")
	r.syncLock("keep")

	r.InvalidateAccount("gone")

	if _, ok := r.managers["gone"]; ok {
		t.Fatal("invalidated manager still cached")
	}
	if _, ok := r.syncLocks["gone"]; ok {
		t.Fatal("invalidated sync lock still cached")
	}
	if r.managers["keep"] != keep || r.syncLocks["keep"] == nil {
		t.Fatal("another account's cache entries were dropped")
	}
	err := gone.WithWorker(context.Background(), func(*imapclient.Client) error { return nil })
	if !errors.Is(err, imapengine.ErrConnClosed) {
		t.Fatalf("WithWorker on the invalidated manager = %v, want ErrConnClosed", err)
	}
	// A second call for the same id is harmless.
	r.InvalidateAccount("gone")
	_ = keep.Close()
}
