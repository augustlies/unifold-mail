package sanitizer

import (
	"strings"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

// MaxOutgoingHTMLBytes caps the HTML body of one outgoing message. Callers
// reject larger bodies with a 400 before cleaning; CleanOutgoingHTML itself
// truncates anything beyond it (on a rune boundary) as a last line of defence.
const MaxOutgoingHTMLBytes = 2 << 20

// outgoingMaxDepth stops pathological nesting: deeper subtrees are dropped.
const outgoingMaxDepth = 256

// outgoingAllowed is the tag whitelist of outgoing mail. Any other element
// loses its wrapper but keeps its (cleaned) children.
var outgoingAllowed = map[atom.Atom]bool{
	atom.P: true, atom.Br: true, atom.Div: true, atom.Span: true, atom.B: true,
	atom.Strong: true, atom.I: true, atom.Em: true, atom.U: true, atom.S: true,
	atom.Blockquote: true, atom.Ul: true, atom.Ol: true, atom.Li: true, atom.A: true,
	atom.H1: true, atom.H2: true, atom.H3: true, atom.Pre: true, atom.Code: true,
	atom.Hr: true, atom.Table: true, atom.Thead: true, atom.Tbody: true, atom.Tr: true,
	atom.Td: true, atom.Th: true, atom.Img: true, atom.Font: true,
}

// outgoingVoid are the whitelisted elements written without a closing tag.
var outgoingVoid = map[atom.Atom]bool{atom.Br: true, atom.Hr: true, atom.Img: true}

// outgoingDropped lose their whole subtree, text included.
var outgoingDropped = map[string]bool{
	"script": true, "style": true, "iframe": true, "object": true, "embed": true,
	"form": true, "noscript": true, "template": true, "svg": true, "math": true,
	"title": true, "frame": true, "frameset": true, "applet": true, "head": true,
	"link": true, "meta": true, "base": true,
}

// CleanOutgoingHTML reduces the HTML body of a message the user is about to
// send to a small formatting whitelist: no scripts, event handlers, frames,
// forms, javascript: links or CSS that can load resources or overlay the
// page. Non-whitelisted tags are unwrapped (their text stays); script, style,
// iframe, object, embed and form are removed together with their content.
// Malformed HTML never panics; on a parser failure the result is the escaped
// input text so nothing executable can slip through.
func CleanOutgoingHTML(raw string) (clean string) {
	raw = truncateUTF8(raw, MaxOutgoingHTMLBytes)
	defer func() {
		if r := recover(); r != nil {
			clean = html.EscapeString(raw)
		}
	}()
	nodes, err := html.ParseFragment(strings.NewReader(raw), &html.Node{
		Type: html.ElementNode, Data: "body", DataAtom: atom.Body,
	})
	if err != nil {
		return html.EscapeString(raw)
	}
	var b strings.Builder
	for _, n := range nodes {
		writeOutgoingNode(&b, n, 0)
	}
	return strings.TrimSpace(b.String())
}

func writeOutgoingNode(b *strings.Builder, n *html.Node, depth int) {
	if depth > outgoingMaxDepth {
		return
	}
	switch n.Type {
	case html.TextNode:
		b.WriteString(html.EscapeString(n.Data))
		return
	case html.ElementNode:
	case html.DocumentNode:
		writeOutgoingChildren(b, n, depth)
		return
	default: // comments, doctypes, raw nodes
		return
	}
	if outgoingDropped[strings.ToLower(n.Data)] {
		return
	}
	if n.Namespace != "" || !outgoingAllowed[n.DataAtom] {
		writeOutgoingChildren(b, n, depth)
		return
	}
	b.WriteByte('<')
	b.WriteString(n.DataAtom.String())
	for _, attr := range n.Attr {
		if value, ok := outgoingAttr(n.DataAtom, attr); ok {
			b.WriteByte(' ')
			b.WriteString(attr.Key)
			b.WriteString(`="`)
			b.WriteString(html.EscapeString(value))
			b.WriteByte('"')
		}
	}
	b.WriteByte('>')
	if outgoingVoid[n.DataAtom] {
		return
	}
	writeOutgoingChildren(b, n, depth)
	b.WriteString("</")
	b.WriteString(n.DataAtom.String())
	b.WriteByte('>')
}

func writeOutgoingChildren(b *strings.Builder, n *html.Node, depth int) {
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		writeOutgoingNode(b, c, depth+1)
	}
}

