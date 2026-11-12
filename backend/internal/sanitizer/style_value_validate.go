package sanitizer

import (
	"regexp"
	"strings"
)

var (
	reCSSComment = regexp.MustCompile(`(?s)/\*.*?(?:\*/|$)`)
	// A number with an optional sign and unit, e.g. "0", "-9999px", "0.5em".
	reCSSDimension = regexp.MustCompile(`(?i)^[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)([a-z]+|%)?$`)

	// legacyHidePatterns are the pre-P3-01 hiding regexes. A declaration of
	// the property that matches one counts as hiding even when its value is
	// otherwise invalid, and a match anywhere else in the style (another
	// property, a comment) hides the node: the Agent path must never be
	// looser than these were.
	legacyHidePatterns = map[string]*regexp.Regexp{
		"display":     regexp.MustCompile(`(?i)display\s*:\s*none`),
		"visibility":  regexp.MustCompile(`(?i)visibility\s*:\s*hidden`),
		"opacity":     regexp.MustCompile(`(?i)opacity\s*:\s*0(?:\.0+)?(?:[;\s!]|$)`),
		"font-size":   regexp.MustCompile(`(?i)font-size\s*:\s*0(?:px|pt|em|rem|%)?(?:[;\s!]|$)`),
		"text-indent": regexp.MustCompile(`(?i)text-indent\s*:\s*-\s*\d{3,}`),
	}
	// legacyHidingValue is the canonical hiding value stored for an invalid
	// declaration that a legacy pattern flags.
	legacyHidingValue = map[string]string{
		"display": "none", "visibility": "hidden", "opacity": "0", "font-size": "0", "text-indent": "-9999px",
	}
)

var (
	cssWideKeywords = keywordSet("inherit initial unset revert revert-layer")
	displayKeywords = keywordSet(`none block inline inline-block flex inline-flex grid inline-grid
		table inline-table table-row table-cell table-column table-column-group table-header-group
		table-footer-group table-row-group table-caption list-item contents flow flow-root run-in
		ruby ruby-base ruby-text ruby-base-container ruby-text-container math -webkit-box
		-webkit-inline-box -webkit-flex -webkit-inline-flex -ms-flexbox -ms-inline-flexbox -ms-grid
		-ms-inline-grid -moz-box -moz-inline-box`)
	visibilityKeywords = keywordSet("visible hidden collapse")
	fontSizeKeywords   = keywordSet("xx-small x-small small medium large x-large xx-large xxx-large larger smaller math")
	lengthUnits        = keywordSet(`px pt pc em rem ex rex ch rch cap rcap ic ric lh rlh cm mm q in
		vw vh vi vb vmin vmax svw svh lvw lvh dvw dvh cqw cqh cqi cqb cqmin cqmax %`)
	textIndentKeywords = keywordSet("hanging each-line")

	valueCheckers = map[string]func(string) bool{
		"display":     validDisplay,
		"visibility":  func(v string) bool { return visibilityKeywords[v] },
		"opacity":     validOpacity,
		"font-size":   validFontSize,
		"text-indent": validTextIndent,
		"color":       validColor,
	}
)

func keywordSet(words string) map[string]bool {
	set := map[string]bool{}
	for _, w := range strings.Fields(words) {
		set[w] = true
	}
	return set
}

// stripCSSComments removes /* */ comments; an unterminated one runs to the end.
func stripCSSComments(style string) string {
	return reCSSComment.ReplaceAllString(style, "")
}

// checkedValue reports whether value is a valid value of prop. A browser
// ignores an invalid declaration, so ok == false makes the caller keep the
// earlier valid one. An invalid value that a legacy pattern flags is replaced
// by a canonical hiding value instead: when in doubt, hide.
func checkedValue(prop, value string) (string, bool) {
	if value == "" {
		return "", false
	}
	check, known := valueCheckers[prop]
	lower := strings.ToLower(value)
	if !known || cssWideKeywords[lower] || check(lower) {
		return value, true
	}
	if re, ok := legacyHidePatterns[prop]; ok && re.MatchString(prop+":"+value) {
		return legacyHidingValue[prop], true
	}
	// Anything else, including var()/calc() that cannot be judged here, is
	// ignored: a doubtful value never unhides a node.
	return "", false
}

// legacyHiddenElsewhere reports whether a legacy pattern matches text of the
// style that the cascade does not judge for that property: a comment or a
// declaration of another property (e.g. "mso-display:none").
func legacyHiddenElsewhere(style string) bool {
	for _, comment := range reCSSComment.FindAllString(style, -1) {
		for _, re := range legacyHidePatterns {
			if re.MatchString(comment) {
				return true
			}
		}
	}
	for _, part := range strings.Split(stripCSSComments(style), ";") {
		prop, _, _ := strings.Cut(part, ":")
		prop = strings.ToLower(strings.TrimSpace(prop))
		for owner, re := range legacyHidePatterns {
			if owner != prop && re.MatchString(part) {
				return true
			}
		}
	}
	return false
}

func validDisplay(v string) bool {
	words := strings.Fields(v)
	if len(words) == 0 || len(words) > 3 {
		return false
	}
	seen := map[string]bool{}
	for _, w := range words {
		if !displayKeywords[w] || seen[w] || (w == "none" && len(words) > 1) {
			return false
		}
		seen[w] = true
	}
	return true
}

func validOpacity(v string) bool {
	m := reCSSDimension.FindStringSubmatch(v)
	return m != nil && (m[1] == "" || m[1] == "%")
}

// validFontSize accepts keywords and non-negative lengths; a unitless number
// is accepted too, as quirks-mode mail renderers do.
func validFontSize(v string) bool {
	if fontSizeKeywords[v] {
		return true
	}
	m := reCSSDimension.FindStringSubmatch(v)
	return m != nil && !strings.HasPrefix(v, "-") && (m[1] == "" || lengthUnits[m[1]])
}

func validTextIndent(v string) bool {
	lengths := 0
	for _, w := range strings.Fields(v) {
		if textIndentKeywords[w] {
			continue
		}
		m := reCSSDimension.FindStringSubmatch(w)
		if m == nil || (m[1] != "" && !lengthUnits[m[1]]) {
			return false
		}
		lengths++
	}
	return lengths == 1
}

func validColor(v string) bool {
	if cssColorKeywords[v] {
		return true
	}
	_, ok := parseColor(v)
	return ok && (strings.HasPrefix(v, "#") || strings.HasPrefix(v, "rgb"))
}
