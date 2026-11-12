package repository

import (
	"strings"

	"github.com/unifold-project/unifold/backend/internal/sanitizer"
)

// bodySnippetRunes is the length of the list preview, the same 150 runes the
// IMAP engine cuts at sync time.
const bodySnippetRunes = 150

// plainOrDerived returns the plain-text body, or for a message that only carries
// HTML the sanitized visible text of that HTML. messages_fts, the 1-2 character
// body scan and the list preview all read the plain text, so an HTML-only
// message would otherwise be invisible to search and have no preview. Rows
// stored before this rule still hold an empty plain body; GetMessageBody runs
// the same derivation on read so they are searchable without a refetch.
func plainOrDerived(plain, html string) string {
	if strings.TrimSpace(plain) != "" || strings.TrimSpace(html) == "" {
		return plain
	}
	text, _ := sanitizer.SanitizeHTMLToText(html)
	return text
}

// bodySnippet cuts the list preview from a plain-text body: whitespace folded
// into single spaces, cut at a rune boundary after bodySnippetRunes runes.
func bodySnippet(plain string) string {
	text := strings.Join(strings.Fields(plain), " ")
	count := 0
	for idx := range text {
		if count == bodySnippetRunes {
			return strings.TrimSpace(text[:idx])
		}
		count++
	}
	return text
}
