package imapengine

import (
	"bytes"
	"encoding/base64"
	"io"
	"mime/quotedprintable"
	"strings"
	"testing"
	"unicode/utf8"

	"golang.org/x/text/encoding/simplifiedchinese"
)

// qpEncode quoted-printable encodes text the way a mail client does.
func qpEncode(t *testing.T, text string) []byte {
	t.Helper()
	var b bytes.Buffer
	w := quotedprintable.NewWriter(&b)
	if _, err := w.Write([]byte(text)); err != nil {
		t.Fatalf("qp write: %v", err)
	}
	if err := w.Close(); err != nil {
		t.Fatalf("qp close: %v", err)
	}
	return b.Bytes()
}

// wrapBase64Lines encodes data and wraps it in CRLF lines of width characters.
func wrapBase64Lines(data []byte, width int) []byte {
	flat := base64.StdEncoding.EncodeToString(data)
	var b strings.Builder
	for len(flat) > width {
		b.WriteString(flat[:width] + "\r\n")
		flat = flat[width:]
	}
	b.WriteString(flat)
	return []byte(b.String())
}

func TestTransferDecodeBase64(t *testing.T) {
	want := "归一：多邮箱聚合"
	raw := []byte(base64.StdEncoding.EncodeToString([]byte(want)))
	if got := string(DecodeTransferEncoding(" BASE64 ", raw, false)); got != want {
		t.Fatalf("base64 = %q, want %q", got, want)
	}
}

func TestTransferDecodeQuotedPrintable(t *testing.T) {
	want := "<p>归一：您的验证码是 314159</p>"
	got := string(DecodeTransferEncoding("Quoted-Printable", qpEncode(t, want), false))
	if got != want {
		t.Fatalf("quoted-printable = %q, want %q", got, want)
	}
}

func TestTransferDecodeSevenBitPassesThrough(t *testing.T) {
	raw := []byte("plain =E5 text\r\n")
	for _, enc := range []string{"7bit", "8BIT", "binary", "", "x-unknown"} {
		if got := DecodeTransferEncoding(enc, raw, false); !bytes.Equal(got, raw) {
			t.Fatalf("%q must pass through, got %q", enc, got)
		}
	}
	if got := DecodeTransferEncoding("base64", nil, true); len(got) != 0 {
		t.Fatalf("empty input must stay empty, got %q", got)
	}
}

func TestTransferDecodeBase64WithLineBreaks(t *testing.T) {
	want := strings.Repeat("增值税电子普通发票通知，请查收。", 20)
	raw := wrapBase64Lines([]byte(want), 76)
	if !bytes.Contains(raw, []byte("\r\n")) {
		t.Fatal("fixture must be wrapped")
	}
	raw = append(raw, " \t\r\n"...)
	if got := string(DecodeTransferEncoding("base64", raw, false)); got != want {
		t.Fatalf("wrapped base64 = %q, want %q", got, want)
	}
}

// TestTransferDecodeBase64TruncatedMidQuantum cuts the encoded bytes at a
// 4k+2 position, the way a partial fetch limit can land, and expects the
// decoded prefix without an error or the base64 text leaking through.
func TestTransferDecodeBase64TruncatedMidQuantum(t *testing.T) {
	want := strings.Repeat("abcdefghij", 40)
	flat := base64.StdEncoding.EncodeToString([]byte(want))
	for _, cut := range []int{4*10 + 1, 4*10 + 2, 4*10 + 3, 4 * 11} {
		got := string(DecodeTransferEncoding("base64", []byte(flat[:cut]), true))
		if got == "" || !strings.HasPrefix(want, got) {
			t.Fatalf("cut %d: decoded %q is not a prefix of the text", cut, got)
		}
		if wantLen := cut / 4 * 3; len(got) != wantLen {
			t.Fatalf("cut %d: decoded %d bytes, want %d", cut, len(got), wantLen)
		}
	}
	// The same cut through a wrapped part: the CRLFs must not shift the quanta.
	wrapped := wrapBase64Lines([]byte(want), 72)
	limit := 74*3 + 2 // 3 full lines plus two characters of the next quantum
	got := string(DecodeTransferEncoding("base64", wrapped[:limit], true))
	if !strings.HasPrefix(want, got) || len(got) != 72*3/4*3 {
		t.Fatalf("wrapped cut decoded %q (%d bytes)", got, len(got))
	}
}

