package imapengine

import (
	"encoding/base64"
	"strings"
	"testing"

	"github.com/emersion/go-imap/v2"
)

// decodeBase64 turns a base64 fixture into the raw charset bytes it encodes.
func decodeBase64(t *testing.T, encoded string) []byte {
	t.Helper()
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		t.Fatalf("base64 fixture %q: %v", encoded, err)
	}
	return raw
}

// The encoded-words below are real GBK / GB18030 / Big5 bytes produced by
// golang.org/x/text encoders, base64 encoded the way a domestic mail system
// emits them. Decoding them must yield the exact UTF-8 string on the right.
const (
	gbkSubjectWord    = "=?GBK?B?1PbWtcuwtefX08bVzai3osaxzajWqg==?=" // 增值税电子普通发票通知
	gbkFromNameWord   = "=?gb2312?B?1cXI/Q==?="                       // 张三
	gbkFilenameWord   = "=?gbk?B?MjAyNMTqtsjAzc7xus/NrC5wZGY=?="      // 2024年度劳务合同.pdf
	gbkBodyBase64     = "xPq6w6OsxPq1xLeixrHS0b+qvt+jrMfrsunK1bi9vP6how=="
	gb18030SubjectWrd = "=?gb18030?B?sajP+rWl0tHJ87rLzai5/Q==?=" // 报销单已审核通过
	gb18030FileWord   = "=?GB18030?B?xOq2yLGoz/q1pS54bHN4?="     // 年度报销单.xlsx
	big5SubjectWord   = "=?Big5?B?tW+yvLZ9pd+zcaq+?="             // 發票開立通知
	big5FromNameWord  = "=?big5?B?pP2kcKn6?="                     // 王小明
	big5FilenameWord  = "=?BIG5?B?plis+a7RLnBkZg==?="             // 合約書.pdf
	big5BodyBase64    = "sXqmbqFBqv6l86ywpbu0waZYrPmu0aFD"        // 您好，附件為本期合約書。
)

func TestMIMEDecodeRFC2047ChineseHeaders(t *testing.T) {
	cases := []struct {
		name string
		raw  string
		want string
	}{
		{"gbk subject", gbkSubjectWord, "增值税电子普通发票通知"},
		{"gb2312 from name", gbkFromNameWord, "张三"},
		{"gbk attachment name", gbkFilenameWord, "2024年度劳务合同.pdf"},
		{"gb18030 subject", gb18030SubjectWrd, "报销单已审核通过"},
		{"gb18030 attachment name", gb18030FileWord, "年度报销单.xlsx"},
		{"big5 subject", big5SubjectWord, "發票開立通知"},
		{"big5 from name", big5FromNameWord, "王小明"},
		{"big5 attachment name", big5FilenameWord, "合約書.pdf"},
		{"plain ascii", "Invoice 2024", "Invoice 2024"},
		{"empty", "   ", ""},
		{"mixed encoded words", gbkFromNameWord + " <zhangsan@163.com>", "张三 <zhangsan@163.com>"},
		{"utf-8 encoded word", "=?UTF-8?B?5Y+R56Wo6YCa55+l?=", "发票通知"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := DecodeRFC2047Header(tc.raw); got != tc.want {
				t.Fatalf("DecodeRFC2047Header(%q) = %q, want %q", tc.raw, got, tc.want)
			}
		})
	}
}

func TestMIMEDecodeCharsetAliases(t *testing.T) {
	// cp936 / zh-cn / gb_2312 are the labels domestic systems really send.
	aliases := map[string]string{
		"gb2312": "gbk", "GB2312": "gbk", "cp936": "gbk", "zh-cn": "gbk",
		"gb_2312-80": "gbk", "gb18030": "gb18030", "big5": "big5",
		"big-5": "big5", "cn-big5": "big5", "utf8": "utf-8", "UTF-8": "utf-8",
	}
	for label, want := range aliases {
		if got := CanonicalCharset(label); got != want {
			t.Fatalf("CanonicalCharset(%q) = %q, want %q", label, got, want)
		}
	}
	// A body labelled cp936 must decode to the same UTF-8 text as GBK.
	raw := decodeBase64(t, gbkBodyBase64)
	if got := decodeCharsetString("cp936", string(raw)); got != "您好，您的发票已开具，请查收附件。" {
		t.Fatalf("cp936 body decoded to %q", got)
	}
	if got := decodeCharsetString("zh-cn", string(raw)); got != "您好，您的发票已开具，请查收附件。" {
		t.Fatalf("zh-cn body decoded to %q", got)
	}
	// Big5 body.
	big5Raw := decodeBase64(t, big5BodyBase64)
	if got := decodeCharsetString("big5", string(big5Raw)); got != "您好，附件為本期合約書。" {
		t.Fatalf("big5 body decoded to %q", got)
	}
	// Unknown charsets keep the original bytes instead of failing.
	if got := decodeCharsetString("x-unknown-charset", "abc"); got != "abc" {
		t.Fatalf("unknown charset must pass through, got %q", got)
	}
}

