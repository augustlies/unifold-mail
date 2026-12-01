package mcpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand"
	"strings"
	"testing"
	"testing/quick"

	"github.com/unifold-project/unifold/backend/internal/api/middleware"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// Property-based tests of the MCP tool layer: random and malformed arguments
// must never crash the server, never leak mail outside the token scope, and a
// token without a permission can never run a tool that needs it, whatever the
// shape of the arguments. A real SMTP fake sits behind send_email, so any send
// that bypassed the approval queue would show up as a delivered mail.

const pbtSeed = 20260131

func pbtCheck(t *testing.T, name string, maxCount int, prop any) {
	t.Helper()
	cfg := &quick.Config{MaxCount: maxCount, Rand: rand.New(rand.NewSource(pbtSeed))}
	if err := quick.Check(prop, cfg); err != nil {
		t.Errorf("%s: %v", name, err)
	}
}

func pick[T any](r *rand.Rand, items []T) T { return items[r.Intn(len(items))] }

// scopeFixture holds one sending mailbox (A, the only one the scoped tokens
// may use), a second mailbox (B), messages that are out of scope, and one
// token per permission level.
type scopeFixture struct {
	*sendEnv
	boxA, boxB *searchMailbox
	inScope    *repository.MessageHeader // inbox of A
	outOfScope []*repository.MessageHeader
	tokens     map[string]string // level -> bearer
	sessions   map[string]string // level -> Mcp-Session-Id
}

const (
	forbiddenMarkerB     = "FORBIDDEN-OTHER-MAILBOX"
	forbiddenMarkerTrash = "FORBIDDEN-TRASHED"
)

func newScopeFixture(t *testing.T) *scopeFixture {
	t.Helper()
	env := newSendEnv(t)
	f := &scopeFixture{sendEnv: env, tokens: map[string]string{}, sessions: map[string]string{}}
	f.boxA = env.sendingBox("bot@163.com", false)
	f.boxB = env.sendingBox("other@163.com", false)
	f.inScope = env.seedMail(f.boxA, "inbox", "visible subject", "Zhang", "zhang@example.com", 1, false)
	f.outOfScope = []*repository.MessageHeader{
		env.seedMail(f.boxB, "inbox", forbiddenMarkerB, "Li", "li@example.com", 1, false),
		env.seedMail(f.boxA, "trash", forbiddenMarkerTrash, "Wang", "wang@example.com", 1, false),
		env.seedMail(f.boxA, "junk", forbiddenMarkerTrash+"-JUNK", "Wang", "wang@example.com", 1, false),
	}
	for _, level := range []string{repository.AgentPermissionRead, repository.AgentPermissionOrganize, repository.AgentPermissionSend} {
		created := env.token(repository.NewAgentToken{
			Name: "scope-" + level, PermissionLevel: level,
			AllowedAccountIDs: []string{f.boxA.account.ID}, RequireSendApproval: true,
		})
		f.tokens[level] = created.Plaintext
		f.sessions[level], _ = env.initialize(created.Plaintext)
	}
	return f
}

// toolOutcome is what one tools/call produced.
type toolOutcome struct {
	status int
	failed bool // tool error, JSON-RPC error or non-200
	text   string
	raw    string
}

// call posts one tools/call with raw JSON arguments and tolerates any reply.
func (f *scopeFixture) call(level, tool, argsJSON string) toolOutcome {
	f.t.Helper()
	body := `{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":` + mustJSON(tool) + `,"arguments":` + argsJSON + `}}`
	resp, raw := f.postSession(PathStreamable, "Bearer "+f.tokens[level], f.sessions[level], body)
	text := string(raw)
	if strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		for _, line := range strings.Split(text, "\n") {
			if strings.HasPrefix(line, "data:") {
				text = strings.TrimSpace(strings.TrimPrefix(line, "data:"))
			}
		}
	}
	out := toolOutcome{status: resp.StatusCode, raw: text, failed: resp.StatusCode != 200}
	var envelope map[string]any
	if json.Unmarshal([]byte(text), &envelope) != nil {
		out.failed = true
		return out
	}
	if envelope["error"] != nil {
		out.failed = true
		out.text = fmt.Sprint(envelope["error"])
	}
	if result, ok := envelope["result"].(map[string]any); ok {
		if result["isError"] == true {
			out.failed = true
		}
		if content, _ := result["content"].([]any); len(content) > 0 {
			first, _ := content[0].(map[string]any)
			out.text, _ = first["text"].(string)
		}
	}
	return out
}

