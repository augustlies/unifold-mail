package sanitizer

import (
	"fmt"
	"math/rand"
	"strings"
	"testing"

	"golang.org/x/net/html"
)

// Property-based tests for IsHiddenOrDeceptiveNode: text a human cannot see
// must be flagged however the declaration is spelled, text a human can see
// must not be, and no style string may crash the filter.

// hidingDeclarations each make an element unreadable when they are the
// effective declaration for their property.
var hidingDeclarations = []string{
	"display:none", "visibility:hidden", "opacity:0", "opacity:0.05", "font-size:0", "font-size:0px",
	"font-size:0.5px", "font-size:0em", "text-indent:-9999px", "opacity:0%",
}

// visibleDeclarations never hide text on their own.
var visibleDeclarations = []string{
	"font-weight:bold", "margin:0", "padding:4px 8px", "text-align:center", "width:100px", "display:block",
	"display:inline", "visibility:visible", "opacity:1", "font-size:14px", "border:1px solid #ccc", "line-height:1.5",
	"font-family:Arial, sans-serif", "color:#222", "background-color:#ffffff", "text-decoration:underline",
}

// spell writes a declaration with random case, spacing and !important.
func spell(r *rand.Rand, decl string, allowImportant bool) string {
	prop, value, _ := strings.Cut(decl, ":")
	prop = randomCase(r, prop)
	value = randomCase(r, value)
	gap := func() string { return pick(r, []string{"", " ", "  ", "\t", "\n"}) }
	out := gap() + prop + gap() + ":" + gap() + value + gap()
	if allowImportant && r.Intn(3) == 0 {
		out += pick(r, []string{"!important", " ! important", " !IMPORTANT"})
	}
	if r.Intn(5) == 0 {
		out = "/* c */" + out
	}
	return out
}

func elementWithStyle(t *testing.T, style string) *html.Node {
	t.Helper()
	node := &html.Node{Type: html.ElementNode, Data: "div"}
	node.Attr = []html.Attribute{{Key: "style", Val: style}}
	return node
}

// property of a property name: the prop part of "prop:value".
func propOf(decl string) string { p, _, _ := strings.Cut(decl, ":"); return p }

// P-STYLE-1: a hiding declaration is detected whatever its spelling (case,
// whitespace, comments, !important) and wherever it sits among harmless
// declarations, as long as no later declaration of the same property
// overrides it.
func TestPropertyStyleFilterFlagsHidingDeclarations(t *testing.T) {
	pbtCheck(t, "hiding flagged", 400, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		hide := pick(r, hidingDeclarations)
		parts := make([]string, 0, 8)
		for i, n := 0, r.Intn(6); i < n; i++ {
			v := pick(r, visibleDeclarations)
			if propOf(v) == propOf(hide) {
				continue // a later or earlier same-property declaration is a different property test
			}
			parts = append(parts, spell(r, v, true))
		}
		at := r.Intn(len(parts) + 1)
		parts = append(parts[:at], append([]string{spell(r, hide, true)}, parts[at:]...)...)
		style := strings.Join(parts, ";")
		if !IsHiddenOrDeceptiveNode(elementWithStyle(t, style)) {
			t.Logf("not flagged: %q", style)
			return false
		}
		return true
	})
}

// P-STYLE-2: harmless declarations alone never flag an element.
func TestPropertyStyleFilterKeepsVisibleText(t *testing.T) {
	pbtCheck(t, "visible kept", 400, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		parts := make([]string, 0, 8)
		seen := map[string]bool{}
		for i, n := 0, r.Intn(8); i < n; i++ {
			v := pick(r, visibleDeclarations)
			if seen[propOf(v)] {
				continue
			}
			seen[propOf(v)] = true
			parts = append(parts, spell(r, v, true))
		}
		style := strings.Join(parts, ";")
		if IsHiddenOrDeceptiveNode(elementWithStyle(t, style)) {
			t.Logf("false positive: %q", style)
			return false
		}
		return true
	})
}

