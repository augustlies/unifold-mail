package otpcode

import (
	"strings"
	"unicode"
)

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

// Judge 按两层判定提取验证码或魔法登录链接：
//  1. 先看分类模型结果 aiCategory：otp 才取（source="ai"），important/promo/billing 不取；
//  2. 空串或 other 时用 MailKind 兜底：KindAlert/KindBulk 不出，其余按收紧规则 Extract 或找登录链接（source="rule"）。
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
	default:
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
