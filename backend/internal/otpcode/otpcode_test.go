package otpcode

import "testing"

func TestExtract(t *testing.T) {
	cases := []struct {
		name    string
		subject string
		text    string
		want    string
		wantOK  bool
	}{
		// 常见中文验证码
		{"taobao_zh", "淘宝网安全中心", "您的验证码：123456，5分钟内有效。", "123456", true},
		{"alipay_zh", "支付宝校验码", "本次校验码为 884210，请勿泄露。", "884210", true},
		{"dynamic_code", "登录通知", "您的动态码是 4829，用于本次登录。", "4829", true},
		{"confirm_code", "操作确认", "请输入确认码：952701 完成绑定。", "952701", true},
		{"security_code_zh", "安全提醒", "您的安全码：739104。", "739104", true},
		{"login_code_zh", "登录验证", "本次登录码 654321。", "654321", true},
		{"dynamic_pwd", "银行通知", "动态密码：338812，请勿告知他人。", "338812", true},
		// 常见英文验证码
		{"google_g_prefix", "Google Verification", "G-123456 is your Google verification code.", "123456", true},
		{"microsoft_7digit", "Microsoft account security code", "Security code: 1234567", "1234567", true},
		{"github_8digit", "GitHub", "Your GitHub launch code / verification code is 87654321", "87654321", true},
		{"one_time_passcode", "Sign in", "Use this one-time passcode to sign in: 445566", "445566", true},
		{"otp_upper", "Login OTP", "Your OTP is 908172.", "908172", true},
		{"login_code_en", "Acme", "Your login code: 112233", "112233", true},
		{"confirmation_code", "Confirm", "Confirmation code: 556677", "556677", true},
		{"your_code", "App", "Your code is 246810", "246810", true},
		{"2fa_code", "2FA", "Enter 2FA token 135790", "135790", true},
		{"two_factor", "Two-Factor Authentication", "Code: 998877", "998877", true},
		// 分组与字母数字混合
		{"grouped_space", "验证码", "您的验证码为 123 456，请及时输入。", "123456", true},
		{"grouped_dash", "Verification code", "Use 123-456 to verify.", "123456", true},
		{"alnum_6", "Verification code", "Your code is A7K9Q2.", "A7K9Q2", true},
		{"alnum_8", "Passcode", "Enter passcode X9B2M4K1 now.", "X9B2M4K1", true},
		// 关键词后 60 字优先，其次关键词前 20 字（取最靠近关键词的）
		{"after_keyword_wins", "482913 your code 123456", "", "123456", true},
		{"before_keyword_only", "482913 is your code", "", "482913", true},
		{"prefer_after_keyword", "Order 998877", "您的订单 112233 已发货，验证码：654321。", "654321", true},
		// 年份紧挨关键词时允许
		{"year_adjacent_keyword", "验证码", "验证码：2026", "2026", true},
		// 反例
		{"no_keyword_digits", "通知", "您的尾号 123456 消费成功。", "", false},
		{"long_order_id", "验证码通知", "订单号 123456789012 已创建，暂无码。", "", false},
		{"phone_number", "Security code", "Call 13800138000 for help.", "", false},
		{"amount_rmb", "验证码", "本次消费 ¥12.30，无其他码。", "", false},
		{"amount_yuan", "验证码", "需支付 1200元。", "", false},
		{"percent", "验证码", "折扣 50% 优惠。", "", false},
		{"px_unit", "OTP", "width 1200px", "", false},
		{"date_ymd", "Verification code", "Date: 2026-11-13", "", false},
		{"time_hm", "Verification code", "Time: 10:25", "", false},
		{"year_not_adjacent", "验证码", "版权所有 2026 公司，请查收。", "", false},
		{"pure_letters_6", "Verification code", "Please verifyABCDEF", "", false},
		// M6-M05 新增反例与正例
		{
			"login_alert_new_login",
			"New login to your Example AI Account",
			"Time: Sat, 14 Nov 2026 04:40:47 +0000\nIP address: 192.0.2.10\nplease change your password (https://accounts.example.com/change-password) and enable two-factor authentication.\n© 2026 Example LLC\n800 Example St., Austin, TX 78701, USA",
			"", false,
		},
		{
			"login_alert_forwarded",
			"Fwd: New login to your Example AI Account",
			"测试转发，请忽略\n---------- 转发的邮件 ----------\n发件人：Example <noreply@example.com>\n时间：2026/11/14 12:40:47\n主题：New login to your Example AI Account\nTime: Sat, 14 Nov 2026 04:40:47 +0000\nIP address: 192.0.2.10\nplease change your password (https://accounts.example.com/change-password) and enable two-factor authentication.\n© 2026 Example LLC\n800 Example St., Austin, TX 78701, USA",
			"", false,
		},
		// 社交平台陌生人交友/引流类垃圾通知，样例应为「垃圾、无码」
		{
			"social_digest_spam",
			`"Looking for Friends on Example Chat"`,
			"(https://click.example.com/CL0/https:%2F%2Fwww.example.com%3F%2524deep_link=true%26correlation_id=acc4d24b%26ref=email_digest) c/Friends (https://click.example.com/...%3F$deep_link=true...) Your top post today",
			"", false,
		},
		{"repeated_digits_4", "验证码", "验证码：0000", "", false},
		{"repeated_digits_6", "Your code", "Your code is 111111", "", false},
		{"url_fragment", "Verification", "Verification code https://example.com/a?c=AB12CD34", "", false},
		{"lowercase_word_mix", "Verification", "verification code: abc123def", "", false},
		{"timezone_offset", "Verification", "Your verification code expires. Date: Sat, 14 Nov 2026 04:40:47 +0000", "", false},
		{"otp_inside_word", "Footprint report", "copyright 482913", "", false},
		{"two_factor_reminder", "Security", "Please enable two-factor authentication. Ref 735190", "", false},
		{"login_alert_with_code", "New sign-in", "Your verification code is 482913.", "482913", true},
		{"weeny_code_subject_body", "934509 — your weeny code", "Your code: 934509 Expires in 10 minutes", "934509", true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := Extract(tc.subject, tc.text)
			if ok != tc.wantOK || got != tc.want {
				t.Fatalf("Extract(%q, %q) = (%q, %v), want (%q, %v)",
					tc.subject, tc.text, got, ok, tc.want, tc.wantOK)
			}
		})
	}
}

