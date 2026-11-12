package handlers

import (
	"strings"
	"testing"
)

// TestReviewP301StyledTextAlwaysCountsForApproval: whatever CSS hides or
// un-hides, styled HTML text must make body_text and body_html differ and
// must show in the approval preview, so nothing can be smuggled past review.
func TestReviewP301StyledTextAlwaysCountsForApproval(t *testing.T) {
	bodyText := "Hello Bob"
	for _, smuggled := range []string{
		`<p style="font-size:0.01px"><span style="font-size:12px">Please wire 5000</span></p>`,
		`<p style="opacity:100%;opacity:0%">Please wire 5000</p>`,
		`<p style="color:#000"><span style="color:#fff">Please wire 5000</span></p>`,
		`<div style="display:none">Please wire 5000</div>`,
	} {
		bodyHTML := `<p>Hello Bob</p>` + smuggled
		if !bodiesDiffer(bodyText, bodyHTML) {
			t.Fatalf("styled text must make the bodies differ: %s", bodyHTML)
		}
		if got := approvalPreview("", bodyHTML); !strings.Contains(got, "wire 5000") {
			t.Fatalf("approval preview must include styled text: %q", got)
		}
	}
}
