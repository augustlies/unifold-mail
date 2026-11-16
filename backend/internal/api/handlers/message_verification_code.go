package handlers

import (
	"strings"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
	"github.com/unifold-project/unifold/backend/internal/imapengine"
	"github.com/unifold-project/unifold/backend/internal/otpcode"
	"github.com/unifold-project/unifold/backend/internal/sanitizer"
)

// verificationCodeTextRunes 限制取码时扫描的正文长度，避免长邮件拖慢阅读接口。
const verificationCodeTextRunes = 2000

// verificationCodeFor 用通用规则（otpcode.JudgeByRule）从主题与正文里取验证码，
// 取不到或只命中登录链接时返回空串。纯 HTML 正文先转可见文字再取码。
func verificationCodeFor(header repository.MessageHeader, plain, html string) string {
	text := strings.TrimSpace(plain)
	if text == "" {
		visible, _ := sanitizer.SanitizeHTMLToText(html)
		text = strings.TrimSpace(visible)
	}
	if text == "" {
		return ""
	}
	hit, ok := otpcode.JudgeByRule(header.Subject, truncateRunes(text, verificationCodeTextRunes))
	if !ok {
		return ""
	}
	return hit.Code
}

// fillThreadVerificationCodes 给对话串里每封邮件补上识别出的验证码。
func fillThreadVerificationCodes(msgs []imapengine.ThreadMessageDetail) []imapengine.ThreadMessageDetail {
	for i := range msgs {
		msgs[i].VerificationCode = verificationCodeFor(msgs[i].Message, msgs[i].BodyPlain, msgs[i].BodyHTML)
	}
	return msgs
}
