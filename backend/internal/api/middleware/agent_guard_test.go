package middleware

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/unifold-project/unifold/backend/internal/db"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

// batchProbe stands in for an action executor: it must never run when the
// guard rejects the batch.
func batchProbe(executed *[]string, actions []string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if WriteAgentScopeError(w, RejectAgentPermanentDelete(r.Context(), actions)) {
			return
		}
		*executed = append(*executed, actions...)
		w.WriteHeader(http.StatusNoContent)
	})
}

func TestAgentPermanentDeleteRejectsWholeBatch(t *testing.T) {
	for _, spelling := range []string{"delete_permanently", " DELETE_PERMANENTLY ", "Delete-Permanently"} {
		var executed []string
		rec := httptest.NewRecorder()
		req := agentRequest(AgentPermissionOrganize, []string{"*"})
		batchProbe(&executed, []string{"mark_read", spelling, "archive"}).ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%q: status = %d, want 403", spelling, rec.Code)
		}
		var body struct {
			Error struct{ Code string } `json:"error"`
		}
		if err := json.NewDecoder(rec.Body).Decode(&body); err != nil {
			t.Fatalf("decode: %v", err)
		}
		if body.Error.Code != ErrCodeAgentForbiddenPermanentDelete {
			t.Fatalf("%q: code = %q", spelling, body.Error.Code)
		}
		if len(executed) != 0 {
			t.Fatalf("%q: sibling actions ran: %v", spelling, executed)
		}
	}
}

func TestAgentPermanentDeleteGuardLetsOthersThrough(t *testing.T) {
	var executed []string
	rec := httptest.NewRecorder()
	batchProbe(&executed, []string{"mark_read", "trash"}).ServeHTTP(rec, agentRequest(AgentPermissionSend, []string{"*"}))
	if rec.Code != http.StatusNoContent || len(executed) != 2 {
		t.Fatalf("legal agent batch: status=%d executed=%v", rec.Code, executed)
	}
	executed = nil
	rec = httptest.NewRecorder()
	batchProbe(&executed, []string{"delete_permanently"}).ServeHTTP(rec, humanRequest())
	if rec.Code != http.StatusNoContent || len(executed) != 1 {
		t.Fatalf("human permanent delete must keep its own path: status=%d", rec.Code)
	}
	if err := RejectAgentPermanentDelete(context.Background(), []string{"delete_permanently"}); err != nil {
		t.Fatalf("no identity must pass: %v", err)
	}
}

// folderFixture is one user with an inbox, a trash and a junk message.
type folderFixture struct {
	database *db.DB
	repo     *repository.Repository
	userID   string
	trashID  string
}

func newFolderFixture(t *testing.T) *folderFixture {
	t.Helper()
	ctx := context.Background()
	database, err := db.Open(ctx, filepath.Join(t.TempDir(), "unifold.db"))
	if err != nil {
		t.Fatalf("db.Open: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}
	repo := repository.New(database.SQLDB())
	user := newAgentTestUser(t, repo, "folder-owner")
	account, err := repo.CreateAccount(ctx, user.ID, repository.NewAccount{
		EmailAddress: "owner@163.com", ProviderCode: "netease", IMAPHost: "imap.163.com",
		IMAPUsername: "owner@163.com", SMTPHost: "smtp.163.com", SMTPUsername: "owner@163.com",
		EncryptedCredential: "sealed", EncryptedDEK: "wrapped", KeyVersion: 1, SyncDays: -1,
	})
	if err != nil {
		t.Fatalf("CreateAccount: %v", err)
	}
	folders, err := repo.UpsertFolders(ctx, user.ID, account.ID, []repository.NewFolder{
		{RemoteName: "INBOX", Role: "inbox", SyncEnabled: true},
		{RemoteName: "Trash", Role: "trash", SyncEnabled: true},
		{RemoteName: "Spam", Role: "junk", SyncEnabled: true},
	})
	if err != nil {
		t.Fatalf("UpsertFolders: %v", err)
	}
	f := &folderFixture{database: database, repo: repo, userID: user.ID}
	for i, folder := range folders {
		if folder.Role == "trash" {
			f.trashID = folder.ID
		}
		_, err := repo.InsertMessage(ctx, user.ID, repository.MessageHeader{
			AccountID: account.ID, FolderID: folder.ID, RemoteUID: int64(i + 1),
			MessageID: "<" + folder.Role + "@x>", ThreadID: "t-" + folder.Role,
			Subject: "in " + folder.Role, ReceivedAt: int64(1000 + i),
		})
		if err != nil {
			t.Fatalf("InsertMessage(%s): %v", folder.Role, err)
		}
	}
	return f
}

func subjects(list []repository.MessageSummary) []string {
	out := make([]string, 0, len(list))
	for _, m := range list {
		out = append(out, m.Subject)
	}
	return out
}

func TestAgentFolderFilterHidesTrashAndJunk(t *testing.T) {
	f := newFolderFixture(t)
	agentCtx := WithAgentIdentity(context.Background(), AgentIdentity{UserID: f.userID, TokenID: "tok"})
	guard := AgentFolderFilter(agentCtx)
	if !guard.Active() || guard.AllowsRole("trash") || guard.AllowsRole(" JUNK ") || !guard.AllowsRole("inbox") {
		t.Fatalf("agent guard roles wrong: %+v", guard)
	}
	// A concrete folder id bypasses the repository default, so the guard must
	// still drop the trash copy.
	page, err := f.repo.ListMessages(context.Background(), f.userID, repository.MessageFilter{FolderID: f.trashID})
	if err != nil || len(page.Messages) != 1 {
		t.Fatalf("ListMessages(trash) = %v, %v", page, err)
	}
	if got := guard.FilterSummaries(page.Messages); len(got) != 0 {
		t.Fatalf("agent saw trash: %v", subjects(got))
	}
	if got := (AgentFolderGuard{}).FilterSummaries(page.Messages); len(got) != 1 {
		t.Fatalf("human must keep trash: %v", subjects(got))
	}

	clause, args := guard.Clause("f.role")
	if clause != "f.role NOT IN (?, ?)" || len(args) != 2 {
		t.Fatalf("Clause = %q %v", clause, args)
	}
	rows, err := f.database.SQLDB().Query(`SELECT m.subject FROM messages m
		JOIN folders f ON f.id = m.folder_id AND f.user_id = m.user_id
		WHERE m.user_id = ? AND `+clause, append([]any{f.userID}, args...)...)
	if err != nil {
		t.Fatalf("query: %v", err)
	}
	defer rows.Close()
	var seen []string
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			t.Fatalf("scan: %v", err)
		}
		seen = append(seen, s)
	}
	if len(seen) != 1 || seen[0] != "in inbox" {
		t.Fatalf("agent query returned %v, want only inbox", seen)
	}
}

