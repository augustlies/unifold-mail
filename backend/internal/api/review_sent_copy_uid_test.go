package api_test

import (
	"testing"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// TestReviewSentCopyKeepsAppendUID reproduces REVIEW-P1-08 over the production
// router: the sent-copy appender is the runtime mail service (not a
// *smtpengine.WorkerAppender), and the local copy must still carry the UID the
// IMAP APPEND returned rather than a guess from the lagging local UIDNext.
func TestReviewSentCopyKeepsAppendUID(t *testing.T) {
	env := newM2Env(t)
	fixture := newM3Fixture(t)
	neteaseID := env.m3CreateAccount(t, fixture.NetEase)
	env.syncAccount(neteaseID) // local Sent cursor: UIDNext = 1

	// Mail that lands in the remote Sent folder after the last sync, so the
	// local cursor lags behind the server's real UIDNEXT.
	for _, subject := range []string{"older one", "older two"} {
		fixture.NetEase.Server.AddMessage("Sent Messages", fakemail.Message{
			Raw: []byte("Subject: " + subject + "\r\n\r\nold\r\n"),
		})
	}

	const subject = "P1-08 append uid"
	m3Send(t, env, map[string]any{
		"account_id": neteaseID, "to": []string{"erin@example.com"},
		"subject": subject, "body_text": "Keep the real UID.",
	})

	box := fixture.NetEase.Server.Mailbox("Sent Messages")
	if box == nil || len(box.Messages) != 3 {
		t.Fatalf("remote Sent holds %d messages, want 2 seeded + 1 APPEND", len(box.Messages))
	}
	appendedUID := int64(box.Messages[2].UID)

	var stored int64
	if err := env.sqlDB.QueryRow(`SELECT remote_uid FROM messages
		WHERE user_id = ? AND account_id = ? AND subject = ?`,
		env.userID, neteaseID, subject).Scan(&stored); err != nil {
		t.Fatalf("read local sent copy: %v", err)
	}
	if stored != appendedUID {
		t.Fatalf("local sent copy remote_uid = %d, want the APPEND uid %d", stored, appendedUID)
	}
}
