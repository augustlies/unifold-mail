package imapengine

import (
	"strings"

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
