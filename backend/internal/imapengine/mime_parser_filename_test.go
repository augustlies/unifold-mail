package imapengine

import (
	"testing"

	"github.com/emersion/go-imap/v2"
)

// TestMIMEParseBodyStructureChineseFilenames walks a BODYSTRUCTURE whose parts
// carry every filename spelling a domestic mail system emits: plain ASCII,
// plain UTF-8, RFC 2047 encoded-words in GBK / GB2312 / GB18030 / Big5, and
// RFC 2231 extended parameters in the same four charsets.
func TestMIMEParseBodyStructureChineseFilenames(t *testing.T) {
	cases := []struct {
		name   string
		params map[string]string
		want   string
	}{
		{"plain ascii", map[string]string{"filename": "report.pdf"}, "report.pdf"},
		{"plain utf-8", map[string]string{"filename": "年度报销单.xlsx"}, "年度报销单.xlsx"},
		{"rfc2047 gbk", map[string]string{"filename": gbkFilenameWord}, "2024年度劳务合同.pdf"},
		{"rfc2047 gb2312", map[string]string{"filename": gb2312FileWord}, "成绩单.xlsx"},
		{"rfc2047 gb18030", map[string]string{"filename": gb18030FileWord}, "年度报销单.xlsx"},
		{"rfc2047 big5", map[string]string{"filename": big5FilenameWord}, "合約書.pdf"},
		{"rfc2231 gbk", map[string]string{"filename*": gbkRFC2231Filename}, "2024年度劳务合同.pdf"},
		{"rfc2231 gb2312", map[string]string{"filename*": gb2312RFC2231Filename}, "成绩单.xlsx"},
		{"rfc2231 gb18030", map[string]string{"filename*": gb18030RFC2231Filename}, "年度报销单.xlsx"},
		{"rfc2231 big5", map[string]string{"filename*": big5RFC2231Filename}, "合約書.pdf"},
		{"content-type name", map[string]string{"name": gbkFilenameWord}, "2024年度劳务合同.pdf"},
		{"content-type name*", map[string]string{"name*": big5RFC2231Filename}, "合約書.pdf"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			bs := &imap.BodyStructureMultiPart{
				Subtype: "MIXED",
				Children: []imap.BodyStructure{
					&imap.BodyStructureSinglePart{
						Type: "TEXT", Subtype: "PLAIN", Encoding: "BASE64", Size: 128,
						Params: map[string]string{"charset": "gbk"},
						Text:   &imap.BodyStructureText{NumLines: 3},
					},
					&imap.BodyStructureSinglePart{
						Type: "APPLICATION", Subtype: "OCTET-STREAM", Encoding: "BASE64", Size: 4096,
						Params: tc.params,
						Extended: &imap.BodyStructureSinglePartExt{
							Disposition: &imap.BodyStructureDisposition{
								Value:  "attachment",
								Params: tc.params,
							},
						},
					},
				},
			}
			attachments := ParseBodyStructure(bs)
			if len(attachments) != 1 {
				t.Fatalf("got %d attachments, want 1: %+v", len(attachments), attachments)
			}
			if attachments[0].PartID != "2" || attachments[0].Filename != tc.want {
				t.Fatalf("unexpected attachment: %+v, want filename %q", attachments[0], tc.want)
			}
			// The text part stays a body part, never an attachment.
			parts := ParseBodyParts(bs)
			if len(parts) != 1 || parts[0].PartID != "1" || parts[0].Charset != "gbk" {
				t.Fatalf("unexpected body parts: %+v", parts)
			}
		})
	}
}
