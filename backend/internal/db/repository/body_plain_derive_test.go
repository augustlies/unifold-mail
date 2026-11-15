package repository

import "testing"

func TestLooksLikeCode(t *testing.T) {
	code := []string{
		"/** * Google webfonts. Recommended to include",
		"  @media only screen and (max-width:600px) { .a { width:100% } }",
		"@font-face { font-family: 'Söhne'; }",
		"@IMPORT url(https://fonts.example/css);",
		"<!--[if gte mso 16]> <style>",
		"{ color: red; }",
		"<div class=\"x\">hi</div>",
		"body{margin:0;padding:0;} table{border:0;} td{font-size:14px;}",
	}
	for _, s := range code {
		if !LooksLikeCode(s) {
			t.Errorf("LooksLikeCode(%q) = false, want true", s)
		}
	}
	prose := []string{
		"",
		"您好，您的验证码是 123456，10 分钟内有效。",
		"Hi Alice, the meeting moved to 3pm: see you there; thanks!",
		"(https://example.com/reset) Click the link to reset your password.",
		"注意：本周五（12 月 1 日）系统维护；届时暂停服务。",
	}
	for _, s := range prose {
		if LooksLikeCode(s) {
			t.Errorf("LooksLikeCode(%q) = true, want false", s)
		}
	}
}

func TestLooksLikeCodeBareCSSRule(t *testing.T) {
	for _, s := range []string{
		"body { margin: 0; padding: 0; } @media only screen and (max-width: 600px)",
		"* { -webkit-font-smoothing: antialiased; text-rendering: optimizelegibility; -webkit-tap-highlight-color: transparent",
		"*{-webkit-font-smoothing:antialiased;text-rendering:optimizelegibility;-webkit-tap-height-color",
		".qmbox body#message { font: 300 14px/18px 'Lucida Grande', Lucida Sans, Lucida Sans Unicode",
		"a[x-apple-data-detectors]{color:inherit !important;text-decoration:none !important;font-size:inherit",
		"body { font-family: 'NVIDIA', Arial, Helvetica, sans-serif;font-weight: 400 !important; }",
		"table { border-collapse: collapse; mso-table-lspace: 0pt",
	} {
		if !LooksLikeCode(s) {
			t.Errorf("LooksLikeCode(%q) = false, want true", s)
		}
	}
	for _, s := range []string{
		"Hello {name}: welcome",
		"会议时间：周三 {线上}",
		"AugustLies 您好 我们已将款项退还给支付提供商。 &nbsp; td, p, h1, h3, a { fo",
		"X 确认你的邮件地址 确认 https://x.com/i/jf/signup/verify_email?session_token=abc",
		"96 (${logoDestination}) &#8202; 恭喜，您的身份已通过验证",
		"(https://x.com/a)",
	} {
		if LooksLikeCode(s) {
			t.Errorf("LooksLikeCode(%q) = true, want false", s)
		}
	}
}

func TestSnippetFromBody(t *testing.T) {
	const css = "body { margin: 0; padding: 0; } td { font-size: 14px; }"
	if got := snippetFromBody(css, "<style>p{}</style><p>Your ChatGPT code is 123</p>"); got != "Your ChatGPT code is 123" {
		t.Fatalf("css plain + html body = %q", got)
	}
	if got := snippetFromBody(css, ""); got != "" {
		t.Fatalf("css only = %q, want empty", got)
	}
	if got := snippetFromBody("你好，世界", "<p>别的</p>"); got != "你好，世界" {
		t.Fatalf("plain = %q", got)
	}
}
