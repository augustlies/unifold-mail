package imapengine

import (
	"context"
	"strings"
	"testing"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// A message may carry more than one text/plain part: a mailing list or a
// corporate gateway appends its own footer as a second part. Both parts are the
// body, so the reader must see the main text and the appended footer, not only
// the last part that arrived.

const (
	multiPlainID     = "multi-plain-2026@example.com"
	multiPlainMain   = "本周项目周报：接口联调已完成，下周进入压测。"
	multiPlainFooter = "本邮件由邮件列表自动转发，退订请回复 unsubscribe。"
	multiHTMLID      = "multi-html-2026@example.com"
	multiHTMLMain    = "<p>您的订单已发货。</p>"
	multiHTMLFooter  = "<p>本邮件由企业邮件网关追加签名。</p>"
)

// twoTextPartsStructure is the BODYSTRUCTURE of a multipart/mixed letter whose
// two text parts are the main body (part 1) and the appended footer (part 2).
func twoTextPartsStructure(subtype string) imap.BodyStructure {
	part := func(size int) imap.BodyStructure {
		return &imap.BodyStructureSinglePart{
			Type: "TEXT", Subtype: subtype, Encoding: "7BIT", Size: uint32(size),
			Params: map[string]string{"charset": "UTF-8"},
			Text:   &imap.BodyStructureText{NumLines: 1},
		}
	}
	return &imap.BodyStructureMultiPart{
		Subtype:  "MIXED",
		Children: []imap.BodyStructure{part(len(multiPlainMain)), part(len(multiPlainFooter))},
	}
}

// addTwoTextPartsLetter stores a letter whose parts 1 and 2 are both text parts
// of the same subtype, the layout a mailing list footer produces.
func addTwoTextPartsLetter(t *testing.T, server *fakemail.Server, id, subject, subtype, main, footer string) imap.UID {
	t.Helper()
	return imap.UID(server.AddMessage("INBOX", fakemail.Message{
		Raw: []byte("Message-ID: <" + id + ">\r\nSubject: " + subject + "\r\n" +
			"Content-Type: multipart/mixed; boundary=b1\r\n\r\n" +
			"--b1\r\nContent-Type: text/" + strings.ToLower(subtype) + "; charset=UTF-8\r\n\r\n" + main + "\r\n" +
			"--b1\r\nContent-Type: text/" + strings.ToLower(subtype) + "; charset=UTF-8\r\n\r\n" + footer + "\r\n" +
			"--b1--\r\n"),
		Subject: subject, From: "李四 <lisi@example.com>", To: "alice@gmail.com",
		Date: recentDate(),
		// The fake server answers BODY[<part>] from the seeded parts, so the
		// two text parts are seeded as parts 1 and 2.
		Attachments: []fakemail.AttachmentPart{
			{PartID: "1", ContentType: "text/" + strings.ToLower(subtype), Data: []byte(main)},
			{PartID: "2", ContentType: "text/" + strings.ToLower(subtype), Data: []byte(footer)},
		},
	}))
}

// withTwoTextPartsStructure runs fn on a selected connection whose message
// reports the two-part BODYSTRUCTURE, which is what a real server sends for a
// letter with an appended footer.
func withTwoTextPartsStructure(t *testing.T, f *syncFixture, uid imap.UID, fn func(client *imapclient.Client, uid imap.UID)) {
	t.Helper()
	err := f.manager.WithWorker(context.Background(), func(client *imapclient.Client) error {
		if _, err := client.Select("INBOX", nil).Wait(); err != nil {
			return err
		}
		buffers, err := client.Fetch(imap.UIDSetNum(uid), &imap.FetchOptions{UID: true}).Collect()
		if err != nil {
			return err
		}
		if len(buffers) == 0 || buffers[0] == nil {
			t.Fatalf("no message in INBOX")
		}
		fn(client, buffers[0].UID)
		return nil
	})
	if err != nil {
		t.Fatalf("WithWorker: %v", err)
	}
}

// assertBothParts fails unless the body keeps the main text and the appended
// footer, in that order.
func assertBothParts(t *testing.T, label, body, main, footer string) {
	t.Helper()
	if !strings.Contains(body, main) {
		t.Fatalf("%s = %q, want the main body %q kept", label, body, main)
	}
	if !strings.Contains(body, footer) {
		t.Fatalf("%s = %q, want the appended part %q kept", label, body, footer)
	}
	if strings.Index(body, main) > strings.Index(body, footer) {
		t.Fatalf("%s = %q, want the main body before the appended part", label, body)
	}
}

// TestReviewMultiPartPlainBodyBackfillKeepsEveryPart proves the background
// backfill keeps both text/plain parts of one message.
func TestReviewMultiPartPlainBodyBackfillKeepsEveryPart(t *testing.T) {
	f := newSyncFixture(t)
	uid := addTwoTextPartsLetter(t, f.server, multiPlainID, "项目周报", "PLAIN", multiPlainMain, multiPlainFooter)
	withTwoTextPartsStructure(t, f, uid, func(client *imapclient.Client, uid imap.UID) {
		bs := twoTextPartsStructure("PLAIN")
		plain, html, err := fetchMessageText(client, uid, bs, BackfillBodyLimit)
		if err != nil {
			t.Fatalf("fetchMessageText: %v", err)
		}
		if html != "" {
			t.Fatalf("a text/plain letter must not report an HTML body, got %q", html)
		}
		assertBothParts(t, "backfilled plain body", plain, multiPlainMain, multiPlainFooter)
	})
}

// TestReviewMultiPartPlainBodyOnDemandKeepsEveryPart proves the on-demand
// reader keeps both text/plain parts of one message.
func TestReviewMultiPartPlainBodyOnDemandKeepsEveryPart(t *testing.T) {
	f := newSyncFixture(t)
	uid := addTwoTextPartsLetter(t, f.server, multiPlainID, "项目周报", "PLAIN", multiPlainMain, multiPlainFooter)
	withTwoTextPartsStructure(t, f, uid, func(client *imapclient.Client, uid imap.UID) {
		bs := twoTextPartsStructure("PLAIN")
		plain, html, err := fetchMessageText(client, uid, bs, OnDemandBodyLimit)
		if err != nil {
			t.Fatalf("fetchMessageText: %v", err)
		}
		if html != "" {
			t.Fatalf("a text/plain letter must not report an HTML body, got %q", html)
		}
		assertBothParts(t, "on-demand plain body", plain, multiPlainMain, multiPlainFooter)
	})
}

// TestReviewMultiPartHTMLBodyKeepsEveryPart proves both text/html parts of one
// message survive the backfill and the on-demand fetch.
func TestReviewMultiPartHTMLBodyKeepsEveryPart(t *testing.T) {
	f := newSyncFixture(t)
	uid := addTwoTextPartsLetter(t, f.server, multiHTMLID, "订单发货", "HTML", multiHTMLMain, multiHTMLFooter)
	withTwoTextPartsStructure(t, f, uid, func(client *imapclient.Client, uid imap.UID) {
		bs := twoTextPartsStructure("HTML")
		_, html, err := fetchMessageText(client, uid, bs, BackfillBodyLimit)
		if err != nil {
			t.Fatalf("fetchMessageText: %v", err)
		}
		assertBothParts(t, "backfilled HTML body", html, multiHTMLMain, multiHTMLFooter)

		// The on-demand path must agree with the backfill on the same message.
		plain, onDemandHTML, err := fetchMessageText(client, uid, bs, OnDemandBodyLimit)
		if err != nil {
			t.Fatalf("fetchMessageText: %v", err)
		}
		assertBothParts(t, "on-demand HTML body", onDemandHTML, multiHTMLMain, multiHTMLFooter)
		if !strings.Contains(plain, "您的订单已发货") {
			t.Fatalf("derived plain body = %q, want the text of the HTML body", plain)
		}
	})
}
