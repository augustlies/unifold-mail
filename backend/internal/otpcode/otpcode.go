package otpcode

import (
	"regexp"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"
)

var strongKeywords = []string{
	"verification code", "security code", "one-time", "passcode", "login code",
	"验证码", "校验码", "otp",
}

var keywords = []string{
	"verification code", "confirmation code", "security code", "access code",
	"sign-in code", "login code", "your code", "two-factor", "one-time",
	"verification", "passcode", "code is", "code:", "otp", "2fa",
	"验证码", "校验码", "动态码", "确认码", "安全码", "登录码", "动态密码", "认证码", "一次性",
}

var loginAlertTriggers = []string{
	"new login", "new sign-in", "sign-in alert", "signed in from",
	"新登录", "登录提醒", "异地登录",
}

// 匹配候选：G-123456、分组数字(123 456 / 123-456)、4-8位纯数字、6-8位字母数字混合
var candidateRe = regexp.MustCompile(`(?:[Gg]-(\d{4,8}))|(\d{2,4}[ -]\d{2,4})|([A-Za-z0-9]{4,8})`)

type kwSpan struct{ start, end int }

// Extract 从邮件主题与正文中按规则提取验证码。
func Extract(subject, text string) (string, bool) {
	return ExtractWithHint(subject, text, false)
}

// ExtractWithHint 提取验证码；aiOTP 为 true 时额外允许主题中的 4-8 位纯数字。
func ExtractWithHint(subject, text string, aiOTP bool) (string, bool) {
	combined := subject + "\n" + text
	loginAlert := isLoginAlert(combined)
	kws := strongKeywords
	beforeRunes, afterRunes := 0, 30
	if !loginAlert {
		kws = keywords
		beforeRunes, afterRunes = 20, 60
	}

	for _, sp := range findAllKeywords(combined, kws) {
		winEnd := advanceRunes(combined, sp.end, afterRunes)
		if code, ok := findCandidateInRange(combined, sp.end, winEnd, true); ok {
			return code, true
		}
		if beforeRunes > 0 {
			winStart := rewindRunes(combined, sp.start, beforeRunes)
			if code, ok := findCandidateInRange(combined, winStart, sp.start, true); ok {
				return code, true
			}
		}
	}

	if aiOTP && !loginAlert {
		return findSubjectDigits(subject)
	}
	return "", false
}

func isLoginAlert(s string) bool {
	lower := strings.ToLower(s)
	for _, trig := range loginAlertTriggers {
		if strings.Contains(lower, trig) {
			return true
		}
	}
	return false
}

func findAllKeywords(s string, kws []string) []kwSpan {
	lower := strings.ToLower(s)
	var spans []kwSpan
	for _, kw := range kws {
		isASCIIStart := kw[0] < 128 && isASCIIAlnum(kw[0])
		isASCIIEnd := kw[len(kw)-1] < 128 && isASCIIAlnum(kw[len(kw)-1])
		off := 0
		for off < len(lower) {
			idx := strings.Index(lower[off:], kw)
			if idx < 0 {
				break
			}
			absStart := off + idx
			absEnd := absStart + len(kw)
			off = absEnd
			if isASCIIStart && absStart > 0 && isASCIIAlnum(lower[absStart-1]) {
				continue
			}
			if isASCIIEnd && absEnd < len(lower) && isASCIIAlnum(lower[absEnd]) {
				continue
			}
			if (kw == "two-factor" || kw == "2fa") && followedByAuthWord(lower[absEnd:]) {
				continue
			}
			spans = append(spans, kwSpan{absStart, absEnd})
		}
	}
	sort.Slice(spans, func(i, j int) bool {
		if spans[i].start != spans[j].start {
			return spans[i].start < spans[j].start
		}
		return spans[i].end > spans[j].end
	})
	return spans
}

func followedByAuthWord(rest string) bool {
	trimmed := strings.TrimLeft(rest, " \t\r\n")
	if len(trimmed) == len(rest) {
		return false
	}
	for _, w := range []string{"authentication", "auth"} {
		if strings.HasPrefix(trimmed, w) {
			end := len(w)
			if end == len(trimmed) || !isASCIIAlnum(trimmed[end]) {
				return true
			}
		}
	}
	return false
}

func rewindRunes(s string, byteOffset, maxRunes int) int {
	for i := 0; i < maxRunes && byteOffset > 0; i++ {
		_, w := utf8.DecodeLastRuneInString(s[:byteOffset])
		byteOffset -= w
	}
	return byteOffset
}

func advanceRunes(s string, byteOffset, maxRunes int) int {
	for i := 0; i < maxRunes && byteOffset < len(s); i++ {
		_, w := utf8.DecodeRuneInString(s[byteOffset:])
		byteOffset += w
	}
	return byteOffset
}

