package sanitizer

import (
	"strings"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

// inheritColorValues make an element take its parent's colour, so they do not
// override an invisible colour set higher up.
var inheritColorValues = map[string]bool{"inherit": true, "unset": true, "currentcolor": true}

// isColorInvisible reports whether element n paints its whole subtree in an
// invisible colour: its own colour is transparent or equals the background it
// sits on, and no descendant re-declares a colour or background (CSS colour is
// inherited, so such a descendant may be readable and is judged per text node
// by textColorHidden).
func isColorInvisible(n *html.Node, decl map[string]string) bool {
	fg, ok := decl["color"]
	if !ok || !paintsInvisible(fg, n) {
		return false
	}
	return !hasColorOverride(n)
}

// textColorHidden reports whether text node t is painted in an invisible
// colour: the nearest ancestor colour declaration is transparent or equals
// the background behind t. A link keeps the browser's link colour unless it
// declares its own; color:inherit/unset/currentcolor on a link takes the
// parent's colour instead.
func textColorHidden(t *html.Node) bool {
	if t == nil || t.Type != html.TextNode || t.Parent == nil {
		return false
	}
	for cur := t.Parent; cur != nil; cur = cur.Parent {
		if cur.Type != html.ElementNode {
			continue
		}
		fg, ok := nodeDeclarations(cur)["color"]
		if ok && !inheritsColor(fg) {
			return paintsInvisible(fg, t.Parent)
		}
		if !ok && isLink(cur) {
			return false
		}
	}
	return false
}

// inheritsColor reports whether colour value fg means "use the parent's colour".
func inheritsColor(fg string) bool {
	return inheritColorValues[strings.ToLower(strings.TrimSpace(fg))]
}

// paintsInvisible reports whether text in colour fg cannot be seen on the
// background behind element at. Unknown colours count as visible.
func paintsInvisible(fg string, at *html.Node) bool {
	c, ok := parseColor(fg)
	if !ok {
		return false
	}
	if c.transparent {
		return true
	}
	bg, ok := effectiveBackground(at)
	return ok && c == bg
}

// hasColorOverride reports whether any element below n declares its own
// colour or background, or is a link (which has its own default colour) that
// does not inherit its parent's colour.
func hasColorOverride(n *html.Node) bool {
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if c.Type != html.ElementNode {
			continue
		}
		decl := nodeDeclarations(c)
		fg, hasColor := decl["color"]
		if hasColor && !inheritsColor(fg) {
			return true
		}
		if _, ok := decl["background"]; ok {
			return true
		}
		if _, ok := attrValue(c, "bgcolor"); ok || (isLink(c) && !hasColor) || hasColorOverride(c) {
			return true
		}
	}
	return false
}

func isLink(n *html.Node) bool {
	if n.DataAtom != atom.A {
		return false
	}
	_, ok := attrValue(n, "href")
	return ok
}

// effectiveBackground walks from n up to the root and returns the first
// opaque background colour. Transparent backgrounds let the parent show
// through; an unparseable one makes the result unknown (ok == false).
func effectiveBackground(n *html.Node) (rgbColor, bool) {
	for cur := n; cur != nil; cur = cur.Parent {
		if cur.Type != html.ElementNode {
			continue
		}
		value, found := nodeDeclarations(cur)["background"]
		if !found {
			value, found = attrValue(cur, "bgcolor")
		}
		if !found {
			continue
		}
		c, ok := parseColor(value)
		if !ok {
			return rgbColor{}, false
		}
		if !c.transparent {
			return c, true
		}
	}
	return rgbColor{r: 255, g: 255, b: 255}, true
}
