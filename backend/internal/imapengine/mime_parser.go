package imapengine

import (
	"html"
	"mime"
	"net/url"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/emersion/go-imap/v2"
)

// snippetRunes is the preview length stored in messages.snippet
// (docs/BLUEPRINT.md §2.3: the first 150 characters of the plain text).
const snippetRunes = 150

// AttachmentMeta is one attachment (or inline image) found in an IMAP
// BODYSTRUCTURE, ready for repository.SaveAttachments. PartID is the IMAP part
// path used later by UID FETCH BODY.PEEK[<PartID>].
type AttachmentMeta struct {
	PartID      string `json:"imap_part_id"`
	Filename    string `json:"filename"`
	ContentType string `json:"content_type"`
	Encoding    string `json:"encoding"`
	SizeBytes   int64  `json:"size_bytes"`
	ContentID   string `json:"content_id"`
	IsInline    bool   `json:"is_inline"`
}

// BodyPart is one text part of a message: the plain-text or HTML body that
// belongs in message_bodies rather than in attachments.
type BodyPart struct {
	PartID      string `json:"imap_part_id"`
	ContentType string `json:"content_type"`
	Charset     string `json:"charset"`
	Encoding    string `json:"encoding"`
	SizeBytes   int64  `json:"size_bytes"`
}

// DecodeRFC2047Header decodes an RFC 2047 encoded-word header (Subject, From,
// To, Cc, and RFC 2231 / RFC 2047 attachment filenames) into UTF-8. The shared
// wordDecoder is backed by go-message/charset, so GBK, GB2312, GB18030 and Big5
// encoded-words decode without mojibake. A header that cannot be decoded is
// returned unchanged rather than dropped.
func DecodeRFC2047Header(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	decoded, err := wordDecoder.DecodeHeader(raw)
	if err != nil {
		return raw
	}
	return decoded
}

// DecodeMIMEFilename decodes an attachment filename that may be RFC 2047
// encoded, RFC 2231 extended (charset'lang'percent-encoded) or plain UTF-8.
// The value is parsed as a MIME parameter so the surrounding quotes and the
// RFC 2231 continuation syntax are handled by the standard library; only the
// parameter value is decoded, never the media type.
func DecodeMIMEFilename(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	// mime.ParseMediaType strips the "=?" / "?=" delimiters of an RFC 2047
	// encoded word, so the encoded form must be decoded before it is parsed.
	if strings.Contains(raw, "=?") && strings.Contains(raw, "?=") {
		return DecodeRFC2047Header(raw)
	}
	// A value that already arrives quoted (some servers keep the quotes of the
	// Content-Disposition parameter) must not be quoted twice.
	value := raw
	if len(raw) >= 2 && raw[0] == '"' && raw[len(raw)-1] == '"' {
		value = raw[1 : len(raw)-1]
	}
	_, params, err := mime.ParseMediaType("attachment; filename=" + quoteParam(value))
	if err != nil {
		return DecodeRFC2047Header(raw)
	}
	filename := strings.TrimSpace(params["filename"])
	if filename == "" {
		return DecodeRFC2047Header(raw)
	}
	return DecodeRFC2047Header(filename)
}

