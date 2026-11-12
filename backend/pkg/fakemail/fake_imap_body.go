package fakemail

import (
	"encoding/base64"
	"mime/quotedprintable"
	"strconv"
	"strings"

	"golang.org/x/text/encoding/simplifiedchinese"
)

// This file renders the BODYSTRUCTURE and the BODY[...] sections of a stored
// message. A message with Attachments reports a multipart/mixed tree whose parts
// answer BODY[<part>] with the bytes encoded exactly as the part claims, which is
// what the streaming download tests need to prove the decoder runs on the wire.

// bodyStructureOf renders a BODYSTRUCTURE for the message. A message with
// Attachments is reported as a multipart/mixed with one text part and one part
// per attachment; a message whose raw bytes carry multipart/mixed but no
// attachments keeps the legacy GBK PDF part the sync tests rely on; anything
// else is a plain text message.
func bodyStructureOf(msg Message) string {
	if msg.BodyEncoding != "" && len(msg.Attachments) == 0 {
		return encodedTextStructure(msg)
	}
	if len(msg.Attachments) > 0 {
		return attachmentBodyStructure(msg)
	}
	if html, ok := htmlOnlyBody(msg); ok {
		return `("TEXT" "HTML" ("CHARSET" "UTF-8") NIL NIL "7BIT" ` +
			strconv.Itoa(len(html)) + ` 1 NIL NIL NIL NIL)`
	}
	raw := strings.ToLower(string(msg.Raw))
	if !strings.Contains(raw, "multipart/mixed") {
		return `("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" ` +
			strconv.Itoa(len(msg.Raw)) + ` 1 NIL NIL NIL NIL)`
	}
	return `(("TEXT" "PLAIN" ("CHARSET" "GBK") NIL NIL "BASE64" 4096 20 NIL NIL NIL NIL)` +
		`("APPLICATION" "PDF" ("NAME" "=?GBK?B?MjAyNMTqtsjAzc7xus/NrC5wZGY=?=") NIL NIL "BASE64" 51200 NIL ` +
		`("ATTACHMENT" ("FILENAME" "=?GBK?B?MjAyNMTqtsjAzc7xus/NrC5wZGY=?=")) NIL NIL) "MIXED")`
}

// attachmentBodyStructure renders the multipart tree of a message with explicit
// attachment parts. The text part is part 1 and the attachments follow, so the
// part ids match the AttachmentPart.PartID values the test seeds.
func attachmentBodyStructure(msg Message) string {
	charset := "UTF-8"
	if strings.Contains(strings.ToUpper(string(msg.Raw)), "GBK") {
		charset = "GBK"
	}
	var b strings.Builder
	if msg.BodyEncoding != "" {
		b.WriteString("(" + encodedTextStructure(msg))
	} else {
		b.WriteString(`(("TEXT" "PLAIN" ("CHARSET" "` + charset + `") NIL NIL "7BIT" `)
		b.WriteString(strconv.Itoa(len(msg.Raw)))
		b.WriteString(` 1 NIL NIL NIL NIL)`)
	}
	for _, part := range msg.Attachments {
		b.WriteString(`(` + mediaTypeOf(part.ContentType) + ` ("NAME" ` + quoteNString(part.Filename) +
			`) NIL ` + contentIDOf(part) + ` ` + encodingOf(part) + ` ` +
			strconv.Itoa(len(part.Data)) + ` NIL ` + dispositionOf(part) + ` NIL NIL)`)
	}
	b.WriteString(` "MIXED")`)
	return b.String()
}

// mediaTypeOf splits "application/pdf" into the BODYSTRUCTURE type pair.
func mediaTypeOf(contentType string) string {
	value := strings.TrimSpace(contentType)
	if value == "" {
		value = "application/octet-stream"
	}
	slash := strings.IndexByte(value, '/')
	if slash < 0 {
		return `"APPLICATION" "OCTET-STREAM"`
	}
	return quoteNString(strings.ToUpper(value[:slash])) + " " +
		quoteNString(strings.ToUpper(value[slash+1:]))
}

// encodingOf renders the transfer encoding of one part, defaulting to 7BIT.
func encodingOf(part AttachmentPart) string {
	value := strings.ToUpper(strings.TrimSpace(part.Encoding))
	if value == "" {
		value = "7BIT"
	}
	return quoteNString(value)
}

// contentIDOf renders the Content-ID of one part, or NIL when it has none.
func contentIDOf(part AttachmentPart) string {
	if strings.TrimSpace(part.ContentID) == "" {
		return "NIL"
	}
	return quoteNString("<" + strings.Trim(strings.TrimSpace(part.ContentID), "<>") + ">")
}

// dispositionOf renders the Content-Disposition of one part.
func dispositionOf(part AttachmentPart) string {
	kind := "ATTACHMENT"
	if part.Inline {
		kind = "INLINE"
	}
	return `("` + kind + `" ("FILENAME" ` + quoteNString(part.Filename) + `))`
}