// outgoingAttr returns the value to keep for attr on tag, or false to drop it.
func outgoingAttr(tag atom.Atom, attr html.Attribute) (string, bool) {
	if attr.Namespace != "" {
		return "", false
	}
	key := strings.ToLower(attr.Key)
	switch {
	case key == "style":
		style := cleanOutgoingStyle(attr.Val)
		return style, style != ""
	case key == "dir":
		switch v := strings.ToLower(strings.TrimSpace(attr.Val)); v {
		case "ltr", "rtl", "auto":
			return v, true
		}
		return "", false
	case tag == atom.A && key == "href":
		return outgoingURL(attr.Val, "http://", "https://", "mailto:")
	case tag == atom.Img && key == "src":
		return outgoingURL(attr.Val, "http://", "https://", "cid:")
	case tag == atom.Img && (key == "alt" || key == "width" || key == "height"):
		return attr.Val, true
	case (tag == atom.Td || tag == atom.Th) && (key == "colspan" || key == "rowspan"):
		return attr.Val, true
	}
	return "", false
}

// outgoingURL keeps a URL only when it starts with one of the allowed schemes.
// Control characters (which browsers silently strip, e.g. "java\tscript:")
// reject the URL outright.
func outgoingURL(raw string, schemes ...string) (string, bool) {
	value := strings.TrimSpace(raw)
	if value == "" || strings.IndexFunc(value, isControlRune) >= 0 {
		return "", false
	}
	lower := strings.ToLower(value)
	for _, scheme := range schemes {
		if strings.HasPrefix(lower, scheme) && len(value) > len(scheme) {
			return value, true
		}
	}
	return "", false
}

func isControlRune(r rune) bool { return r < 0x20 || r == 0x7f }

// outgoingStyleBanned are substrings (lower case, whitespace removed) that drop
// a whole declaration: resource loading, script hooks and CSS escapes or
// comments that could hide either.
var outgoingStyleBanned = []string{
	"expression(", "url(", "behavior", "-moz-binding", "javascript:", "vbscript:",
	"@import", "\\", "/*", "*/", "<", ">",
}

// cleanOutgoingStyle keeps the harmless declarations of a style attribute.
func cleanOutgoingStyle(style string) string {
	var kept []string
	for _, decl := range strings.Split(style, ";") {
		name, value, ok := strings.Cut(decl, ":")
		name = strings.ToLower(strings.TrimSpace(name))
		value = strings.TrimSpace(value)
		if !ok || !isCSSPropertyName(name) || value == "" || strings.ContainsAny(decl, "\x00\x7f") {
			continue
		}
		compact := strings.ToLower(strings.Join(strings.Fields(decl), ""))
		if containsAny(compact, outgoingStyleBanned) {
			continue
		}
		if name == "position" {
			v := strings.ToLower(value)
			if strings.HasPrefix(v, "fixed") || strings.HasPrefix(v, "absolute") {
				continue
			}
		}
		kept = append(kept, name+": "+value)
	}
	return strings.Join(kept, "; ")
}

func isCSSPropertyName(name string) bool {
	if name == "" {
		return false
	}
	for _, r := range name {
		if (r < 'a' || r > 'z') && r != '-' {
			return false
		}
	}
	return true
}

func containsAny(s string, subs []string) bool {
	for _, sub := range subs {
		if strings.Contains(s, sub) {
			return true
		}
	}
	return false
}
