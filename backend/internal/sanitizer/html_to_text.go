package sanitizer

import (
	"strings"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

// MaxSanitizedTextBytes is the hard cap on the sanitized plain text of a
// single email (UTF-8 bytes). Anything beyond it is dropped: no channel can
// ever read it. Truncation happens on a rune boundary so multi-byte CJK text
// is never cut in half.
const MaxSanitizedTextBytes = 64 * 1024

// droppedElements are stripped with their whole subtree: they either execute
// code, carry styling the reader never sees, or hold no human-readable text.
var droppedElements = map[atom.Atom]bool{
	atom.Script:   true,
	atom.Style:    true,
	atom.Iframe:   true,
	atom.Object:   true,
	atom.Embed:    true, // <embed> has no dedicated atom in some versions
	atom.Noscript: true,
	atom.Template: true,
	atom.Svg:      true,
	atom.Form:     true,
}

// blockElements force a line break before and after their rendered text.
var blockElements = map[atom.Atom]bool{
	atom.Address: true, atom.Article: true, atom.Aside: true, atom.Blockquote: true,
	atom.Details: true, atom.Div: true, atom.Dd: true, atom.Dl: true, atom.Dt: true,
	atom.Fieldset: true, atom.Figcaption: true, atom.Figure: true, atom.Footer: true,
	atom.H1: true, atom.H2: true, atom.H3: true, atom.H4: true, atom.H5: true,
	atom.H6: true, atom.Header: true, atom.Hgroup: true, atom.Hr: true,
	atom.Li: true, atom.Main: true, atom.Nav: true, atom.Ol: true, atom.P: true,
	atom.Pre: true, atom.Section: true, atom.Table: true, atom.Ul: true,
	atom.Tr: true, atom.Thead: true, atom.Tbody: true, atom.Tfoot: true,
}

// SanitizeHTMLToText walks the DOM of rawHTML, drops every dangerous element,
// HTML comment and hidden/deceptive subtree, and renders the remaining visible
// nodes as structured plain text (block breaks, "- " list items, readable
// tables, links keep both text and URL). Malformed HTML never panics; the
// parser is tolerant by design. The result is at most MaxSanitizedTextBytes.
func SanitizeHTMLToText(rawHTML string) (cleanText string, strippedCount int) {
	return sanitizeHTML(rawHTML, renderer{hidden: IsHiddenOrDeceptiveNode, textHidden: textColorHidden})
}

// SanitizeHTMLToRenderedText renders every piece of text that might reach the
// recipient's screen, for outbound approval (body comparison, reviewer text
// and preview). It is the opposite of SanitizeHTMLToText: nothing is dropped
// because of styling or ARIA (aria-hidden, hidden, display:none, transparent
// or same-colour text, tiny font-size, low opacity all stay), so no CSS trick
// can hide text from the reviewer. Only non-text markup (script, style,
// iframe, ... and comments) is removed.
func SanitizeHTMLToRenderedText(rawHTML string) string {
	text, _ := sanitizeHTML(rawHTML, renderer{hidden: neverHidden, textHidden: neverHidden})
	return text
}

func neverHidden(*html.Node) bool { return false }

// sanitizeHTML renders rawHTML as plain text with the hidden-node rules of r.
func sanitizeHTML(rawHTML string, r renderer) (cleanText string, strippedCount int) {
	defer func() {
		// html.Parse does not panic on any input we know of, but a broken
		// body must never take the mail pipeline down.
		if r := recover(); r != nil {
			cleanText = ""
			strippedCount = 0
		}
	}()
	nodes, err := html.ParseFragment(strings.NewReader(rawHTML), &html.Node{
		Type: html.ElementNode, Data: "body", DataAtom: atom.Body,
	})
	if err != nil {
		return "", 0
	}
	var b strings.Builder
	r.b = &b
	for _, n := range nodes {
		strippedCount += r.node(n)
	}
	text := strings.TrimSpace(collapseBlank(b.String()))
	return truncateUTF8(text, MaxSanitizedTextBytes), strippedCount
}

// renderer carries the output buffer and the hidden-node rules of one run:
// hidden drops an element subtree, textHidden drops a single text node.
type renderer struct {
	b          *strings.Builder
	hidden     func(*html.Node) bool
	textHidden func(*html.Node) bool
}

// node appends the readable form of n (and its subtree) to the buffer and
// returns how many dangerous or hidden subtrees were stripped below it.
func (r renderer) node(n *html.Node) int {
	b := r.b
	switch n.Type {
	case html.CommentNode, html.DoctypeNode:
		return 1
	case html.ElementNode:
		if isDroppedElement(n) || r.hidden(n) {
			return 1
		}
		return r.element(n)
	case html.TextNode:
		// An ancestor with an invisible colour is kept when a descendant
		// re-declares its colour; its own text is still unreadable.
		if r.textHidden(n) {
			if strings.TrimSpace(n.Data) == "" {
				return 0
			}
			return 1
		}
		b.WriteString(decodeEntities(n.Data))
		return 0
	default:
		return 0
	}
}

// isDroppedElement reports whether n is one of the elements whose whole
// subtree is removed (script/style/iframe/object/embed/noscript/template/svg/form).
func isDroppedElement(n *html.Node) bool {
	if droppedElements[n.DataAtom] {
		return true
	}
	// <embed> and unknown-but-dangerous tags by name, case-insensitive.
	switch strings.ToLower(n.Data) {
	case "embed", "script", "style", "iframe", "object", "noscript", "template", "svg", "form":
		return true
	}
	return false
}

// element renders an element that survived the drop checks.
func (r renderer) element(n *html.Node) int {
	b := r.b
	stripped := 0
	switch {
	case n.DataAtom == atom.Br:
		b.WriteString("\n")
		return r.children(n)
	case n.DataAtom == atom.Li:
		b.WriteString("\n- ")
		return r.children(n)
	case n.DataAtom == atom.A:
		stripped += r.children(n)
		if href, ok := attrValue(n, "href"); ok && href != "" && !strings.EqualFold(href, "#") {
			b.WriteString(" (" + href + ")")
		}
		return stripped
	case n.DataAtom == atom.Tr:
		b.WriteString("\n")
		stripped += r.tableRow(n)
		return stripped
	case n.DataAtom == atom.Td || n.DataAtom == atom.Th:
		stripped += r.children(n)
		b.WriteString(" | ")
		return stripped
	case blockElements[n.DataAtom]:
		b.WriteString("\n")
		stripped += r.children(n)
		b.WriteString("\n")
		return stripped
	default:
		return r.children(n)
	}
}

// children renders every child of n in order.
func (r renderer) children(n *html.Node) int {
	stripped := 0
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		stripped += r.node(c)
	}
	return stripped
}