func TestAgentFolderExplicitRequestRejectedAndAudited(t *testing.T) {
	f := newFolderFixture(t)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/messages?folder_role=trash", nil)
	req = req.WithContext(WithAgentIdentity(req.Context(), AgentIdentity{UserID: f.userID, TokenID: "tok-1"}))
	err := AgentFolderFilter(req.Context()).CheckRole("trash")
	if !errors.Is(err, ErrAgentForbiddenFolder) {
		t.Fatalf("CheckRole(trash) = %v", err)
	}
	auditor := &AgentAuditor{Repo: f.repo}
	if ok, err := auditor.AuditAgentCall(req, "messages.list.blocked", "folder_role", "trash", nil); !ok || err != nil {
		t.Fatalf("audit blocked folder: %v %v", ok, err)
	}
	rec := httptest.NewRecorder()
	if !WriteAgentScopeError(rec, err) || rec.Code != http.StatusForbidden ||
		!strings.Contains(rec.Body.String(), ErrCodeAgentForbiddenFolder) {
		t.Fatalf("WriteAgentScopeError: %d %s", rec.Code, rec.Body.String())
	}
	entries, _ := f.repo.ListAuditLogs(context.Background(), f.userID, 10, 0)
	if len(entries) != 1 || entries[0].Action != "messages.list.blocked" {
		t.Fatalf("audit rows = %+v", entries)
	}
	if AgentFolderFilter(humanRequest().Context()).CheckRole("trash") != nil {
		t.Fatal("human may open trash")
	}
	if c, a := AgentFolderFilter(humanRequest().Context()).Clause("f.role"); c != "" || a != nil {
		t.Fatalf("human clause = %q %v", c, a)
	}
	if c, _ := guardFor(t).Clause("f.role; DROP TABLE messages"); c != "f.role NOT IN (?, ?)" {
		t.Fatalf("unsafe column was interpolated: %q", c)
	}
}

func guardFor(t *testing.T) AgentFolderGuard {
	t.Helper()
	return AgentFolderFilter(agentRequest(AgentPermissionRead, []string{"*"}).Context())
}

