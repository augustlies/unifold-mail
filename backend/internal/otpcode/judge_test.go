package otpcode

import "testing"

func TestJudge_AICategory(t *testing.T) {
	hit, ok := Judge("otp", "Your code", "验证码：482913")
	if !ok || hit.Code != "482913" || hit.Source != "ai" || hit.Link != "" {
		t.Fatalf("expected ai code 482913, got %+v ok=%v", hit, ok)
	}

	for _, cat := range []string{"promo", "important", "billing"} {
		if hit, ok := Judge(cat, "Promo", "验证码：482913"); ok {
			t.Fatalf("category %q should not yield hit, got %+v", cat, hit)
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