// bodySection is one requested BODY[...] item: the response name and the bytes
// the fake server answers with.
type bodySection struct {
	name string
	body string
}

// bodySections renders the BODY[...] items of a FETCH, honouring the header
// field list and the part the engine asks for.
func bodySections(msg Message, items string) []bodySection {
	var out []bodySection
	for _, item := range splitItems(items) {
		if !strings.HasPrefix(item, "BODY") {
			continue
		}
		open := strings.IndexByte(item, '[')
		closeIdx := strings.LastIndexByte(item, ']')
		if open < 0 || closeIdx < open {
			continue
		}
		section := item[open+1 : closeIdx]
		name, body := "BODY["+section+"]", sectionBody(msg, section)
		if text, ok := encodedTextSection(msg, section); ok {
			name, body = cutPartial(name, text, item[closeIdx+1:])
		}
		out = append(out, bodySection{name: name, body: body})
	}
	return out
}

// splitItems splits a FETCH item list on spaces that are outside brackets and parentheses.
func splitItems(items string) []string {
	var out []string
	depth, start := 0, 0
	for i := 0; i < len(items); i++ {
		switch items[i] {
		case '[', '(':
			depth++
		case ']', ')':
			depth--
		case ' ':
			if depth == 0 {
				out = append(out, items[start:i])
				start = i + 1
			}
		}
	}
	if start < len(items) {
		out = append(out, items[start:])
	}
	return out
}

// sectionBody returns the bytes of one BODY[...] section: a header block, an
// attachment part encoded as it claims, or the stored preview text as GBK.
func sectionBody(msg Message, section string) string {
	upper := strings.ToUpper(section)
	switch {
	case strings.HasPrefix(upper, "HEADER.FIELDS"):
		return headerFieldsSection(msg, section)
	case strings.HasPrefix(upper, "HEADER"):
		return "Subject: preview\r\n\r\n"
	}
	if body, ok := attachmentSection(msg, section); ok {
		return body
	}
	if html, ok := htmlOnlyBody(msg); ok && strings.TrimSpace(section) == "1" {
		return html
	}
	return gbkText("增值税电子普通发票通知 价税合计 人民币壹佰元整")
}

// htmlOnlyBody returns the HTML body of a message whose Content-Type is
// text/html and which carries no attachments: the bytes after the blank line of
// Raw. Such a message has no text/plain part at all, which is what the
// HTML-only body tests need.
func htmlOnlyBody(msg Message) (string, bool) {
	if len(msg.Attachments) > 0 || msg.BodyEncoding != "" {
		return "", false
	}
	if !strings.Contains(strings.ToLower(rawHeader(msg, "Content-Type")), "text/html") {
		return "", false
	}
	raw := string(msg.Raw)
	if idx := strings.Index(raw, "\r\n\r\n"); idx >= 0 {
		return raw[idx+4:], true
	}
	if idx := strings.Index(raw, "\n\n"); idx >= 0 {
		return raw[idx+2:], true
	}
	return "", false
}

// headerFieldsSection answers BODY[HEADER.FIELDS (...)] with exactly the
// requested fields: Message-ID always resolves, In-Reply-To/References come
// from the raw headers, and X-GM-MSGID/X-GM-THRID come from the message fields
// or the raw headers, so a non-Gmail server simply omits them.
func headerFieldsSection(msg Message, section string) string {
	open := strings.IndexByte(section, '(')
	closeIdx := strings.LastIndexByte(section, ')')
	if open < 0 || closeIdx < open {
		return "\r\n"
	}
	var b strings.Builder
	for _, rawName := range strings.Fields(section[open+1 : closeIdx]) {
		name := strings.Trim(strings.TrimSpace(rawName), `"`)
		var value string
		switch strings.ToUpper(name) {
		case "MESSAGE-ID":
			value = messageIDOf(msg)
		case "IN-REPLY-TO":
			value = defaultString(rawHeader(msg, "In-Reply-To"), inReplyToFallback(msg))
		case "REFERENCES":
			value = defaultString(rawHeader(msg, "References"), inReplyToFallback(msg))
		case "X-GM-MSGID":
			value = defaultString(msg.XGMMsgID, rawHeader(msg, "X-GM-MSGID"))
		case "X-GM-THRID":
			value = defaultString(msg.XGMThrid, rawHeader(msg, "X-GM-THRID"))
		}
		if value != "" {
			b.WriteString(strings.ToUpper(name) + ": " + value + "\r\n")
		}
	}
	b.WriteString("\r\n")
	return b.String()
}

func inReplyToFallback(msg Message) string {
	if strings.Contains(strings.ToLower(string(msg.Raw)), "in-reply-to:") {
		return "<parent@example.com>"
	}
	return ""
}

// rawHeader extracts one header line of the raw message, or "" when absent.
func rawHeader(msg Message, name string) string {
	for _, line := range strings.Split(string(msg.Raw), "\n") {
		line = strings.TrimRight(line, "\r")
		if len(line) > len(name) && strings.EqualFold(line[:len(name)], name) && line[len(name)] == ':' {
			return strings.TrimSpace(line[len(name)+1:])
		}
	}
	return ""
}