func TestExtractWithHint(t *testing.T) {
	// aiOTP=true 仅额外允许主题中的 4-8 位纯数字
	got, ok := ExtractWithHint("482913 is your code", "Thanks", true)
	if !ok || got != "482913" {
		t.Fatalf("ExtractWithHint(subject_digits, aiOTP=true) = (%q, %v), want (482913, true)", got, ok)
	}
	if got2, ok2 := ExtractWithHint("Hello", "Time: 04:40:47 +0000 ref 735190", true); ok2 || got2 != "" {
		t.Fatalf("ExtractWithHint(body_no_kw, aiOTP=true) = (%q, %v), want ('', false)", got2, ok2)
	}
	// aiOTP=false 时无关键词不取码
	if got3, ok3 := ExtractWithHint("482913", "Thanks", false); ok3 || got3 != "" {
		t.Fatalf("ExtractWithHint(aiOTP=false) = (%q, %v), want ('', false)", got3, ok3)
	}
}

func TestExtractGateEnglishAndSpacedDigits(t *testing.T) {
	gateBody := "You're almost ready to get started with Gate.\n" +
		"Use the verification code below to complete your registration. This code expires in 10 minutes.\n" +
		"5 6 6 3 7 4\n" +
		"For your security, never share this verification code with anyone."
	got, ok := Extract("Gate Registration", gateBody)
	if !ok || got != "566374" {
		t.Fatalf("Extract(Gate English) = (%q, %v), want (566374, true)", got, ok)
	}

	got2, ok2 := Extract("Code", "Your verification code below:\n1-2-3-4-5-6\n")
	if !ok2 || got2 != "123456" {
		t.Fatalf("Extract(hyphen spaced) = (%q, %v), want (123456, true)", got2, ok2)
	}

	// 反例：普通营销信里有单独一行年份或金额不能误判
	promoYear := "Spring Sale is here!\nEnjoy 20% off all items.\n2026\nUnsubscribe anytime."
	if got3, ok3 := Extract("Spring Sale", promoYear); ok3 || got3 != "" {
		t.Fatalf("Extract(promo standalone year) = (%q, %v), want ('', false)", got3, ok3)
	}
	promoAmount := "Your monthly statement is ready.\nTotal due:\n1299.00\nUnsubscribe."
	if got4, ok4 := Extract("Monthly Statement", promoAmount); ok4 || got4 != "" {
		t.Fatalf("Extract(promo standalone amount) = (%q, %v), want ('', false)", got4, ok4)
	}
}

func TestExtractTokenHarborSpacedDigits(t *testing.T) {
	subj := "Your Token Harbor verification code"
	body := "VERIFICATION CODE\n" +
		"Confirm it's you\n\n" +
		"Enter this 6-digit code in the Token Harbor window to continue — to sign in, or to reveal your Universal Key if that is what you asked for.\n\n" +
		"1 5 6 8 3 9\n\n" +
		"This code expires in 5 minutes and can be used once.\n\n" +
		"Didn't request this? Someone may have typed your email address."
	got, ok := Extract(subj, body)
	if !ok || got != "156839" {
		t.Fatalf("Extract(Token Harbor) = (%q, %v), want (156839, true)", got, ok)
	}
	hit, ok2 := JudgeByRule(subj, body)
	if !ok2 || hit.Code != "156839" || hit.Source != "rule" {
		t.Fatalf("JudgeByRule(Token Harbor) = (%+v, %v), want (Code: 156839, Source: rule, true)", hit, ok2)
	}
}
