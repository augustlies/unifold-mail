package sanitizer

import (
	"bytes"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/net/html"
)

var reURLOnly = regexp.MustCompile(`(?i)^(https?://|www\.)\S+$`)

var skipExtractTags = map[string]bool{
	"head": true, "script": true, "style": true, "noscript": true,
	"template": true, "title": true, "textarea": true, "select": true,
	"option": true, "svg": true, "math": true,
	"code": true, "kbd": true, "samp": true, "var": true,
}

var dangerousRenderTags = map[string]bool{
	"script": true, "iframe": true, "object": true, "embed": true,
	"form": true, "base": true, "link": true, "meta": true,
	"svg": true, "math": true,
}

type textSlot struct {
	node     *html.Node
	leading  string
	trailing string
}

// SegmentDoc holds a parsed HTML document and the ordered list of visible,
// translatable text nodes extracted from its body.
type SegmentDoc struct {
	root  *html.Node
	body  *html.Node
	slots []textSlot
}

// ExtractSegments parses rawHTML and collects visible, translatable text
// segments from its body up to maxSegments and maxRunes.
func ExtractSegments(rawHTML string, maxSegments, maxRunes int) (*SegmentDoc, []string) {
	root, err := html.Parse(strings.NewReader(rawHTML))
	if err != nil || root == nil {
		return &SegmentDoc{}, nil
	}
	body := findBodyNode(root)
	start := body
	if start == nil {
		start = root
	}

	doc := &SegmentDoc{root: root, body: body}
	var segments []string
	totalRunes := 0
	stopped := false

	var walk func(n *html.Node)
	walk = func(n *html.Node) {
		if stopped || n == nil {
			return
		}
		if n.Type == html.ElementNode {
			tag := strings.ToLower(n.Data)
			if skipExtractTags[tag] || hasHiddenAttr(n) || hiddenExceptFontSize(n) {
				return
			}
		}
		if n.Type == html.TextNode {
			if textFontSizeHidden(n) { // font-size is inherited: judge the text, not the layout cell
				return
			}
			leading, core, trailing := splitSurroundingSpace(n.Data)
			if isTranslatableSegment(core) {
				rc := utf8.RuneCountInString(core)
				if (maxSegments > 0 && len(segments) >= maxSegments) ||
					(maxRunes > 0 && totalRunes+rc > maxRunes) {
					stopped = true
					return
				}
				doc.slots = append(doc.slots, textSlot{node: n, leading: leading, trailing: trailing})
				segments = append(segments, core)
				totalRunes += rc
			}
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
			if stopped {
				return
			}
		}
	}

	walk(start)
	return doc, segments
}

// Replace updates the i-th extracted text node with translated text while
// preserving the original leading and trailing whitespace.
func (d *SegmentDoc) Replace(i int, text string) {
	if d == nil || i < 0 || i >= len(d.slots) {
		return
	}
	slot := d.slots[i]
	if slot.node == nil {
		return
	}
	slot.node.Data = slot.leading + strings.TrimSpace(text) + slot.trailing
}

// Render sanitizes the document tree and renders the body inner HTML.
func (d *SegmentDoc) Render() string {
	if d == nil || d.root == nil {
		return ""
	}
	target := d.body
	if target == nil {
		target = d.root
	}
	sanitizeForRender(target)

	var buf bytes.Buffer
	for c := target.FirstChild; c != nil; c = c.NextSibling {
		_ = html.Render(&buf, c)
	}
	return buf.String()
}

// PlainSegments splits plain-text email content by blank lines and returns
// translatable paragraphs up to maxSegments and maxRunes.
func PlainSegments(text string, maxSegments, maxRunes int) []string {
	parts, _ := splitPlainParagraphs(text)
	var out []string
	totalRunes := 0
	for _, p := range parts {
		if !isTranslatableSegment(p.core) {
			continue
		}
		rc := utf8.RuneCountInString(p.core)
		if (maxSegments > 0 && len(out) >= maxSegments) ||
			(maxRunes > 0 && totalRunes+rc > maxRunes) {
			break
		}
		out = append(out, p.core)
		totalRunes += rc
	}
	return out
}

// JoinPlainSegments replaces translatable paragraphs in original with
// translated items while preserving the original line-break structure.
func JoinPlainSegments(original string, translated []string) string {
	parts, seps := splitPlainParagraphs(original)
	if len(parts) == 0 {
		return original
	}
	var b strings.Builder
	ti := 0
	for i, p := range parts {
		if i > 0 && i-1 < len(seps) {
			b.WriteString(seps[i-1])
		}
		if isTranslatableSegment(p.core) && ti < len(translated) {
			b.WriteString(p.leading)
			b.WriteString(strings.TrimSpace(translated[ti]))
			b.WriteString(p.trailing)
			ti++
		} else {
			b.WriteString(p.raw)
		}
	}
	if len(seps) >= len(parts) {
		b.WriteString(seps[len(parts)-1])
	}
	return b.String()
}

