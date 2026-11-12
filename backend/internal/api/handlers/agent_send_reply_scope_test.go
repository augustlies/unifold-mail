package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// replyScopeFolders adds an inbox, a trash and a junk folder to accountID and
// returns them by role.
func replyScopeFolders(t *testing.T, f *agentSendFixture, accountID string) map[string]repository.Folder {
	t.Helper()
	folders, err := f.repo.UpsertFolders(context.Background(), f.userID, accountID, []repository.NewFolder{
		{RemoteName: "INBOX", Role: "inbox", SyncEnabled: true},
		{RemoteName: "Trash", Role: "trash", SyncEnabled: true},
		{RemoteName: "Junk", Role: "junk", SyncEnabled: true},
	})
	if err != nil {
		t.Fatalf("UpsertFolders: %v", err)
	}
	byRole := map[string]repository.Folder{}
	for _, folder := range folders {
		byRole[folder.Role] = folder
	}
	for _, role := range []string{"inbox", "trash", "junk"} {
		if byRole[role].ID == "" {
			t.Fatalf("folder %q missing: %+v", role, folders)
		}
	}
	return byRole
}

// replyScopeMessage stores one mail of accountID in folder and returns it.
func replyScopeMessage(t *testing.T, f *agentSendFixture, accountID string, folder repository.Folder, uid int64) *repository.MessageHeader {
	t.Helper()
	msg, err := f.repo.InsertMessage(context.Background(), f.userID, repository.MessageHeader{
		AccountID: accountID, FolderID: folder.ID, RemoteUID: uid,
		MessageID: "reply-scope-" + folder.Role + "@example.org", Subject: "周报",
		FromName: "Bob", FromAddress: "bob@example.org", ThreadID: "thread-reply-scope",
		ReceivedAt: time.Now().UnixMilli(),
	})
	if err != nil {
		t.Fatalf("InsertMessage: %v", err)
	}
	return msg
}

// sendReply posts one Agent reply to inReplyToID and returns the status code
// and the decoded envelope.
func sendReply(t *testing.T, f *agentSendFixture, agent middleware.AgentIdentity, inReplyToID string) (int, map[string]any) {
	t.Helper()
	raw, _ := json.Marshal(map[string]any{"account_id": f.account.ID, "to": []string{"bob@example.org"},
		"subject": "Re: 周报", "body_text": "收到，谢谢。", "in_reply_to_message_id": inReplyToID})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/messages/send", bytes.NewReader(raw))
	req = req.WithContext(middleware.WithAgentIdentity(req.Context(), agent))
	rec := httptest.NewRecorder()
	handle(f.handler.Send).ServeHTTP(rec, req)
	var envelope struct {
		Data  map[string]any `json:"data"`
		Error map[string]any `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	if envelope.Error != nil {
		return rec.Code, map[string]any{"error": envelope.Error}
	}
	return rec.Code, envelope.Data
}

// TestReviewAgentSendRejectsReplyTargetOutsideWhitelist covers the mailbox
// whitelist half of P3-05: an Agent token limited to one mailbox must not be
// able to reply to a message of another mailbox through the HTTP send route.
func TestReviewAgentSendRejectsReplyTargetOutsideWhitelist(t *testing.T) {
	f := newAgentSendFixture(t)
	byRole := replyScopeFolders(t, f, f.other.ID)
	foreign := replyScopeMessage(t, f, f.other.ID, byRole["inbox"], 71)
	agent := f.agent(repository.AgentPermissionSend, true, 5, f.account.ID)

	code, body := sendReply(t, f, agent, foreign.ID)
	if code != http.StatusForbidden || errorCode(body) != middleware.ErrCodeAgentForbiddenAccount {
		t.Fatalf("reply to a non-whitelisted mailbox = %d %v, want 403 %s",
			code, body, middleware.ErrCodeAgentForbiddenAccount)
	}
	if n := len(f.approvals("")); n != 0 {
		t.Fatalf("approvals = %d, want the reply refused before queueing", n)
	}
}

// TestReviewAgentSendRejectsReplyTargetInTrashOrJunk covers the trash/junk half
// of P3-05: replying to a mail the Agent may not read must be refused.
func TestReviewAgentSendRejectsReplyTargetInTrashOrJunk(t *testing.T) {
	f := newAgentSendFixture(t)
	byRole := replyScopeFolders(t, f, f.account.ID)
	agent := f.agent(repository.AgentPermissionSend, true, 5, f.account.ID)

	for i, role := range []string{"trash", "junk"} {
		hidden := replyScopeMessage(t, f, f.account.ID, byRole[role], int64(80+i))
		code, body := sendReply(t, f, agent, hidden.ID)
		if code != http.StatusForbidden || errorCode(body) != middleware.ErrCodeAgentForbiddenFolder {
			t.Fatalf("reply to a %s mail = %d %v, want 403 %s",
				role, code, body, middleware.ErrCodeAgentForbiddenFolder)
		}
	}
	if n := len(f.approvals("")); n != 0 {
		t.Fatalf("approvals = %d, want both replies refused before queueing", n)
	}
}

// TestReviewAgentSendKeepsDraftOutsideWhitelist covers the draft half of
// P3-05: an Agent send must not delete a draft that belongs to a mailbox
// outside its token whitelist.
func TestReviewAgentSendKeepsDraftOutsideWhitelist(t *testing.T) {
	f := newAgentSendFixture(t)
	ctx := context.Background()
	foreign, err := f.repo.CreateOrUpdateDraft(ctx, f.userID, repository.Draft{
		AccountID: f.other.ID, To: []string{"bob@example.org"}, Subject: "别删我", BodyText: "草稿正文"})
	if err != nil {
		t.Fatalf("CreateOrUpdateDraft: %v", err)
	}
	agent := f.agent(repository.AgentPermissionSend, false, 5, f.account.ID)

	raw, _ := json.Marshal(map[string]any{"account_id": f.account.ID, "to": []string{"bob@example.org"},
		"subject": "周报", "body_text": "本周进展见附件。", "draft_id": foreign.ID})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/messages/send", bytes.NewReader(raw))
	req = req.WithContext(middleware.WithAgentIdentity(req.Context(), agent))
	rec := httptest.NewRecorder()
	handle(f.handler.Send).ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("agent send = %d, want 200: %s", rec.Code, rec.Body.String())
	}
	if _, err := f.repo.GetDraft(ctx, f.userID, foreign.ID); err != nil {
		t.Fatalf("draft of a non-whitelisted mailbox was deleted: %v", err)
	}
}
