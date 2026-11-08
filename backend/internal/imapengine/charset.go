package imapengine

import (
	"bytes"
	"io"
	"mime"
	"strings"

	// Importing go-message/charset registers every charset it knows with
	// message.CharsetReader, which is what mime.WordDecoder and go-message use
	// to turn GBK / GB2312 / GB18030 / Big5 bytes into UTF-8. The package pulls
	// in golang.org/x/text/encoding/{simplifiedchinese,traditionalchinese,
	// japanese,korean,charmap}, all BSD-3-Clause (docs/BLUEPRINT.md §2.1).
	"github.com/emersion/go-message/charset"
	"golang.org/x/text/encoding"
	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/encoding/traditionalchinese"
)

// charsetAliases maps the charset labels found in real-world Chinese mail to a
// canonical name. Domestic legacy systems label GBK bytes as "gb2312", "cp936"
// or even "zh-cn", and some send Big5 as "big-5" or "cn-big5"; without this
// table those headers decode to mojibake.
var charsetAliases = map[string]string{
	"gb2312": "gbk", "gb_2312": "gbk", "gb_2312-80": "gbk", "gb2312-80": "gbk",
	"csgb2312": "gbk", "x-gbk": "gbk", "cp936": "gbk", "ms936": "gbk",
	"windows-936": "gbk", "zh-cn": "gbk", "zh_cn": "gbk", "zh": "gbk",
	"chinese": "gbk", "gb18030": "gb18030", "gb-18030": "gb18030",
	"big5": "big5", "big-5": "big5", "cn-big5": "big5", "csbig5": "big5",
	"x-x-big5": "big5", "cp950": "big5", "windows-950": "big5",
	"zh-tw": "big5", "zh_tw": "big5", "zh-hk": "big5",
	"utf8": "utf-8", "utf_8": "utf-8", "unicode-1-1-utf-8": "utf-8",
}

// charsetEncodings are the encodings registered under the canonical names
// above. go-message/charset resolves "gbk" and "big5" through ianaindex, but
// registering them explicitly keeps the mapping independent of that lookup.
var charsetEncodings = map[string]encoding.Encoding{
	"gbk":     simplifiedchinese.GBK,
	"gb18030": simplifiedchinese.GB18030,
	"big5":    traditionalchinese.Big5,
}

func init() {
	// Touching the package-level value forces the charset package's init to
	// run before any header is decoded, so mime.WordDecoder always has a
	// CharsetReader. The blank assignment documents that dependency.
	_ = charset.Reader
	for name, enc := range charsetEncodings {
		charset.RegisterEncoding(name, enc)
	}
}

// CanonicalCharset normalises a charset label from a Content-Type parameter or
// an RFC 2047 encoded-word into the name used by the registered decoders.
// Unknown labels are returned lower-cased and trimmed so the caller can still
// try them.
func CanonicalCharset(label string) string {
	name := strings.ToLower(strings.Trim(strings.TrimSpace(label), `"'`))
	if canonical, ok := charsetAliases[name]; ok {
		return canonical
	}
	return name
}

// wordDecoder is the RFC 2047 decoder shared by every header field. Its
// CharsetReader normalises the label through CanonicalCharset first, so the
// aliases domestic systems send ("zh-cn", "big-5", "gb-18030", "cp936") reach
// the registered decoders instead of failing with an unsupported-charset error.
var wordDecoder = &mime.WordDecoder{CharsetReader: charsetReader}

// charsetReader resolves a charset label to a UTF-8 reader, applying the alias
// table before falling back to the go-message/charset registry.
func charsetReader(label string, input io.Reader) (io.Reader, error) {
	name := CanonicalCharset(label)
	if enc, ok := charsetEncodings[name]; ok {
		return enc.NewDecoder().Reader(input), nil
	}
	return charset.Reader(name, input)
}

// decodeCharset converts raw bytes in the given charset to UTF-8. An unknown or
// empty label leaves the bytes untouched, and a decoding error falls back to
// the original bytes: a garbled body is better than a dropped message.
func decodeCharset(label string, raw []byte) []byte {
	if len(raw) == 0 {
		return raw
	}
	name := CanonicalCharset(label)
	if name == "" || name == "utf-8" || name == "us-ascii" || name == "ascii" {
		return raw
	}
	var decoded []byte
	var err error
	if enc, ok := charsetEncodings[name]; ok {
		decoded, err = enc.NewDecoder().Bytes(raw)
	} else {
		var reader io.Reader
		reader, err = charset.Reader(name, bytes.NewReader(raw))
		if err == nil {
			decoded, err = io.ReadAll(reader)
		}
	}
	if err != nil || len(decoded) == 0 {
		return raw
	}
	return decoded
}

// decodeCharsetString is decodeCharset for string payloads.
func decodeCharsetString(label, raw string) string {
	return string(decodeCharset(label, []byte(raw)))
}
