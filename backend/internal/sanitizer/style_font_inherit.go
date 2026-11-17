package sanitizer

import (
	"strconv"
	"strings"

	"golang.org/x/net/html"
)

// Table-based HTML mail (MJML, Mailchimp, Loops ...) puts font-size:0 on layout
// cells to kill the gaps between inline-block columns, then re-declares a
// readable size on the text inside. CSS font-size is inherited, so such a cell
// does not hide its subtree; only text whose *effective* size is tiny is
// unreadable. The two helpers below judge font-size that way, the same as
// isColorInvisible/textColorHidden do for colour.

// defaultFontSizePx is the browser default the relative units resolve against.
const defaultFontSizePx = 16

// hiddenExceptFontSize reports whether element n is hidden or deceptive for a
// reason other than its own font-size (display, visibility, opacity, colour,
// hidden/aria-hidden, legacy patterns). Font-size is judged per text node by
// textFontSizeHidden, so a font-size:0 wrapper with readable children stays.
func hiddenExceptFontSize(n *html.Node) bool {
	if n == nil || n.Type != html.ElementNode {
		return false
	}
	style, ok := attrValue(n, "style")
	if !ok {
		return IsHiddenOrDeceptiveNode(n)
	}
	clone := *n // same parent/children pointers, read-only use
	clone.Attr = make([]html.Attribute, 0, len(n.Attr))
	for _, a := range n.Attr {
		if strings.EqualFold(a.Key, "style") {
			a.Val = stripFontSizeDeclarations(style)
		}
		clone.Attr = append(clone.Attr, a)
	}
	return IsHiddenOrDeceptiveNode(&clone)
}

// stripFontSizeDeclarations drops every font-size declaration from an inline
// style and keeps the rest verbatim.
func stripFontSizeDeclarations(style string) string {
	parts := strings.Split(stripCSSComments(style), ";")
	kept := parts[:0]
	for _, part := range parts {
		prop, _, _ := strings.Cut(part, ":")
		if strings.EqualFold(strings.TrimSpace(prop), "font-size") {
			continue
		}
		kept = append(kept, part)
	}
	return strings.Join(kept, ";")
}

// textFontSizeHidden reports whether text node t renders below 1px: the
// nearest absolute font-size declaration above it (px/pt/unitless, rem or a
// keyword), scaled by any em/% declarations in between, else the browser
// default. Unparseable values are ignored, the same as a browser would.
func textFontSizeHidden(t *html.Node) bool {
	if t == nil || t.Type != html.TextNode {
		return false
	}
	factor := 1.0
	for cur := t.Parent; cur != nil; cur = cur.Parent {
		if cur.Type != html.ElementNode {
			continue
		}
		value, ok := nodeDeclarations(cur)["font-size"]
		if !ok {
			continue
		}
		v := strings.ToLower(strings.TrimSpace(value))
		switch v {
		case "inherit", "unset":
			continue
		case "smaller":
			factor *= 0.83
			continue
		case "larger":
			factor *= 1.2
			continue
		}
		num := reCSSNumber.FindStringSubmatch(v)
		if num == nil {
			// An absolute keyword (small, medium ...) is always readable.
			return factor*defaultFontSizePx < 1
		}
		size, err := strconv.ParseFloat(num[1], 64)
		if err != nil {
			continue
		}
		switch num[2] {
		case "em":
			factor *= size
			continue
		case "%":
			factor *= size / 100
			continue
		case "rem":
			size *= defaultFontSizePx
		}
		return size*factor < 1
	}
	return factor*defaultFontSizePx < 1
}
