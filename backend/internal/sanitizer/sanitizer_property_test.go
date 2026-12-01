package sanitizer

import (
	"fmt"
	"math/rand"
	"strings"
	"testing"
	"testing/quick"
	"unicode/utf8"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

// Property-based tests for the HTML sanitizers. Every property takes a seed
// and builds its input from a math/rand source, so a failure prints the seed
// that reproduces it. testing/quick runs with a fixed Rand: fully
// deterministic.

const pbtSeed = 20260131

func pbtCheck(t *testing.T, name string, maxCount int, prop any) {
	t.Helper()
	cfg := &quick.Config{MaxCount: maxCount, Rand: rand.New(rand.NewSource(pbtSeed))}
	if err := quick.Check(prop, cfg); err != nil {
		t.Errorf("%s: %v", name, err)
	}
}

func pick[T any](r *rand.Rand, items []T) T { return items[r.Intn(len(items))] }

// randomCase flips the case of each letter at random (ScRiPt).
func randomCase(r *rand.Rand, s string) string {
	b := []byte(s)
	for i, c := range b {
		if r.Intn(2) == 0 && c >= 'a' && c <= 'z' {
			b[i] = c - 32
		}
	}
	return string(b)
}

// hostileOutgoingFragments are building blocks for CleanOutgoingHTML inputs:
// script vectors, event handlers, dangerous URL schemes (plain, mixed-case,
// entity-encoded, control-character split), CSS that loads resources or
// overlays the page, parser confusion and harmless formatting.
var hostileOutgoingFragments = []string{
	`<script>alert(1)</script>`, `<SCRIPT SRC=//evil.example/x.js></SCRIPT>`, `<scr<script>ipt>alert(1)</scr</script>ipt>`,
	`<iframe src="javascript:alert(1)"></iframe>`, `<object data="x"></object>`, `<embed src="x">`,
	`<style>@import 'https://evil.example/x.css'; body{background:url(x)}</style>`,
	`<img src=x onerror=alert(1)>`, `<IMG SRC="jAvAsCrIpT:alert(1)">`, `<img src="cid:logo" alt="logo" width="10" height="10">`,
	`<img src="data:image/svg+xml;base64,PHN2Zz4=">`, `<img src="https://ok.example/a.png" onload="x()">`,
	`<a href="javascript:alert(1)">x</a>`, `<a href="  JaVaScRiPt:alert(1)">x</a>`, `<a href="java&#9;script:alert(1)">x</a>`,
	`<a href="&#106;avascript:alert(1)">x</a>`, `<a href="&#x6A;avascript&colon;alert(1)">x</a>`, "<a href=\"java\nscript:alert(1)\">x</a>",
	`<a href="data:text/html;base64,PHNjcmlwdD4=">x</a>`, `<a href="vbscript:msgbox(1)">x</a>`, `<a href="//evil.example">x</a>`,
	`<a href="https://ok.example/" onclick="x()" target=_blank>ok</a>`, `<a href="mailto:a@b.example">mail</a>`,
	`<p onclick="x()" style="background:url(javascript:alert(1))">p</p>`, `<div style="width:expression(alert(1))">d</div>`,
	`<span style="x:\65xpression(1);color:red">s</span>`, `<div style="behavior:url(x.htc)">b</div>`, `<div style="-moz-binding:url(x)">m</div>`,
	`<div style="background:/**/url(x)">c</div>`, `<td style="position:fixed;top:0">t</td>`, `<div style="position: ABSOLUTE">a</div>`,
	`<div style="color:red;font-weight:bold">ok</div>`, `<div style="@import 'x'">i</div>`, `<div style="color:red;;;:::;">junk</div>`,
	`<svg onload=alert(1)><circle/></svg>`, `<math><mi xlink:href="javascript:alert(1)">x</mi></math>`, `<body onload=alert(1)>`,
	`<form action="https://evil.example"><input name=x></form>`, `<meta http-equiv="refresh" content="0;url=javascript:alert(1)">`,
	`<base href="https://evil.example/">`, `<link rel=stylesheet href="https://evil.example/x.css">`,
	`<b onmouseover=alert(1)>b</b>`, `<div OnClIcK="x()" onfocus=y()>d</div>`, `<font face="x" onclick=z()>f</font>`,
	`<table><tr><td colspan="2" onclick=x>c</td></tr></table>`, `<td colspan="2" rowspan=3>c</td>`,
	`<p dir="rtl">r</p>`, `<p dir="javascript:x">r</p>`, `<template><script>alert(1)</script></template>`, `<noscript><img src=x onerror=alert(1)></noscript>`,
	`<title><script>x</script></title>`, `<textarea></textarea><script>alert(1)</script>`, `<xmp><script>alert(1)</script></xmp>`,
	`<!-- <script>alert(1)</script> -->`, `<![CDATA[<script>alert(1)</script>]]>`, `<?php echo 1 ?>`, `<!DOCTYPE html>`,
	`&lt;script&gt;alert(1)&lt;/script&gt;`, `&#60;script&#62;`, `<`, `>`, `</div>`, `</p>`, `<<`, `"`, `'`, `&`, "\x00", "\u202e",
	`<h1>Title</h1>`, `<blockquote><p>q</p></blockquote>`, `<ul><li>one</li><li>two</li></ul>`, `<pre><code>x &lt; y</code></pre>`,
	`plain text`, `中文文本`, ` `, "\n",
}

func randomOutgoingHTML(r *rand.Rand) string {
	var b strings.Builder
	for i, n := 0, 1+r.Intn(12); i < n; i++ {
		f := pick(r, hostileOutgoingFragments)
		if r.Intn(3) == 0 {
			f = randomCase(r, f)
		}
		b.WriteString(f)
		if r.Intn(8) == 0 { // random attribute-like noise, including on* handlers
			fmt.Fprintf(&b, `<div on%c%c%c="x" id=a%d>`, 'a'+r.Intn(26), 'a'+r.Intn(26), 'a'+r.Intn(26), r.Intn(100))
		}
	}
	return b.String()
}

// outgoingTags and outgoingAttrs restate the documented whitelist of
// CleanOutgoingHTML independently of the implementation.
var (
	outgoingTags = map[string]bool{
		"p": true, "br": true, "div": true, "span": true, "b": true, "strong": true, "i": true, "em": true,
		"u": true, "s": true, "blockquote": true, "ul": true, "ol": true, "li": true, "a": true, "h1": true,
		"h2": true, "h3": true, "pre": true, "code": true, "hr": true, "table": true, "thead": true,
		"tbody": true, "tr": true, "td": true, "th": true, "img": true, "font": true,
	}
	outgoingAttrNames = map[string]bool{
		"style": true, "dir": true, "href": true, "src": true, "alt": true,
		"width": true, "height": true, "colspan": true, "rowspan": true,
	}
	forbiddenStyleTokens = []string{
		"expression(", "url(", "behavior", "-moz-binding", "javascript:", "vbscript:", "@import", "\\", "/*",
	}
)

// outgoingViolation parses cleaned output and returns a description of the
// first executable or non-whitelisted construct, or "" when it is clean.
func outgoingViolation(clean string) string {
	if lower := strings.ToLower(clean); strings.Contains(lower, "<script") || strings.Contains(lower, "<iframe") ||
		strings.Contains(lower, "<style") || strings.Contains(lower, "<object") || strings.Contains(lower, "<embed") {
		return "raw dangerous tag in output"
	}
	nodes, err := html.ParseFragment(strings.NewReader(clean), &html.Node{
		Type: html.ElementNode, Data: "body", DataAtom: atom.Body,
	})
	if err != nil {
		return "output does not parse: " + err.Error()
	}
	var walk func(n *html.Node) string
	walk = func(n *html.Node) string {
		if n.Type == html.CommentNode {
			return "comment survived"
		}
		if n.Type == html.ElementNode {
			if !outgoingTags[n.Data] {
				return "non-whitelisted element <" + n.Data + ">"
			}
			for _, a := range n.Attr {
				key := strings.ToLower(a.Key)
				if strings.HasPrefix(key, "on") || !outgoingAttrNames[key] {
					return "non-whitelisted attribute " + key
				}
				val := strings.ToLower(strings.TrimSpace(a.Val))
				switch {
				case key == "href" && !hasAnyPrefix(val, "http://", "https://", "mailto:"):
					return "href with scheme outside http/https/mailto: " + a.Val
				case key == "src" && !hasAnyPrefix(val, "http://", "https://", "cid:"):
					return "src with scheme outside http/https/cid: " + a.Val
				case key == "style":
					compact := strings.Join(strings.Fields(val), "")
					for _, tok := range forbiddenStyleTokens {
						if strings.Contains(compact, tok) {
							return "style contains " + tok + ": " + a.Val
						}
					}
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			if v := walk(c); v != "" {
				return v
			}
		}
		return ""
	}
	for _, n := range nodes {
		if v := walk(n); v != "" {
			return v
		}
	}
	return ""
}

func hasAnyPrefix(s string, prefixes ...string) bool {
	for _, p := range prefixes {
		if strings.HasPrefix(s, p) {
			return true
		}
	}
	return false
}

// P-SAN-1: whatever hostile HTML-ish input is given, CleanOutgoingHTML output
// contains only whitelisted elements and attributes, no event handlers, only
// http/https/mailto links, only http/https/cid images and no resource-loading
// CSS. It never panics.
func TestPropertyCleanOutgoingHTMLNeverEmitsExecutableMarkup(t *testing.T) {
	pbtCheck(t, "outgoing safe", 300, func(seed int64) bool {
		in := randomOutgoingHTML(rand.New(rand.NewSource(seed)))
		out := CleanOutgoingHTML(in)
		if v := outgoingViolation(out); v != "" {
			t.Logf("input:  %q\noutput: %q\nviolation: %s", in, out, v)
			return false
		}
		return true
	})
}

// P-SAN-2: CleanOutgoingHTML is idempotent: cleaning already-clean output
// changes nothing, so a message can be re-saved or re-sent without drift.
func TestPropertyCleanOutgoingHTMLIdempotent(t *testing.T) {
	pbtCheck(t, "outgoing idempotent", 300, func(seed int64) bool {
		in := randomOutgoingHTML(rand.New(rand.NewSource(seed)))
		once := CleanOutgoingHTML(in)
		twice := CleanOutgoingHTML(once)
		if once != twice {
			t.Logf("input: %q\nonce:  %q\ntwice: %q", in, once, twice)
			return false
		}
		return true
	})
}

// P-SAN-3: markup-free text survives CleanOutgoingHTML unchanged (modulo outer
// whitespace), and text containing HTML metacharacters comes back as text:
// unescaping the output yields the original characters.
func TestPropertyCleanOutgoingHTMLKeepsPlainText(t *testing.T) {
	const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,;:!?-_()\n中文字符é"
	runes := []rune(alphabet)
	pbtCheck(t, "outgoing plain text", 300, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		var b strings.Builder
		for i, n := 0, r.Intn(200); i < n; i++ {
			b.WriteRune(pick(r, runes))
		}
		text := b.String()
		if got := CleanOutgoingHTML(text); got != strings.TrimSpace(text) {
			t.Logf("text %q -> %q", text, got)
			return false
		}
		// Escaped metacharacters must stay literal text, not become markup.
		escaped := html.EscapeString(text + `<b>&"'`)
		return html.UnescapeString(CleanOutgoingHTML(escaped)) == strings.TrimSpace(text+`<b>&"'`)
	})
}

// P-SAN-4: CleanOutgoingHTML survives arbitrary bytes and oversized input
// without panicking and still produces clean output within the size cap.
func TestPropertyCleanOutgoingHTMLArbitraryBytes(t *testing.T) {
	pbtCheck(t, "outgoing bytes", 200, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		raw := make([]byte, r.Intn(2048))
		r.Read(raw)
		in := string(raw)
		if r.Intn(2) == 0 { // splice bytes between hostile fragments
			in = randomOutgoingHTML(r) + in + randomOutgoingHTML(r)
		}
		out := CleanOutgoingHTML(in)
		return outgoingViolation(out) == "" && len(out) <= 8*MaxOutgoingHTMLBytes
	})
}

// textMarkers builds an email whose visible and invisible text carry unique
// sentinels, so the property can check what survived without guessing the
// exact rendering.
type textMarkers struct {
	html      string
	visible   []string // must survive every renderer
	removed   []string // inside script/style/comment/...: must never survive
	cssHidden []string // hidden only by styling: absent from SanitizeHTMLToText, kept for the approval reviewer
}

var (
	removedWrappers = []string{
		`<script>%s</script>`, `<SCRIPT type="text/javascript">var a="%s"</SCRIPT>`, `<style>.x::after{content:"%s"}</style>`,
		`<iframe srcdoc="x">%s</iframe>`, `<object>%s</object>`, `<noscript>%s</noscript>`, `<template><p>%s</p></template>`,
		`<svg><text>%s</text></svg>`, `<form><p>%s</p></form>`, `<!-- %s -->`, `<!--%s-->`,
	}
	cssHiddenWrappers = []string{
		`<div style="display:none">%s</div>`, `<div style="DISPLAY : NONE ;">%s</div>`, `<div style="display&#58;none">%s</div>`,
		`<span style="visibility:hidden">%s</span>`, `<p style="font-size:0">%s</p>`, `<p style="font-size: 0px !important">%s</p>`,
		`<p style="opacity:0">%s</p>`, `<div hidden>%s</div>`, `<div aria-hidden="TRUE">%s</div>`,
		`<div style="text-indent:-9999px">%s</div>`, `<div style="color:#fff;background:#fff">%s</div>`,
		`<div style="color:white;background-color:white">%s</div>`, `<div style="/*x*/display:none">%s</div>`,
		`<div><div style="display:none"><b>%s</b></div></div>`,
	}
	visibleWrappers = []string{
		`<p>%s</p>`, `<div><b>%s</b></div>`, `<a href="https://ok.example/">%s</a>`, `<ul><li>%s</li></ul>`,
		`<table><tr><td>%s</td></tr></table>`, `%s`, `<SPAN>%s</SPAN>`, `<h1>%s</h1>`, `<p style="color:#222;font-size:14px">%s</p>`,
		`<blockquote>%s</blockquote>`,
	}
)

func randomTextMarkers(r *rand.Rand) textMarkers {
	var m textMarkers
	var b strings.Builder
	for i, n := 0, 1+r.Intn(10); i < n; i++ {
		switch r.Intn(3) {
		case 0:
			s := fmt.Sprintf("VIS%dx%d", r.Intn(1e6), i)
			m.visible = append(m.visible, s)
			fmt.Fprintf(&b, pick(r, visibleWrappers), s)
		case 1:
			s := fmt.Sprintf("DEL%dx%d", r.Intn(1e6), i)
			m.removed = append(m.removed, s)
			fmt.Fprintf(&b, pick(r, removedWrappers), s)
		default:
			s := fmt.Sprintf("HID%dx%d", r.Intn(1e6), i)
			m.cssHidden = append(m.cssHidden, s)
			fmt.Fprintf(&b, pick(r, cssHiddenWrappers), s)
		}
		b.WriteString(pick(r, []string{"", " ", "\n", "<br>", "<p></p>"}))
	}
	m.html = b.String()
	return m
}

func containsAnyOf(s string, subs []string) (string, bool) {
	for _, sub := range subs {
		if strings.Contains(s, sub) {
			return sub, true
		}
	}
	return "", false
}

func containsAllOf(s string, subs []string) (string, bool) {
	for _, sub := range subs {
		if !strings.Contains(s, sub) {
			return sub, false
		}
	}
	return "", true
}

// P-SAN-5: text inside script/style/iframe/object/noscript/template/svg/form
// elements, inside comments, and inside nodes hidden by CSS or ARIA never
// reaches SanitizeHTMLToText output, visible text always does, and the
// stripped counter reflects that something was removed.
func TestPropertySanitizeHTMLToTextDropsHiddenAndDangerous(t *testing.T) {
	pbtCheck(t, "text drops hidden", 300, func(seed int64) bool {
		m := randomTextMarkers(rand.New(rand.NewSource(seed)))
		out, stripped := SanitizeHTMLToText(m.html)
		if s, found := containsAnyOf(out, append(append([]string{}, m.removed...), m.cssHidden...)); found {
			t.Logf("leaked %q\ninput:  %q\noutput: %q", s, m.html, out)
			return false
		}
		if s, ok := containsAllOf(out, m.visible); !ok {
			t.Logf("lost visible %q\ninput:  %q\noutput: %q", s, m.html, out)
			return false
		}
		if len(m.removed)+len(m.cssHidden) > 0 && stripped < 1 {
			t.Logf("strippedCount = %d, input: %q", stripped, m.html)
			return false
		}
		return true
	})
}

// P-SAN-6: SanitizeHTMLToRenderedText is the reviewer view for outbound
// approval. Styling or ARIA must never hide text from it, while executable
// containers and comments are still removed.
func TestPropertyRenderedTextNeverHidesStyledText(t *testing.T) {
	pbtCheck(t, "rendered text", 300, func(seed int64) bool {
		m := randomTextMarkers(rand.New(rand.NewSource(seed)))
		out := SanitizeHTMLToRenderedText(m.html)
		if s, ok := containsAllOf(out, append(append([]string{}, m.visible...), m.cssHidden...)); !ok {
			t.Logf("reviewer cannot see %q\ninput:  %q\noutput: %q", s, m.html, out)
			return false
		}
		if s, found := containsAnyOf(out, m.removed); found {
			t.Logf("leaked %q\ninput:  %q\noutput: %q", s, m.html, out)
			return false
		}
		return true
	})
}

// P-SAN-7: markup-free single-line text passes through SanitizeHTMLToText and
// CleanEmailBody unchanged, with or without a paragraph wrapper.
func TestPropertyPlainTextSurvivesSanitizing(t *testing.T) {
	words := []string{"hello", "World", "123456", "verification", "code", "你好", "世界", "résumé", "a.b", "x-y", "ok!", "?"}
	pbtCheck(t, "plain survives", 300, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		parts := make([]string, 1+r.Intn(20))
		for i := range parts {
			parts[i] = pick(r, words)
		}
		text := strings.Join(parts, " ")
		for _, in := range []string{text, "<p>" + text + "</p>", "<div><span>" + text + "</span></div>"} {
			if got, _ := SanitizeHTMLToText(in); got != text {
				t.Logf("SanitizeHTMLToText(%q) = %q", in, got)
				return false
			}
			if got := CleanEmailBody(in, ""); got != text {
				t.Logf("CleanEmailBody html %q = %q", in, got)
				return false
			}
		}
		return CleanEmailBody("", text) == text
	})
}