// quoteParam wraps a raw parameter value in double quotes so
// mime.ParseMediaType accepts it, escaping embedded quotes and backslashes.
func quoteParam(raw string) string {
	escaped := strings.ReplaceAll(raw, `\`, `\\`)
	escaped = strings.ReplaceAll(escaped, `"`, `\"`)
	return `"` + escaped + `"`
}

// decodeRFC2231Value decodes an RFC 2231 extended parameter value of the form
// charset'language'percent-encoded-bytes. The charset is normalised through
// CanonicalCharset, so "gb2312'zh-CN'%B7%A2%C6%B1.pdf" and the Big5 / GB18030
// variants all come back as UTF-8. A value without the charset prefix is only
// percent-decoded.
func decodeRFC2231Value(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	charsetLabel := ""
	payload := raw
	if first := strings.IndexByte(raw, '\''); first >= 0 {
		if second := strings.IndexByte(raw[first+1:], '\''); second >= 0 {
			charsetLabel = raw[:first]
			payload = raw[first+1+second+1:]
		}
	}
	decoded, err := url.PathUnescape(payload)
	if err != nil {
		decoded = payload
	}
	if charsetLabel == "" {
		return decoded
	}
	return decodeCharsetString(charsetLabel, decoded)
}

// partFilename returns the decoded filename of a single part, preferring the
// Content-Disposition parameters and falling back to the Content-Type ones.
// Both the plain ("filename", "name") and the RFC 2231 extended ("filename*",
// "name*") spellings are honoured, because domestic mail systems use either.
func partFilename(part *imap.BodyStructureSinglePart) string {
	var dispositionParams map[string]string
	if disp := part.Disposition(); disp != nil {
		dispositionParams = disp.Params
	}
	for _, params := range []map[string]string{dispositionParams, part.Params} {
		if name := filenameFromParams(params); name != "" {
			return name
		}
	}
	return ""
}

// filenameFromParams resolves the filename of one parameter set, checking the
// RFC 2231 extended form first because it carries the charset.
func filenameFromParams(params map[string]string) string {
	if len(params) == 0 {
		return ""
	}
	for _, key := range []string{"filename*", "name*"} {
		if value, ok := params[key]; ok {
			if name := decodeRFC2231Value(value); name != "" {
				return name
			}
		}
	}
	for _, key := range []string{"filename", "name"} {
		if value, ok := params[key]; ok {
			if name := DecodeMIMEFilename(value); name != "" {
				return name
			}
		}
	}
	return ""
}

var (
	htmlCommentRe = regexp.MustCompile(`(?s)<!--.*?-->`)
	htmlDropRe    = regexp.MustCompile(`(?is)<(script|style|head|title)\b[^>]*>.*?</(script|style|head|title)>`)
	htmlBreakRe   = regexp.MustCompile(`(?i)<(br|/p|/div|/tr|/li|/h[1-6])\b[^>]*>`)
	htmlTagRe     = regexp.MustCompile(`(?s)<[^>]*>`)
	spaceRe       = regexp.MustCompile(`\s+`)
)

// ExtractSnippet builds the 150-character list preview from the plain-text body,
// falling back to the HTML body when no plain text part exists. HTML tags are
// stripped, entities unescaped and whitespace collapsed before the text is cut
// at a rune boundary, so a Chinese snippet is never split mid-character.
func ExtractSnippet(plainText, htmlText string) string {
	text := strings.TrimSpace(plainText)
	if text == "" {
		text = stripHTML(htmlText)
	}
	text = collapseWhitespace(text)
	if text == "" {
		return ""
	}
	count := 0
	for idx := range text {
		if count == snippetRunes {
			return strings.TrimSpace(text[:idx])
		}
		count++
	}
	return text
}

// stripHTML removes comments, script/style blocks and tags, then unescapes the
// remaining HTML entities.
func stripHTML(raw string) string {
	if strings.TrimSpace(raw) == "" {
		return ""
	}
	out := htmlCommentRe.ReplaceAllString(raw, " ")
	out = htmlDropRe.ReplaceAllString(out, " ")
	out = htmlBreakRe.ReplaceAllString(out, "\n")
	out = htmlTagRe.ReplaceAllString(out, " ")
	return html.UnescapeString(out)
}

// collapseWhitespace folds every run of whitespace into one space and drops
// control characters, keeping the snippet a single readable line.
func collapseWhitespace(raw string) string {
	cleaned := strings.Map(func(r rune) rune {
		if r == utf8.RuneError || (unicode.IsControl(r) && r != '\n' && r != '\t') {
			return ' '
		}
		return r
	}, raw)
	return strings.TrimSpace(spaceRe.ReplaceAllString(cleaned, " "))
}

// ParseBodyStructure walks an IMAP BODYSTRUCTURE and returns the attachment
// metadata of every part that is not a message body: anything with a filename,
// a non-inline Content-Disposition, or a non-text media type. Text parts without
// a filename are the bodies and are reported by ParseBodyParts instead.
func ParseBodyStructure(bs imap.BodyStructure) []AttachmentMeta {
	if bs == nil {
		return nil
	}
	attachments := make([]AttachmentMeta, 0, 4)
	walkBodyStructure(bs, func(partID string, part *imap.BodyStructureSinglePart) {
		if meta, ok := attachmentMetaOf(partID, part); ok {
			attachments = append(attachments, meta)
		}
	})
	return attachments
}

// ParseBodyParts returns the text parts that carry the message body, so the
// caller can fetch BODY.PEEK[<PartID>] for the plain text and the HTML.
func ParseBodyParts(bs imap.BodyStructure) []BodyPart {
	if bs == nil {
		return nil
	}
	parts := make([]BodyPart, 0, 2)
	walkBodyStructure(bs, func(partID string, part *imap.BodyStructureSinglePart) {
		if _, isAttachment := attachmentMetaOf(partID, part); isAttachment {
			return
		}
		mediaType := part.MediaType()
		if mediaType != "text/plain" && mediaType != "text/html" {
			return
		}
		parts = append(parts, BodyPart{
			PartID:      partID,
			ContentType: mediaType,
			Charset:     CanonicalCharset(part.Params["charset"]),
			Encoding:    strings.ToLower(strings.TrimSpace(part.Encoding)),
			SizeBytes:   int64(part.Size),
		})
	})
	return parts
}

// attachmentMetaOf decides whether one part is an attachment and builds its
// metadata. A part is an attachment when it carries a filename, when its
// Content-Disposition is "attachment", or when it is neither text/plain nor
// text/html (images, PDFs, message/rfc822, ...). Inline images with a
// Content-ID stay attachments with IsInline set, so cid: references resolve.
func attachmentMetaOf(partID string, part *imap.BodyStructureSinglePart) (AttachmentMeta, bool) {
	mediaType := part.MediaType()
	filename := partFilename(part)
	disposition := ""
	if disp := part.Disposition(); disp != nil {
		disposition = strings.ToLower(strings.TrimSpace(disp.Value))
	}
	isBody := (mediaType == "text/plain" || mediaType == "text/html") && filename == ""
	if isBody && disposition != "attachment" {
		return AttachmentMeta{}, false
	}
	if filename == "" && disposition == "" && isBody {
		return AttachmentMeta{}, false
	}
	contentID := strings.Trim(strings.TrimSpace(part.ID), "<>")
	if filename == "" {
		filename = fallbackFilename(partID, mediaType)
	}
	return AttachmentMeta{
		PartID:      partID,
		Filename:    filename,
		ContentType: mediaType,
		Encoding:    strings.ToLower(strings.TrimSpace(part.Encoding)),
		SizeBytes:   int64(part.Size),
		ContentID:   contentID,
		IsInline:    disposition == "inline" || (contentID != "" && disposition != "attachment"),
	}, true
}

// fallbackFilename names an attachment that arrived without one, so the UI
// always has something to show.
func fallbackFilename(partID, mediaType string) string {
	ext := ""
	if slash := strings.IndexByte(mediaType, '/'); slash >= 0 {
		ext = strings.TrimSpace(mediaType[slash+1:])
	}
	if ext == "" || ext == "octet-stream" {
		return "attachment-" + partID + ".bin"
	}
	return "attachment-" + partID + "." + ext
}