// tableRow renders the cells of a table row separated by " | ".
func (r renderer) tableRow(tr *html.Node) int {
	b := r.b
	stripped := 0
	for c := tr.FirstChild; c != nil; c = c.NextSibling {
		if c.Type != html.ElementNode || (c.DataAtom != atom.Td && c.DataAtom != atom.Th) {
			stripped += r.node(c)
			continue
		}
		stripped += r.children(c)
		b.WriteString(" | ")
	}
	return stripped
}

// decodeEntities turns the parser-decoded text back into plain runes and
// removes control characters that would confuse a text consumer.
func decodeEntities(s string) string {
	s = strings.Map(func(r rune) rune {
		if r < 0x20 && r != '\n' && r != '\t' {
			return -1
		}
		return r
	}, s)
	return strings.ReplaceAll(s, "\t", " ")
}

// collapseBlank squashes runs of 3+ newlines (with blank lines) into one.
func collapseBlank(s string) string {
	lines := strings.Split(s, "\n")
	out := make([]string, 0, len(lines))
	blank := 0
	for _, ln := range lines {
		if strings.TrimSpace(ln) == "" {
			blank++
			continue
		}
		if blank > 0 && len(out) > 0 {
			out = append(out, "")
		}
		blank = 0
		out = append(out, strings.TrimSpace(ln))
	}
	return strings.Join(out, "\n")
}

// truncateUTF8 cuts s to at most limit bytes without splitting a rune.
func truncateUTF8(s string, limit int) string {
	if len(s) <= limit {
		return s
	}
	cut := limit
	// Walk back off any partial multi-byte rune so we cut on a rune boundary.
	for cut > 0 && (s[cut]&0xC0) == 0x80 {
		cut--
	}
	if cut == 0 {
		return ""
	}
	return s[:cut]
}