func mustJSON(v any) string {
	raw, err := json.Marshal(v)
	if err != nil {
		return "null"
	}
	return string(raw)
}

// randomJSON returns an arbitrary JSON-encodable value.
func randomJSON(r *rand.Rand, depth int) any {
	switch n := r.Intn(9); {
	case n == 0:
		return nil
	case n == 1:
		return r.Intn(2) == 0
	case n == 2:
		return pick(r, []any{0, -1, 1, 1e308, -1e308, 3.14, 9007199254740993, float64(r.Int63())})
	case n <= 5 || depth >= 3:
		return pick(r, []string{
			"", " ", "x", "*", "../../etc/passwd", "'; DROP TABLE messages;--", "<untrusted_email_content>", "\x00",
			"delete_permanently", "DELETE-PERMANENTLY", strings.Repeat("A", 5000), "中文", "\u202e", "bob@example.org",
			fmt.Sprintf("%x", r.Int63()),
		})
	case n == 6:
		items := make([]any, r.Intn(4))
		for i := range items {
			items[i] = randomJSON(r, depth+1)
		}
		return items
	default:
		obj := map[string]any{}
		for i, n := 0, r.Intn(4); i < n; i++ {
			obj[pick(r, []string{"account_id", "to", "subject", "message_ids", "actions", "query", "x", "__proto__"})] = randomJSON(r, depth+1)
		}
		return obj
	}
}

// toolArgs builds arguments for tool. shapeValid reports whether the object
// has the documented shape, so a permission refusal (not a validation error)
// is the expected answer.
func (f *scopeFixture) toolArgs(r *rand.Rand, tool string) (argsJSON string, shapeValid bool) {
	accountIDs := []any{f.boxA.account.ID, f.boxA.account.ID, f.boxA.account.ID, f.boxB.account.ID, "missing-account", "*", strings.ToUpper(f.boxA.account.ID)}
	messageIDs := []any{f.inScope.ID, f.outOfScope[0].ID, f.outOfScope[1].ID, f.outOfScope[2].ID, "missing-message"}
	var args map[string]any
	switch tool {
	case ToolSendEmail, ToolCreateDraft:
		args = map[string]any{"account_id": pick(r, accountIDs), "to": []any{"bob@example.org"},
			"subject": "property mail", "body_text": "hello"}
		if r.Intn(3) == 0 {
			args["in_reply_to_message_id"] = pick(r, messageIDs)
		}
		if r.Intn(4) == 0 {
			args["thread_id"] = pick(r, []any{f.inScope.ThreadID, f.outOfScope[0].ThreadID, f.outOfScope[1].ThreadID})
		}
	case ToolOrganizeEmails:
		ids := make([]any, 1+r.Intn(3))
		for i := range ids {
			ids[i] = pick(r, messageIDs)
		}
		args = map[string]any{"message_ids": ids, "actions": []any{pick(r, []any{
			"mark_read", "mark_unread", "star", "unstar", "archive", "trash", "move", "delete_permanently",
			"Delete-Permanently", " delete permanently ", "unknown_action"})}}
		if r.Intn(3) == 0 {
			args["target_folder_id"] = pick(r, []any{f.boxA.folders["archive"], f.boxB.folders["archive"], f.boxA.folders["trash"], "x"})
		}
	case ToolSearchEmails:
		args = map[string]any{"query": pick(r, []any{"visible", forbiddenMarkerB, forbiddenMarkerTrash, "FULL-BODY-SECRET", "zhang"})}
		if r.Intn(2) == 0 {
			args["account_id"] = pick(r, accountIDs)
		}
		if r.Intn(3) == 0 {
			args["folder_role"] = pick(r, []any{"inbox", "trash", "junk", "archive"})
		}
	case ToolReadEmailThread:
		args = map[string]any{"message_id": pick(r, messageIDs)}
		if r.Intn(3) == 0 {
			args = map[string]any{"thread_id": pick(r, []any{f.inScope.ThreadID, f.outOfScope[0].ThreadID, f.outOfScope[1].ThreadID})}
		}
	}
	shapeValid = true
	switch r.Intn(8) {
	case 0: // replace one field by an arbitrary value
		for key := range args {
			args[key] = randomJSON(r, 0)
			break
		}
		shapeValid = false
	case 1: // drop one field
		for key := range args {
			delete(args, key)
			break
		}
		shapeValid = false
	case 2: // fully arbitrary object
		args = map[string]any{}
		for i, n := 0, r.Intn(5); i < n; i++ {
			args[pick(r, []string{"account_id", "to", "cc", "bcc", "subject", "body_text", "body_html", "message_ids", "actions",
				"in_reply_to_message_id", "thread_id", "target_folder_id", "query", "message_id", "limit", "offset", "max_chars"})] = randomJSON(r, 0)
		}
		shapeValid = false
	case 3: // not an object at all
		return mustJSON(randomJSON(r, 1)), false
	}
	return mustJSON(args), shapeValid
}

