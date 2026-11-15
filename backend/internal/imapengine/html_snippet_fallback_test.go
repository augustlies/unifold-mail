package imapengine

import (
	"context"
	"strings"
	"testing"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// ChatGPT/OpenAI style letters: the text/plain alternative is nothing but CSS
// and the text/html part spends its first kilobytes on <style>. The first
// preview round (4 KB of the plain part) yields no preview, so the second
// round must read the HTML part and cut the preview from its text.

const (
	fallbackAltBody  = "您的 ChatGPT 账单已生成，请查收本月用量明细。"
	fallbackHTMLBody = "OpenAI 安全提醒：你的账户在新设备上登录。"
	fallbackPlain    = "普通纯文本正文，摘要照旧。"
)

func cssFiller(n int) string {
	var b strings.Builder
	for b.Len() < n {
		b.WriteString("body { margin: 0; padding: 0; -webkit-text-size-adjust: 100%; } ")
	}
	return b.String()
}

func styledHTML(text string) string {
	return "<html><head><style>" + cssFiller(6<<10) + "</style></head><body><p>" + text + "</p></body></html>"
}

func textPart(subtype string, size int) *imap.BodyStructureSinglePart {
	return &imap.BodyStructureSinglePart{
		Type: "TEXT", Subtype: subtype, Encoding: "7BIT", Size: uint32(size),
		Params: map[string]string{"charset": "UTF-8"},
		Text:   &imap.BodyStructureText{NumLines: 1},
	}
}

func addFallbackLetter(server *fakemail.Server, id string, parts ...fakemail.AttachmentPart) imap.UID {
	return imap.UID(server.AddMessage("INBOX", fakemail.Message{
		Raw:     []byte("Message-ID: <" + id + ">\r\nSubject: " + id + "\r\nContent-Type: multipart/alternative; boundary=b1\r\n\r\n"),
		Subject: id, From: "OpenAI <noreply@tm.openai.com>", To: "alice@gmail.com",
		Date: recentDate(), Attachments: parts,
	}))
}

// TestSnippetFallsBackToHTMLPart proves a CSS-only plain part and an HTML-only
// letter whose first 4 KB are <style> both get a prose preview from the HTML
// part, a normal plain letter is unchanged, and no letter is marked \Seen.
func TestSnippetFallsBackToHTMLPart(t *testing.T) {
	f := newSyncFixture(t)
	css := cssFiller(5000)
	altHTML, onlyHTML := styledHTML(fallbackAltBody), styledHTML(fallbackHTMLBody)
	alt := addFallbackLetter(f.server, "alt@example.com",
		fakemail.AttachmentPart{PartID: "1", ContentType: "text/plain", Data: []byte(css)},
		fakemail.AttachmentPart{PartID: "2", ContentType: "text/html", Data: []byte(altHTML)})
	only := addFallbackLetter(f.server, "only@example.com",
		fakemail.AttachmentPart{PartID: "1", ContentType: "text/html", Data: []byte(onlyHTML)})
	plain := addFallbackLetter(f.server, "plain@example.com",
		fakemail.AttachmentPart{PartID: "1", ContentType: "text/plain", Data: []byte(fallbackPlain)})
	trees := map[imap.UID]imap.BodyStructure{
		alt: &imap.BodyStructureMultiPart{Subtype: "ALTERNATIVE",
			Children: []imap.BodyStructure{textPart("PLAIN", len(css)), textPart("HTML", len(altHTML))}},
		only:  textPart("HTML", len(onlyHTML)),
		plain: textPart("PLAIN", len(fallbackPlain)),
	}
	want := map[imap.UID]string{alt: fallbackAltBody, only: fallbackHTMLBody, plain: fallbackPlain}
	got := map[imap.UID]string{}
	err := f.manager.WithWorker(context.Background(), func(client *imapclient.Client) error {
		if _, err := client.Select("INBOX", nil).Wait(); err != nil {
			return err
		}
		buffers, err := client.Fetch(imap.UIDSetNum(alt, only, plain), &imap.FetchOptions{UID: true}).Collect()
		if err != nil {
			return err
		}
		for _, buf := range buffers {
			buf.BodyStructure = trees[buf.UID]
		}
		f.worker.attachSnippets(client, buffers)
		for _, buf := range buffers {
			got[buf.UID] = f.worker.messageHeader(buf).Snippet
		}
		flags, err := client.Fetch(imap.UIDSetNum(alt, only, plain), &imap.FetchOptions{UID: true, Flags: true}).Collect()
		if err != nil {
			return err
		}
		for _, buf := range flags {
			if hasFlag(buf.Flags, imap.FlagSeen) {
				t.Errorf("UID %d marked \\Seen by the preview fetch", buf.UID)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatalf("WithWorker: %v", err)
	}
	for uid, text := range want {
		if !strings.HasPrefix(got[uid], text) || strings.Contains(got[uid], "{") {
			t.Fatalf("snippet of UID %d = %q, want it to start with %q and hold no CSS", uid, got[uid], text)
		}
	}
}