// defaultString returns value when it is not empty, otherwise fallback.
func defaultString(value, fallback string) string {
	if strings.TrimSpace(value) != "" {
		return value
	}
	return fallback
}

// attachmentSection returns the encoded bytes of one attachment part. The part
// path is compared without the "BODY.PEEK" prefix and without a partial range.
func attachmentSection(msg Message, section string) (string, bool) {
	partID := strings.TrimSpace(section)
	if open := strings.IndexByte(partID, '<'); open >= 0 {
		partID = strings.TrimSpace(partID[:open])
	}
	for _, part := range msg.Attachments {
		if strings.TrimSpace(part.PartID) != partID {
			continue
		}
		return encodePart(part), true
	}
	return "", false
}

// encodePart applies the transfer encoding the part claims, so the client has to
// decode it to recover Data.
func encodePart(part AttachmentPart) string {
	switch strings.ToLower(strings.TrimSpace(part.Encoding)) {
	case "base64":
		return base64.StdEncoding.EncodeToString(part.Data)
	case "quoted-printable":
		var b strings.Builder
		writer := quotedprintable.NewWriter(&b)
		_, _ = writer.Write(part.Data)
		// Close flushes the final line; the writer normalises line endings to
		// CRLF, which is what a real quoted-printable part carries.
		_ = writer.Close()
		return b.String()
	default:
		return string(part.Data)
	}
}

// gbkText encodes text as GBK, falling back to the UTF-8 bytes when the
// encoding fails so a test never sees an empty body.
func gbkText(text string) string {
	encoded, err := simplifiedchinese.GBK.NewEncoder().String(text)
	if err != nil {
		return text
	}
	return encoded
}

// base64LineLen is the line length of an encoded text body. 72 is a multiple
// of 4 below the RFC 2045 limit of 76, and with the CRLF it makes common fetch
// limits (4096, 2MB) land in the middle of a base64 quantum.
const base64LineLen = 72

// encodedTextStructure renders the text part of a message with BodyEncoding.
func encodedTextStructure(msg Message) string {
	subtype := "PLAIN"
	if strings.Contains(strings.ToLower(rawHeader(msg, "Content-Type")), "text/html") {
		subtype = "HTML"
	}
	body := encodedText(msg)
	return `("TEXT" ` + quoteNString(subtype) + ` ("CHARSET" ` +
		quoteNString(strings.ToUpper(defaultString(msg.BodyCharset, "UTF-8"))) + `) NIL NIL ` +
		quoteNString(strings.ToUpper(msg.BodyEncoding)) + " " + strconv.Itoa(len(body)) + " " +
		strconv.Itoa(strings.Count(body, "\n")+1) + ` NIL NIL NIL NIL)`
}

// encodedTextSection answers BODY[1] of a message with BodyEncoding.
func encodedTextSection(msg Message, section string) (string, bool) {
	if msg.BodyEncoding == "" || strings.TrimSpace(section) != "1" {
		return "", false
	}
	return encodedText(msg), true
}

// encodedText encodes the body of Raw (after the header block) with
// BodyEncoding; base64 is wrapped in CRLF lines like a real mail part.
func encodedText(msg Message) string {
	raw := string(msg.Raw)
	body := raw
	if idx := strings.Index(raw, "\r\n\r\n"); idx >= 0 {
		body = raw[idx+4:]
	} else if idx := strings.Index(raw, "\n\n"); idx >= 0 {
		body = raw[idx+2:]
	}
	if !strings.EqualFold(strings.TrimSpace(msg.BodyEncoding), "base64") {
		return encodePart(AttachmentPart{Encoding: msg.BodyEncoding, Data: []byte(body)})
	}
	flat := base64.StdEncoding.EncodeToString([]byte(body))
	var b strings.Builder
	for len(flat) > base64LineLen {
		b.WriteString(flat[:base64LineLen] + "\r\n")
		flat = flat[base64LineLen:]
	}
	b.WriteString(flat)
	return b.String()
}

// cutPartial applies a "<offset.size>" partial range to the encoded bytes and
// names the response "BODY[...]<offset>" as RFC 3501 requires.
func cutPartial(name, body, rest string) (string, string) {
	rest = strings.TrimSpace(rest)
	if !strings.HasPrefix(rest, "<") || !strings.HasSuffix(rest, ">") {
		return name, body
	}
	offText, sizeText, _ := strings.Cut(rest[1:len(rest)-1], ".")
	offset, errOff := strconv.Atoi(offText)
	size, errSize := strconv.Atoi(sizeText)
	if errOff != nil || errSize != nil || offset < 0 || size < 0 {
		return name, body
	}
	offset = min(offset, len(body))
	return name + "<" + strconv.Itoa(offset) + ">", body[offset:min(len(body), offset+size)]
}
