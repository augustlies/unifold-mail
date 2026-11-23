package otpcode

import (
	"strings"
	"unicode"
)

// Kind 是规则兜底层对信件类型的通用判断结果。
//
// 验证码面板的判定分两层：
//  1. 先看分类模型给出的 messages.ai_category：otp 才取码，important/promo/billing 不取码；
//  2. 只有没有可用分类结果（空串或 other）时，才用 MailKind 判断信件类型，
//     KindCode/KindUnknown 再按收紧规则 Extract 取码，KindAlert/KindBulk 不出码。
//
// 这里只用通用说法，不针对任何发件人、网站或品牌。
type Kind int

const (
	// KindUnknown 无明显类型信号。
	KindUnknown Kind = iota
	// KindCode 强关键词后紧跟通过检查的码。
	KindCode
	// KindLink 登录/验证链接短语后紧跟 https 链接。
	KindLink
	// KindAlert 登录/安全提醒类，且没有强关键词紧跟码。
	KindAlert
	// KindBulk 群发/营销/社交通知类，且没有强关键词紧跟码。
	KindBulk
)

// strongCodeWindowRunes 是强关键词后找码的窗口长度（字符数）。
const strongCodeWindowRunes = 30

var alertPhrases = []string{
	"new login", "new sign-in", "sign-in alert", "signed in from", "security alert",
	"新登录", "登录提醒", "异地登录", "安全提醒",
}

var bulkPhrases = []string{
	"unsubscribe", "view in browser", "email preferences", "manage your notifications",
	"退订", "取消订阅", "不再接收",
}

// MailKind 按通用信号判断信件类型：强关键词紧跟码优先判 KindCode，
// 否则依次看登录/安全提醒（KindAlert）与群发/营销信号（KindBulk）。
func MailKind(subject, text string) Kind {
	combined := subject + "\n" + text
	if _, ok := strongKeywordCode(combined); ok {
		return KindCode
	}
	if len(findAllKeywords(combined, strongKeywords)) > 0 {
		if _, ok := findStandaloneDigitLine(text); ok {
			return KindCode
		}
	}
	lower := strings.ToLower(combined)
	if containsAny(lower, alertPhrases) {
		return KindAlert
	}
	if containsAny(lower, bulkPhrases) {
		return KindBulk
	}
	if _, ok := findMagicLink(combined); ok {
		return KindLink
	}
	return KindUnknown
}

// strongKeywordCode 在每处强关键词后 30 字（若紧跟指向词则 200 字）内找第一个通过检查的码。
func strongKeywordCode(s string) (string, bool) {
	for _, sp := range findAllKeywords(s, strongKeywords) {
		win := strongCodeWindowRunes
		if hasDirectionalAfter(s[sp.end:]) {
			win = 200
		}
		winEnd := advanceRunes(s, sp.end, win)
		if code, ok := findCandidateInRange(s, sp.end, winEnd, true); ok {
			return code, true
		}
	}
	return "", false
}

func containsAny(lower string, phrases []string) bool {
	for _, p := range phrases {
		if strings.Contains(lower, p) {
			return true
		}
	}
	return false
}

// Hit 表示一次验证码或登录链接的判定命中结果。
type Hit struct {
	Code   string
	Link   string
	Source string // "ai" 或 "rule"
}

const linkWindowRunes = 200

var linkPhrases = []string{
	"sign in",
	"log in",
	"sign-in link",
	"magic link",
	"verify your email",
	"confirm your email",
	"登录链接",
	"点击登录",
	"验证邮箱",
	"确认邮箱",
}

var linkSkipSubstrings = []string{
	"unsubscribe",
	"preferences",
	"privacy",
	"terms",
	"help",
	"support",
}

// JudgeByRule 只用通用规则判断是否为验证码信并取码/链接，不依赖 AI 分类结果。
// 登录/安全提醒与群发/营销信不出码；其余信件按收紧规则取码，取不到再找魔法登录链接。
func JudgeByRule(subject, text string) (Hit, bool) {
	switch MailKind(subject, text) {
	case KindAlert, KindBulk:
		return Hit{}, false
	}
	if code, ok := Extract(subject, text); ok {
		return Hit{Code: code, Source: "rule"}, true
	}
	if link, ok := findMagicLink(subject + "\n" + text); ok {
		return Hit{Link: link, Source: "rule"}, true
	}
	return Hit{}, false
}

// Judge 按两层判定提取验证码或魔法登录链接：
//  1. 先看分类模型结果 aiCategory：otp 才取（source="ai"）；
//  2. 空串或 other 时用 MailKind 兜底（source="rule"）；
//  3. 分类模型判为 important/promo/billing 时，规则仍可纠正明显的验证码信：
//     主题或正文有验证码关键词且紧邻 4–8 位码时以规则为准（D-23 规则为主）。
func Judge(aiCategory, subject, text string) (Hit, bool) {
	switch aiCategory {
	case "otp":
		if code, ok := ExtractWithHint(subject, text, true); ok {
			return Hit{Code: code, Source: "ai"}, true
		}
		if link, ok := findMagicLink(subject + "\n" + text); ok {
			return Hit{Link: link, Source: "ai"}, true
		}
		return Hit{}, false
	case "", "other":
		return JudgeByRule(subject, text)
	default:
		if hit, ok := JudgeByRule(subject, text); ok && hit.Code != "" {
			return hit, true
		}
		return Hit{}, false
	}
}

// findMagicLink 在登录/验证短语后 200 字内找第一个可用的 https:// 链接。
func findMagicLink(s string) (string, bool) {
	lower := strings.ToLower(s)
	for _, phrase := range linkPhrases {
		offset := 0
		for {
			idx := strings.Index(lower[offset:], phrase)
			if idx < 0 {
				break
			}
			phraseEnd := offset + idx + len(phrase)
			winEnd := advanceRunes(s, phraseEnd, linkWindowRunes)
			if link, ok := firstAllowedHTTPS(s[phraseEnd:winEnd]); ok {
				return link, true
			}
			offset = phraseEnd
		}
	}
	return "", false
}

func firstAllowedHTTPS(window string) (string, bool) {
	offset := 0
	for {
		idx := strings.Index(window[offset:], "https://")
		if idx < 0 {
			return "", false
		}
		start := offset + idx
		end := start + len("https://")
		for end < len(window) {
			r := rune(window[end])
			if unicode.IsSpace(r) || strings.ContainsRune("<>\"')]", r) {
				break
			}
			end++
		}
		candidate := strings.TrimRight(window[start:end], ".,;:")
		if len(candidate) > len("https://") && !shouldSkipLink(candidate) {
			return candidate, true
		}
		offset = end
	}
}

func shouldSkipLink(raw string) bool {
	lower := strings.ToLower(raw)
	for _, sub := range linkSkipSubstrings {
		if strings.Contains(lower, sub) {
			return true
		}
	}
	return false
}
