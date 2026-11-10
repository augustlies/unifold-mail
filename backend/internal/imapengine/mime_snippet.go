package imapengine

import (
	"html"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

var (
	htmlCommentRe = regexp.MustCompile(`(?s)<!--.*?-->`)
	htmlDropRe    = regexp.MustCompile(`(?is)<(script|style|head|title)\b[^>]*>.*?</(script|style|head|title)>`)
	htmlBreakRe   = regexp.MustCompile(`(?i)<(br|/p|/div|/tr|/li|/h[1-6])\b[^>]*>`)
	htmlTagRe     = regexp.MustCompile(`(?s)<[^>]*>`)
	spaceRe       = regexp.MustCompile(`\s+`)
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
	text = collapseWhitespace(text)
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
	out = htmlBreakRe.ReplaceAllString(out, "\n")
	out = htmlTagRe.ReplaceAllString(out, " ")
	return html.UnescapeString(out)
}

// collapseWhitespace folds every run of whitespace into one space and drops
// control characters, keeping the snippet a single readable line.
func collapseWhitespace(raw string) string {
	cleaned := strings.Map(func(r rune) rune {
		if r == utf8.RuneError || (unicode.IsControl(r) && r != '\n' && r != '\t') {
			return ' '
		}
		return r
	}, raw)
	return strings.TrimSpace(spaceRe.ReplaceAllString(cleaned, " "))
}
