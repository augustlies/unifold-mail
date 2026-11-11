package api_test

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// M5-S14: changing the credential or the IMAP server, or deleting a mailbox,
// closes and drops the cached IMAP connection manager; harmless edits keep it.

const (
	invalidateAddress  = "rotate@example.com"
	invalidateOldCode  = "old-app-password"
	invalidateWaitTime = 10 * time.Second
)

// invalidateMailbox starts a fake mailbox that only accepts m2MailboxSecret
// and holds one INBOX message.
func invalidateMailbox(t *testing.T) m3Mailbox {
	t.Helper()
	box := m3StartMailbox(t, invalidateAddress, "custom", fakemail.Config{})
	box.Server.AddMailbox("INBOX", nil, 1)
	box.Server.AddMessage("INBOX", fakemail.Message{
		Raw:     []byte("Message-ID: <rotate-1@example.com>\r\nSubject: After rotation\r\n\r\n"),
		Subject: "After rotation", From: "Bob <bob@example.com>", To: invalidateAddress,
	})
	return box
}

// invalidateAccountStatus reads the stored status of one mailbox straight
// from the repository, so polling does not hit the API rate limiter.
func invalidateAccountStatus(t *testing.T, env *m2Env, accountID string) string {
	t.Helper()
	acc, err := env.repo.GetAccount(context.Background(), env.userID, accountID)
	if err != nil {
		t.Fatalf("GetAccount(%s): %v", accountID, err)
	}
	return acc.Status
}

// invalidateConnected creates a working account, syncs it and waits until its
// IDLE connection sits in IDLE.
func invalidateConnected(t *testing.T) (*m2Env, m3Mailbox, string) {
	t.Helper()
	env := newM2Env(t)
	box := invalidateMailbox(t)
	accountID := env.m3CreateAccount(t, box)
	env.syncAccount(accountID)
	if !box.Server.WaitIMAPIdle(1, invalidateWaitTime) {
		t.Fatal("IDLE connection never entered IDLE")
	}
	return env, box, accountID
}

func TestAccountRuntimeInvalidateCredentialRecoversAuthError(t *testing.T) {
	env := newM2Env(t)
	box := invalidateMailbox(t)
	payload := m2Payload(t, box.Address, box.Provider, box.Server)
	payload["credential"] = invalidateOldCode
	created := env.data(env.call(http.MethodPost, "/api/v1/accounts", payload, nil), http.StatusCreated)
	account, _ := created["account"].(map[string]any)
	accountID, _ := account["id"].(string)

	failed := env.data(env.call(http.MethodPost, "/api/v1/accounts/"+accountID+"/sync", nil, nil), http.StatusOK)
	if failed["synced"] != false || failed["status"] != "error" {
		t.Fatalf("sync with the old code = %v, want an error", failed)
	}
	m3WaitFor(t, "auth_error status", invalidateWaitTime, func() bool {
		return invalidateAccountStatus(t, env, accountID) == "auth_error"
	})

	env.data(env.call(http.MethodPatch, "/api/v1/accounts/"+accountID,
		map[string]any{"credential": m2MailboxSecret}, nil), http.StatusOK)
	// No restart: the next manual sync builds a fresh manager with the new code.
	env.syncAccount(accountID)
	env.m3WaitMessageCount(t, 1)
}

func TestAccountRuntimeInvalidateDeleteClosesConnections(t *testing.T) {
	env, box, accountID := invalidateConnected(t)
	if box.Server.ActiveIMAPConns() == 0 {
		t.Fatal("no IMAP connection open before delete")
	}
	env.data(env.call(http.MethodDelete, "/api/v1/accounts/"+accountID, nil, nil), http.StatusOK)
	m3WaitFor(t, "IMAP connections to close after delete", invalidateWaitTime, func() bool {
		return box.Server.ActiveIMAPConns() == 0
	})
	// Nothing reconnects for the deleted mailbox afterwards.
	time.Sleep(300 * time.Millisecond)
	if n := box.Server.ActiveIMAPConns(); n != 0 {
		t.Fatalf("ActiveIMAPConns after delete = %d, want 0", n)
	}
}

func TestAccountRuntimeInvalidateIMAPChangeRebuildsManager(t *testing.T) {
	env, box, accountID := invalidateConnected(t)
	before := box.Server.IMAPStats()
	host, port := box.IMAPHostPort(t)
	env.data(env.call(http.MethodPatch, "/api/v1/accounts/"+accountID, map[string]any{
		"imap": map[string]any{"host": host, "port": port, "security": "none", "username": box.Address},
	}, nil), http.StatusOK)
	// The old manager is closed: its IDLE connection goes away at once.
	m3WaitFor(t, "old IMAP connections to close", invalidateWaitTime, func() bool {
		return box.Server.ActiveIMAPConns() == 0
	})
	env.syncAccount(accountID)
	if !box.Server.WaitIMAPIdle(before.IDLEStarts+1, invalidateWaitTime) {
		t.Fatal("rebuilt manager never entered IDLE")
	}
	if after := box.Server.IMAPStats(); after.Total <= before.Total {
		t.Fatalf("IMAP connections total %d -> %d, want a fresh dial", before.Total, after.Total)
	}
}

func TestAccountRuntimeInvalidateKeepsManagerOnHarmlessEdits(t *testing.T) {
	env, box, accountID := invalidateConnected(t)
	before := box.Server.IMAPStats()
	if before.Open == 0 {
		t.Fatal("no IMAP connection open before the edit")
	}
	host, port := splitAddr(t, box.Server.SMTPAddr())
	env.data(env.call(http.MethodPatch, "/api/v1/accounts/"+accountID, map[string]any{
		"display_name": "Renamed", "sync_days": 7, "credential": "",
		"smtp": map[string]any{"host": host, "port": port, "security": "none", "username": box.Address},
	}, nil), http.StatusOK)
	time.Sleep(300 * time.Millisecond)
	env.syncAccount(accountID)
	after := box.Server.IMAPStats()
	// Same manager instance: the IDLE connection stays open and the sync
	// reuses the live worker instead of dialling again.
	if after.Open != before.Open || after.Total != before.Total {
		t.Fatalf("IMAP stats %+v -> %+v, want the same connections", before, after)
	}
}
