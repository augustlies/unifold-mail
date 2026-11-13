package mcpserver

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/events"
)

// writeProbe records Worker wake-ups and the message.updated frames.
type writeProbe struct {
	mu    sync.Mutex
	woken []string
	sub   *events.Subscription
}

func (p *writeProbe) wakes() []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]string(nil), p.woken...)
}

// frames drains every frame published so far.
func (p *writeProbe) frames() []string {
	var out []string
	for {
		select {
		case frame := <-p.sub.Frames:
			out = append(out, string(frame))
		case <-time.After(100 * time.Millisecond):
			return out
		}
	}
}

// withWriter rebuilds the test server with the hub and the Worker wake wired.
func (e *mcpTestEnv) withWriter() *writeProbe {
	e.t.Helper()
	hub := events.NewHub()
	probe := &writeProbe{sub: hub.Subscribe(context.Background(), e.userID)}
	e.t.Cleanup(probe.sub.Cancel)
	wake := func(userID, accountID string) {
		probe.mu.Lock()
		probe.woken = append(probe.woken, userID+"/"+accountID)
		probe.mu.Unlock()
	}
	s, err := New(Deps{Repo: e.repo, Auth: e.auth, Searcher: e.search, Hub: hub, Wake: wake})
	if err != nil {
		e.t.Fatalf("New: %v", err)
	}
	e.srv.Close()
	e.srv = httptest.NewServer(s.StreamableHandler())
	e.t.Cleanup(e.srv.Close)
	return probe
}

func (e *mcpTestEnv) organizeCall(bearer string, args map[string]any) map[string]any {
	e.t.Helper()
	session, _ := e.initialize(bearer)
	raw, _ := json.Marshal(args)
	return e.callTool(bearer, session, ToolOrganizeEmails, string(raw))
}

func (e *mcpTestEnv) organizeToken(allowed ...string) string {
	e.t.Helper()
	in := repository.NewAgentToken{PermissionLevel: repository.AgentPermissionOrganize}
	if len(allowed) > 0 {
		in.AllowedAccountIDs = allowed
	}
	return e.token(in).Plaintext
}

func (e *mcpTestEnv) header(id string) *repository.MessageHeader {
	e.t.Helper()
	msg, err := e.repo.GetMessage(context.Background(), e.userID, id)
	if err != nil {
		e.t.Fatalf("GetMessage(%s): %v", id, err)
	}
	return msg
}

func (e *mcpTestEnv) queued(accountID string) []repository.SyncAction {
	e.t.Helper()
	rows, err := e.repo.ListSyncActions(context.Background(), e.userID, accountID, 0)
	if err != nil {
		e.t.Fatalf("ListSyncActions: %v", err)
	}
	return rows
}

// assertUntouched checks a message kept its seeded state and nothing queued.
func (e *mcpTestEnv) assertUntouched(box *searchMailbox, role string, msgs ...*repository.MessageHeader) {
	e.t.Helper()
	for _, msg := range msgs {
		got := e.header(msg.ID)
		if got.IsRead || got.IsStarred || got.FolderID != box.folders[role] {
			e.t.Fatalf("message %s changed: read=%v star=%v folder=%s", msg.ID, got.IsRead, got.IsStarred, got.FolderID)
		}
	}
	if rows := e.queued(box.account.ID); len(rows) != 0 {
		e.t.Fatalf("sync_actions = %v, want none", rows)
	}
}

func TestMCPWriteReadTokenRejected(t *testing.T) {
	env := newMCPTestEnv(t)
	env.withWriter()
	box := env.seedSearchMailbox("read@example.com")
	msg := env.seedMail(box, "inbox", "只读令牌", "张三", "zhang@example.com", 1, false)
	tok := env.token(repository.NewAgentToken{}).Plaintext
	text := errorText(t, env.organizeCall(tok, map[string]any{
		"message_ids": []string{msg.ID}, "actions": []string{"mark_read"}}))
	if !strings.HasPrefix(text, middleware.ErrCodeAgentForbiddenPermission) {
		t.Fatalf("error = %q, want %s", text, middleware.ErrCodeAgentForbiddenPermission)
	}
	env.assertUntouched(box, "inbox", msg)
}

func TestMCPWritePermanentDeleteRejected(t *testing.T) {
	env := newMCPTestEnv(t)
	env.withWriter()
	box := env.seedSearchMailbox("del@example.com")
	msg := env.seedMail(box, "inbox", "永久删除", "张三", "zhang@example.com", 1, false)
	tok := env.organizeToken()
	for _, spelling := range []string{"delete_permanently", "DELETE-PERMANENTLY"} {
		text := errorText(t, env.organizeCall(tok, map[string]any{
			"message_ids": []string{msg.ID}, "actions": []string{"mark_read", "star", spelling}}))
		if !strings.HasPrefix(text, middleware.ErrCodeAgentForbiddenPermanentDelete) {
			t.Fatalf("error = %q, want %s", text, middleware.ErrCodeAgentForbiddenPermanentDelete)
		}
	}
	env.assertUntouched(box, "inbox", msg)
}