func TestMIMEExtractSnippet(t *testing.T) {
	htmlBody := `<html><head><style>p{color:red}</style></head><body>` +
		`<p>您好，</p><p>您的<b>增值税电子普通发票</b>已开具。</p>` +
		`<script>alert(1)</script></body></html>`
	if got := ExtractSnippet("", htmlBody); got != "您好， 您的 增值税电子普通发票 已开具。" {
		t.Fatalf("HTML snippet = %q", got)
	}
	if got := ExtractSnippet("  纯文本  正文\n\n第二行  ", ""); got != "纯文本 正文 第二行" {
		t.Fatalf("plain snippet = %q", got)
	}
	// Plain text wins over HTML when both exist.
	if got := ExtractSnippet("纯文本优先", htmlBody); got != "纯文本优先" {
		t.Fatalf("plain must win, got %q", got)
	}
	// Exactly 150 runes are kept, and a longer body is cut at a rune boundary.
	long := strings.Repeat("发", 200)
	got := ExtractSnippet(long, "")
	if runes := []rune(got); len(runes) != snippetRunes {
		t.Fatalf("snippet length = %d runes, want %d", len(runes), snippetRunes)
	}
	if got != strings.Repeat("发", snippetRunes) {
		t.Fatalf("snippet must not split a rune: %q", got)
	}
	if got := ExtractSnippet("", ""); got != "" {
		t.Fatalf("empty snippet = %q", got)
	}
}

func TestMIMEParseBodyStructureAttachments(t *testing.T) {
	bs := sampleBodyStructure()
	attachments := ParseBodyStructure(bs)
	if len(attachments) != 3 {
		t.Fatalf("got %d attachments, want 3: %+v", len(attachments), attachments)
	}
	byPart := make(map[string]AttachmentMeta, len(attachments))
	for _, meta := range attachments {
		byPart[meta.PartID] = meta
	}

	pdf, ok := byPart["2"]
	if !ok {
		t.Fatalf("missing part 2: %+v", attachments)
	}
	if pdf.Filename != "2024年度劳务合同.pdf" || pdf.ContentType != "application/pdf" ||
		pdf.Encoding != "base64" || pdf.SizeBytes != 51200 || pdf.IsInline || pdf.ContentID != "" {
		t.Fatalf("unexpected pdf metadata: %+v", pdf)
	}

	inline, ok := byPart["1.2"]
	if !ok {
		t.Fatalf("missing inline image part 1.2: %+v", attachments)
	}
	if inline.Filename != "合約書.pdf" || !inline.IsInline || inline.ContentID != "logo@unifold" ||
		inline.ContentType != "image/png" {
		t.Fatalf("unexpected inline metadata: %+v", inline)
	}

	// A part without a filename still gets a usable fallback name.
	unnamed, ok := byPart["3"]
	if !ok {
		t.Fatalf("missing unnamed part 3: %+v", attachments)
	}
	if unnamed.Filename != "attachment-3.bin" || unnamed.ContentType != "application/octet-stream" {
		t.Fatalf("unexpected fallback metadata: %+v", unnamed)
	}

	// Text bodies are not attachments.
	for _, meta := range attachments {
		if meta.PartID == "1.1" || meta.PartID == "1.3" {
			t.Fatalf("body part %s must not be an attachment: %+v", meta.PartID, meta)
		}
	}
	if got := ParseBodyStructure(nil); got != nil {
		t.Fatalf("nil body structure must yield no attachments, got %+v", got)
	}
}

func TestMIMEParseBodyParts(t *testing.T) {
	parts := ParseBodyParts(sampleBodyStructure())
	if len(parts) != 2 {
		t.Fatalf("got %d body parts, want 2: %+v", len(parts), parts)
	}
	if parts[0].PartID != "1.1" || parts[0].ContentType != "text/plain" || parts[0].Charset != "gbk" {
		t.Fatalf("unexpected plain part: %+v", parts[0])
	}
	if parts[1].PartID != "1.3" || parts[1].ContentType != "text/html" || parts[1].Charset != "utf-8" {
		t.Fatalf("unexpected html part: %+v", parts[1])
	}
	if got := ParseBodyParts(nil); got != nil {
		t.Fatalf("nil body structure must yield no body parts, got %+v", got)
	}
}

// sampleBodyStructure mirrors a real multipart/mixed message: a
// multipart/alternative body (GBK plain text + UTF-8 HTML with an inline
// image) followed by a PDF attachment and an unnamed binary part.
func sampleBodyStructure() imap.BodyStructure {
	return &imap.BodyStructureMultiPart{
		Subtype: "MIXED",
		Children: []imap.BodyStructure{
			&imap.BodyStructureMultiPart{
				Subtype: "ALTERNATIVE",
				Children: []imap.BodyStructure{
					&imap.BodyStructureSinglePart{
						Type: "TEXT", Subtype: "PLAIN", Encoding: "BASE64", Size: 4096,
						Params: map[string]string{"charset": "gb2312"},
						Text:   &imap.BodyStructureText{NumLines: 20},
					},
					&imap.BodyStructureSinglePart{
						Type: "IMAGE", Subtype: "PNG", Encoding: "BASE64", Size: 2048,
						ID: "<logo@unifold>",
						Extended: &imap.BodyStructureSinglePartExt{
							Disposition: &imap.BodyStructureDisposition{
								Value:  "inline",
								Params: map[string]string{"filename": big5FilenameWord},
							},
						},
					},
					&imap.BodyStructureSinglePart{
						Type: "TEXT", Subtype: "HTML", Encoding: "QUOTED-PRINTABLE", Size: 8192,
						Params: map[string]string{"charset": "utf-8"},
						Text:   &imap.BodyStructureText{NumLines: 40},
					},
				},
			},
			&imap.BodyStructureSinglePart{
				Type: "APPLICATION", Subtype: "PDF", Encoding: "BASE64", Size: 51200,
				Extended: &imap.BodyStructureSinglePartExt{
					Disposition: &imap.BodyStructureDisposition{
						Value:  "attachment",
						Params: map[string]string{"filename": gbkFilenameWord},
					},
				},
			},
			&imap.BodyStructureSinglePart{
				Type: "APPLICATION", Subtype: "OCTET-STREAM", Encoding: "BASE64", Size: 128,
			},
		},
	}
}
