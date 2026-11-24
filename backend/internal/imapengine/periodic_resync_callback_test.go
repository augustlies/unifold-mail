package imapengine

import (
	"sync/atomic"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

func TestPeriodicResyncUsesOnResyncCallback(t *testing.T) {
	var newMailCalls, resyncCalls atomic.Int32
	_, manager := newFakeAccount(t, fakemail.Config{
		Username: "alice@163.com", Password: "app-password", NoIDLE: true,
	}, ConnManagerOptions{
		ResyncInterval: 40 * time.Millisecond,
		PollInterval:   time.Second,
		OnNewMail:      func(string) { newMailCalls.Add(1) },
		OnResync:       func(string) { resyncCalls.Add(1) },
	})
	defer manager.Close()

	deadline := time.Now().Add(time.Second)
	for resyncCalls.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if got := resyncCalls.Load(); got == 0 {
		t.Fatal("periodic resync never called OnResync")
	}
	if got := newMailCalls.Load(); got != 0 {
		t.Fatalf("periodic resync called OnNewMail %d times, want 0", got)
	}
}