func findSubjectDigits(subject string) (string, bool) {
	matches := candidateRe.FindAllStringSubmatchIndex(subject, -1)
	for _, m := range matches {
		fullStart, fullEnd := m[0], m[1]
		if hasAlnumBefore(subject, fullStart) || hasAlnumAfter(subject, fullEnd) {
			continue
		}
		raw := subject[fullStart:fullEnd]
		if isDigits(raw) && !isExcluded(subject, fullStart, fullEnd, raw, false) {
			return raw, true
		}
	}
	return "", false
}

func findCandidateInRange(s string, winStart, winEnd int, nearKeyword bool) (string, bool) {
	matches := candidateRe.FindAllStringSubmatchIndex(s[winStart:winEnd], -1)
	for _, m := range matches {
		fullStart, fullEnd := winStart+m[0], winStart+m[1]
		if hasAlnumBefore(s, fullStart) || hasAlnumAfter(s, fullEnd) {
			continue
		}
		if m[2] >= 0 {
			code := s[winStart+m[2] : winStart+m[3]]
			if !isExcluded(s, fullStart, fullEnd, code, nearKeyword) {
				return code, true
			}
			continue
		}
		if m[4] >= 0 {
			raw := s[winStart+m[4] : winStart+m[5]]
			code := strings.NewReplacer(" ", "", "-", "").Replace(raw)
			if len(code) >= 4 && len(code) <= 8 && !isExcluded(s, fullStart, fullEnd, code, nearKeyword) {
				return code, true
			}
			continue
		}
		raw := s[fullStart:fullEnd]
		if isDigits(raw) {
			if !isExcluded(s, fullStart, fullEnd, raw, nearKeyword) {
				return raw, true
			}
			continue
		}
		if len(raw) >= 6 && len(raw) <= 8 && hasLetterAndDigit(raw) && validAlnumMix(raw) {
			if !isExcluded(s, fullStart, fullEnd, raw, nearKeyword) {
				return raw, true
			}
		}
	}
	return "", false
}

func isExcluded(s string, start, end int, code string, nearKeyword bool) bool {
	if allSameChar(code) {
		return true
	}
	after := strings.ToLower(s[end:])
	if strings.HasPrefix(after, "年") || strings.HasPrefix(after, "元") ||
		strings.HasPrefix(after, "%") || strings.HasPrefix(after, "px") {
		return true
	}
	if start > 0 {
		prev, _ := utf8.DecodeLastRuneInString(s[:start])
		if strings.ContainsRune(":.-/¥$%=&?#_@+", prev) {
			return true
		}
	}
	if end < len(s) {
		next, w := utf8.DecodeRuneInString(s[end:])
		if strings.ContainsRune(":-/% = &?#_@+$", next) && next != ' ' {
			return true
		}
		if next == '.' && end+w < len(s) && s[end+w] >= '0' && s[end+w] <= '9' {
			return true
		}
	}
	if inURLOrEmail(s, start, end) || isUSStateZip(s, start, code) {
		return true
	}
	if len(code) == 4 && (strings.HasPrefix(code, "19") || strings.HasPrefix(code, "20")) {
		if !nearKeyword || !isAdjacentToKeyword(s[:start]) {
			return true
		}
	}
	return false
}

func allSameChar(s string) bool {
	if len(s) == 0 {
		return false
	}
	for i := 1; i < len(s); i++ {
		if s[i] != s[0] {
			return false
		}
	}
	return true
}

func inURLOrEmail(s string, start, end int) bool {
	wsStart := start
	for wsStart > 0 && !unicode.IsSpace(rune(s[wsStart-1])) {
		wsStart--
	}
	wsEnd := end
	for wsEnd < len(s) && !unicode.IsSpace(rune(s[wsEnd])) {
		wsEnd++
	}
	token := strings.ToLower(s[wsStart:wsEnd])
	if strings.Contains(token, "@") {
		return true
	}
	return strings.HasPrefix(token, "http://") || strings.HasPrefix(token, "https://") || strings.HasPrefix(token, "www.")
}

func isUSStateZip(s string, start int, code string) bool {
	if len(code) != 5 || !isDigits(code) || start < 3 {
		return false
	}
	return s[start-1] == ' ' && s[start-2] >= 'A' && s[start-2] <= 'Z' && s[start-3] >= 'A' && s[start-3] <= 'Z'
}

func validAlnumMix(s string) bool {
	if strings.HasSuffix(strings.ToLower(s), "px") && isDigits(s[:len(s)-2]) {
		return false
	}
	lowerRun := 0
	for i := 0; i < len(s); i++ {
		if s[i] >= 'a' && s[i] <= 'z' {
			lowerRun++
			if lowerRun >= 3 {
				return false
			}
		} else {
			lowerRun = 0
		}
	}
	return true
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

func isASCIIAlnum(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9')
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
