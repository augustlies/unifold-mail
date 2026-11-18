package otpcode

import (
	"regexp"
	"strings"
)

// standaloneDigitLineRe 匹配整行只有 4-8 位数字（或逐位空格/连字符分隔）的行，
// 用于验证码类邮件关键词窗口没取到码时的兜底。
var standaloneDigitLineRe = regexp.MustCompile(`^(?:\d{4,8}|\d(?:[ -]\d){3,7})$`)

func hasDirectionalAfter(rest string) bool {
	trimmed := strings.TrimLeft(rest, " \t\r\n:：,，")
	lower := strings.ToLower(trimmed)
	for _, w := range []string{"below", "下方", "以下", "如下"} {
		if strings.HasPrefix(lower, w) {
			if w[0] < 128 && len(lower) > len(w) && isASCIIAlnum(lower[len(w)]) {
				continue
			}
			return true
		}
	}
	return false
}

func findStandaloneDigitLine(text string) (string, bool) {
	off := 0
	for off <= len(text) {
		nl := strings.IndexByte(text[off:], '\n')
		var lineEnd int
		if nl < 0 {
			lineEnd = len(text)
		} else {
			lineEnd = off + nl
		}
		line := text[off:lineEnd]
		trimmed := strings.TrimSpace(line)
		if standaloneDigitLineRe.MatchString(trimmed) {
			lead := strings.Index(line, trimmed)
			start := off + lead
			end := start + len(trimmed)
			code := strings.NewReplacer(" ", "", "-", "").Replace(trimmed)
			if len(code) >= 4 && len(code) <= 8 && !isExcluded(text, start, end, code, false) {
				return code, true
			}
		}
		if nl < 0 {
			break
		}
		off = lineEnd + 1
	}
	return "", false
}