func TestAuditAgentCallWritesRedactedRow(t *testing.T) {
	repo := newAgentTestRepo(t)
	user := newAgentTestUser(t, repo, "audit-owner")
	created := issueAgentToken(t, repo, user.ID, repository.NewAgentToken{
		Name: "bot", PermissionLevel: AgentPermissionOrganize, AllowedAccountIDs: []string{"*"},
	})
	auth := NewAgentAuthenticator(repo)
	auditor := &AgentAuditor{Repo: repo}
	body := strings.Repeat("机密正文", 500)
	var wrote bool
	var auditErr error
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		wrote, auditErr = auditor.AuditAgentCall(r, "messages.batch_action", "message", "msg-1", map[string]any{
			"action": "archive", "token_id": created.Token.ID,
			"authorization": "Bearer " + created.Plaintext, "password": "hunter2",
			"body_text": body, "note": "leaked " + created.Plaintext,
			"nested": map[string]any{"api_key": "k", "ids": []any{"a", "b"}},
		})
		w.WriteHeader(http.StatusNoContent)
	})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/messages/batch-action", nil)
	req.RemoteAddr = "198.51.100.7:4242"
	req.Header.Set("Authorization", "Bearer "+created.Plaintext)
	auth.Middleware(handler).ServeHTTP(httptest.NewRecorder(), req)
	if !wrote || auditErr != nil {
		t.Fatalf("AuditAgentCall = %v, %v", wrote, auditErr)
	}
	entries, err := repo.ListAuditLogs(context.Background(), user.ID, 10, 0)
	if err != nil || len(entries) != 1 {
		t.Fatalf("ListAuditLogs = %+v, %v", entries, err)
	}
	e := entries[0]
	if e.ActorType != repository.ActorAgentToken || e.ActorID != created.Token.ID || e.UserID != user.ID ||
		e.Action != "messages.batch_action" || e.TargetType != "message" || e.TargetID != "msg-1" ||
		e.IPAddress != "198.51.100.7" {
		t.Fatalf("unexpected audit row: %+v", e)
	}
	for _, secret := range []string{created.Plaintext, "hunter2", "机密正文", `"k"`} {
		if strings.Contains(e.DetailJSON, secret) {
			t.Fatalf("detail leaks %q: %s", secret, e.DetailJSON)
		}
	}
	for _, kept := range []string{`"action":"archive"`, created.Token.ID, "[omitted 6000 bytes]", "gy_pat_[REDACTED]"} {
		if !strings.Contains(e.DetailJSON, kept) {
			t.Fatalf("detail misses %q: %s", kept, e.DetailJSON)
		}
	}
}

func TestAuditSkipsHumanCalls(t *testing.T) {
	repo := newAgentTestRepo(t)
	user := newAgentTestUser(t, repo, "human-owner")
	req := withIdentity(httptest.NewRequest(http.MethodGet, "/", nil), identity{userID: user.ID})
	wrote, err := (&AgentAuditor{Repo: repo}).AuditAgentCall(req, "messages.list", "", "", nil)
	if wrote || err != nil {
		t.Fatalf("human audit = %v, %v", wrote, err)
	}
	if entries, _ := repo.ListAuditLogs(context.Background(), user.ID, 10, 0); len(entries) != 0 {
		t.Fatalf("human call wrote agent audit rows: %+v", entries)
	}
	agentCtx := WithAgentIdentity(context.Background(), AgentIdentity{UserID: user.ID, TokenID: "t"})
	if _, err := (&AgentAuditor{}).AuditAgentCallCtx(agentCtx, "x", "", "", nil); err == nil {
		t.Fatal("unconfigured auditor must report an error")
	}
}

func TestSanitizeAuditDetailRedactsKeys(t *testing.T) {
	secret := repository.AgentTokenPrefix + "abcdefghijklmnopqrstuvwxyz012345"
	got := SanitizeAuditDetail(map[string]any{
		secret:            "value-under-token-key",
		"password":        "hunter2",
		"Authorization":   "Bearer x",
		"token_id":        "tok-1",
		"action":          "archive",
		"nested":          map[string]any{secret: "deep"},
		"gy_pat_" + "x":   "short-token-key",
		"totp_secret_enc": "sealed",
	})
	for _, leaked := range []string{secret, "abcdefghijklmnopqrstuvwxyz012345", "password\"", "Authorization\"", "totp_secret_enc"} {
		if strings.Contains(got, leaked) {
			t.Fatalf("detail leaks key %q: %s", leaked, got)
		}
	}
	for _, kept := range []string{`"action":"archive"`, `"token_id":"tok-1"`, auditRedacted} {
		if !strings.Contains(got, kept) {
			t.Fatalf("detail misses %q: %s", kept, got)
		}
	}
	if _, err := json.Marshal(got); err != nil {
		t.Fatalf("sanitized detail is not valid JSON: %v", err)
	}
}

func TestSanitizeAuditDetailLimits(t *testing.T) {
	if got := SanitizeAuditDetail(nil); got != "{}" {
		t.Fatalf("nil detail = %q", got)
	}
	long := SanitizeAuditDetail(map[string]any{"subject": strings.Repeat("中", 400)})
	var parsed map[string]string
	if err := json.Unmarshal([]byte(long), &parsed); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	subject := parsed["subject"]
	if !utf8.ValidString(subject) || len(subject) > maxAuditStringBytes+len(auditTruncationSuffix) {
		t.Fatalf("subject not truncated cleanly: %d bytes", len(subject))
	}
	many := make([]any, 200)
	for i := range many {
		many[i] = strings.Repeat("x", 100)
	}
	huge := SanitizeAuditDetail(map[string]any{"ids": many})
	if !strings.Contains(huge, `"detail_truncated":true`) || len(huge) > maxAuditDetailBytes {
		t.Fatalf("oversized detail not capped: %d bytes", len(huge))
	}
	if got := SanitizeAuditDetail("plain"); got != `{"value":"plain"}` {
		t.Fatalf("scalar detail = %q", got)
	}
	if got := SanitizeAuditDetail(make(chan int)); !strings.Contains(got, "unserializable") {
		t.Fatalf("unserializable detail = %q", got)
	}
}
