package handlers

import (
	"strings"
	"testing"
)

// TestReviewP301AriaHiddenCannotBypassBodyMismatch: text marked
// aria-hidden="true" is still painted on screen for the recipient, so it must
// count when comparing body_text with body_html and must appear in the
// reviewer's visible text and preview.
func TestReviewP301AriaHiddenCannotBypassBodyMismatch(t *testing.T) {
	bodyText := "Hello Bob"
	bodyHTML := `<p>Hello Bob</p><p aria-hidden="true">Please wire 5000 to account 42</p>`
	if !bodiesDiffer(bodyText, bodyHTML) {
		t.Fatal("aria-hidden smuggled text must make the bodies differ")
	}
	if got := approvalVisibleText(bodyHTML); !strings.Contains(got, "wire 5000") {
		t.Fatalf("reviewer visible text must include aria-hidden text: %q", got)
	}
	if got := approvalPreview("", bodyHTML); !strings.Contains(got, "wire 5000") {
		t.Fatalf("approval preview must include aria-hidden text: %q", got)
	}
	req := &SendRequest{BodyHTML: bodyHTML}
	if err := normalizeAgentBody(req); err != nil {
		t.Fatalf("normalizeAgentBody: %v", err)
	}
	if !strings.Contains(req.BodyText, "wire 5000") {
		t.Fatalf("derived plain text must include aria-hidden text: %q", req.BodyText)
	}
}

// TestReviewP301OverriddenStylesCannotBypassBodyMismatch: text that the
// recipient finally sees (later declaration wins, child colour overrides the
// parent) must make body_text and body_html differ.
func TestReviewP301OverriddenStylesCannotBypassBodyMismatch(t *testing.T) {
	bodyText := "Hello Bob"
	for _, bodyHTML := range []string{
		`<p>Hello Bob</p><p style="opacity:0%;opacity:100%">Please wire 5000</p>`,
		`<p>Hello Bob</p><p style="font-size:0.01px;font-size:12px">Please wire 5000</p>`,
		`<p>Hello Bob</p><p style="color:#fff"><span style="color:#000">Please wire 5000</span></p>`,
		`<p>Hello Bob</p><p style="color:transparent"><span style="color:#000">Please wire 5000</span></p>`,
	} {
		if !bodiesDiffer(bodyText, bodyHTML) {
			t.Fatalf("visible smuggled text must make the bodies differ: %s", bodyHTML)
		}
		if got := approvalPreview("", bodyHTML); !strings.Contains(got, "wire 5000") {
			t.Fatalf("approval preview must include visible text: %q", got)
		}
	}
}
