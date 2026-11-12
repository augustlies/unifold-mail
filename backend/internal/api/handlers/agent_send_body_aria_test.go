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