// TestTransferDecodeQuotedPrintableTruncatedEscape cuts a QP body inside the
// "=E5" escape of a UTF-8 character and expects the readable prefix.
func TestTransferDecodeQuotedPrintableTruncatedEscape(t *testing.T) {
	raw := qpEncode(t, "hello归一")
	idx := bytes.Index(raw, []byte("=E5"))
	if idx < 0 {
		t.Fatalf("fixture %q has no =E5 escape", raw)
	}
	for _, cut := range []int{idx + 1, idx + 2} {
		got := string(DecodeTransferEncoding("quoted-printable", raw[:cut], true))
		if got != "hello" {
			t.Fatalf("cut %d (%q): got %q, want %q", cut, raw[:cut], got, "hello")
		}
	}
}

func TestTransferDecodeBadBase64FallsBackToRaw(t *testing.T) {
	raw := []byte("!!! this is not base64 at all !!!")
	if got := DecodeTransferEncoding("base64", raw, false); !bytes.Equal(got, raw) {
		t.Fatalf("bad base64 = %q, want the raw bytes", got)
	}
	// Garbage after a valid prefix keeps the prefix.
	mixed := []byte(base64.StdEncoding.EncodeToString([]byte("prefix")) + "!!!!")
	if got := string(DecodeTransferEncoding("base64", mixed, false)); got != "prefix" {
		t.Fatalf("partly bad base64 = %q, want the decoded prefix", got)
	}
}

// TestTransferDecodeBodySectionGBK proves transfer decoding runs before the
// charset: a GBK body in base64 comes out as UTF-8 Chinese, and the limit marks
// a full section as truncated.
func TestTransferDecodeBodySectionGBK(t *testing.T) {
	want := strings.Repeat("增值税电子普通发票", 30)
	gbk, err := simplifiedchinese.GBK.NewEncoder().Bytes([]byte(want))
	if err != nil {
		t.Fatalf("encode GBK: %v", err)
	}
	part := BodyPart{PartID: "1", ContentType: "text/plain", Charset: "gbk", Encoding: "base64"}
	raw := wrapBase64Lines(gbk, 72)
	if got := string(decodeBodySection(part, raw, 0)); got != want {
		t.Fatalf("decoded = %q, want %q", got, want)
	}
	limit := int64(74*4 + 2)
	got := string(decodeBodySection(part, raw[:limit], limit))
	if got == "" || !utf8.ValidString(got) || strings.ContainsRune(got, utf8.RuneError) ||
		!strings.HasPrefix(want, got) {
		t.Fatalf("truncated section = %q, want a readable prefix", got)
	}
}

// TestTransferDecodeReaderMatchesBytes proves the streaming reader used for
// attachments and the in-memory decoder agree.
func TestTransferDecodeReaderMatchesBytes(t *testing.T) {
	data := []byte(strings.Repeat("附件内容 attachment bytes ", 50))
	cases := map[string][]byte{
		"base64":           wrapBase64Lines(data, 76),
		"quoted-printable": qpEncode(t, string(data)),
		"7bit":             data,
	}
	for enc, raw := range cases {
		streamed, err := io.ReadAll(transferDecodeReader(bytes.NewReader(raw), enc))
		if err != nil {
			t.Fatalf("%s: read: %v", enc, err)
		}
		if !bytes.Equal(streamed, data) || !bytes.Equal(DecodeTransferEncoding(enc, raw, false), data) {
			t.Fatalf("%s: streamed and in-memory decoding differ from the original", enc)
		}
	}
}
