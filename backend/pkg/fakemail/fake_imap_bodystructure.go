package fakemail

import (
	"strconv"
	"strings"
)

// This file renders the BODYSTRUCTURE of a stored message. A message with
// Attachments reports a multipart/mixed tree whose parts answer BODY[<part>]
// with the bytes encoded exactly as the part claims, which is what the streaming
// download tests need to prove the decoder runs on the wire.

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
