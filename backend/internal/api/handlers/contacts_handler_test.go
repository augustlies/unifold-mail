package handlers_test

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func TestContactsHandlerSuggestAndAuth(t *testing.T) {
	host := newBackupHost(t, 0x61)

	ctx := context.Background()
	acc, err := host.repo.CreateAccount(ctx, host.userID, repository.NewAccount{
		EmailAddress:        "me@example.com",
		DisplayName:         "Me",
		IMAPHost:            "imap.example.com",
		IMAPUsername:        "me@example.com",
		EncryptedCredential: "enc",
		EncryptedDEK:        "dek",
		KeyVersion:          1,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	folders, err := host.repo.UpsertFolders(ctx, host.userID, acc.ID, []repository.NewFolder{
		{RemoteName: "INBOX", DisplayName: "Inbox", Role: "inbox", SyncEnabled: true},
		{RemoteName: "Sent", DisplayName: "Sent", Role: "sent", SyncEnabled: true},
	})
	if err != nil {
		t.Fatalf("UpsertFolders: %v", err)
	}

	sentID := folders[0].ID
	if folders[0].Role != "sent" {
		sentID = folders[1].ID
	}
	inboxID := folders[0].ID
	if folders[0].Role != "inbox" {
		inboxID = folders[1].ID
	}
	if _, err := host.repo.InsertMessage(ctx, host.userID, repository.MessageHeader{
		AccountID: acc.ID, FolderID: sentID, RemoteUID: 2, ThreadID: "t2",
		FromAddress: "me@example.com", ToJSON: `[{"name":"Hark","address":"hark@harkmail.dev"}]`, SentAt: 5, ReceivedAt: 5,
	}); err != nil {
		t.Fatalf("InsertMessage sent: %v", err)
	}

	if _, err := host.repo.InsertMessage(ctx, host.userID, repository.MessageHeader{
		AccountID: acc.ID, FolderID: inboxID, RemoteUID: 1, ThreadID: "t1",
		FromName: "Alice", FromAddress: "alice@example.com",
	}); err != nil {
		t.Fatalf("InsertMessage: %v", err)
	}

	// Human session gets 200 with {data: {contacts: [...]}}.
	admin := host.login("admin", adminPassword)
	rec := host.send(http.MethodGet, "/api/v1/contacts/suggest?q=ali&limit=5", nil, admin, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (%s)", rec.Code, rec.Body.String())
	}
	var env struct {
		Data struct {
			Contacts []struct {
				Name    string `json:"name"`
				Address string `json:"address"`
			} `json:"contacts"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(env.Data.Contacts) != 1 || env.Data.Contacts[0].Address != "alice@example.com" {
		t.Fatalf("contacts = %+v", env.Data.Contacts)
	}

	// Empty q returns 200 with recently written-to contacts only.
	for _, path := range []string{"/api/v1/contacts/suggest?q=", "/api/v1/contacts/suggest"} {
		emptyRec := host.send(http.MethodGet, path, nil, admin, "")
		if emptyRec.Code != http.StatusOK {
			t.Fatalf("%s status = %d, want 200 (%s)", path, emptyRec.Code, emptyRec.Body.String())
		}
		env.Data.Contacts = nil
		if err := json.Unmarshal(emptyRec.Body.Bytes(), &env); err != nil {
			t.Fatalf("decode empty: %v", err)
		}
		if len(env.Data.Contacts) != 1 || env.Data.Contacts[0].Address != "hark@harkmail.dev" || env.Data.Contacts[0].Name != "Hark" {
			t.Fatalf("%s contacts = %+v", path, env.Data.Contacts)
		}
	}

	// Invalid limit returns 400.
	badRec := host.send(http.MethodGet, "/api/v1/contacts/suggest?q=ali&limit=abc", nil, admin, "")
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("bad limit status = %d, want 400", badRec.Code)
	}

	// Agent token gets 401.
	token, err := host.repo.CreateAgentToken(ctx, host.userID, repository.NewAgentToken{
		Name: "agent", PermissionLevel: "read", AllowedAccountIDs: []string{acc.ID},
		RequireSendApproval: true, DailySendLimit: 20,
	})
	if err != nil {
		t.Fatalf("CreateAgentToken: %v", err)
	}
	for _, path := range []string{"/api/v1/contacts/suggest?q=ali", "/api/v1/contacts/suggest?q="} {
		agentRec := host.send(http.MethodGet, path, nil, nil, token.Plaintext)
		if agentRec.Code != http.StatusUnauthorized {
			t.Fatalf("agent token %s status = %d, want 401", path, agentRec.Code)
		}
	}
}
