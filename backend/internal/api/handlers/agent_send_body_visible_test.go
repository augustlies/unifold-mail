package handlers

import "testing"

// TestReviewP301StyledHiddenTextCannotBypassBodyMismatch: body_text must match
// both the full rendered text (nothing dropped by styling) and the visible
// text (styled-hidden subtrees dropped). Text the recipient cannot see must
// therefore make the bodies differ, exactly like text they can see.
func TestReviewP301StyledHiddenTextCannotBypassBodyMismatch(t *testing.T) {
	cases := []struct{ name, bodyText, bodyHTML string }{
		{
			name:     "display none span",
			bodyText: "Do not wire 5000",
			bodyHTML: `<p><span style="display:none">Do not</span> wire 5000</p>`,
		},
		{
			name:     "tiny font parent with visible child",
			bodyText: "Hello Bob",
			bodyHTML: `<p>Hello Bob</p><p style="font-size:0.01px"><span style="font-size:12px">Please wire 5000</span></p>`,
		},
		{
			name:     "aria hidden smuggled text",
			bodyText: "Hello Bob",
			bodyHTML: `<p>Hello Bob</p><p aria-hidden="true">Please wire 5000 to account 42</p>`,
		},
	}
	for _, tc := range cases {
		if !bodiesDiffer(tc.bodyText, tc.bodyHTML) {
			t.Fatalf("%s: bodies must differ (body_text=%q, body_html=%q)", tc.name, tc.bodyText, tc.bodyHTML)
		}
		req := &SendRequest{BodyText: tc.bodyText, BodyHTML: tc.bodyHTML}
		if err := normalizeAgentBody(req); err != ErrBodyMismatch {
			t.Fatalf("%s: normalizeAgentBody = %v, want ErrBodyMismatch", tc.name, err)
		}
	}
}

// TestReviewP301PlainHTMLStillMatchesBodyText: ordinary HTML whose visible text
// equals body_text keeps passing, so the stricter check adds no false refusal.
func TestReviewP301PlainHTMLStillMatchesBodyText(t *testing.T) {
	cases := []struct{ bodyText, bodyHTML string }{
		{"Hello Bob", `<p>Hello Bob</p>`},
		{"第一段：项目正常 第二段：周五上线", `<p>第一段：<b>项目正常</b></p><p>第二段：周五上线</p>`},
		{"Hello Bob", `<p>Hello <span style="color:#000">Bob</span></p>`},
	}
	for _, tc := range cases {
		if bodiesDiffer(tc.bodyText, tc.bodyHTML) {
			t.Fatalf("plain HTML must match body_text (body_text=%q, body_html=%q)", tc.bodyText, tc.bodyHTML)
		}
		req := &SendRequest{BodyText: tc.bodyText, BodyHTML: tc.bodyHTML}
		if err := normalizeAgentBody(req); err != nil {
			t.Fatalf("normalizeAgentBody(%q) = %v, want nil", tc.bodyHTML, err)
		}
	}
}
