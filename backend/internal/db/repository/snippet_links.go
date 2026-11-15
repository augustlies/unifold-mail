package repository

import (
	"regexp"
	"strings"
	"unicode"
)

// linkTokenRe matches one link as HTML-to-text conversion leaves it: a URL
// wrapped in (), [] or <> (the closing bracket may be cut off by a byte cap),
// or a bare URL. Only the link itself matches, never the words around it.
var linkTokenRe = regexp.MustCompile(`(?i)[(\[<]\s*(?:https?://|www\.)[^\s<>()\[\]]*\s*[)\]>]?|(?:https?://|www\.)[^\s<>()\[\]]*`)

// emptyBracketsRe matches the brackets a removed link leaves behind.
var emptyBracketsRe = regexp.MustCompile(`\(\s*\)|\[\s*\]|<\s*>`)

// linkStartRe reports a preview that opens with a link.
var linkStartRe = regexp.MustCompile(`(?i)^[(\[<]?\s*(?:https?://|www\.)`)

// StripLinkNoise removes links from text before the list preview is cut:
// "(URL)", "[URL]", "<URL>" and bare URLs are dropped, and a line left with
// only whitespace, punctuation or separators (no letter, digit or emoji) is
// dropped, so the preview starts at the first line of real text. Words around
// a link are kept as written.
func StripLinkNoise(text string) string {
	if strings.TrimSpace(text) == "" {
		return text
	}
	lines := strings.Split(text, "\n")
	kept := lines[:0]
	for _, line := range lines {
		line = linkTokenRe.ReplaceAllString(line, " ")
		line = emptyBracketsRe.ReplaceAllString(line, " ")
		if hasRealText(line) {
			kept = append(kept, line)
		}
	}
	return strings.Join(kept, "\n")
}

// hasRealText reports whether s holds a letter, a digit or an emoji-like
// symbol; box-drawing characters count as separators.
func hasRealText(s string) bool {
	for _, r := range s {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return true
		}
		if unicode.Is(unicode.So, r) && (r < 0x2500 || r > 0x259F) {
			return true
		}
	}
	return false
}

// startsWithLink reports whether a stored preview opens with a link, as
// previews cut before StripLinkNoise existed do.
func startsWithLink(s string) bool {
	return linkStartRe.MatchString(strings.TrimSpace(s))
}
