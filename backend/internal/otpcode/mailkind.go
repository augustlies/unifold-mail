package otpcode

import "strings"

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

// strongKeywordCode 在每处强关键词后 30 字内找第一个通过检查的码。
func strongKeywordCode(s string) (string, bool) {
	for _, sp := range findAllKeywords(s, strongKeywords) {
		winEnd := advanceRunes(s, sp.end, strongCodeWindowRunes)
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
