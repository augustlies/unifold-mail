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
	// Bodies are fetched with a byte cap, so the HTML may be cut inside a
	// comment or a <style>/<script> block whose closing tag never arrives.
	htmlOpenCommentRe = regexp.MustCompile(`(?s)<!--.*$`)
	htmlOpenDropRe    = regexp.MustCompile(`(?is)<(style|script|head|xml|noscript)\b.*$`)
	cssCommentRe      = regexp.MustCompile(`(?s)/\*.*?(?:\*/|$)`)
	cssAtRuleRe       = regexp.MustCompile(`(?s)@[a-zA-Z-]+[^{;]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}`)
	htmlBreakRe       = regexp.MustCompile(`(?i)<(br|/p|/div|/tr|/li|/h[1-6])\b[^>]*>`)
	htmlTagRe         = regexp.MustCompile(`(?s)<[^>]*>`)
)

// ExtractSnippet builds the 150-character list preview from the plain-text body,
// falling back to the HTML body when no plain text part exists. HTML tags are
// stripped, entities unescaped and whitespace collapsed before the text is cut
// at a rune boundary, so a Chinese snippet is never split mid-character.
// A plain-text part that looks like CSS/HTML source is replaced by the text
// stripped from the HTML part; if that still looks like code there is no
// snippet at all, since an empty preview beats one full of style rules.
// Links ("(URL)", "[URL]", bare URLs) and lines holding nothing but links or
// separators are dropped first (repository.StripLinkNoise), so the preview
// starts at the first real text.
func ExtractSnippet(plainText, htmlText string) string {
	text := repository.CleanSnippetText(repository.StripLinkNoise(plainText))
	if text == "" || repository.LooksLikeCode(text) {
		text = repository.CleanSnippetText(repository.StripLinkNoise(stripHTML(htmlText)))
		if repository.LooksLikeCode(text) {
			return ""
		}
	}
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
// remaining HTML entities. A comment or style/script/head/xml/noscript block
// left open by truncation is dropped up to the end of the text, as are CSS
// /* */ comments (an unclosed one also runs to the end).
func stripHTML(raw string) string {
	if strings.TrimSpace(raw) == "" {
		return ""
	}
	out := htmlCommentRe.ReplaceAllString(raw, " ")
	out = htmlDropRe.ReplaceAllString(out, " ")
	out = htmlOpenCommentRe.ReplaceAllString(out, " ")
	out = htmlOpenDropRe.ReplaceAllString(out, " ")
	out = cssCommentRe.ReplaceAllString(out, " ")
	out = cssAtRuleRe.ReplaceAllString(out, " ")
	out = htmlBreakRe.ReplaceAllString(out, "\n")
	out = htmlTagRe.ReplaceAllString(out, " ")
	return html.UnescapeString(out)
}
