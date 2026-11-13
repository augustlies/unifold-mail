package smtpengine

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	netmail "net/mail"
	"strings"
	"testing"

	"github.com/wneessen/go-mail"

	"github.com/unifold-project/unifold/backend/internal/crypto"
	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

func memAttachment(name, contentType string, data []byte) OutgoingAttachment {
	return OutgoingAttachment{Filename: name, ContentType: contentType, Size: int64(len(data)),
		Open: func() (io.ReadCloser, error) { return io.NopCloser(bytes.NewReader(data)), nil }}
}

func baseRequest() SendRequest {
	return SendRequest{AccountID: "acc-1", To: []string{"bob@example.org"}, Subject: "s", BodyText: "hi"}
}

func TestValidateOutgoingRecipients(t *testing.T) {
	req := baseRequest()
	if err := validateOutgoing(req); err != nil {
		t.Fatalf("valid request: %v", err)
	}
	req.To = nil
	for i := 0; i < 51; i++ {
		req.To = append(req.To, fmt.Sprintf("u%d@example.org", i))
	}
	if err := validateOutgoing(req); !errors.Is(err, ErrInvalidRequest) || !strings.Contains(err.Error(), "收件人超过 50 个") {
		t.Fatalf("51 recipients err = %v", err)
	}
	req.To, req.CC, req.BCC = req.To[:30], []string{"Carol <carol@example.org>"}, req.To[30:49]
	if err := validateOutgoing(req); err != nil {
		t.Fatalf("50 recipients across To/CC/BCC: %v", err)
	}
	for _, bad := range []string{"not-an-address", "bob@example.org\r\nBcc: eve@example.org", "a@b, c@d"} {
		req := baseRequest()
		req.CC = []string{bad}
		if err := validateOutgoing(req); !errors.Is(err, ErrInvalidRequest) {
			t.Fatalf("address %q err = %v, want ErrInvalidRequest", bad, err)
		}
	}
}

func TestValidateOutgoingSubjectAndBody(t *testing.T) {
	cases := map[string]func(*SendRequest){
		"subject newline":  func(r *SendRequest) { r.Subject = "hi\r\nBcc: eve@example.org" },
		"subject too long": func(r *SendRequest) { r.Subject = strings.Repeat("a", MaxSubjectBytes+1) },
		"empty body":       func(r *SendRequest) { r.BodyText = "  " },
		"body too large":   func(r *SendRequest) { r.BodyHTML = strings.Repeat("a", MaxBodyBytes) },
	}
	for name, mutate := range cases {
		req := baseRequest()
		mutate(&req)
		if err := validateOutgoing(req); !errors.Is(err, ErrInvalidRequest) {
			t.Fatalf("%s: err = %v, want ErrInvalidRequest", name, err)
		}
	}
}

func TestValidateOutgoingAttachmentLimits(t *testing.T) {
	req := baseRequest()
	req.Attachments = []OutgoingAttachment{{Filename: "big.bin", Size: 21 << 20,
		Open: func() (io.ReadCloser, error) { return io.NopCloser(strings.NewReader("")), nil }}}
	if err := validateOutgoing(req); !errors.Is(err, ErrInvalidRequest) || !strings.Contains(err.Error(), "20MB") {
		t.Fatalf("21MB attachment err = %v", err)
	}
	req.Attachments = []OutgoingAttachment{
		{Filename: "a", Size: 13 << 20, Open: req.Attachments[0].Open},
		{Filename: "b", Size: 13 << 20, Open: req.Attachments[0].Open},
	}
	if err := validateOutgoing(req); !errors.Is(err, ErrInvalidRequest) || !strings.Contains(err.Error(), "25MB") {
		t.Fatalf("26MB total err = %v", err)
	}
	req.Attachments = make([]OutgoingAttachment, MaxAttachments+1)
	for i := range req.Attachments {
		req.Attachments[i] = memAttachment("x.txt", "", []byte("x"))
	}
	if err := validateOutgoing(req); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("11 attachments err = %v", err)
	}
}

func TestValidateOutgoingCleansAttachmentNames(t *testing.T) {
	for in, want := range map[string]string{
		"../../etc/passwd":        "passwd",
		`C:\Users\bob\报告.pdf`:     "报告.pdf",
		"a\r\nb\x00\"c\u202e.txt": "abc.txt",
		"..":                      "attachment",
		strings.Repeat("长", 250):  strings.Repeat("长", 200),
	} {
		if got := cleanAttachmentName(in); got != want {
			t.Fatalf("cleanAttachmentName(%q) = %q, want %q", in, got, want)
		}
	}
	if got := attachmentContentType("text/plain\r\nX-Evil: 1"); got != defaultAttachmentType {
		t.Fatalf("injected content type kept: %q", got)
	}
}

