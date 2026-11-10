package imapengine

import (
	"mime"
	"net/url"
	"strings"

	"github.com/emersion/go-imap/v2"
)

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