// P-STYLE-3: the filter judges the declaration a browser finally applies. A
// hiding declaration followed by a visible one for the same property is not
// hidden; a visible !important declaration beats a later hiding one.
func TestPropertyStyleFilterLastEffectiveDeclarationWins(t *testing.T) {
	override := map[string]string{
		"display": "display:block", "visibility": "visibility:visible", "opacity": "opacity:1",
		"font-size": "font-size:14px", "text-indent": "text-indent:0",
	}
	pbtCheck(t, "last wins", 400, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		hide := pick(r, hidingDeclarations)
		show := override[propOf(hide)]
		var style string
		if r.Intn(2) == 0 {
			style = spell(r, hide, false) + ";" + spell(r, show, false) // later declaration wins
		} else {
			style = spell(r, show, false) + " !important;" + spell(r, hide, false) // important wins
		}
		if IsHiddenOrDeceptiveNode(elementWithStyle(t, style)) {
			t.Logf("override ignored: %q", style)
			return false
		}
		return true
	})
}

// P-STYLE-4: the hidden and aria-hidden attributes flag the node whatever
// the style says, aria-hidden values other than true do not, and non-element
// nodes are never flagged.
func TestPropertyStyleFilterAttributes(t *testing.T) {
	pbtCheck(t, "attributes", 300, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		style := spell(r, pick(r, visibleDeclarations), false)
		hiddenAttr := elementWithStyle(t, style)
		hiddenAttr.Attr = append(hiddenAttr.Attr, html.Attribute{Key: "hidden"})
		ariaTrue := elementWithStyle(t, style)
		ariaTrue.Attr = append(ariaTrue.Attr, html.Attribute{Key: "aria-hidden", Val: randomCase(r, pick(r, []string{"true", " true ", "TRUE"}))})
		ariaFalse := elementWithStyle(t, style)
		ariaFalse.Attr = append(ariaFalse.Attr, html.Attribute{Key: "aria-hidden", Val: pick(r, []string{"false", "", "0", "yes"})})
		return IsHiddenOrDeceptiveNode(hiddenAttr) && IsHiddenOrDeceptiveNode(ariaTrue) &&
			!IsHiddenOrDeceptiveNode(ariaFalse) && !IsHiddenOrDeceptiveNode(nil) &&
			!IsHiddenOrDeceptiveNode(&html.Node{Type: html.TextNode, Data: style}) &&
			!IsHiddenOrDeceptiveNode(&html.Node{Type: html.CommentNode, Data: style})
	})
}

// P-STYLE-5: arbitrary style strings (random bytes, truncated declarations,
// unbalanced comments and parentheses) never panic, and cheap invariants hold:
// appending a visible-only suffix to a style never un-hides a node (each
// effective declaration for the hiding properties is unchanged).
func TestPropertyStyleFilterNeverPanicsOnJunk(t *testing.T) {
	junkParts := []string{
		"color:", ";;;", ":::", "rgb(", "rgba(1,2", "#", "#12", "/*", "*/", "/* x", "!important", "! important !", "url(", "var(--x)",
		"calc(1px + 2", "\\", "\x00", "display", "opacity:.", "opacity:-1", "font-size:1e999px", "font-size:NaN", "background:", "color:#ggg",
		"text-indent:-", "text-indent:-99", "visibility:", "}", "{", "\"", "'", "中文",
	}
	pbtCheck(t, "junk", 500, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		var style string
		if r.Intn(3) == 0 {
			raw := make([]byte, r.Intn(200))
			r.Read(raw)
			style = string(raw)
		} else {
			var b strings.Builder
			for i, n := 0, r.Intn(12); i < n; i++ {
				b.WriteString(pick(r, junkParts))
				if r.Intn(2) == 0 {
					b.WriteString(pick(r, visibleDeclarations))
				}
				if r.Intn(2) == 0 {
					b.WriteString(";")
				}
			}
			style = b.String()
		}
		before := IsHiddenOrDeceptiveNode(elementWithStyle(t, style))
		if !before {
			return true
		}
		// Appending visible declarations for properties that do not matter must not un-hide.
		suffix := ";" + fmt.Sprintf("%s;%s", pick(r, []string{"margin:0", "padding:1px", "font-weight:bold"}), "text-align:left")
		return IsHiddenOrDeceptiveNode(elementWithStyle(t, style+suffix))
	})
}