type plainPart struct {
	raw      string
	leading  string
	core     string
	trailing string
}

func splitPlainParagraphs(text string) ([]plainPart, []string) {
	if text == "" {
		return nil, nil
	}
	lines := strings.SplitAfter(text, "\n")
	var parts []plainPart
	var seps []string
	var cur strings.Builder
	var sep strings.Builder
	inSep := false

	flushCur := func() {
		raw := cur.String()
		if raw == "" {
			return
		}
		l, c, t := splitSurroundingSpace(raw)
		parts = append(parts, plainPart{raw: raw, leading: l, core: c, trailing: t})
		cur.Reset()
	}

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || isNonTranslatablePlainLine(trimmed) {
			if cur.Len() > 0 {
				flushCur()
				inSep = true
			}
			if inSep || len(parts) == 0 {
				sep.WriteString(line)
			}
		} else {
			if inSep {
				seps = append(seps, sep.String())
				sep.Reset()
				inSep = false
			} else if len(parts) == 0 && sep.Len() > 0 {
				parts = append(parts, plainPart{raw: sep.String()})
				seps = append(seps, "")
				sep.Reset()
			}
			cur.WriteString(line)
		}
	}
	flushCur()
	if sep.Len() > 0 {
		seps = append(seps, sep.String())
	}
	return parts, seps
}

func hasHiddenAttr(n *html.Node) bool {
	for _, a := range n.Attr {
		key := strings.ToLower(a.Key)
		if key == "hidden" || (key == "aria-hidden" && strings.EqualFold(strings.TrimSpace(a.Val), "true")) {
			return true
		}
	}
	return false
}

func isNonTranslatablePlainLine(trimmed string) bool {
	if reURLOnly.MatchString(trimmed) {
		return true
	}
	for _, r := range trimmed {
		if unicode.IsLetter(r) {
			return false
		}
	}
	return true
}

func findBodyNode(n *html.Node) *html.Node {
	if n == nil {
		return nil
	}
	if n.Type == html.ElementNode && strings.EqualFold(n.Data, "body") {
		return n
	}
	for c := n.FirstChild; c != nil; c = c.NextSibling {
		if found := findBodyNode(c); found != nil {
			return found
		}
	}
	return nil
}

func splitSurroundingSpace(s string) (leading, core, trailing string) {
	trimmedLeft := strings.TrimLeftFunc(s, unicode.IsSpace)
	leading = s[:len(s)-len(trimmedLeft)]
	core = strings.TrimRightFunc(trimmedLeft, unicode.IsSpace)
	trailing = trimmedLeft[len(core):]
	return leading, core, trailing
}

func isTranslatableSegment(core string) bool {
	if core == "" || reURLOnly.MatchString(core) {
		return false
	}
	hasLetter := false
	allAlnum := true
	runeCount := 0
	for _, r := range core {
		runeCount++
		if unicode.IsLetter(r) {
			hasLetter = true
		} else if !unicode.IsDigit(r) {
			allAlnum = false
		}
	}
	return hasLetter && !(allAlnum && runeCount >= 20)
}

func sanitizeForRender(root *html.Node) {
	if root == nil {
		return
	}
	var next *html.Node
	for c := root.FirstChild; c != nil; c = next {
		next = c.NextSibling
		if c.Type != html.ElementNode {
			continue
		}
		tag := strings.ToLower(c.Data)
		if dangerousRenderTags[tag] {
			root.RemoveChild(c)
			continue
		}
		cleanElementAttrs(c, tag)
		sanitizeForRender(c)
	}
}

func cleanElementAttrs(n *html.Node, tag string) {
	if len(n.Attr) == 0 {
		return
	}
	kept := n.Attr[:0]
	for _, a := range n.Attr {
		key := strings.ToLower(a.Key)
		if strings.HasPrefix(key, "on") || ((key == "href" || key == "src") && isDangerousURI(a.Val, tag == "img" && key == "src")) {
			continue
		}
		kept = append(kept, a)
	}
	n.Attr = kept
}

func isDangerousURI(raw string, allowDataImage bool) bool {
	cleaned := strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || unicode.IsControl(r) {
			return -1
		}
		return unicode.ToLower(r)
	}, raw)
	if strings.HasPrefix(cleaned, "javascript:") || strings.HasPrefix(cleaned, "vbscript:") {
		return true
	}
	return strings.HasPrefix(cleaned, "data:") && !(allowDataImage && strings.HasPrefix(cleaned, "data:image/"))
}