func TestMCPWriteActionsApplied(t *testing.T) {
	env := newMCPTestEnv(t)
	probe := env.withWriter()
	box := env.seedSearchMailbox("ok@example.com")
	a := env.seedMail(box, "inbox", "整理一", "张三", "zhang@example.com", 1, false)
	b := env.seedMail(box, "inbox", "整理二", "张三", "zhang@example.com", 2, false)
	tok := env.organizeToken()

	result := env.organizeCall(tok, map[string]any{
		"message_ids": []string{a.ID, b.ID}, "actions": []string{"mark_read", "star", "archive"}})
	if result["isError"] == true {
		t.Fatalf("organize failed: %v", result)
	}
	if payload := toolPayload(t, result); payload["count"] != float64(2) || payload["target_folder_id"] != box.folders["archive"] {
		t.Fatalf("payload = %v", payload)
	}
	for _, msg := range []*repository.MessageHeader{a, b} {
		got := env.header(msg.ID)
		if !got.IsRead || !got.IsStarred || got.FolderID != box.folders["archive"] {
			t.Fatalf("message %s = read %v star %v folder %s", msg.ID, got.IsRead, got.IsStarred, got.FolderID)
		}
	}
	if rows := env.queued(box.account.ID); len(rows) != 6 {
		t.Fatalf("sync_actions = %d rows, want 6", len(rows))
	}
	frames := probe.frames()
	if len(frames) != 3 || !strings.Contains(frames[2], `"action":"archive"`) ||
		!strings.Contains(frames[2], `"target_folder_id":"`+box.folders["archive"]+`"`) ||
		!strings.Contains(frames[0], `"message_ids":["`+a.ID+`","`+b.ID+`"]`) {
		t.Fatalf("message.updated frames = %v", frames)
	}
	if wakes := probe.wakes(); len(wakes) != 3 || wakes[0] != env.userID+"/"+box.account.ID {
		t.Fatalf("wakes = %v", wakes)
	}

	// trash files the mail into the trash folder.
	c := env.seedMail(box, "inbox", "整理三", "张三", "zhang@example.com", 3, true)
	if res := env.organizeCall(tok, map[string]any{"message_ids": []string{c.ID}, "actions": []string{"trash"}}); res["isError"] == true {
		t.Fatalf("trash failed: %v", res)
	}
	if got := env.header(c.ID); got.FolderID != box.folders["trash"] {
		t.Fatalf("trash folder = %s", got.FolderID)
	}
	// move back to the inbox, then unread/unstar.
	if res := env.organizeCall(tok, map[string]any{"message_ids": []string{a.ID},
		"actions": []string{"move", "mark_unread", "unstar"}, "target_folder_id": box.folders["inbox"]}); res["isError"] == true {
		t.Fatalf("move failed: %v", res)
	}
	if got := env.header(a.ID); got.FolderID != box.folders["inbox"] || got.IsRead || got.IsStarred {
		t.Fatalf("after move = folder %s read %v star %v", got.FolderID, got.IsRead, got.IsStarred)
	}
}

func TestMCPWriteWhitelistRejectsWholeBatch(t *testing.T) {
	env := newMCPTestEnv(t)
	env.withWriter()
	allowed := env.seedSearchMailbox("allowed@example.com")
	other := env.seedSearchMailbox("other@example.com")
	mine := env.seedMail(allowed, "inbox", "白名单内", "张三", "zhang@example.com", 1, false)
	theirs := env.seedMail(other, "inbox", "白名单外", "李四", "li@example.com", 1, false)
	tok := env.organizeToken(allowed.account.ID)
	text := errorText(t, env.organizeCall(tok, map[string]any{
		"message_ids": []string{mine.ID, theirs.ID}, "actions": []string{"mark_read"}}))
	if !strings.HasPrefix(text, middleware.ErrCodeAgentForbiddenAccount) {
		t.Fatalf("error = %q, want %s", text, middleware.ErrCodeAgentForbiddenAccount)
	}
	env.assertUntouched(allowed, "inbox", mine)
	env.assertUntouched(other, "inbox", theirs)

	// An unknown id also refuses the batch without touching the rest.
	text = errorText(t, env.organizeCall(tok, map[string]any{
		"message_ids": []string{mine.ID, "no-such-message"}, "actions": []string{"star"}}))
	if !strings.HasPrefix(text, "NOT_FOUND") {
		t.Fatalf("error = %q, want NOT_FOUND", text)
	}
	env.assertUntouched(allowed, "inbox", mine)
}

