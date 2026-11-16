package otpcode

import "testing"

func TestJudge_AICategory(t *testing.T) {
	hit, ok := Judge("otp", "Your code", "验证码：482913")
	if !ok || hit.Code != "482913" || hit.Source != "ai" || hit.Link != "" {
		t.Fatalf("expected ai code 482913, got %+v ok=%v", hit, ok)
	}

	// AI 分类不是 otp 时，规则仍能纠正明显的验证码信（D-23 规则为主）。
	for _, cat := range []string{"promo", "important", "billing"} {
		hit, ok := Judge(cat, "Promo", "验证码：482913")
		if !ok || hit.Code != "482913" || hit.Source != "rule" {
			t.Fatalf("category %q should be overridden by rule, got %+v ok=%v", cat, hit, ok)
		}
	}

	// 没有码的普通分类信仍不出码。
	if hit, ok := Judge("important", "Promo", "Save 20% this weekend"); ok {
		t.Fatalf("non-code mail should not yield hit, got %+v", hit)
	}
}

func TestJudge_ObviousCodeOverridesAICategory(t *testing.T) {
	subject := "934509 — your weeny code"
	text := "Your code: 934509 Expires in 10 minutes"
	for _, cat := range []string{"important", "promo", "billing"} {
		hit, ok := Judge(cat, subject, text)
		if !ok || hit.Code != "934509" || hit.Source != "rule" {
			t.Fatalf("Judge(%q) = %+v ok=%v, want rule code 934509", cat, hit, ok)
		}
	}
}

func TestJudge_RuleFallback(t *testing.T) {
	hit, ok := Judge("", "登录验证", "您的验证码是 739104，请在 5 分钟内使用。")
	if !ok || hit.Code != "739104" || hit.Source != "rule" {
		t.Fatalf("expected rule code 739104, got %+v ok=%v", hit, ok)
	}

	if hit, ok := Judge("", "New login from Chrome", "We noticed a new sign-in. Code: 123456"); ok {
		t.Fatalf("alert mail should not yield hit, got %+v", hit)
	}

	if hit, ok := Judge("", "Weekly digest", "Promo 482913\nTo unsubscribe click https://example.com/unsubscribe"); ok {
		t.Fatalf("bulk mail should not yield hit, got %+v", hit)
	}
}

func TestJudge_MagicLink(t *testing.T) {
	hit, ok := Judge("", "Sign in", "Click here to sign in: https://app.example.com/auth/magic?t=abc123")
	if !ok || hit.Code != "" || hit.Link != "https://app.example.com/auth/magic?t=abc123" || hit.Source != "rule" {
		t.Fatalf("expected magic link, got %+v ok=%v", hit, ok)
	}

	if hit, ok := Judge("promo", "Sign in", "Click here to sign in: https://app.example.com/unsubscribe"); ok {
		t.Fatalf("promo mail should not yield link, got %+v", hit)
	}

	if hit, ok := Judge("", "Sign in", "Click here to sign in: https://app.example.com/unsubscribe"); ok {
		t.Fatalf("unsubscribe link should be skipped, got %+v", hit)
	}
}
