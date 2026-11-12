package imapengine

import (
	"context"
	"strings"
	"testing"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// htmlOnlyID is the Message-ID of the HTML-only letter: a single text/html part
// with no text/plain alternative, which is what most marketing and notification
// mail looks like.
const (
	htmlOnlyID   = "html-only-2026@example.com"
	htmlOnlyText = "您的年度账单已生成，请登录查看明细。"
)

// addHTMLOnlyLetter stores a letter whose only body part is text/html. The fake
// server reports a single TEXT/HTML part and answers BODY[1] with the HTML
// bytes, so the engine sees a real HTML-only message.
func addHTMLOnlyLetter(t *testing.T, server *fakemail.Server) {
	t.Helper()
	html := "<html><body><p>" + htmlOnlyText + "</p></body></html>"
	server.AddMessage("INBOX", fakemail.Message{
		Raw: []byte("Message-ID: <" + htmlOnlyID + ">\r\nSubject: 年度账单\r\n" +
			"Content-Type: text/html; charset=UTF-8\r\n\r\n" + html),
		Subject: "年度账单", From: "账单中心 <billing@example.com>", To: "alice@gmail.com",
		Date: recentDate(),
	})
}

// TestReviewHTMLOnlyBodyDerivesPlainText proves a message that only carries a
// text/html part still gets a plain-text body: the list snippet is filled from
// the HTML, message_bodies stores a derived plain text (so messages_fts indexes
// it and the short-query scan can find it), and the on-demand reader returns
// the same derived text.
func TestReviewHTMLOnlyBodyDerivesPlainText(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	addHTMLOnlyLetter(t, f.server)
	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}

	id, snippet := storedMessage(t, f, htmlOnlyID)
	if !strings.Contains(snippet, htmlOnlyText) {
		t.Fatalf("list snippet = %q, want the HTML text %q", snippet, htmlOnlyText)
	}

	if err := f.worker.BackfillRecentBodies(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("BackfillRecentBodies: %v", err)
	}
	plain, html, found, err := f.repo.GetMessageBody(ctx, f.userID, id)
	if err != nil || !found {
		t.Fatalf("GetMessageBody = found %v, err %v", found, err)
	}
	if !strings.Contains(plain, htmlOnlyText) {
		t.Fatalf("stored plain body = %q, want the text derived from the HTML", plain)
	}
	if !strings.Contains(html, htmlOnlyText) {
		t.Fatalf("stored HTML body = %q, want the original HTML", html)
	}

	// messages_fts is a contentless FTS5 table, so its columns cannot be read
	// back; assert the derived text is searchable instead.
	var rowid int64
	if err := f.sqlDB.QueryRow(`SELECT rowid FROM messages WHERE id = ?`, id).Scan(&rowid); err != nil {
		t.Fatalf("read message rowid: %v", err)
	}
	var hits int
	if err := f.sqlDB.QueryRow(
		`SELECT count(*) FROM messages_fts WHERE messages_fts MATCH ? AND rowid = ?`,
		`"`+htmlOnlyText+`"`, rowid).Scan(&hits); err != nil {
		t.Fatalf("search messages_fts: %v", err)
	}
	if hits != 1 {
		t.Fatalf("messages_fts hits for the HTML-only body = %d, want 1", hits)
	}

	onDemand, _, err := newBodyService(t, f).EnsureMessageBody(ctx, f.userID, id)
	if err != nil {
		t.Fatalf("EnsureMessageBody: %v", err)
	}
	if !strings.Contains(onDemand, htmlOnlyText) {
		t.Fatalf("on-demand plain body = %q, want the text derived from the HTML", onDemand)
	}
}