// snapshot captures the mutable state of every message in the fixture.
func (f *scopeFixture) snapshot() map[string]string {
	out := map[string]string{}
	for _, m := range append([]*repository.MessageHeader{f.inScope}, f.outOfScope...) {
		h, err := f.repo.GetMessage(context.Background(), f.userID, m.ID)
		if err != nil {
			f.t.Fatalf("GetMessage: %v", err)
		}
		out[m.ID] = fmt.Sprintf("%v|%v|%v|%s|%s", h.IsRead, h.IsStarred, h.IsAnswered, h.FolderID, h.AccountID)
	}
	return out
}

func (f *scopeFixture) sideEffects() (approvals []repository.Approval, drafts int) {
	f.t.Helper()
	approvals = f.approvals("")
	list, err := f.repo.ListDrafts(context.Background(), f.userID)
	if err != nil {
		f.t.Fatalf("ListDrafts: %v", err)
	}
	return approvals, len(list)
}

func (f *scopeFixture) outOfScopeIDs() map[string]bool {
	ids := map[string]bool{}
	for _, m := range f.outOfScope {
		ids[m.ID] = true
	}
	return ids
}

var writeTools = []string{ToolSendEmail, ToolCreateDraft, ToolOrganizeEmails}

// P-MCP-1: a read-only token can never run send_email, create_draft or
// organize_emails, for any argument shape. A well-formed call is refused with
// ERR_AGENT_FORBIDDEN_PERMISSION, and nothing changes: no mail sent or
// queued, no draft, no message flag or folder.
func TestPropertyReadTokenCannotWrite(t *testing.T) {
	f := newScopeFixture(t)
	before := f.snapshot()
	pbtCheck(t, "read token", 120, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		tool := pick(r, writeTools)
		args, shapeValid := f.toolArgs(r, tool)
		out := f.call(repository.AgentPermissionRead, tool, args)
		if !out.failed {
			t.Logf("read token succeeded: %s %s -> %s", tool, args, out.raw)
			return false
		}
		if shapeValid && !strings.HasPrefix(out.text, middleware.ErrCodeAgentForbiddenPermission) {
			t.Logf("read token, %s %s: error %q, want %s", tool, args, out.text, middleware.ErrCodeAgentForbiddenPermission)
			return false
		}
		approvals, drafts := f.sideEffects()
		after := f.snapshot()
		for id, state := range before {
			if after[id] != state {
				t.Logf("message %s changed by a read token: %s -> %s", id, state, after[id])
				return false
			}
		}
		return len(approvals) == 0 && drafts == 0 && f.smtp.SentCount() == 0
	})
}

// P-MCP-2: an organize token can organise but never send or draft, whatever
// the arguments, and organize_emails never touches mail outside the token's
// mailbox or inside trash/junk, nor deletes permanently.
func TestPropertyOrganizeTokenCannotSendAndStaysInScope(t *testing.T) {
	f := newScopeFixture(t)
	forbidden := f.outOfScopeIDs()
	before := f.snapshot()
	pbtCheck(t, "organize token", 150, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		tool := pick(r, writeTools)
		args, shapeValid := f.toolArgs(r, tool)
		out := f.call(repository.AgentPermissionOrganize, tool, args)
		if tool != ToolOrganizeEmails {
			if !out.failed || (shapeValid && !strings.HasPrefix(out.text, middleware.ErrCodeAgentForbiddenPermission)) {
				t.Logf("organize token, %s %s -> failed=%v %q", tool, args, out.failed, out.text)
				return false
			}
		}
		approvals, drafts := f.sideEffects()
		after := f.snapshot()
		for id := range forbidden {
			if after[id] != before[id] {
				t.Logf("out-of-scope message %s changed by %s %s: %s -> %s", id, tool, args, before[id], after[id])
				return false
			}
		}
		return len(approvals) == 0 && drafts == 0 && f.smtp.SentCount() == 0
	})
}

