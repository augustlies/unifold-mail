package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// answeredOriginal stores one inbox mail of the fixture's sending mailbox and
// returns it together with its folder, for an Agent reply to answer.
func answeredOriginal(t *testing.T, f *approvalSendFixture) (*repository.MessageHeader, repository.Folder) {
	t.Helper()
	ctx := context.Background()
	folders, err := f.repo.UpsertFolders(ctx, f.userID, f.account.ID, []repository.NewFolder{
		{RemoteName: "INBOX", DisplayName: "收件箱", Role: "inbox", SyncEnabled: true}})
	if err != nil || len(folders) != 1 {
		t.Fatalf("UpsertFolders = %d rows, err %v", len(folders), err)
	}
	msg, err := f.repo.InsertMessage(ctx, f.userID, repository.MessageHeader{
		AccountID: f.account.ID, FolderID: folders[0].ID, RemoteUID: 42,
		MessageID: "weekly-42@example.org", Subject: "周报", FromName: "Bob",
		FromAddress: "bob@example.org", ThreadID: "thread-weekly", ReceivedAt: time.Now().UnixMilli(),
	})
	if err != nil {
		t.Fatalf("InsertMessage: %v", err)
	}
	return msg, folders[0]
}

// queueReply posts an Agent reply to replyToID through the send handler and
// returns the approval id of the queued mail.
func queueReply(t *testing.T, f *approvalSendFixture, agent middleware.AgentIdentity, replyToID string) string {
	t.Helper()
	raw, _ := json.Marshal(map[string]any{"account_id": f.account.ID, "to": []string{"bob@example.org"},
		"subject": "Re: 周报", "body_text": "收到，谢谢。", "in_reply_to_message_id": replyToID})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/messages/send", bytes.NewReader(raw))
	req = req.WithContext(middleware.WithAgentIdentity(req.Context(), agent))
	rec := httptest.NewRecorder()
	handle(f.handler.Send).ServeHTTP(rec, req)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("agent reply = %d, want 202: %s", rec.Code, rec.Body.String())
	}
	data, _ := decodeBody(t, rec)
	id, _ := data["approval_id"].(string)
	if id == "" || data["status"] != "pending_approval" {
		t.Fatalf("agent reply body = %v, want pending_approval with an approval_id", data)
	}
	return id
}

func TestApprovalSendAnsweredDeletedOriginalStillApprovedSent(t *testing.T) {
	f := newApprovalSendFixture(t)
	ctx := context.Background()
	orig, folder := answeredOriginal(t, f)
	agent := f.agent(repository.AgentPermissionSend, true, 5, f.account.ID)
	id := queueReply(t, f, agent, orig.ID)
	if queued := f.load(id); queued.InReplyToMessageID != orig.ID || queued.Status != repository.ApprovalStatusPending {
		t.Fatalf("queued approval = %+v, want a pending reply to %s", queued, orig.ID)
	}
	if f.smtp.SentCount() != 0 {
		t.Fatal("a queued reply reached SMTP before review")
	}

	// The original disappears locally (e.g. deleted on another client) while
	// the reply waits for review.
	if err := f.repo.DeleteMessagesByFolder(ctx, f.userID, folder.ID); err != nil {
		t.Fatalf("DeleteMessagesByFolder: %v", err)
	}
	if _, err := f.repo.GetMessage(ctx, f.userID, orig.ID); !errors.Is(err, repository.ErrNotFound) {
		t.Fatalf("GetMessage after delete err = %v, want ErrNotFound", err)
	}

	rec := f.approve(f.session(f.userID), id)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("approve = %d, want 202: %s", rec.Code, rec.Body.String())
	}
	data, apiErr := decodeBody(t, rec)
	if apiErr != nil || data["id"] != id || data["status"] != repository.ApprovalStatusApprovedSent {
		t.Fatalf("approve body = %v, error = %v", data, apiErr)
	}
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		if f.smtp.SentCount() >= 1 && f.load(id).SentAt != 0 && len(f.sentCopy.accounts) >= 1 {
			break
		}
	}
	stored := f.load(id)
	if stored.Status != repository.ApprovalStatusApprovedSent || stored.SentAt == 0 || stored.ErrorMessage != "" {
		t.Fatalf("stored approval = %+v, want approved_sent without an error", stored)
	}
	if f.smtp.SentCount() != 1 {
		t.Fatalf("SMTP received %d mails, want exactly 1", f.smtp.SentCount())
	}
	sent := f.smtp.SentMessages()[0]
	if len(sent.To) != 1 || sent.To[0] != "bob@example.org" || !strings.Contains(string(sent.Data), "In-Reply-To: <") {
		t.Fatalf("sent mail = to %v:\n%s", sent.To, sent.Data)
	}
	if len(f.sentCopy.accounts) != 1 || f.sentCopy.accounts[0] != f.account.ID {
		t.Fatalf("sent copy accounts = %v, want the sending mailbox once", f.sentCopy.accounts)
	}
	for _, entry := range f.auditActions() {
		if entry.Action == "approval.approve_failed" {
			t.Fatalf("a delivered reply was audited as failed: %+v", entry)
		}
	}

	// A repeated approve must not resend the delivered mail.
	if again := f.approve(f.session(f.userID), id); again.Code != http.StatusConflict {
		t.Fatalf("second approve = %d, want 409", again.Code)
	}
	if f.smtp.SentCount() != 1 || f.load(id).Status != repository.ApprovalStatusApprovedSent {
		t.Fatalf("after a repeated approve: sent %d, status %s", f.smtp.SentCount(), f.load(id).Status)
	}
}

func TestApprovalSendAnsweredExistingOriginalIsMarked(t *testing.T) {
	f := newApprovalSendFixture(t)
	ctx := context.Background()
	orig, _ := answeredOriginal(t, f)
	agent := f.agent(repository.AgentPermissionSend, true, 5, f.account.ID)
	id := queueReply(t, f, agent, orig.ID)

	rec := f.approve(f.session(f.userID), id)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("approve = %d, want 202: %s", rec.Code, rec.Body.String())
	}
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(10 * time.Millisecond) {
		if f.smtp.SentCount() >= 1 && f.load(id).SentAt != 0 {
			break
		}
	}
	if stored := f.load(id); stored.Status != repository.ApprovalStatusApprovedSent {
		t.Fatalf("stored status = %s, want approved_sent", stored.Status)
	}
	if f.smtp.SentCount() != 1 {
		t.Fatalf("SMTP received %d mails, want 1", f.smtp.SentCount())
	}
	if raw := string(f.smtp.SentMessages()[0].Data); !strings.Contains(raw, "In-Reply-To: <weekly-42@example.org>") {
		t.Fatalf("reply lacks the original's Message-ID:\n%s", raw)
	}
	marked, err := f.repo.GetMessage(ctx, f.userID, orig.ID)
	if err != nil {
		t.Fatalf("GetMessage: %v", err)
	}
	if !marked.IsAnswered {
		t.Fatalf("original is not marked answered after the approved reply")
	}
}
