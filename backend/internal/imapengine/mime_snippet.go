package imapengine

import (
	"html"
	"regexp"
	"strings"

	"github.com/unifold-project/unifold/backend/internal/db/repository"
)

var (
	htmlCommentRe = regexp.MustCompile(`(?s)<!--.*?-->`)
	htmlDropRe    = regexp.MustCompile(`(?is)<(script|style|head|title|xml|noscript)\b[^>]*>.*?</(script|style|head|title|xml|noscript)>`)
	cssAtRuleRe   = regexp.MustCompile(`(?s)@[a-zA-Z-]+[^{;]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}`)
	htmlBreakRe   = regexp.MustCompile(`(?i)<(br|/p|/div|/tr|/li|/h[1-6])\b[^>]*>`)
	htmlTagRe     = regexp.MustCompile(`(?s)<[^>]*>`)
)

// ExtractSnippet builds the 150-character list preview from the plain-text body,
// falling back to the HTML body when no plain text part exists. HTML tags are
// stripped, entities unescaped and whitespace collapsed before the text is cut
// at a rune boundary, so a Chinese snippet is never split mid-character.
func ExtractSnippet(plainText, htmlText string) string {
	text := strings.TrimSpace(plainText)
	if text == "" {
		text = stripHTML(htmlText)
	}
	text = repository.CleanSnippetText(text)
	if text == "" {
		return ""
	}
	count := 0
	for idx := range text {
		if count == snippetRunes {
			return strings.TrimSpace(text[:idx])
		}
		count++
	}
	return text
}

// stripHTML removes comments, script/style blocks and tags, then unescapes the
// remaining HTML entities.
func stripHTML(raw string) string {
	if strings.TrimSpace(raw) == "" {
		return ""
	}
	out := htmlCommentRe.ReplaceAllString(raw, " ")
	out = htmlDropRe.ReplaceAllString(out, " ")
	out = cssAtRuleRe.ReplaceAllString(out, " ")
	out = htmlBreakRe.ReplaceAllString(out, "\n")
	out = htmlTagRe.ReplaceAllString(out, " ")
	return html.UnescapeString(out)
}
