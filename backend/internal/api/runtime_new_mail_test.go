package api_test

import (
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// M5-T04b: a sync triggered by IMAP IDLE publishes message.new with
// data.source == "idle"; a failed sync publishes nothing.

const runtimeNewMailAddress = "idle@example.com"

// runtimeNewMailSetup creates one account, runs its first sync, opens the
// SSE stream and waits until the IDLE connection sits in IDLE.
func runtimeNewMailSetup(t *testing.T) (*m2Env, m3Mailbox, string, *m3SSE) {
	t.Helper()
	env := newM2Env(t)
	box := m3StartMailbox(t, runtimeNewMailAddress, "custom", fakemail.Config{})
	box.Server.AddMailbox("INBOX", nil, 1)
	box.Server.AddMessage("INBOX", fakemail.Message{
		Raw:     []byte("Message-ID: <first@example.com>\r\nSubject: First\r\n\r\n"),
		Subject: "First", From: "Bob <bob@example.com>", To: runtimeNewMailAddress,
	})
	accountID := env.m3CreateAccount(t, box)
	env.syncAccount(accountID)
	stream := env.m3OpenSSE(t)
	if !box.Server.WaitIMAPIdle(1, 10*time.Second) {
		t.Fatal("IDLE connection never entered IDLE")
	}
	return env, box, accountID, stream
}

func TestRuntimeNewMailPublishesAfterIdleSync(t *testing.T) {
	env, box, accountID, stream := runtimeNewMailSetup(t)
	box.Server.AddMessage("INBOX", fakemail.Message{
		Raw:     []byte("Message-ID: <second@example.com>\r\nSubject: Secret body\r\n\r\n"),
		Subject: "Secret body", From: "Bob <bob@example.com>", To: runtimeNewMailAddress,
	})
	if n := box.Server.NotifyIMAP(); n < 1 {
		t.Fatalf("NotifyIMAP reached %d connections, want >= 1", n)
	}
	frame := stream.waitEvent(t, m3EventTypes.New, 10*time.Second)
	if frame["account_id"] != accountID {
		t.Fatalf("account_id = %v, want %s", frame["account_id"], accountID)
	}
	if frame["user_id"] != env.userID {
		t.Fatalf("user_id = %v, want %s", frame["user_id"], env.userID)
	}
	data, _ := frame["data"].(map[string]any)
	if data["source"] != "idle" || len(data) != 1 {
		t.Fatalf("data = %v, want only source=idle", data)
	}
	if frame["message_id"] != nil || frame["thread_id"] != nil {
		t.Fatalf("frame carries message fields: %v", frame)
	}
	// The event follows a completed sync, so the new mail is already stored.
	env.m3WaitMessageCount(t, 2)
}

func TestRuntimeNewMailSilentWhenSyncFails(t *testing.T) {
	_, box, _, stream := runtimeNewMailSetup(t)
	before := box.Server.IMAPStats().Open
	// Every SELECT now hangs up, so the IDLE-triggered sync fails; then the
	// fake mailbox is shut down so no retry can succeed either.
	box.Server.DropNextSelects(1 << 20)
	if n := box.Server.NotifyIMAP(); n < 1 {
		t.Fatalf("NotifyIMAP reached %d connections, want >= 1", n)
	}
	// The dropped SELECT closes the worker connection: the sync has failed.
	m3WaitFor(t, "worker hang-up during the IDLE-triggered sync", 10*time.Second, func() bool {
		return box.Server.IMAPStats().Open < before
	})
	_ = box.Server.Close()
	deadline := time.After(1500 * time.Millisecond)
	for {
		select {
		case frame := <-stream.frames:
			if frame["type"] == m3EventTypes.New {
				t.Fatalf("failed sync published %v", frame)
			}
		case <-deadline:
			return
		}
	}
}
