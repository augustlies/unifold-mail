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