// P-SAN-8: for arbitrary input (random bytes, hostile fragments, text over the
// cap) the text sanitizers never panic, stay within MaxSanitizedTextBytes,
// emit valid UTF-8 when the cut falls inside multi-byte text, and CleanEmailBody
// output carries no control or invisible characters.
func TestPropertyTextSanitizersBoundedAndClean(t *testing.T) {
	pbtCheck(t, "text bounded", 100, func(seed int64) bool {
		r := rand.New(rand.NewSource(seed))
		var in string
		switch r.Intn(3) {
		case 0:
			raw := make([]byte, r.Intn(4096))
			r.Read(raw)
			in = string(raw)
		case 1:
			in = randomOutgoingHTML(r) + randomTextMarkers(r).html
		default: // longer than the cap, multi-byte so the cut can split a rune
			in = "<p>" + strings.Repeat("中文é", MaxSanitizedTextBytes/3+r.Intn(1000)) + "</p>"
		}
		text, _ := SanitizeHTMLToText(in)
		rendered := SanitizeHTMLToRenderedText(in)
		body := CleanEmailBody(in, in)
		plain := CleanEmailBody("", in)
		for _, out := range []string{text, rendered, body, plain} {
			if len(out) > MaxSanitizedTextBytes {
				t.Logf("len(out) = %d", len(out))
				return false
			}
		}
		if r := strings.IndexFunc(body+plain, func(c rune) bool {
			return (c < 0x20 && c != '\n' && c != '\t') || c == 0x7f || (c >= 0x80 && c <= 0x9f) ||
				(c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c == 0xfeff
		}); r >= 0 {
			t.Logf("control/invisible rune at %d", r)
			return false
		}
		if strings.Contains(in, "\xff") || strings.Contains(in, "\x80") {
			return true // random bytes are not valid UTF-8; nothing more to assert
		}
		return utf8.ValidString(text) && utf8.ValidString(body) && utf8.ValidString(plain)
	})
}
