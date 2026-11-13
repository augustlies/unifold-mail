package mcpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"net"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/handlers"
	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
	"github.com/unifold-project/unifold/backend/internal/smtpengine"
	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

const sendTestPassword = "mcp-app-password"

// sendEnv wires a real SMTP engine (pointed at fakemail) and the shared
// Agent send core into the MCP test server.
type sendEnv struct {
	*mcpTestEnv
	smtp   *fakemail.Server
	kek    []byte
	frames *events.Subscription
	copies int
}

func (s *sendEnv) HandleSentCopy(context.Context, string, *repository.Account, []byte) error {
	s.copies++
	return nil
}

func newSendEnv(t *testing.T) *sendEnv {
	t.Helper()
	env := &sendEnv{mcpTestEnv: newMCPTestEnv(t), kek: bytes.Repeat([]byte{0x22}, crypto.KeySize)}
	smtp, err := fakemail.New(fakemail.Config{Username: "bot@163.com", Password: sendTestPassword})
	if err != nil {
		t.Fatalf("fakemail.New: %v", err)
	}
	t.Cleanup(func() { _ = smtp.Close() })
	env.smtp = smtp
	hub := events.NewHub()
	t.Cleanup(hub.Close)
	env.frames = hub.Subscribe(context.Background(), env.userID)
	t.Cleanup(env.frames.Cancel)
	sender := smtpengine.NewSender(env.repo, env.repo, env.kek)
	sender.RateWait = 10 * time.Millisecond
	sender.Timeout = 10 * time.Second
	core := handlers.NewAgentSendService(env.repo, sender, env, nil, hub)
	s, err := New(Deps{Repo: env.repo, Auth: env.auth, Searcher: env.search, Hub: hub,
		Reader: &fakeReader{repo: env.repo, remote: map[string][2]string{}}, AgentSender: core})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	env.srv.Close()
	env.srv = httptest.NewServer(s.StreamableHandler())
	t.Cleanup(env.srv.Close)
	return env
}

// sendingBox is a mailbox with real (sealed) SMTP credentials of fakemail.
func (s *sendEnv) sendingBox(email string, receiveOnly bool) *searchMailbox {
	s.t.Helper()
	cred, dek, _, err := crypto.SealCredential(s.kek, 1, []byte(sendTestPassword))
	if err != nil {
		s.t.Fatalf("SealCredential: %v", err)
	}
	host, portText, _ := net.SplitHostPort(s.smtp.SMTPAddr())
	port, _ := strconv.Atoi(portText)
	ctx := context.Background()
	account, err := s.repo.CreateAccount(ctx, s.userID, repository.NewAccount{
		EmailAddress: email, DisplayName: "Bot", ProviderCode: "netease",
		IMAPHost: "imap.163.com", IMAPUsername: email, SMTPHost: host, SMTPPort: port,
		SMTPSecurity: "none", SMTPUsername: "bot@163.com", EncryptedCredential: cred,
		EncryptedDEK: dek, KeyVersion: 1, SyncDays: -1, ReceiveOnly: receiveOnly,
	})
	if err != nil {
		s.t.Fatalf("CreateAccount: %v", err)
	}
	if _, err := s.repo.UpsertFolders(ctx, s.userID, account.ID, searchFolders); err != nil {
		s.t.Fatalf("UpsertFolders: %v", err)
	}
	folders, _ := s.repo.ListFoldersByAccount(ctx, s.userID, account.ID)
	box := &searchMailbox{account: account, folders: map[string]string{}}
	for _, folder := range folders {
		box.folders[folder.Role] = folder.ID
	}
	return box
}

func (s *sendEnv) sendToken(approval bool, limit int, allowed ...string) *repository.CreatedAgentToken {
	in := repository.NewAgentToken{PermissionLevel: repository.AgentPermissionSend,
		RequireSendApproval: approval, DailySendLimit: limit}
	if len(allowed) > 0 {
		in.AllowedAccountIDs = allowed
	}
	return s.token(in)
}

func (s *sendEnv) call(bearer, tool string, args map[string]any) map[string]any {
	s.t.Helper()
	session, _ := s.initialize(bearer)
	raw, _ := json.Marshal(args)
	return s.callTool(bearer, session, tool, string(raw))
}

func mailArgs(accountID string) map[string]any {
	return map[string]any{"account_id": accountID, "to": []string{"bob@example.org"},
		"subject": "MCP 发信", "body_text": "你好 Bob"}
}

func wantError(t *testing.T, result map[string]any, code string) {
	t.Helper()
	if text := errorText(t, result); !strings.HasPrefix(text, code) {
		t.Fatalf("error = %q, want %s", text, code)
	}
}

func (s *sendEnv) approvals(status string) []repository.Approval {
	s.t.Helper()
	rows, err := s.repo.ListApprovals(context.Background(), s.userID, status, 50, 0)
	if err != nil {
		s.t.Fatalf("ListApprovals: %v", err)
	}
	return rows
}

