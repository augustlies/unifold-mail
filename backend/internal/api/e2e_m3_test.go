package api_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// TestMilestone3EndToEnd drives the M3 organise path over the production
// router: a mailbox whose IMAP server has no MOVE extension receives one
// unread mail, the user marks it read and archives it through the batch
// action API, every other device learns both changes live through the SSE
// stream, and the Worker replays the archive remotely with the COPY +
// \Deleted + EXPUNGE fallback instead of MOVE.
func TestMilestone3EndToEnd(t *testing.T) {
	env := newM2Env(t)
	fixture := newM3Fixture(t)

	// Seed the no-MOVE mailbox: one unread mail in INBOX plus an Archive
	// folder, so the archive action has a real destination to COPY into.
	fixture.NoMove.Server.AddMailbox("Archive", []string{`\Archive`}, 1)
	fixture.NoMove.Server.AddMessage("INBOX", fakemail.Message{
		Raw: []byte("Message-ID: <m3-fallback-2026@example.com>\r\n" +
			"Subject: Fallback move\r\n\r\nPlease copy me around.\r\n"),
		Subject: "Fallback move",
		From:    "Alice <alice@example.com>",
		To:      m3NoMoveAddress,
		Date:    "01-Dec-2026 08:00:00 +0800",
	})

	accountID := env.m3CreateAccount(t, fixture.NoMove)
	env.syncAccount(accountID) // the manual sync is synchronous: no polling wait

	// The unified inbox row of the seeded mail and the Archive folder id.
	inbox := env.data(env.call(http.MethodGet,
		"/api/v1/messages?account_id="+accountID+"&folder_role=inbox", nil, nil), http.StatusOK)
	rows, _ := inbox["messages"].([]any)
	if len(rows) != 1 {
		t.Fatalf("unified inbox returned %d rows, want the single seeded mail: %v", len(rows), rows)
	}
	messageID := rows[0].(map[string]any)["id"].(string)
	archiveID := m3FolderID(t, env, accountID, "Archive")

	// The stream goes up before the actions, so no frame can be missed.
	stream := env.m3OpenSSE(t)

	// 1. Mark the mail read: the local flag flips, the remote STORE is queued
	// and message.updated reaches every open stream at once.
	m3BatchAction(t, env, messageID, "mark_read", "")
	m3AssertUpdate(t, stream.waitEvent(t, m3EventTypes.Updated, 10*time.Second),
		"mark_read", messageID, "")

	// The handler wakes the account's Worker asynchronously. The manual sync
	// shares the account's sync lock, so waiting for it also waits the wake
	// out; the next batch action then runs against a quiet database instead
	// of racing the Worker's writes (SQLITE_BUSY under -race).
	env.syncAccount(accountID)

	// 2. Archive it: the local row moves to the Archive folder, the remote
	// move is queued and a second message.updated names the target folder.
	m3BatchAction(t, env, messageID, "archive", archiveID)
	m3AssertUpdate(t, stream.waitEvent(t, m3EventTypes.Updated, 10*time.Second),
		"archive", messageID, archiveID)

	// 3. The Worker replays the archive on the no-MOVE server with the
	// COPY + \Deleted + EXPUNGE fallback; MOVE itself must never run.
	m3WaitFor(t, "the remote COPY fallback", 15*time.Second, func() bool {
		counts := fixture.NoMove.Server.Counts()
		return counts.Copy >= 1 && counts.StoreDeleted >= 1 &&
			counts.Expunge+counts.UIDExpunge >= 1
	})
	counts := fixture.NoMove.Server.Counts()
	if counts.Move != 0 {
		t.Fatalf("MOVE ran %d times on the no-MOVE server, want 0", counts.Move)
	}
	if counts.Copy < 1 || counts.StoreDeleted < 1 || counts.Expunge+counts.UIDExpunge < 1 {
		t.Fatalf("fallback commands = COPY %d, \\Deleted %d, EXPUNGE %d (+UID %d), want all three",
			counts.Copy, counts.StoreDeleted, counts.Expunge, counts.UIDExpunge)
	}
	// Wait the archive's wake out too, so the read-back below cannot race the
	// Worker's local writes either.
	env.syncAccount(accountID)

	// 4. Read the message back: the optimistic state survived the sync.
	detail := env.data(env.call(http.MethodGet, "/api/v1/messages/"+messageID, nil, nil),
		http.StatusOK)["message"].(map[string]any)
	header, _ := detail["message"].(map[string]any)
	if header == nil {
		t.Fatalf("message detail = %v, want the embedded header", detail)
	}
	if header["is_read"] != true {
		t.Fatalf("is_read = %v, want true after mark_read", header["is_read"])
	}
	if header["folder_id"] != archiveID {
		t.Fatalf("folder_id = %v, want the Archive folder %s", header["folder_id"], archiveID)
	}
}

// m3FolderID resolves the id of one remote folder of the account.
func m3FolderID(t *testing.T, env *m2Env, accountID, remoteName string) string {
	t.Helper()
	list := env.data(env.call(http.MethodGet,
		"/api/v1/accounts/"+accountID+"/folders", nil, nil), http.StatusOK)
	for _, raw := range list["folders"].([]any) {
		folder := raw.(map[string]any)
		if folder["remote_name"] == remoteName {
			return folder["id"].(string)
		}
	}
	t.Fatalf("folder %s was not discovered for account %s", remoteName, accountID)
	return ""
}

// m3BatchAction applies one organise action through the batch endpoint.
func m3BatchAction(t *testing.T, env *m2Env, messageID, action, targetFolderID string) {
	t.Helper()
	body := map[string]any{"message_ids": []string{messageID}, "action": action}
	if targetFolderID != "" {
		body["target_folder_id"] = targetFolderID
	}
	result := env.data(env.call(http.MethodPost, "/api/v1/messages/batch-action", body, nil),
		http.StatusOK)
	if result["applied"] != true || result["count"] != 1.0 {
		t.Fatalf("batch action %s = %v, want one applied message", action, result)
	}
}

// m3AssertUpdate checks one message.updated frame against the action that
// published it: the payload carries the ids, the action and the target folder
// (action_handler.go), while the flags and folder are read back separately.
func m3AssertUpdate(t *testing.T, frame map[string]any, action, messageID, targetFolderID string) {
	t.Helper()
	if frame["type"] != m3EventTypes.Updated {
		t.Fatalf("SSE event type = %v, want %s", frame["type"], m3EventTypes.Updated)
	}
	data, _ := frame["data"].(map[string]any)
	if data == nil || data["action"] != action {
		t.Fatalf("SSE payload = %v, want action %q", data, action)
	}
	found := false
	for _, raw := range data["message_ids"].([]any) {
		if raw == messageID {
			found = true
		}
	}
	if !found {
		t.Fatalf("SSE message_ids = %v, want %s", data["message_ids"], messageID)
	}
	if data["target_folder_id"] != targetFolderID {
		t.Fatalf("SSE target_folder_id = %v, want %q", data["target_folder_id"], targetFolderID)
	}
}
