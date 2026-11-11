//go:build integration

// Integration tests against a real GreenMail server (greenmail/standalone,
// Apache-2.0). They only build with `-tags integration`; run them through
// `make itest`, which starts and removes the container. Plain `make test`
// never sees this file.
//
// Addresses default to GreenMail's test ports on localhost and can be
// overridden with UNIFOLD_ITEST_SMTP / UNIFOLD_ITEST_IMAP.
package imapengine

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"mime/quotedprintable"
	"net"
	"net/smtp"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/emersion/go-imap/v2"
	"github.com/emersion/go-imap/v2/imapclient"
	"golang.org/x/text/encoding/simplifiedchinese"
)

const greenMailRecipient = "itest@unifold.test"

func greenMailAddr(env, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(env)); v != "" {
		return v
	}
	return fallback
}

// waitForGreenMail polls the SMTP and IMAP ports until both accept a TCP
// connection, so the test does not race the container's JVM start-up.
func waitForGreenMail(t *testing.T, addrs ...string) {
	t.Helper()
	deadline := time.Now().Add(90 * time.Second)
	for _, addr := range addrs {
		for {
			conn, err := net.DialTimeout("tcp", addr, 2*time.Second)
			if err == nil {
				_ = conn.Close()
				break
			}
			if time.Now().After(deadline) {
				t.Fatalf("GreenMail at %s not reachable: %v", addr, err)
			}
			time.Sleep(500 * time.Millisecond)
		}
	}
}

// deliverRaw sends one raw RFC 5322 message through GreenMail's SMTP port.
func deliverRaw(t *testing.T, smtpAddr string, raw []byte) {
	t.Helper()
	if err := smtp.SendMail(smtpAddr, nil, "sender@unifold.test",
		[]string{greenMailRecipient}, raw); err != nil {
		t.Fatalf("smtp send to GreenMail: %v", err)
	}
}

// buildMessage assembles a single-part text message whose body is already
// transfer-encoded.
func buildMessage(subject, contentType, cte string, body []byte) []byte {
	var b bytes.Buffer
	fmt.Fprintf(&b, "From: sender@unifold.test\r\n")
	fmt.Fprintf(&b, "To: %s\r\n", greenMailRecipient)
	fmt.Fprintf(&b, "Subject: %s\r\n", subject)
	fmt.Fprintf(&b, "Date: %s\r\n", time.Now().Format(time.RFC1123Z))
	fmt.Fprintf(&b, "MIME-Version: 1.0\r\n")
	fmt.Fprintf(&b, "Content-Type: %s\r\n", contentType)
	fmt.Fprintf(&b, "Content-Transfer-Encoding: %s\r\n\r\n", cte)
	b.Write(body)
	b.WriteString("\r\n")
	return b.Bytes()
}

// wrapBase64 encodes data as base64 with 76-character CRLF lines, the way
// real mail clients send it.
func wrapBase64(data []byte) []byte {
	enc := base64.StdEncoding.EncodeToString(data)
	var b bytes.Buffer
	for len(enc) > 76 {
		b.WriteString(enc[:76])
		b.WriteString("\r\n")
		enc = enc[76:]
	}
	b.WriteString(enc)
	return b.Bytes()
}

func encodeQP(t *testing.T, data []byte) []byte {
	t.Helper()
	var b bytes.Buffer
	w := quotedprintable.NewWriter(&b)
	if _, err := w.Write(data); err != nil {
		t.Fatalf("qp write: %v", err)
	}
	if err := w.Close(); err != nil {
		t.Fatalf("qp close: %v", err)
	}
	return bytes.ReplaceAll(b.Bytes(), []byte("\n"), []byte("\r\n"))
}

// fetchTextBySubject logs in to GreenMail over plain IMAP, finds the message
// with the given unique subject in INBOX and returns its decoded text parts.
func fetchTextBySubject(t *testing.T, imapAddr, subject string) (plain, html string) {
	t.Helper()
	client, err := imapclient.DialInsecure(imapAddr, &imapclient.Options{
		Dialer: &net.Dialer{Timeout: 10 * time.Second},
	})
	if err != nil {
		t.Fatalf("dial GreenMail IMAP: %v", err)
	}
	defer client.Close()
	// GreenMail auto-creates the recipient with login = password = address.
	if err := client.Login(greenMailRecipient, greenMailRecipient).Wait(); err != nil {
		t.Fatalf("imap login: %v", err)
	}
	if _, err := client.Select("INBOX", nil).Wait(); err != nil {
		t.Fatalf("select INBOX: %v", err)
	}
	var uids []imap.UID
	for i := 0; i < 20 && len(uids) == 0; i++ {
		data, err := client.UIDSearch(&imap.SearchCriteria{
			Header: []imap.SearchCriteriaHeaderField{{Key: "Subject", Value: subject}},
		}, nil).Wait()
		if err != nil {
			t.Fatalf("uid search: %v", err)
		}
		uids = data.AllUIDs()
		if len(uids) == 0 {
			time.Sleep(250 * time.Millisecond)
			if err := client.Noop().Wait(); err != nil {
				t.Fatalf("noop: %v", err)
			}
		}
	}
	if len(uids) == 0 {
		t.Fatalf("message %q never reached INBOX", subject)
	}
	uid := uids[len(uids)-1]
	buffers, err := client.Fetch(imap.UIDSetNum(uid), &imap.FetchOptions{
		UID:           true,
		BodyStructure: &imap.FetchItemBodyStructure{Extended: true},
	}).Collect()
	if err != nil || len(buffers) == 0 || buffers[0] == nil {
		t.Fatalf("fetch body structure: %v", err)
	}
	return fetchWholeTextParts(t, client, uid, buffers[0].BodyStructure)
}

