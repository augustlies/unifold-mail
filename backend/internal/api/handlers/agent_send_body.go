package handlers

import (
	"errors"
	"slices"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/sanitizer"
)

// ErrCodeBodyMismatch is the API and MCP error code returned when an Agent
// supplies both body_text and body_html whose visible text disagrees.
const ErrCodeBodyMismatch = "ERR_BODY_MISMATCH"

// ErrBodyMismatch reports that an Agent mail's plain-text and HTML alternatives
// render different visible text.
var ErrBodyMismatch = errors.New("handlers: body_text and body_html visible text do not match")

// approvalVisibleText extracts the text of bodyHTML that a recipient sees on
// screen. It keeps aria-hidden="true" content (still painted) so an Agent
// cannot smuggle visible text past the body comparison and the reviewer.
func approvalVisibleText(bodyHTML string) string {
	if strings.TrimSpace(bodyHTML) == "" {
		return ""
	}
	return sanitizer.SanitizeHTMLToRenderedText(bodyHTML)
}

// bodiesDiffer reports whether non-empty plain-text and HTML alternatives have
// different visible words once runs of whitespace are collapsed.
func bodiesDiffer(bodyText, bodyHTML string) bool {
	if strings.TrimSpace(bodyText) == "" || strings.TrimSpace(bodyHTML) == "" {
		return false
	}
	return !slices.Equal(strings.Fields(bodyText), strings.Fields(approvalVisibleText(bodyHTML)))
}

// normalizeAgentBody enforces "what you review is what gets sent" on Agent
// submissions: HTML-only mail has its plain-text fallback derived on the
// server, and dual-body mail whose visible text disagrees is refused.
func normalizeAgentBody(req *SendRequest) error {
	if req == nil {
		return nil
	}
	if bodiesDiffer(req.BodyText, req.BodyHTML) {
		return ErrBodyMismatch
	}
	if strings.TrimSpace(req.BodyText) == "" && strings.TrimSpace(req.BodyHTML) != "" {
		req.BodyText = approvalVisibleText(req.BodyHTML)
	}
	return nil
}