func TestMCPWriteLowPermissionRefused(t *testing.T) {
	env := newSendEnv(t)
	box := env.sendingBox("bot@163.com", false)
	msg := env.seedMail(box, "inbox", "权限", "张三", "zhang@example.com", 1, false)
	reader := env.token(repository.NewAgentToken{}).Plaintext
	wantError(t, env.call(reader, ToolOrganizeEmails, map[string]any{"message_ids": []string{msg.ID},
		"actions": []string{"mark_read"}}), middleware.ErrCodeAgentForbiddenPermission)
	organizer := env.token(repository.NewAgentToken{PermissionLevel: repository.AgentPermissionOrganize}).Plaintext
	wantError(t, env.call(organizer, ToolOrganizeEmails, map[string]any{"message_ids": []string{msg.ID},
		"actions": []string{"delete_permanently"}}), middleware.ErrCodeAgentForbiddenPermanentDelete)
	for _, tool := range []string{ToolSendEmail, ToolCreateDraft} {
		wantError(t, env.call(organizer, tool, mailArgs(box.account.ID)), middleware.ErrCodeAgentForbiddenPermission)
		wantError(t, env.call(reader, tool, mailArgs(box.account.ID)), middleware.ErrCodeAgentForbiddenPermission)
	}
	if env.smtp.SentCount() != 0 || len(env.approvals("")) != 0 {
		t.Fatal("a low-permission token reached SMTP or the approval queue")
	}
	if drafts, _ := env.repo.ListDrafts(context.Background(), env.userID); len(drafts) != 0 {
		t.Fatalf("drafts = %v, want none", drafts)
	}
}

func TestMCPWriteCreateDraft(t *testing.T) {
	env := newSendEnv(t)
	box := env.sendingBox("bot@163.com", false)
	other := env.sendingBox("other@163.com", false)
	recvOnly := env.sendingBox("recv@163.com", true)
	original := env.seedMail(box, "inbox", "原邮件", "张三", "zhang@example.com", 1, false)
	trashed := env.seedMail(box, "trash", "废纸篓", "张三", "zhang@example.com", 1, false)
	tok := env.sendToken(true, 0, box.account.ID, recvOnly.account.ID).Plaintext

	payload := toolPayload(t, env.call(tok, ToolCreateDraft, mailArgs(box.account.ID)))
	draft, err := env.repo.GetDraft(context.Background(), env.userID, payload["draft_id"].(string))
	if err != nil || draft.AccountID != box.account.ID || draft.Subject != "MCP 发信" || draft.To[0] != "bob@example.org" {
		t.Fatalf("draft = %+v, err = %v", draft, err)
	}
	// A reply by thread_id is linked to the newest message of the thread.
	args := mailArgs(box.account.ID)
	args["thread_id"] = original.ThreadID
	payload = toolPayload(t, env.call(tok, ToolCreateDraft, args))
	if payload["in_reply_to_message_id"] != original.ID {
		t.Fatalf("reply payload = %v", payload)
	}
	args = mailArgs(box.account.ID)
	args["in_reply_to_message_id"] = original.ID
	if payload = toolPayload(t, env.call(tok, ToolCreateDraft, args)); payload["in_reply_to_message_id"] != original.ID {
		t.Fatalf("reply payload = %v", payload)
	}

	wantError(t, env.call(tok, ToolCreateDraft, mailArgs(other.account.ID)), middleware.ErrCodeAgentForbiddenAccount)
	wantError(t, env.call(tok, ToolCreateDraft, mailArgs(recvOnly.account.ID)), "ERR_ACCOUNT_RECEIVE_ONLY")
	wantError(t, env.call(tok, ToolCreateDraft, map[string]any{"subject": "x"}), "INVALID_REQUEST")
	args["in_reply_to_message_id"] = trashed.ID
	wantError(t, env.call(tok, ToolCreateDraft, args), middleware.ErrCodeAgentForbiddenFolder)
	args["in_reply_to_message_id"] = "no-such-message"
	wantError(t, env.call(tok, ToolCreateDraft, args), "NOT_FOUND")
	if drafts, _ := env.repo.ListDrafts(context.Background(), env.userID); len(drafts) != 3 {
		t.Fatalf("drafts = %d, want 3", len(drafts))
	}
}

