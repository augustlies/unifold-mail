package imapengine

import (
	"context"
	"strings"
	"testing"

	"github.com/klauspost/compress/zstd"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// htmlOnlyID is the Message-ID of the HTML-only letter: a single text/html part
// with no text/plain alternative, which is what most marketing and notification
// mail looks like.
const (
	htmlOnlyID   = "html-only-2026@example.com"
	htmlOnlyText = "您的年度账单已生成，请登录查看明细。"
	htmlOnlyHTML = "<html><body><p>" + htmlOnlyText + "</p></body></html>"
)

// addHTMLOnlyLetter stores a letter whose only body part is text/html. The fake
// server reports a single TEXT/HTML part and answers BODY[1] with the HTML
// bytes, so the engine sees a real HTML-only message.
func addHTMLOnlyLetter(t *testing.T, server *fakemail.Server) {
	t.Helper()
	server.AddMessage("INBOX", fakemail.Message{
		Raw: []byte("Message-ID: <" + htmlOnlyID + ">\r\nSubject: 年度账单\r\n" +
			"Content-Type: text/html; charset=UTF-8\r\n\r\n" + htmlOnlyHTML),
		Subject: "年度账单", From: "账单中心 <billing@example.com>", To: "alice@gmail.com",
		Date: recentDate(),
	})
}

// syncHTMLOnlyWithoutSnippet syncs the HTML-only letter and then clears its
// preview, which is what a failed best-effort snippet fetch (or a sync from
// before HTML previews existed) leaves behind.
func syncHTMLOnlyWithoutSnippet(t *testing.T) (*syncFixture, string) {
	t.Helper()
	f := newSyncFixture(t)
	addHTMLOnlyLetter(t, f.server)
	if err := f.worker.SyncAccount(context.Background(), f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}
	id, _ := storedMessage(t, f, htmlOnlyID)
	if _, err := f.sqlDB.Exec(`UPDATE messages SET snippet = '' WHERE id = ?`, id); err != nil {
		t.Fatalf("clear snippet: %v", err)
	}
	return f, id
}

// assertHTMLOnlyRepaired checks the preview was filled from the HTML text and
// the derived plain text is in messages_fts. messages_fts is contentless, so
// its columns cannot be read back; a MATCH on a body-only phrase is asserted.
func assertHTMLOnlyRepaired(t *testing.T, f *syncFixture, id string) {
	t.Helper()
	if _, snippet := storedMessage(t, f, htmlOnlyID); !strings.Contains(snippet, htmlOnlyText) {
		t.Fatalf("list snippet after the body was saved = %q, want the HTML text", snippet)
	}
	var hits int
	if err := f.sqlDB.QueryRow(
		`SELECT count(*) FROM messages_fts f JOIN messages m ON m.rowid = f.rowid
		 WHERE messages_fts MATCH ? AND m.id = ?`, `"请登录查看明细"`, id).Scan(&hits); err != nil {
		t.Fatalf("search messages_fts: %v", err)
	}
	if hits != 1 {
		t.Fatalf("messages_fts hits for the HTML-only body = %d, want 1", hits)
	}
}

// TestReviewHTMLOnlyBodyBackfillFillsEmptySnippet proves the background backfill
// of an HTML-only message whose preview is empty stores a derived plain body,
// indexes it in messages_fts and fills the preview.
func TestReviewHTMLOnlyBodyBackfillFillsEmptySnippet(t *testing.T) {
	ctx := context.Background()
	f, id := syncHTMLOnlyWithoutSnippet(t)
	bf := &BodyBackfiller{
		Repo:       f.repo,
		FetcherFor: func(context.Context, string, string) (BodyFetcher, error) { return f.manager, nil },
		MaxCacheMB: 10,
	}
	if _, _, err := bf.BackfillAccountOnce(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("BackfillAccountOnce: %v", err)
	}
	plain, html, found, err := f.repo.GetMessageBody(ctx, f.userID, id)
	if err != nil || !found {
		t.Fatalf("GetMessageBody = found %v, err %v", found, err)
	}
	if !strings.Contains(plain, htmlOnlyText) || !strings.Contains(html, htmlOnlyText) {
		t.Fatalf("stored bodies = %q / %q, want derived plain text and the original HTML", plain, html)
	}
	assertHTMLOnlyRepaired(t, f, id)
}

// TestReviewHTMLOnlyBodyOnDemandFillsEmptySnippet proves opening an HTML-only
// message that was never backfilled fetches it over IMAP (fetchMessageText),
// returns the derived plain text and repairs the preview and the index.
func TestReviewHTMLOnlyBodyOnDemandFillsEmptySnippet(t *testing.T) {
	ctx := context.Background()
	f, id := syncHTMLOnlyWithoutSnippet(t)
	if msg, err := f.repo.GetMessage(ctx, f.userID, id); err != nil || msg.BodyFetched {
		t.Fatalf("precondition: body must not be stored yet (err %v)", err)
	}
	plain, _, err := newBodyService(t, f).EnsureMessageBody(ctx, f.userID, id)
	if err != nil {
		t.Fatalf("EnsureMessageBody: %v", err)
	}
	if !strings.Contains(plain, htmlOnlyText) {
		t.Fatalf("on-demand plain body = %q, want the text derived from the HTML", plain)
	}
	assertHTMLOnlyRepaired(t, f, id)
}

// TestReviewHTMLOnlyLegacyBodyRepairedOnRead proves a body stored before the
// fix (HTML only, empty plain column, empty preview, empty full-text row) is
// readable as plain text and is re-indexed with a preview the next time it is
// opened, without a new IMAP fetch.
func TestReviewHTMLOnlyLegacyBodyRepairedOnRead(t *testing.T) {
	ctx := context.Background()
	f, id := syncHTMLOnlyWithoutSnippet(t)
	enc, err := zstd.NewWriter(nil)
	if err != nil {
		t.Fatalf("zstd.NewWriter: %v", err)
	}
	htmlBlob := enc.EncodeAll([]byte(htmlOnlyHTML), nil)
	_ = enc.Close()
	var rowid int64
	if err := f.sqlDB.QueryRow(`SELECT rowid FROM messages WHERE id = ?`, id).Scan(&rowid); err != nil {
		t.Fatalf("read rowid: %v", err)
	}
	for _, stmt := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO message_bodies (message_id, user_id, compression, body_plain_zstd,
			body_html_zstd, fetched_at) VALUES (?, ?, 'zstd', NULL, ?, 1)`, []any{id, f.userID, htmlBlob}},
		{`UPDATE messages SET body_fetched = 1 WHERE id = ?`, []any{id}},
		{`DELETE FROM messages_fts WHERE rowid = ?`, []any{rowid}},
		{`INSERT INTO messages_fts (rowid, message_id, user_id, subject, from_text, to_text,
			body_plain, attachment_names) VALUES (?, ?, ?, '年度账单', '', '', '', '')`,
			[]any{rowid, id, f.userID}},
	} {
		if _, err := f.sqlDB.Exec(stmt.sql, stmt.args...); err != nil {
			t.Fatalf("seed legacy row: %v", err)
		}
	}

	// No fetcher: the repair must come from the stored HTML, not from IMAP.
	plain, _, err := NewBodyService(f.repo, nil).EnsureMessageBody(ctx, f.userID, id)
	if err != nil {
		t.Fatalf("EnsureMessageBody: %v", err)
	}
	if !strings.Contains(plain, htmlOnlyText) {
		t.Fatalf("legacy plain body = %q, want the text derived from the HTML", plain)
	}
	assertHTMLOnlyRepaired(t, f, id)
}
