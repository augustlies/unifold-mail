package imapengine

import (
	"context"
	"strings"
	"testing"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"

	"github.com/unifold-project/unifold/backend/pkg/fakemail"
)

// These tests prove the list preview of one batch is cut from the part each
// message actually asked for. The batch mixes a letter whose preview part is 1
// with a letter whose preview part is 2 (a PDF comes first), so a single FETCH
// that carries both sections and reads BodySection[0] gives the second letter
// the bytes of part 1 instead of its own text.

const (
	batchPreviewMailbox = "BatchPreview"
	batchPlainText      = "普通纯文本邮件正文，用于验证批量摘要取到自己的分段。"
	batchSecondText     = "第二段才是正文的邮件，摘要必须来自 2 分段。"
)

// addBatchPreviewLetters stores the two letters of the batch. UID 1 is a
// base64 text/plain letter answered on BODY[1]; UID 2 answers BODY[2] with its
// own text, while BODY[1] of it is the fake server's GBK placeholder. The
// server reports part 2 as an octet-stream; the test rewrites the tree.
func addBatchPreviewLetters(server *fakemail.Server) {
	server.AddMailbox(batchPreviewMailbox, nil, 1)
	server.AddMessage(batchPreviewMailbox, fakemail.Message{
		Raw: []byte("Message-ID: <batch-plain@example.com>\r\nSubject: plain\r\n" +
			"Content-Type: text/plain; charset=UTF-8\r\n\r\n" + batchPlainText),
		Subject: "plain", From: "a <a@example.com>", To: "alice@gmail.com",
		Date: recentDate(), BodyEncoding: "base64", BodyCharset: "UTF-8",
	})
	server.AddMessage(batchPreviewMailbox, fakemail.Message{
		Raw: []byte("Message-ID: <batch-second@example.com>\r\nSubject: second\r\n" +
			"Content-Type: multipart/mixed; boundary=b1\r\n\r\n"),
		Subject: "second", From: "b <b@example.com>", To: "alice@gmail.com",
		Date: recentDate(),
		Attachments: []fakemail.AttachmentPart{{
			PartID: "2", Filename: "note.bin", ContentType: "application/octet-stream", Data: []byte(batchSecondText),
		}},
	})
}

// pdfThenTextStructure is the BODYSTRUCTURE of a letter whose text/plain body
// is part 2, behind a PDF attachment at part 1. The fake server always reports
// the text part first, so the test sets this tree on the client side.
func pdfThenTextStructure() imap.BodyStructure {
	return &imap.BodyStructureMultiPart{
		Subtype: "mixed",
		Children: []imap.BodyStructure{
			&imap.BodyStructureSinglePart{
				Type: "application", Subtype: "pdf", Encoding: "base64", Size: 9,
				Extended: &imap.BodyStructureSinglePartExt{
					Disposition: &imap.BodyStructureDisposition{
						Value: "attachment", Params: map[string]string{"filename": "a.pdf"},
					},
				},
			},
			&imap.BodyStructureSinglePart{
				Type: "text", Subtype: "plain", Params: map[string]string{"charset": "utf-8"},
				Encoding: "7bit", Size: uint32(len(batchSecondText)),
			},
		},
	}
}

// TestReviewSnippetBatchUsesOwnPart proves attachSnippets asks one section per
// FETCH and fills every letter with the preview of its own part.
func TestReviewSnippetBatchUsesOwnPart(t *testing.T) {
	ctx := context.Background()
	f := newSyncFixture(t)
	addBatchPreviewLetters(f.server)
	var buffers []*imapclient.FetchMessageBuffer
	err := f.manager.WithWorker(ctx, func(client *imapclient.Client) error {
		if _, err := client.Select(batchPreviewMailbox, nil).Wait(); err != nil {
			return err
		}
		fetched, err := client.Fetch(imap.UIDSetNum(1, 2), &imap.FetchOptions{
			UID: true, BodyStructure: &imap.FetchItemBodyStructure{Extended: true},
		}).Collect()
		if err != nil {
			return err
		}
		buffers = fetched
		for _, buf := range buffers {
			if buf.UID == 2 {
				buf.BodyStructure = pdfThenTextStructure()
			}
		}
		f.worker.attachSnippets(client, buffers)
		return nil
	})
	if err != nil {
		t.Fatalf("WithWorker: %v", err)
	}
	if n := strings.Count(f.server.LastFetch(), "BODY.PEEK["); n != 1 {
		t.Fatalf("snippet FETCH carried %d body sections, want 1", n)
	}
	want := map[imap.UID]string{1: batchPlainText, 2: batchSecondText}
	if len(buffers) != len(want) {
		t.Fatalf("fetched %d letters, want %d", len(buffers), len(want))
	}
	for _, buf := range buffers {
		if len(buf.BodySection) == 0 {
			t.Fatalf("UID %d got no preview section", buf.UID)
		}
		got := string(buf.BodySection[len(buf.BodySection)-1].Bytes)
		if !strings.Contains(got, want[buf.UID]) {
			t.Fatalf("preview of UID %d = %q, want it to contain %q", buf.UID, got, want[buf.UID])
		}
	}
}