func newAttachSender(t *testing.T) (*Sender, *int) {
	t.Helper()
	kek := bytes.Repeat([]byte{7}, crypto.KeySize)
	account := newTestAccount(t, kek, "acc-1", testFromEmail, "netease", "smtp.example.com")
	sender := newTestSender(t, &fakeAccounts{accounts: map[string]*repository.Account{"acc-1": account}}, nil, kek)
	sent := 0
	sender.SendFunc = func(context.Context, *repository.Account, string, *mail.Msg) error { sent++; return nil }
	return sender, &sent
}

func TestSendAttachmentsMultipartMixed(t *testing.T) {
	sender, sent := newAttachSender(t)
	pdf := bytes.Repeat([]byte{0, 1, 2, 0xff}, 5000)
	req := baseRequest()
	req.BodyText = ""
	req.BodyHTML = `<p onclick="x()">见附件<script>alert(1)</script></p><a href="javascript:x">l</a>`
	req.Attachments = []OutgoingAttachment{
		memAttachment("../报告.pdf", "application/pdf", pdf),
		memAttachment("notes.txt", "", []byte("plain notes")),
	}
	result, err := sender.SendEmail(context.Background(), testUserID, req)
	if err != nil || *sent != 1 {
		t.Fatalf("SendEmail err = %v, sent = %d", err, *sent)
	}
	msg, err := netmail.ReadMessage(bytes.NewReader(result.Raw))
	if err != nil {
		t.Fatalf("parse raw: %v", err)
	}
	mediaType, params, _ := mime.ParseMediaType(msg.Header.Get("Content-Type"))
	if mediaType != "multipart/mixed" {
		t.Fatalf("Content-Type = %q, want multipart/mixed", mediaType)
	}
	files := map[string][]byte{}
	var body string
	mr := multipart.NewReader(msg.Body, params["boundary"])
	for {
		part, err := mr.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatalf("next part: %v", err)
		}
		data, _ := io.ReadAll(part)
		if name := part.FileName(); name != "" {
			decoded, err := new(mime.WordDecoder).DecodeHeader(name)
			if err != nil {
				t.Fatalf("decode filename %q: %v", name, err)
			}
			if strings.EqualFold(part.Header.Get("Content-Transfer-Encoding"), "base64") {
				data, _ = base64.StdEncoding.DecodeString(strings.Join(strings.Fields(string(data)), ""))
			}
			files[decoded] = data
			continue
		}
		body += string(data)
	}
	if !bytes.Equal(files["报告.pdf"], pdf) || string(files["notes.txt"]) != "plain notes" || len(files) != 2 {
		t.Fatalf("attachments = %v", keys(files))
	}
	for _, bad := range []string{"onclick", "script", "alert", "javascript"} {
		if strings.Contains(body, bad) {
			t.Fatalf("HTML body not sanitized, kept %q:\n%s", bad, body)
		}
	}
	if !strings.Contains(body, "text/plain") || !strings.Contains(body, "text/html") {
		t.Fatalf("missing text/plain fallback or html alternative:\n%s", body)
	}
}

func TestSendAttachmentsRejectsOversizeContent(t *testing.T) {
	sender, sent := newAttachSender(t)
	req := baseRequest()
	att := memAttachment("a.bin", "", []byte("12345678"))
	att.Size = 4 // declares fewer bytes than it delivers
	req.Attachments = []OutgoingAttachment{att}
	if _, err := sender.SendEmail(context.Background(), testUserID, req); !errors.Is(err, ErrInvalidRequest) || *sent != 0 {
		t.Fatalf("err = %v sent = %d, want ErrInvalidRequest and nothing sent", err, *sent)
	}
	big := baseRequest()
	big.Attachments = []OutgoingAttachment{{Filename: "big", Size: 21 << 20,
		Open: func() (io.ReadCloser, error) { t.Fatal("Open must not be called"); return nil, nil }}}
	if _, err := sender.SendEmail(context.Background(), testUserID, big); !errors.Is(err, ErrInvalidRequest) {
		t.Fatalf("21MB err = %v", err)
	}
}

func TestSendAttachmentsSingleSlotHonoursContext(t *testing.T) {
	sender, sent := newAttachSender(t)
	release, err := acquireAttachmentSlot(context.Background())
	if err != nil {
		t.Fatalf("acquire: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	req := baseRequest()
	req.Attachments = []OutgoingAttachment{memAttachment("a.txt", "text/plain", []byte("a"))}
	if _, err := sender.SendEmail(ctx, testUserID, req); !errors.Is(err, context.Canceled) || *sent != 0 {
		t.Fatalf("busy slot err = %v sent = %d, want context.Canceled", err, *sent)
	}
	release()
	if _, err := sender.SendEmail(context.Background(), testUserID, req); err != nil || *sent != 1 {
		t.Fatalf("after release err = %v sent = %d", err, *sent)
	}
}

func keys(m map[string][]byte) (out []string) {
	for k := range m {
		out = append(out, k)
	}
	return out
}
