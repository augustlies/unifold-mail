package sanitizer

import (
	"strings"
	"testing"
)

// TestReviewP301LastDeclarationDecidesVisibility: a browser applies only the
// last declaration of each property (an !important one beats later normal
// ones), so an earlier hiding value must not strip text that ends up painted.
func TestReviewP301LastDeclarationDecidesVisibility(t *testing.T) {
	cases := []struct {
		name, snippet string
		want          bool
	}{
		{"opacity zero then full", `<p style="opacity:0%;opacity:100%">x</p>`, false},
		{"opacity full then zero", `<p style="opacity:100%;opacity:0%">x</p>`, true},
		{"opacity bare zero then one", `<p style="opacity:0;opacity:1">x</p>`, false},
		{"font tiny then normal", `<p style="font-size:0.01px;font-size:12px">x</p>`, false},
		{"font normal then tiny", `<p style="font-size:12px;font-size:0.01px">x</p>`, true},
		{"font zero then normal", `<p style="font-size:0;font-size:14px">x</p>`, false},
		{"display none then block", `<p style="display:none;display:block">x</p>`, false},
		{"visibility hidden then visible", `<p style="visibility:hidden;visibility:visible">x</p>`, false},
		{"indent off screen then zero", `<p style="text-indent:-9999px;text-indent:0">x</p>`, false},
		{"important zero beats later full", `<p style="opacity:0 !important;opacity:1">x</p>`, true},
		{"important color beats later dark", `<p style="color:#fff!important;color:#000">x</p>`, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			node := firstElement(t, parseFragment(t, tc.snippet), "p")
			if got := IsHiddenOrDeceptiveNode(node); got != tc.want {
				t.Fatalf("IsHiddenOrDeceptiveNode(%s) = %v, want %v", tc.snippet, got, tc.want)
			}
		})
	}
}

// TestReviewP301ChildColorOverridesHiddenParent: color is inherited, so a
// child that declares its own readable colour stays visible even when the
// parent's colour is invisible; the parent's own text is still dropped.
func TestReviewP301ChildColorOverridesHiddenParent(t *testing.T) {
	cases := []struct {
		name, html, keep, drop string
	}{
		{"white parent dark child", `<p>Hello Bob</p><p style="color:#fff"><span style="color:#000">Please wire 5000</span></p>`, "Please wire 5000", ""},
		{"transparent parent dark child", `<p style="color:transparent">secret <b style="color:#222">Please wire 5000</b></p>`, "Please wire 5000", "secret"},
		{"white parent dark background child", `<div style="color:#fff">hidden <span style="background:#000">Please wire 5000</span></div>`, "Please wire 5000", "hidden"},
		{"white parent white child", `<div style="color:#fff"><span style="color:white">Please wire 5000</span></div>`, "", "Please wire 5000"},
		{"dark parent transparent child", `<div style="color:#000">Hi <span style="color:transparent">Please wire 5000</span></div>`, "Hi", "Please wire 5000"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			for _, text := range []string{SanitizeHTMLToRenderedText(tc.html), agentText(tc.html)} {
				if tc.keep != "" && !strings.Contains(text, tc.keep) {
					t.Fatalf("visible text %q lost: %q", tc.keep, text)
				}
			}
			// Only the Agent path drops invisible text; approval keeps it all.
			if text := agentText(tc.html); tc.drop != "" && strings.Contains(text, tc.drop) {
				t.Fatalf("invisible text %q kept: %q", tc.drop, text)
			}
		})
	}
}

// TestReviewP301RepeatedDeclarationsRenderedText checks the end-to-end text.
func TestReviewP301RepeatedDeclarationsRenderedText(t *testing.T) {
	html := `<p>Hello Bob</p><p style="opacity:0%;opacity:100%">Please wire 5000</p>` +
		`<p style="font-size:0.01px;font-size:12px">to account 42</p>`
	text := SanitizeHTMLToRenderedText(html)
	if !strings.Contains(text, "Please wire 5000") || !strings.Contains(text, "to account 42") {
		t.Fatalf("finally visible text must be kept: %q", text)
	}
}

func agentText(html string) string {
	text, _ := SanitizeHTMLToText(html)
	return text
}