func TestMCPWriteSendQueuedForApproval(t *testing.T) {
	env := newSendEnv(t)
	box := env.sendingBox("bot@163.com", false)
	tok := env.sendToken(true, 0)
	payload := toolPayload(t, env.call(tok.Plaintext, ToolSendEmail, mailArgs(box.account.ID)))
	if payload["status"] != handlers.AgentSendStatusPending || payload["approval_id"] == "" || payload["approval_id"] == nil {
		t.Fatalf("payload = %v", payload)
	}
	pending := env.approvals(repository.ApprovalStatusPending)
	if len(pending) != 1 || pending[0].ID != payload["approval_id"] || pending[0].TokenID != tok.Token.ID {
		t.Fatalf("pending approvals = %+v", pending)
	}
	select {
	case frame := <-env.frames.Frames:
		if !strings.Contains(string(frame), events.TypeApprovalPending) || !strings.Contains(string(frame), pending[0].ID) {
			t.Fatalf("frame = %s", frame)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("no approval.pending event")
	}
	if env.smtp.SentCount() != 0 {
		t.Fatalf("SMTP used for a pending approval: %d", env.smtp.SentCount())
	}
	other := env.sendingBox("other@163.com", false)
	scoped := env.sendToken(true, 0, box.account.ID).Plaintext
	wantError(t, env.call(scoped, ToolSendEmail, mailArgs(other.account.ID)), middleware.ErrCodeAgentForbiddenAccount)
	if len(env.approvals("")) != 1 {
		t.Fatal("a non-whitelisted mailbox reached the approval queue")
	}
}

func TestMCPWriteSendDirectWithinDailyLimit(t *testing.T) {
	env := newSendEnv(t)
	box := env.sendingBox("bot@163.com", false)
	tok := env.sendToken(false, 1)
	payload := toolPayload(t, env.call(tok.Plaintext, ToolSendEmail, mailArgs(box.account.ID)))
	if payload["status"] != handlers.AgentSendStatusSent || payload["message_id"] == nil {
		t.Fatalf("payload = %v", payload)
	}
	if env.smtp.SentCount() != 1 || env.copies != 1 {
		t.Fatalf("sent = %d copies = %d, want 1/1", env.smtp.SentCount(), env.copies)
	}
	auto := env.approvals(repository.ApprovalStatusAutoSent)
	if len(auto) != 1 || auto[0].ID != payload["approval_id"] || auto[0].TokenID != tok.Token.ID {
		t.Fatalf("auto_sent rows = %+v", auto)
	}
	text := errorText(t, env.call(tok.Plaintext, ToolSendEmail, mailArgs(box.account.ID)))
	if !strings.HasPrefix(text, "ERR_DAILY_SEND_LIMIT_EXCEEDED") || !strings.Contains(text, "limit 1, used 1") {
		t.Fatalf("error = %q", text)
	}
	if env.smtp.SentCount() != 1 {
		t.Fatalf("over-limit call reached SMTP: %d", env.smtp.SentCount())
	}
	recvOnly := env.sendingBox("recv@163.com", true)
	wantError(t, env.call(env.sendToken(false, 5).Plaintext, ToolSendEmail, mailArgs(recvOnly.account.ID)),
		"ERR_ACCOUNT_RECEIVE_ONLY")
}

func TestMCPWriteAllToolsAudited(t *testing.T) {
	env := newSendEnv(t)
	box := env.sendingBox("bot@163.com", false)
	msg := env.seedMail(box, "inbox", "审计轨迹", "张三", "zhang@example.com", 1, false)
	tok := env.sendToken(true, 0)
	calls := []struct {
		tool string
		args map[string]any
	}{
		{ToolListAccounts, map[string]any{}},
		{ToolSearchEmails, map[string]any{"query": "审计轨迹"}},
		{ToolReadEmailThread, map[string]any{"message_id": msg.ID}},
		{ToolListPendingApprovals, map[string]any{}},
		{ToolOrganizeEmails, map[string]any{"message_ids": []string{msg.ID}, "actions": []string{"star"}}},
		{ToolCreateDraft, mailArgs(box.account.ID)},
		{ToolSendEmail, mailArgs(box.account.ID)},
	}
	for _, c := range calls {
		if res := env.call(tok.Plaintext, c.tool, c.args); res["isError"] == true {
			t.Fatalf("%s failed: %v", c.tool, res)
		}
	}
	seen := map[string]int{}
	for _, entry := range env.audits() {
		if entry.ActorType != repository.ActorAgentToken || entry.ActorID != tok.Token.ID {
			t.Fatalf("actor = %s/%s", entry.ActorType, entry.ActorID)
		}
		if strings.Contains(entry.DetailJSON, tok.Plaintext) || strings.Contains(entry.DetailJSON, "你好 Bob") {
			t.Fatalf("audit detail leaks token or body: %s", entry.DetailJSON)
		}
		seen[entry.Action]++
	}
	for _, c := range calls {
		if seen[c.tool] == 0 {
			t.Fatalf("no audit row for %s: %v", c.tool, seen)
		}
	}
	// send_email: the MCP tools/call row plus the send core's outcome row.
	if seen[ToolSendEmail] != 2 {
		t.Fatalf("send_email audit rows = %d, want 2", seen[ToolSendEmail])
	}
}

func TestMCPSendEmail_NoRecipientsCleanError(t *testing.T) {
	env := newSendEnv(t)
	box := env.seedSearchMailbox("send@example.com")
	tok := env.token(repository.NewAgentToken{PermissionLevel: repository.AgentPermissionSend})
	session, _ := env.initialize(tok.Plaintext)

	raw, _ := json.Marshal(map[string]any{
		"account_id": box.account.ID,
		"subject":    "hi",
		"body_text":  "hello",
	})
	res := env.callTool(tok.Plaintext, session, ToolSendEmail, string(raw))
	msg := errorText(t, res)
	if !strings.HasPrefix(msg, "INVALID_REQUEST:") || strings.Contains(msg, "repository:") {
		t.Fatalf("unexpected error text: %q", msg)
	}
}