func TestMCPWriteTrashAndJunkNotTargets(t *testing.T) {
	env := newMCPTestEnv(t)
	env.withWriter()
	box := env.seedSearchMailbox("hidden@example.com")
	inbox := env.seedMail(box, "inbox", "收件箱", "张三", "zhang@example.com", 1, false)
	tok := env.organizeToken()
	for _, role := range []string{"trash", "junk"} {
		hidden := env.seedMail(box, role, "隐藏 "+role, "张三", "zhang@example.com", 1, false)
		text := errorText(t, env.organizeCall(tok, map[string]any{
			"message_ids": []string{inbox.ID, hidden.ID}, "actions": []string{"mark_read"}}))
		if !strings.HasPrefix(text, middleware.ErrCodeAgentForbiddenFolder) {
			t.Fatalf("%s: error = %q, want %s", role, text, middleware.ErrCodeAgentForbiddenFolder)
		}
		env.assertUntouched(box, role, hidden)
	}
	// Moving into junk is refused as well.
	text := errorText(t, env.organizeCall(tok, map[string]any{"message_ids": []string{inbox.ID},
		"actions": []string{"move"}, "target_folder_id": box.folders["junk"]}))
	if !strings.HasPrefix(text, middleware.ErrCodeAgentForbiddenFolder) {
		t.Fatalf("move to junk error = %q", text)
	}
	env.assertUntouched(box, "inbox", inbox)
}

func TestMCPWriteInvalidRequests(t *testing.T) {
	env := newMCPTestEnv(t)
	env.withWriter()
	box := env.seedSearchMailbox("bad@example.com")
	msg := env.seedMail(box, "inbox", "参数", "张三", "zhang@example.com", 1, false)
	tok := env.organizeToken()
	cases := []map[string]any{
		{"message_ids": []string{msg.ID}, "actions": []string{"explode"}},
		{"message_ids": []string{}, "actions": []string{"star"}},
		{"message_ids": []string{msg.ID}, "actions": []string{}},
		{"message_ids": []string{msg.ID}, "actions": []string{"move"}},
		{"message_ids": []string{msg.ID}, "actions": []string{"archive", "trash"}},
	}
	for _, args := range cases {
		if text := errorText(t, env.organizeCall(tok, args)); text == "" {
			t.Fatalf("%v: empty error", args)
		}
	}
	env.assertUntouched(box, "inbox", msg)
}

func TestMCPWriteAudited(t *testing.T) {
	env := newMCPTestEnv(t)
	env.withWriter()
	box := env.seedSearchMailbox("audit@example.com")
	msg := env.seedMail(box, "inbox", "审计", "张三", "zhang@example.com", 1, false)
	created := env.token(repository.NewAgentToken{PermissionLevel: repository.AgentPermissionOrganize})
	env.organizeCall(created.Plaintext, map[string]any{"message_ids": []string{msg.ID}, "actions": []string{"mark_read"}})
	env.organizeCall(created.Plaintext, map[string]any{"message_ids": []string{msg.ID}, "actions": []string{"delete_permanently"}})

	var rows []repository.AuditEntry
	for _, entry := range env.audits() {
		if entry.Action == ToolOrganizeEmails {
			rows = append(rows, entry)
		}
	}
	if len(rows) != 2 {
		t.Fatalf("organize_emails audit rows = %d, want 2", len(rows))
	}
	for _, entry := range rows {
		if entry.ActorType != repository.ActorAgentToken || entry.ActorID != created.Token.ID {
			t.Fatalf("actor = %s/%s", entry.ActorType, entry.ActorID)
		}
		if !strings.Contains(entry.DetailJSON, msg.ID) || strings.Contains(entry.DetailJSON, created.Plaintext) {
			t.Fatalf("detail = %s", entry.DetailJSON)
		}
	}
	joined := rows[0].DetailJSON + rows[1].DetailJSON
	for _, want := range []string{"mark_read", "delete_permanently", `"is_error":true`, `"is_error":false`} {
		if !strings.Contains(joined, want) {
			t.Fatalf("audit details miss %s: %s", want, joined)
		}
	}
}

func TestMCPOrganizeEmails_UnknownActionListsAvailable(t *testing.T) {
	env := newMCPTestEnv(t)
	box := env.seedSearchMailbox("org@example.com")
	msg := env.seedMail(box, "inbox", "Test", "Alice", "a@example.com", 1, false)
	tok := env.token(repository.NewAgentToken{PermissionLevel: repository.AgentPermissionOrganize})

	res := env.organizeCall(tok.Plaintext, map[string]any{
		"message_ids": []string{msg.ID},
		"actions":     []string{"bogus_action"},
	})
	errMsg := errorText(t, res)
	for _, want := range []string{"mark_read", "mark_unread", "star", "unstar", "archive", "trash", "move"} {
		if !strings.Contains(errMsg, want) {
			t.Fatalf("unknown action error %q missing %q", errMsg, want)
		}
	}
}
