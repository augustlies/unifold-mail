package imapengine

import (
	"context"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"golang.org/x/text/encoding/simplifiedchinese"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// These tests run the real fetch paths (list snippet, background backfill and
// on-demand body) against the fake server with bodies that are transfer
// encoded on the wire, proving the engine decodes base64 / quoted-printable
// before the charset.

const (
	encodedGBKID  = "gbk-base64@example.com"
	encodedHTMLID = "utf8-qp-html@example.com"
	encodedBigID  = "gbk-base64-big@example.com"
	// encodedGBKUnit is repeated to build the GBK body; every rune is two GBK
	// bytes, so a cut on a quantum boundary is also a character boundary.
	encodedGBKUnit  = "增值税电子普通发票通知请查收本月账单"
	encodedHTMLText = "归一：您的验证码是 314159，十分钟内有效。"
)

// gbkBytes encodes text as GBK.
func gbkBytes(t *testing.T, text string) []byte {
	t.Helper()
	out, err := simplifiedchinese.GBK.NewEncoder().Bytes([]byte(text))
	if err != nil {
		t.Fatalf("encode GBK: %v", err)
	}
	return out
}

// recentDate is an INTERNALDATE inside the backfill window.
func recentDate() string {
	return time.Now().Add(-time.Hour).Format("02-Jan-2006 15:04:05 -0700")
}

// addGBKBase64Letter stores a text/plain GBK letter whose body is base64 on the wire.
func addGBKBase64Letter(t *testing.T, server *fakemail.Server, id, text string) {
	t.Helper()
	head := "Message-ID: <" + id + ">\r\nSubject: GBK base64\r\n" +
		"Content-Type: text/plain; charset=GBK\r\nContent-Transfer-Encoding: base64\r\n\r\n"
	server.AddMessage("INBOX", fakemail.Message{
		Raw: append([]byte(head), gbkBytes(t, text)...), Subject: "GBK base64",
		From: "张三 <zhangsan@163.com>", To: "alice@gmail.com", Date: recentDate(),
		BodyEncoding: "base64", BodyCharset: "GBK",
	})
}

// seedEncodedLetters stores the GBK + base64 letter and the UTF-8 +
// quoted-printable HTML letter and returns the GBK text.
func seedEncodedLetters(t *testing.T, server *fakemail.Server) string {
	t.Helper()
	text := strings.Repeat(encodedGBKUnit, 1000) // ~45KB of base64, far above SnippetPartBytes
	addGBKBase64Letter(t, server, encodedGBKID, text)
	html := "<html><body><p>" + encodedHTMLText + "</p></body></html>"
	server.AddMessage("INBOX", fakemail.Message{
		Raw: []byte("Message-ID: <" + encodedHTMLID + ">\r\nSubject: QP HTML\r\n" +
			"Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n" + html),
		Subject: "QP HTML", From: "归一 <noreply@example.com>", To: "alice@gmail.com",
		Date: recentDate(), BodyEncoding: "quoted-printable", BodyCharset: "UTF-8",
	})
	return text
}

// storedMessage returns the local id and snippet of a message by Message-ID.
func storedMessage(t *testing.T, f *syncFixture, messageID string) (id, snippet string) {
	t.Helper()
	if err := f.sqlDB.QueryRow(
		`SELECT id, snippet FROM messages WHERE user_id = ? AND message_id = ?`,
		f.userID, messageID).Scan(&id, &snippet); err != nil {
		t.Fatalf("read message %s: %v", messageID, err)
	}
	return id, snippet
}

// assertReadablePrefix fails unless got is a non-empty, mojibake-free prefix
// of want with no base64 or quoted-printable text left in it.
func assertReadablePrefix(t *testing.T, label, got, want string) {
	t.Helper()
	if got == "" || !utf8.ValidString(got) || strings.ContainsRune(got, utf8.RuneError) {
		t.Fatalf("%s = %q, want readable Chinese", label, got)
	}
	if !strings.HasPrefix(want, got) {
		t.Fatalf("%s is not a prefix of the original text: %q", label, truncateForLog(got))
	}
}

// assertHTMLDecoded fails unless the HTML body is the decoded UTF-8 text.
func assertHTMLDecoded(t *testing.T, label, html string) {
	t.Helper()
	if !strings.Contains(html, encodedHTMLText) || strings.Contains(html, "=E5") {
		t.Fatalf("%s = %q, want the quoted-printable decoded HTML", label, html)
	}
}

func truncateForLog(s string) string {
	if len(s) > 200 {
		return s[:200] + "..."
	}
	return s
}

// TestBodyTransferEncodingSnippetAndOnDemand proves the list snippet (a 4096
// byte partial fetch cut inside a base64 quantum) and the on-demand body are
// decoded Chinese, not base64 or QP text.
func TestBodyTransferEncodingSnippetAndOnDemand(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	text := seedEncodedLetters(t, f.server)
	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}

	gbkID, snippet := storedMessage(t, f, encodedGBKID)
	assertReadablePrefix(t, "GBK snippet", snippet, text)
	if utf8.RuneCountInString(snippet) < 100 {
		t.Fatalf("GBK snippet is too short: %q", snippet)
	}
	htmlID, htmlSnippet := storedMessage(t, f, encodedHTMLID)
	if strings.Contains(htmlSnippet, "=E5") {
		t.Fatalf("HTML snippet leaks quoted-printable text: %q", htmlSnippet)
	}

	service := newBodyService(t, f)
	plain, _, err := service.EnsureMessageBody(ctx, f.userID, gbkID)
	if err != nil {
		t.Fatalf("EnsureMessageBody GBK: %v", err)
	}
	if plain != text {
		t.Fatalf("on-demand GBK body = %q, want the whole decoded text", truncateForLog(plain))
	}
	_, html, err := service.EnsureMessageBody(ctx, f.userID, htmlID)
	if err != nil {
		t.Fatalf("EnsureMessageBody HTML: %v", err)
	}
	assertHTMLDecoded(t, "on-demand HTML body", html)
}

