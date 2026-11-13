package otpcode

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

var keywords = []string{
	"验证码", "校验码", "动态码", "确认码", "安全码", "登录码", "动态密码",
	"verification code", "security code", "one-time", "otp",
	"passcode", "login code", "confirmation code", "your code",
	"2fa", "two-factor",
}

// 匹配候选：G-123456、分组数字(123 456 / 123-456)、4-8位纯数字、6-8位字母数字混合
var candidateRe = regexp.MustCompile(`(?:[Gg]-(\d{4,8}))|(\d{2,4}[ -]\d{2,4})|([A-Za-z0-9]{4,8})`)

// Extract 从邮件主题与正文中按规则提取验证码。
func Extract(subject, text string) (string, bool) {
	return ExtractWithHint(subject, text, false)
}

// ExtractWithHint 提取验证码；aiOTP 为 true 时不要求出现关键词。
func ExtractWithHint(subject, text string, aiOTP bool) (string, bool) {
	combined := subject + "\n" + text
	kwIdx, kwEnd := findKeyword(combined)
	if kwIdx < 0 && !aiOTP {
		return "", false
	}

	if kwIdx >= 0 {
		window := sliceRunesAfter(combined, kwEnd, 60)
		if code, ok := findFirstCandidate(window, true); ok {
			return code, true
		}
	}
	return findFirstCandidate(combined, false)
}

func findKeyword(s string) (start, end int) {
	lower := strings.ToLower(s)
	bestStart := -1
	bestEnd := -1
	for _, kw := range keywords {
		if idx := strings.Index(lower, kw); idx >= 0 {
			if bestStart < 0 || idx < bestStart {
				bestStart = idx
				bestEnd = idx + len(kw)
			}
		}
	}
	return bestStart, bestEnd
}

func sliceRunesAfter(s string, byteOffset, maxRunes int) string {
	if byteOffset >= len(s) {
		return ""
	}
	rest := s[byteOffset:]
	count := 0
	for i := range rest {
		if count == maxRunes {
			return rest[:i]
		}
		count++
	}
	return rest
}

func findFirstCandidate(s string, nearKeyword bool) (string, bool) {
	matches := candidateRe.FindAllStringSubmatchIndex(s, -1)
	for _, m := range matches {
		fullStart, fullEnd := m[0], m[1]
		// 检查边界：前后不能紧邻字母或数字（避免截断长数字/订单号/长单词）
		if hasAlnumBefore(s, fullStart) || hasAlnumAfter(s, fullEnd) {
			continue
		}

		// Google 式 G-123456
		if m[2] >= 0 {
			code := s[m[2]:m[3]]
			if !isExcluded(s, fullStart, fullEnd, code, nearKeyword) {
				return code, true
			}
			continue
		}

		// 分组数字 123 456 / 123-456
		if m[4] >= 0 {
			raw := s[m[4]:m[5]]
			code := strings.NewReplacer(" ", "", "-", "").Replace(raw)
			if len(code) >= 4 && len(code) <= 8 && !isExcluded(s, fullStart, fullEnd, code, nearKeyword) {
				return code, true
			}
			continue
		}

		// 4-8 位纯数字 或 6-8 位字母数字混合
		raw := s[fullStart:fullEnd]
		if isDigits(raw) {
			if !isExcluded(s, fullStart, fullEnd, raw, nearKeyword) {
				return raw, true
			}
			continue
		}
		if len(raw) >= 6 && len(raw) <= 8 && hasLetterAndDigit(raw) {
			if strings.HasSuffix(strings.ToLower(raw), "px") && isDigits(raw[:len(raw)-2]) {
				continue
			}
			if !isExcluded(s, fullStart, fullEnd, raw, nearKeyword) {
				return raw, true
			}
		}
	}
	return "", false
}

func isExcluded(s string, start, end int, code string, nearKeyword bool) bool {
	// 紧跟 年/元/%/px
	after := strings.ToLower(s[end:])
	if strings.HasPrefix(after, "年") || strings.HasPrefix(after, "元") ||
		strings.HasPrefix(after, "%") || strings.HasPrefix(after, "px") {
		return true
	}

	// 日期时间或小数/金额：前后有 :, ., /, -, ¥, $
	if start > 0 {
		prev, _ := utf8.DecodeLastRuneInString(s[:start])
		if prev == ':' || prev == '.' || prev == '-' || prev == '/' || prev == '¥' || prev == '$' {
			return true
		}
	}
	if end < len(s) {
		next, w := utf8.DecodeRuneInString(s[end:])
		if next == ':' || next == '-' || next == '/' {
			return true
		}
		if next == '.' && end+w < len(s) && s[end+w] >= '0' && s[end+w] <= '9' {
			return true
		}
	}

	// 19xx / 20xx 四位年份（除非紧挨关键词）
	if len(code) == 4 && (strings.HasPrefix(code, "19") || strings.HasPrefix(code, "20")) {
		if !nearKeyword || !isAdjacentToKeyword(s[:start]) {
			return true
		}
	}
	return false
}

func isAdjacentToKeyword(prefix string) bool {
	trimmed := strings.TrimRight(prefix, " \t\r\n:：-")
	if trimmed == "" {
		return true
	}
	lower := strings.ToLower(trimmed)
	for _, kw := range keywords {
		if strings.HasSuffix(lower, kw) {
			return true
		}
	}
	return false
}

func hasAlnumBefore(s string, idx int) bool {
	if idx <= 0 {
		return false
	}
	r, _ := utf8.DecodeLastRuneInString(s[:idx])
	return unicode.IsLetter(r) || unicode.IsDigit(r)
}

func hasAlnumAfter(s string, idx int) bool {
	if idx >= len(s) {
		return false
	}
	r, _ := utf8.DecodeRuneInString(s[idx:])
	return unicode.IsLetter(r) || unicode.IsDigit(r)
}

func isDigits(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return len(s) > 0
}

func hasLetterAndDigit(s string) bool {
	var hasL, hasD bool
	for i := 0; i < len(s); i++ {
		c := s[i]
		if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') {
			hasL = true
		} else if c >= '0' && c <= '9' {
			hasD = true
		}
	}
	return hasL && hasD
}
