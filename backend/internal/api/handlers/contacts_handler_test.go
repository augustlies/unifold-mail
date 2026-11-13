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
	})
	if err != nil {
		t.Fatalf("UpsertFolders: %v", err)
	}
	if _, err := host.repo.InsertMessage(ctx, host.userID, repository.MessageHeader{
		AccountID: acc.ID, FolderID: folders[0].ID, RemoteUID: 1, ThreadID: "t1",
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
	agentRec := host.send(http.MethodGet, "/api/v1/contacts/suggest?q=ali", nil, nil, token.Plaintext)
	if agentRec.Code != http.StatusUnauthorized {
		t.Fatalf("agent token status = %d, want 401", agentRec.Code)
	}
}
