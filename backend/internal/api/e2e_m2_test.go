package api_test

import (
	"bytes"
	"context"
	"net/http"
	"strings"
	"testing"
)

// TestMilestone2EndToEnd drives the whole M2 read path over the production
// router: two mailboxes are created and synced, Gmail's duplicate labels stay
// unsynced, the unified inbox deduplicates across folders and mailboxes, the
// bodies are fetched on demand and stored compressed, both search engines find
// the GBK invoice and the attachment streams back byte for byte.
func TestMilestone2EndToEnd(t *testing.T) {
	env := newM2Env(t)
	gmailID := env.createAccount(m2GmailAddress, "gmail", env.gmail)
	schoolID := env.createAccount(m2SchoolAddress, "netease", env.school)
	env.syncAccount(gmailID)
	env.syncAccount(schoolID)

	// 1. Gmail's All Mail and Important labels are discovered but never synced.
	folders := env.data(env.call(http.MethodGet, "/api/v1/accounts/"+gmailID+"/folders", nil, nil),
		http.StatusOK)["folders"].([]any)
	byName := make(map[string]map[string]any, len(folders))
	for _, raw := range folders {
		folder := raw.(map[string]any)
		byName[folder["remote_name"].(string)] = folder
	}
	for _, name := range []string{"[Gmail]/All Mail", "[Gmail]/Important"} {
		folder, ok := byName[name]
		if !ok {
			t.Fatalf("folder %s was not discovered: %v", name, byName)
		}
		if folder["sync_enabled"] != false || folder["total_count"] != 0.0 {
			t.Fatalf("Gmail duplicate label %s = %v, want sync_enabled false and no messages", name, folder)
		}
	}
	for _, name := range []string{"INBOX", "Work"} {
		folder, ok := byName[name]
		if !ok || folder["sync_enabled"] != true || folder["total_count"] == 0.0 {
			t.Fatalf("folder %s must be discovered, enabled and synced: %v", name, byName)
		}
	}
	schoolFolders := env.data(env.call(http.MethodGet, "/api/v1/accounts/"+schoolID+"/folders", nil, nil),
		http.StatusOK)["folders"].([]any)
	if len(schoolFolders) == 0 {
		t.Fatal("school folders must be discovered")
	}
	schoolInbox := schoolFolders[0].(map[string]any)
	if schoolInbox["total_count"] != 2.0 || schoolInbox["unread_count"] != 1.0 {
		t.Fatalf("school INBOX counts = total %v unread %v, want 2 and 1",
			schoolInbox["total_count"], schoolInbox["unread_count"])
	}

	// 2. The unified inbox shows one row per Message-ID: the Gmail copy stored
	// in INBOX and Work, and the school forward, collapse into one record whose
	// locations name every place it lives, alongside the school GBK invoice.
	inbox := env.data(env.call(http.MethodGet,
		"/api/v1/messages?account_id=all&folder_role=inbox", nil, nil), http.StatusOK)
	messages := inbox["messages"].([]any)
	if len(messages) != 2 {
		t.Fatalf("unified inbox returned %d rows, want 2 deduplicated messages: %v", len(messages), messages)
	}
	var summary, forwarded map[string]any
	for _, raw := range messages {
		row := raw.(map[string]any)
		switch row["subject"] {
		case "增值税电子普通发票通知":
			summary = row
		case "Project update":
			forwarded = row
		}
	}
	if summary == nil || forwarded == nil {
		t.Fatalf("missing invoice or forwarded message in %v", messages)
	}
	if summary["from_name"] != "张三" || summary["from_address"] != "zhangsan@163.com" {
		t.Fatalf("from = %v <%v>, want the decoded GBK sender", summary["from_name"], summary["from_address"])
	}
	locations := forwarded["locations"].([]any)
	if len(locations) != 3 {
		t.Fatalf("locations = %v, want INBOX, Work and the school INBOX", locations)
	}
	seen := map[string]bool{}
	for _, raw := range locations {
		location := raw.(map[string]any)
		seen[location["account_id"].(string)+"/"+location["folder_role"].(string)] = true
	}
	for _, want := range []string{gmailID + "/inbox", gmailID + "/custom", schoolID + "/inbox"} {
		if !seen[want] {
			t.Fatalf("location %s missing from %v", want, locations)
		}
	}

	// 3. Opening the message fetches the body on demand and stores it as a zstd
	// frame in message_bodies, with no mojibake anywhere.
	messageID := summary["id"].(string)
	detail := env.data(env.call(http.MethodGet, "/api/v1/messages/"+messageID, nil, nil),
		http.StatusOK)["message"].(map[string]any)
	if detail["body_plain"] == "" || !strings.Contains(detail["body_plain"].(string), "增值税电子普通发票通知") {
		t.Fatalf("body_plain = %q, want the decoded GBK body", detail["body_plain"])
	}
	if strings.Contains(detail["body_plain"].(string), "\ufffd") {
		t.Fatalf("body_plain carries replacement characters: %q", detail["body_plain"])
	}
	attachments := detail["attachments"].([]any)
	if len(attachments) != 1 {
		t.Fatalf("attachments = %v, want the single invoice PDF", attachments)
	}
	attachment := attachments[0].(map[string]any)
	if attachment["filename"] != "2026年度发票.pdf" || attachment["content_type"] != "application/pdf" {
		t.Fatalf("attachment metadata = %v, want the decoded GBK filename", attachment)
	}
	assertZstdBody(t, env, messageID)

	// 4. The conversation reader returns the same message with its body.
	threadID := summary["thread_id"].(string)
	thread := env.data(env.call(http.MethodGet, "/api/v1/threads/"+threadID, nil, nil),
		http.StatusOK)["thread"].(map[string]any)
	threadMessages := thread["messages"].([]any)
	if len(threadMessages) != 1 {
		t.Fatalf("thread %s holds %d messages, want 1: %v", threadID, len(threadMessages), threadMessages)
	}
	if first := threadMessages[0].(map[string]any); first["body_plain"] == "" {
		t.Fatalf("thread message has no body: %v", first)
	}

	// 5. Both search engines answer: the two-character query goes through the
	// bounded range scan, the longer one through the FTS5 trigram index.
	short := env.data(env.call(http.MethodGet, "/api/v1/messages?q="+urlQuery("发票"), nil, nil),
		http.StatusOK)
	if short["engine"] != "scan" || !hasSubject(short["messages"], "增值税电子普通发票通知") {
		t.Fatalf("short query = engine %v, messages %v", short["engine"], short["messages"])
	}
	long := env.data(env.call(http.MethodGet, "/api/v1/messages?q="+urlQuery("增值税电子普通发票"), nil, nil),
		http.StatusOK)
	if long["engine"] != "fts" || !hasSubject(long["messages"], "增值税电子普通发票通知") {
		t.Fatalf("long query = engine %v, messages %v", long["engine"], long["messages"])
	}

	// 6. The attachment streams back decoded, byte for byte, with nosniff.
	rec := env.call(http.MethodGet, "/api/v1/attachments/"+attachment["id"].(string)+"/download", nil, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("download status = %d (body %s)", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Fatalf("X-Content-Type-Options = %q, want nosniff", got)
	}
	if !bytes.Equal(rec.Body.Bytes(), env.pdf) {
		t.Fatalf("downloaded %d bytes, want the %d original bytes", rec.Body.Len(), len(env.pdf))
	}
}

// assertZstdBody proves the on-demand fetch stored the body compressed: the
// message_bodies row says zstd and its blob starts with the zstd magic number.
func assertZstdBody(t *testing.T, env *m2Env, messageID string) {
	t.Helper()
	var compression string
	var blob []byte
	if err := env.sqlDB.QueryRowContext(context.Background(),
		`SELECT compression, body_plain_zstd FROM message_bodies
		 WHERE user_id = ? AND message_id = ?`, env.userID, messageID).
		Scan(&compression, &blob); err != nil {
		t.Fatalf("read message_bodies: %v", err)
	}
	if compression != "zstd" || !bytes.HasPrefix(blob, []byte{0x28, 0xb5, 0x2f, 0xfd}) {
		t.Fatalf("body must be stored as a zstd frame, got %q %x", compression, blob[:min(len(blob), 4)])
	}
}

// hasSubject reports whether one page of results holds a message with subject.
func hasSubject(raw any, subject string) bool {
	messages, _ := raw.([]any)
	for _, item := range messages {
		if message, ok := item.(map[string]any); ok && message["subject"] == subject {
			return true
		}
	}
	return false
}

// urlQuery percent-encodes a query value for a raw request path.
func urlQuery(value string) string {
	var b strings.Builder
	for _, r := range []byte(value) {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' ||
			r == '-' || r == '_' || r == '.' || r == '~' {
			b.WriteByte(r)
			continue
		}
		b.WriteString("%")
		b.WriteString(strings.ToUpper(string("0123456789abcdef"[r>>4])))
		b.WriteString(strings.ToUpper(string("0123456789abcdef"[r&0x0f])))
	}
	return b.String()
}
