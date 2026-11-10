package api_test

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// TestMilestone3SendFlow drives the M3 send path over the production router
// (M3-T10c): a mail composed from a draft removes the draft once sent, a
// qq.com mailbox leaves the sent copy to the provider (no IMAP APPEND), a
// 163.com mailbox gets exactly one APPEND to its remote Sent folder plus one
// local row, and every step reaches the open SSE stream as message.new /
// message.updated.
func TestMilestone3SendFlow(t *testing.T) {
	env := newM2Env(t)
	fixture := newM3Fixture(t)

	qqID := env.m3CreateAccount(t, fixture.QQ)
	neteaseID := env.m3CreateAccount(t, fixture.NetEase)
	env.syncAccount(qqID)
	env.syncAccount(neteaseID) // synchronous: both Sent folders are known now

	stream := env.m3OpenSSE(t)

	// 1. qq.com: compose a draft, send it, the draft disappears.
	saved := env.data(env.call(http.MethodPost, "/api/v1/drafts", map[string]any{
		"account_id": qqID, "to": []string{"dave@example.com"},
		"subject": "QQ draft send", "body_text": "Sent from a draft.",
	}, nil), http.StatusCreated)
	draftID, _ := saved["draft"].(map[string]any)["id"].(string)
	if draftID == "" {
		t.Fatalf("saved draft = %v, want an id", saved)
	}
	sent := m3Send(t, env, map[string]any{
		"account_id": qqID, "draft_id": draftID, "to": []string{"dave@example.com"},
		"subject": "QQ draft send", "body_text": "Sent from a draft.",
	})
	if sent["skipped_append"] != true {
		t.Fatalf("qq.com send = %v, want skipped_append true", sent)
	}
	m3WaitFrame(t, stream, m3EventTypes.New, func(f map[string]any) bool {
		return f["account_id"] == qqID
	})
	m3WaitFrame(t, stream, m3EventTypes.Updated, func(f map[string]any) bool {
		data, _ := f["data"].(map[string]any)
		return data["draft_id"] == draftID && data["action"] == "draft_deleted"
	})
	drafts := env.data(env.call(http.MethodGet, "/api/v1/drafts", nil, nil), http.StatusOK)
	for _, raw := range drafts["drafts"].([]any) {
		if raw.(map[string]any)["id"] == draftID {
			t.Fatalf("draft %s is still listed after the send: %v", draftID, drafts)
		}
	}
	if got := fixture.QQ.Server.SentCount(); got != 1 {
		t.Fatalf("qq.com SMTP accepted %d messages, want 1", got)
	}
	// No APPEND at all: neither a Sent copy nor a remote Drafts copy.
	if got := fixture.QQ.Server.AppendCount(); got != 0 {
		t.Fatalf("qq.com saw %d IMAP APPENDs, want 0 (the provider keeps the copy)", got)
	}

	// 2. 163.com: the provider keeps no copy, so Unifold APPENDs one.
	sent = m3Send(t, env, map[string]any{
		"account_id": neteaseID, "to": []string{"erin@example.com"},
		"subject": "NetEase sent copy", "body_text": "Please keep one copy.",
	})
	if sent["skipped_append"] == true {
		t.Fatalf("163.com send = %v, want the APPEND path", sent)
	}
	rfcID, _ := sent["message_id"].(string)
	m3WaitFrame(t, stream, m3EventTypes.New, func(f map[string]any) bool {
		data, _ := f["data"].(map[string]any)
		return f["account_id"] == neteaseID && data["rfc_message_id"] == rfcID
	})
	if got := fixture.NetEase.Server.SentCount(); got != 1 {
		t.Fatalf("163.com SMTP accepted %d messages, want 1", got)
	}
	appends := fixture.NetEase.Server.AppendedMessages()
	if len(appends) != 1 || appends[0].Mailbox != "Sent Messages" {
		t.Fatalf("163.com APPENDs = %d (%v), want one into Sent Messages", len(appends), m3Mailboxes(appends))
	}
	if !strings.Contains(string(appends[0].Data), "NetEase sent copy") {
		t.Fatalf("appended copy does not carry the sent subject")
	}

	// A full sync pulls the appended copy back from the remote Sent folder;
	// the local Sent folder must still hold exactly one row for it.
	env.syncAccount(neteaseID)
	if n := m3CountLocal(t, env, neteaseID, "NetEase sent copy"); n != 1 {
		t.Fatalf("local copies of the 163.com mail = %d, want exactly 1", n)
	}
	list := env.data(env.call(http.MethodGet,
		"/api/v1/messages?account_id="+neteaseID+"&folder_role=sent", nil, nil), http.StatusOK)
	rows, _ := list["messages"].([]any)
	if len(rows) != 1 || rows[0].(map[string]any)["subject"] != "NetEase sent copy" {
		t.Fatalf("163.com sent list = %v, want the single sent copy", rows)
	}
}

// m3Send posts one mail to the send endpoint and returns the response data.
func m3Send(t *testing.T, env *m2Env, body map[string]any) map[string]any {
	t.Helper()
	result := env.data(env.call(http.MethodPost, "/api/v1/messages/send", body, nil), http.StatusOK)
	if result["sent"] != true {
		t.Fatalf("send = %v, want sent true", result)
	}
	return result
}

// m3WaitFrame waits for the first frame of eventType that also matches.
func m3WaitFrame(t *testing.T, stream *m3SSE, eventType string, match func(map[string]any) bool) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for {
		remaining := time.Until(deadline)
		if remaining <= 0 {
			t.Fatalf("timed out waiting for a matching %s frame", eventType)
		}
		if frame := stream.waitEvent(t, eventType, remaining); match(frame) {
			return
		}
	}
}

// m3CountLocal counts the local rows of one account with the given subject.
func m3CountLocal(t *testing.T, env *m2Env, accountID, subject string) int {
	t.Helper()
	var n int
	if err := env.sqlDB.QueryRow(`SELECT COUNT(*) FROM messages
		WHERE user_id = ? AND account_id = ? AND subject = ?`,
		env.userID, accountID, subject).Scan(&n); err != nil {
		t.Fatalf("count local messages: %v", err)
	}
	return n
}

// m3Mailboxes lists the target mailboxes of the recorded APPENDs.
func m3Mailboxes(appends []fakemail.AppendedMessage) []string {
	names := make([]string, 0, len(appends))
	for _, a := range appends {
		names = append(names, a.Mailbox)
	}
	return names
}