// TestBodyTransferEncodingBackfill proves the background backfill stores the
// decoded bodies of both letters.
func TestBodyTransferEncodingBackfill(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	text := seedEncodedLetters(t, f.server)
	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}
	bf := &BodyBackfiller{
		Repo:       f.repo,
		FetcherFor: func(context.Context, string, string) (BodyFetcher, error) { return f.manager, nil },
		MaxCacheMB: 10,
	}
	if _, _, err := bf.BackfillAccountOnce(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("BackfillAccountOnce: %v", err)
	}

	gbkID, _ := storedMessage(t, f, encodedGBKID)
	plain, _, found, err := f.repo.GetMessageBody(ctx, f.userID, gbkID)
	if err != nil || !found {
		t.Fatalf("GetMessageBody GBK = found %v, err %v", found, err)
	}
	if plain != text {
		t.Fatalf("backfilled GBK body = %q, want the whole decoded text", truncateForLog(plain))
	}
	htmlID, _ := storedMessage(t, f, encodedHTMLID)
	_, html, found, err := f.repo.GetMessageBody(ctx, f.userID, htmlID)
	if err != nil || !found {
		t.Fatalf("GetMessageBody HTML = found %v, err %v", found, err)
	}
	assertHTMLDecoded(t, "backfilled HTML body", html)
}

// TestBodyTransferEncodingTruncatedBody proves a body larger than
// OnDemandBodyLimit is fetched partially (the cut lands inside a base64
// quantum) and still comes back as a readable Chinese prefix.
func TestBodyTransferEncodingTruncatedBody(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	// 1.6MB of GBK is about 2.2MB of base64, above the 2MB partial fetch.
	text := strings.Repeat(encodedGBKUnit, 1_600_000/(2*utf8.RuneCountInString(encodedGBKUnit)))
	addGBKBase64Letter(t, f.server, encodedBigID, text)
	if err := f.worker.SyncAccount(ctx, f.userID, f.accountID); err != nil {
		t.Fatalf("SyncAccount: %v", err)
	}
	bigID, _ := storedMessage(t, f, encodedBigID)

	plain, _, err := newBodyService(t, f).EnsureMessageBody(ctx, f.userID, bigID)
	if err != nil {
		t.Fatalf("EnsureMessageBody: %v", err)
	}
	assertReadablePrefix(t, "truncated body", plain, text)
	if len(plain) >= len(text) {
		t.Fatalf("body of %d bytes must be cut by the %d byte limit", len(text), OnDemandBodyLimit)
	}
	if floor := OnDemandBodyLimit / 2; len(plain) < floor {
		t.Fatalf("truncated body is %d bytes, want at least %d", len(plain), floor)
	}
	if !strings.Contains(f.server.LastFetch(), "<0.") {
		t.Fatalf("on-demand fetch must be partial, last FETCH = %q", f.server.LastFetch())
	}
}
