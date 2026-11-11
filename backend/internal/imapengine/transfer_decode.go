package imapengine

import (
	"bytes"
	"encoding/base64"
	"io"
	"mime/quotedprintable"
	"strings"
)

// Transfer decoding (RFC 2045 §6) runs before charset decoding: the wire bytes
// of a part are first turned back into the bytes the sender wrote, and only then
// transcoded to UTF-8. Bodies, list snippets and streamed attachments all use the
// encodings handled here, so a base64 or quoted-printable part decodes the same
// way on every path.

// transferDecodeReader wraps src with the decoder of one transfer encoding.
// 7bit, 8bit, binary and unknown encodings pass the bytes through unchanged.
func transferDecodeReader(src io.Reader, encoding string) io.Reader {
	switch normalizeTransferEncoding(encoding) {
	case "base64":
		return base64.NewDecoder(base64.StdEncoding, src)
	case "quoted-printable":
		return quotedprintable.NewReader(src)
	}
	return src
}

// DecodeTransferEncoding decodes one body part fetched into memory. truncated
// reports that raw is a prefix cut by a partial fetch, so the incomplete tail
// (a partial base64 quantum, a cut "=XX" escape) is dropped before decoding.
// Decoding never fails the caller: on a decode error the bytes decoded so far
// are kept, and when nothing could be decoded the raw bytes are returned as is,
// so a malformed part degrades to its wire form instead of losing the message.
func DecodeTransferEncoding(encoding string, raw []byte, truncated bool) []byte {
	if len(raw) == 0 {
		return raw
	}
	switch normalizeTransferEncoding(encoding) {
	case "base64":
		return decodeBase64Body(raw, truncated)
	case "quoted-printable":
		return decodeQuotedPrintableBody(raw, truncated)
	}
	return raw
}

// decodeBodySection turns one fetched text section into UTF-8: transfer decoding
// first, then the part's charset. limit is the partial-fetch size the section
// was requested with; a section that filled it is treated as truncated.
func decodeBodySection(part BodyPart, raw []byte, limit int64) []byte {
	truncated := limit > 0 && int64(len(raw)) >= limit
	return decodeCharset(part.Charset, DecodeTransferEncoding(part.Encoding, raw, truncated))
}

// normalizeTransferEncoding lower-cases an encoding name and drops spaces.
func normalizeTransferEncoding(encoding string) string {
	return strings.ToLower(strings.TrimSpace(encoding))
}

// decodeBase64Body strips the line breaks and other whitespace a base64 part is
// wrapped with, aligns a truncated prefix to whole 4-character quanta and
// decodes it.
func decodeBase64Body(raw []byte, truncated bool) []byte {
	compact := make([]byte, 0, len(raw))
	for _, b := range raw {
		switch b {
		case ' ', '\t', '\r', '\n', '\v', '\f':
			continue
		}
		compact = append(compact, b)
	}
	if truncated {
		compact = compact[:len(compact)-len(compact)%4]
	}
	out := make([]byte, base64.StdEncoding.DecodedLen(len(compact)))
	n, err := base64.StdEncoding.Decode(out, compact)
	if err != nil && n == 0 {
		return raw
	}
	return out[:n]
}

// decodeQuotedPrintableBody drops a cut "=" or "=X" escape at the end of a
// truncated prefix and decodes the rest.
func decodeQuotedPrintableBody(raw []byte, truncated bool) []byte {
	src := raw
	if truncated {
		switch n := len(src); {
		case n >= 1 && src[n-1] == '=':
			src = src[:n-1]
		case n >= 2 && src[n-2] == '=':
			src = src[:n-2]
		}
	}
	out, err := io.ReadAll(quotedprintable.NewReader(bytes.NewReader(src)))
	if err != nil && len(out) == 0 {
		return raw
	}
	return out
}
