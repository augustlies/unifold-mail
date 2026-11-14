package repository

import (
	"strings"
	"unicode"
	"unicode/utf8"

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

// CleanSnippetText strips zero-width/invisible characters, replaces control
// characters with spaces, and collapses consecutive whitespace to a single space.
func CleanSnippetText(raw string) string {
	cleaned := strings.Map(func(r rune) rune {
		if isInvisibleRune(r) {
			return -1
		}
		if r == utf8.RuneError || (unicode.IsControl(r) && r != '\n' && r != '\t') {
			return ' '
		}
		return r
	}, raw)
	return strings.Join(strings.Fields(cleaned), " ")
}

func isInvisibleRune(r rune) bool {
	switch {
	case r == 0x00AD, r == 0x034F, r == 0xFEFF:
		return true
	case r >= 0x200B && r <= 0x200F:
		return true
	case r >= 0x202A && r <= 0x202E:
		return true
	case r >= 0x2060 && r <= 0x206F:
		return true
	default:
		return false
	}
}

// bodySnippet cuts the list preview from a plain-text body: whitespace folded
// into single spaces, cut at a rune boundary after bodySnippetRunes runes.
func bodySnippet(plain string) string {
	text := CleanSnippetText(plain)
	count := 0
	for idx := range text {
		if count == bodySnippetRunes {
			return strings.TrimSpace(text[:idx])
		}
		count++
	}
	return text
}

// codePrefixes are openings no human-written preview starts with: CSS
// comments and at-rules, HTML comments, rule bodies and markup.
var codePrefixes = []string{"/*", "@media", "@font-face", "@import", "<!--", "{", "<"}

// LooksLikeCode reports whether s reads as CSS/HTML source rather than prose:
// after trimming it starts with one of codePrefixes (case-insensitive), or its
// first 200 runes hold at least six of '{', '}' and ';' together with a ':'
// (the shape of CSS rules). Chinese or English sentences and link text such as
// "(https://...)" are not code.
func LooksLikeCode(s string) bool {
	t := strings.TrimSpace(s)
	if t == "" {
		return false
	}
	lower := strings.ToLower(t)
	for _, p := range codePrefixes {
		if strings.HasPrefix(lower, p) {
			return true
		}
	}
	head := t
	count := 0
	for idx := range t {
		if count == 200 {
			head = t[:idx]
			break
		}
		count++
	}
	marks := strings.Count(head, "{") + strings.Count(head, "}") + strings.Count(head, ";")
	return marks >= 6 && strings.Contains(head, ":")
}
