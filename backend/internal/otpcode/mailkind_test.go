package otpcode

import "testing"

const loginAlertBody = "We noticed a new login to your Example AI account.\n" +
	"Time: Sat, 14 Nov 2026 04:40:47 +0000\nIP address: 192.0.2.10\n" +
	"If this wasn't you, please change your password (https://accounts.example.com/change-password) " +
	"and enable two-factor authentication.\n© 2026 Example LLC"

func TestMailKind(t *testing.T) {
	cases := []struct {
		name    string
		subject string
		text    string
		want    Kind
	}{
		// 真验证码
		{"zh_6_digits", "账号验证", "您的验证码：482913，5分钟内有效", KindCode},
		{"zh_4_dynamic", "登录通知", "您的动态码是 4829，用于本次登录。", KindCode},
		{"en_6_digits", "Example sign in", "Your verification code is 482913", KindCode},
		{"en_8_digits", "Example", "Your one-time passcode is 73920184", KindCode},
		{"alnum", "Example", "Your security code is A7K9Q2.", KindCode},
		{"g_prefix", "Example", "Your verification code: G-123456", KindCode},
		{
			"code_with_unsubscribe_footer", "Example Shop",
			"Your verification code is 482913.\nTo stop these emails, unsubscribe here: https://example.com/u",
			KindCode,
		},
		{"login_alert_with_code", "New sign-in", "Your verification code is 482913.", KindCode},
		// 登录 / 安全提醒
		{"en_new_login", "New login to your Example AI Account", loginAlertBody, KindAlert},
		{
			"en_new_login_forwarded", "Fwd: New login to your Example AI Account",
			"测试转发，请忽略\n---------- 转发的邮件 ----------\n发件人：Example <noreply@example.com>\n" +
				"主题：New login to your Example AI Account\n" + loginAlertBody,
			KindAlert,
		},
		{"zh_remote_login", "异地登录提醒", "您的账号于 2026-11-14 12:40 在 192.0.2.10 登录，如非本人操作请修改密码。", KindAlert},
		// 群发 / 营销 / 社交
		{"promo_discount", "Weekend sale", "Save 20% on everything this weekend at Example Shop. Unsubscribe | Privacy", KindBulk},
		{
			"social_digest", `"Looking for Friends on chat"`,
			"View in browser (https://click.example.com/CL0/https:%2F%2Fwww.example.org%3F%2524deep_link=true%26ref=email_digest)\n" +
				"Your top post today from c/Friends",
			KindBulk,
		},
		{"zh_promo", "双十一大促", "全场5折起，限时三天，退订回 T", KindBulk},
		// 订单号 / 价格
		{"zh_order", "发货通知", "订单号 123456789012 已发货，实付 ¥129.00", KindUnknown},
		{"en_order", "Your order", "Order #482913 total $64.80", KindUnknown},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := MailKind(tc.subject, tc.text); got != tc.want {
				t.Fatalf("MailKind(%q, %q) = %v, want %v", tc.subject, tc.text, got, tc.want)
			}
		})
	}
}

func TestMailKindOrderMailsHaveNoCode(t *testing.T) {
	for _, tc := range []struct{ subject, text string }{
		{"发货通知", "订单号 123456789012 已发货，实付 ¥129.00"},
		{"Your order", "Order #482913 total $64.80"},
	} {
		if code, ok := Extract(tc.subject, tc.text); ok {
			t.Fatalf("Extract(%q, %q) = %q, want no code", tc.subject, tc.text, code)
		}
	}
}

func TestExtractRejectsLoginAlertEvenWithAIHint(t *testing.T) {
	if code, ok := ExtractWithHint("New login to your Example AI Account", loginAlertBody, true); ok {
		t.Fatalf("ExtractWithHint(login alert, aiOTP=true) = %q, want no code", code)
	}
}