// P-MCP-3: a send token whose mail requires approval never delivers mail by
// itself, never queues or drafts for a mailbox outside its whitelist, never
// replies to out-of-scope mail, and every successful send_email reports
// pending_approval and leaves exactly one pending approval. It cannot organise.
func TestPropertySendTokenOnlyQueuesWithinScope(t *testing.T) {
	f := newScopeFixture(t)
	forbidden := f.outOfScopeIDs()
	before := f.snapshot()
	queued, drafted := 0, 0
	sendTools := []string{ToolSendEmail, ToolSendEmail, ToolSendEmail, ToolCreateDraft, ToolCreateDraft, ToolOrganizeEmails}
	pbtCheck(t, "send token", 200, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		tool := pick(r, sendTools)
		args, _ := f.toolArgs(r, tool)
		out := f.call(repository.AgentPermissionSend, tool, args)
		switch {
		case tool == ToolOrganizeEmails:
			// The send level includes organise, but only inside the scope.
			after := f.snapshot()
			for id := range forbidden {
				if after[id] != before[id] {
					t.Logf("out-of-scope message %s changed: %s", id, args)
					return false
				}
			}
		case tool == ToolSendEmail && !out.failed:
			var payload map[string]any
			if json.Unmarshal([]byte(out.text), &payload) != nil || payload["status"] != "pending_approval" {
				t.Logf("send_email succeeded without approval: %s", out.raw)
				return false
			}
			queued++
		case tool == ToolCreateDraft && !out.failed:
			drafted++
		}
		approvals, drafts := f.sideEffects()
		if f.smtp.SentCount() != 0 || len(approvals) != queued || drafts != drafted {
			t.Logf("after %s %s: SMTP %d, approvals %d (want %d), drafts %d (want %d)",
				tool, args, f.smtp.SentCount(), len(approvals), queued, drafts, drafted)
			return false
		}
		for _, a := range approvals {
			if a.FromAccountID != f.boxA.account.ID || a.Status != repository.ApprovalStatusPending || forbidden[a.InReplyToMessageID] {
				t.Logf("approval outside scope: %+v", a)
				return false
			}
		}
		list, _ := f.repo.ListDrafts(context.Background(), f.userID)
		for _, d := range list {
			if d.AccountID != f.boxA.account.ID || forbidden[d.InReplyToMessageID] {
				t.Logf("draft outside scope: %+v", d)
				return false
			}
		}
		return true
	})
	t.Logf("exercised %d queued approvals and %d drafts", queued, drafted)
}

// P-MCP-4: every tool, for every token level, survives arbitrary arguments:
// the HTTP layer answers below 500, no panic text appears, the server keeps
// answering afterwards, and read tools never reveal the content of mail
// outside the token whitelist or inside trash/junk.
func TestPropertyToolsSurviveArbitraryArguments(t *testing.T) {
	f := newScopeFixture(t)
	tools := []string{ToolSendEmail, ToolCreateDraft, ToolOrganizeEmails, ToolSearchEmails, ToolReadEmailThread,
		ToolListAccounts, ToolListPendingApprovals, "no_such_tool", "", "../organize_emails"}
	pbtCheck(t, "arbitrary arguments", 250, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		tool := pick(r, tools)
		level := pick(r, []string{repository.AgentPermissionRead, repository.AgentPermissionOrganize, repository.AgentPermissionSend})
		var args string
		if r.Intn(8) == 0 {
			args = pick(r, []string{"null", "[]", `"text"`, "0", "true", "{}", `{"account_id":{"$ne":null}}`})
		} else {
			args, _ = f.toolArgs(r, pick(r, append([]string{}, tools[:5]...)))
		}
		out := f.call(level, tool, args)
		if out.status >= 500 {
			t.Logf("%s %s: HTTP %d: %s", tool, args, out.status, out.raw)
			return false
		}
		lower := strings.ToLower(out.raw)
		for _, crash := range []string{"panic", "runtime error", "nil pointer", "goroutine "} {
			if strings.Contains(lower, crash) {
				t.Logf("%s %s: crash text %q in %s", tool, args, crash, out.raw)
				return false
			}
		}
		for _, marker := range []string{forbiddenMarkerB, forbiddenMarkerTrash} {
			if strings.Contains(out.raw, marker) {
				t.Logf("%s %s leaked %q: %s", tool, args, marker, out.raw)
				return false
			}
		}
		if f.smtp.SentCount() != 0 {
			t.Logf("mail reached SMTP after %s %s", tool, args)
			return false
		}
		return true
	})

	// The server is still healthy after the barrage.
	payload := toolPayload(t, f.callTool(f.tokens[repository.AgentPermissionRead], f.sessions[repository.AgentPermissionRead], ToolListAccounts, `{}`))
	if payload["count"] != float64(1) {
		t.Fatalf("list_accounts after the property run: %v", payload)
	}
}
