package sanitizer

import (
	"regexp"
	"strings"

	"golang.org/x/net/html"
)

var reImportant = regexp.MustCompile(`(?i)\s*!\s*important\s*$`)

// parseDeclarations reads an inline style the way a browser applies it: for
// each property only one declaration takes effect, the last !important one if
// any, else the last one. Property names are lower-cased and
// "background-color" is folded into "background" (the shorthand resets the
// colour too, so whichever comes last wins). Values are trimmed and carry no
// "!important" suffix. Malformed declarations are skipped.
func parseDeclarations(style string) map[string]string {
	decl := map[string]string{}
	important := map[string]bool{}
	for _, part := range strings.Split(style, ";") {
		prop, value, ok := strings.Cut(part, ":")
		if !ok {
			continue
		}
		prop = strings.ToLower(strings.TrimSpace(prop))
		if prop == "" {
			continue
		}
		if prop == "background-color" {
			prop = "background"
		}
		imp := reImportant.MatchString(value)
		value = strings.TrimSpace(reImportant.ReplaceAllString(value, ""))
		if important[prop] && !imp {
			continue
		}
		decl[prop] = value
		important[prop] = imp
	}
	return decl
}

// nodeDeclarations returns the effective inline declarations of element n
// (nil when it has no style attribute).
func nodeDeclarations(n *html.Node) map[string]string {
	if n == nil || n.Type != html.ElementNode {
		return nil
	}
	style, ok := attrValue(n, "style")
	if !ok {
		return nil
	}
	return parseDeclarations(style)
}