// fetchWholeTextParts mirrors fetchMessageText (same ParseBodyParts and
// per-part decoding) but fetches each text part whole. GreenMail's answer to
// a partial fetch (BODY[1]<0.n>) is not parsed by go-imap ("imapwire:
// expected SP, got {"), so the <offset.size> form cannot be used here.
// M5-S12 合入后：把下面的 decodeCharset 换成 decodeBodySection(part, raw, 0)。
func fetchWholeTextParts(t *testing.T, client *imapclient.Client, uid imap.UID,
	bs imap.BodyStructure) (plain, html string) {
	t.Helper()
	parts := ParseBodyParts(bs)
	if len(parts) == 0 {
		t.Fatal("ParseBodyParts found no text part")
	}
	sections := make([]*imap.FetchItemBodySection, 0, len(parts))
	byPart := make(map[string]BodyPart, len(parts))
	for _, part := range parts {
		sections = append(sections, &imap.FetchItemBodySection{Part: partPath(part.PartID), Peek: true})
		byPart[part.PartID] = part
	}
	buffers, err := client.Fetch(imap.UIDSetNum(uid),
		&imap.FetchOptions{UID: true, BodySection: sections}).Collect()
	if err != nil || len(buffers) == 0 || buffers[0] == nil {
		t.Fatalf("fetch body sections: %v", err)
	}
	for _, section := range buffers[0].BodySection {
		if section.Section == nil {
			continue
		}
		part, ok := byPart[joinPartPath(section.Section.Part)]
		if !ok {
			continue
		}
		text := string(decodeCharset(part.Charset, section.Bytes))
		if part.ContentType == "text/html" {
			html = text
			continue
		}
		plain = text
	}
	return plain, html
}

// greenMailSetup waits for the server and returns a per-run unique subject.
func greenMailSetup(t *testing.T, name string) (smtpAddr, imapAddr, subject string) {
	t.Helper()
	smtpAddr = greenMailAddr("UNIFOLD_ITEST_SMTP", "127.0.0.1:3025")
	imapAddr = greenMailAddr("UNIFOLD_ITEST_IMAP", "127.0.0.1:3143")
	waitForGreenMail(t, smtpAddr, imapAddr)
	return smtpAddr, imapAddr, fmt.Sprintf("itest-%s-%d", name, time.Now().UnixNano())
}

func assertChinese(t *testing.T, got, want string) {
	t.Helper()
	if !strings.Contains(got, want) {
		t.Fatalf("decoded body = %q, want it to contain %q", got, want)
	}
	if strings.ContainsRune(got, '\uFFFD') {
		t.Fatalf("decoded body contains a replacement rune (mojibake): %q", got)
	}
}

// TestGreenMailPlain8bitUTF8 is the baseline: an 8bit UTF-8 body needs no
// transfer decoding and must already come back intact. It proves the
// GreenMail wiring itself works.
func TestGreenMailPlain8bitUTF8(t *testing.T) {
	smtpAddr, imapAddr, subject := greenMailSetup(t, "8bit")
	want := "归一集成测试：八位直传中文正文"
	deliverRaw(t, smtpAddr, buildMessage(subject,
		`text/plain; charset="utf-8"`, "8bit", []byte(want)))
	plain, _ := fetchTextBySubject(t, imapAddr, subject)
	assertChinese(t, plain, want)
}

// TestGreenMailBase64GBK sends a GBK text body that is base64 encoded.
func TestGreenMailBase64GBK(t *testing.T) {
	// M5-S12 合入后去掉 skip：现在正文没有先做传输解码，拿到的是 base64 原文。
	t.Skip("M5-S12 合入后去掉 skip（base64/QP 传输解码修复）")
	smtpAddr, imapAddr, subject := greenMailSetup(t, "b64gbk")
	want := "增值税电子普通发票通知：请查收本月账单。"
	gbk, err := simplifiedchinese.GBK.NewEncoder().Bytes([]byte(want))
	if err != nil {
		t.Fatalf("gbk encode: %v", err)
	}
	deliverRaw(t, smtpAddr, buildMessage(subject,
		`text/plain; charset="gbk"`, "base64", wrapBase64(gbk)))
	plain, _ := fetchTextBySubject(t, imapAddr, subject)
	assertChinese(t, plain, want)
}

// TestGreenMailQuotedPrintableUTF8HTML sends a UTF-8 HTML body that is
// quoted-printable encoded.
func TestGreenMailQuotedPrintableUTF8HTML(t *testing.T) {
	// M5-S12 合入后去掉 skip：现在正文没有先做传输解码，拿到的是 =E5=BD=92 这类原文。
	t.Skip("M5-S12 合入后去掉 skip（base64/QP 传输解码修复）")
	smtpAddr, imapAddr, subject := greenMailSetup(t, "qputf8")
	want := "归一：您的验证码是 314159，十分钟内有效。"
	body := encodeQP(t, []byte("<html><body><p>"+want+"</p></body></html>"))
	deliverRaw(t, smtpAddr, buildMessage(subject,
		`text/html; charset="utf-8"`, "quoted-printable", body))
	_, html := fetchTextBySubject(t, imapAddr, subject)
	assertChinese(t, html, want)
}
