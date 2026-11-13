package sanitizer

import (
	"strings"
	"testing"
)

func TestCleanOutgoingHTMLRemovesDangerousMarkup(t *testing.T) {
	raw := `<p>hi<script>alert(1)</script></p>` +
		`<img src="x" onerror="alert(2)">` +
		`<a href="javascript:alert(3)" onclick="alert(4)">link</a>` +
		`<a href="JaVa&#09;Script:alert(5)">tab</a>` +
		`<iframe src="https://evil.example/">frame text</iframe>` +
		`<form action="https://evil.example/"><input name="pw">form text</form>` +
		`<style>body{display:none}</style><object data="x">obj</object><embed src="x">` +
		`<!-- comment -->`
	got := CleanOutgoingHTML(raw)
	for _, bad := range []string{"script", "alert", "onerror", "onclick", "javascript", "iframe",
		"frame text", "form", "input", "form text", "style", "display", "object", "obj", "embed", "comment", "src="} {
		if strings.Contains(strings.ToLower(got), bad) {
			t.Fatalf("CleanOutgoingHTML kept %q:\n%s", bad, got)
		}
	}
	for _, want := range []string{"<p>hi</p>", "<a>link</a>", "<a>tab</a>", "<img>"} {
		if !strings.Contains(got, want) {
			t.Fatalf("CleanOutgoingHTML lost %q:\n%s", want, got)
		}
	}
}

func TestCleanOutgoingHTMLKeepsWhitelistedFormatting(t *testing.T) {
	raw := `<h1 dir="rtl">标题</h1><p><b>粗</b><strong>强</strong><i>斜</i><em>重</em><u>下</u><s>删</s></p>` +
		`<blockquote>引用</blockquote><ul><li>一</li></ul><ol><li>二</li></ol>` +
		`<pre><code>x &lt; y</code></pre><hr>` +
		`<table><thead><tr><th colspan="2">头</th></tr></thead><tbody><tr><td rowspan="1">格</td></tr></tbody></table>` +
		`<a href="https://example.com/?a=1&amp;b=2">网</a><a href="mailto:bob@example.org">信</a>` +
		`<img src="cid:logo@x" alt="logo" width="10" height="20"><img src="https://example.com/a.png">` +
		`<font>旧</font><span style="color: red; font-weight: bold">红</span>`
	got := CleanOutgoingHTML(raw)
	for _, want := range []string{
		`<h1 dir="rtl">标题</h1>`, `<b>粗</b>`, `<strong>强</strong>`, `<i>斜</i>`, `<em>重</em>`,
		`<u>下</u>`, `<s>删</s>`, `<blockquote>引用</blockquote>`, `<ul><li>一</li></ul>`, `<ol><li>二</li></ol>`,
		`<pre><code>x &lt; y</code></pre>`, `<hr>`, `<th colspan="2">头</th>`, `<td rowspan="1">格</td>`,
		`<a href="https://example.com/?a=1&amp;b=2">网</a>`, `<a href="mailto:bob@example.org">信</a>`,
		`<img src="cid:logo@x" alt="logo" width="10" height="20">`, `<img src="https://example.com/a.png">`,
		`<font>旧</font>`, `<span style="color: red; font-weight: bold">红</span>`,
	} {
		if !strings.Contains(got, want) {
			t.Fatalf("CleanOutgoingHTML lost %q:\n%s", want, got)
		}
	}
}

func TestCleanOutgoingHTMLFiltersStyle(t *testing.T) {
	raw := `<div style="color:blue;background:url(https://track.example/p.gif);width:expression(alert(1));` +
		`position:fixed;behavior:url(x.htc);margin: 0">x</div>` +
		`<p style="background-image: URL ( 'x' )">y</p><p style="b\61ckground:u\72l(x);color:red">z</p>`
	got := CleanOutgoingHTML(raw)
	if !strings.Contains(got, `<div style="color: blue; margin: 0">x</div>`) {
		t.Fatalf("style not filtered as expected:\n%s", got)
	}
	if !strings.Contains(got, `<p>y</p>`) || !strings.Contains(got, `<p style="color: red">z</p>`) {
		t.Fatalf("url( declarations not removed:\n%s", got)
	}
	for _, bad := range []string{"url", "expression", "fixed", "behavior", "track"} {
		if strings.Contains(strings.ToLower(got), bad) {
			t.Fatalf("style kept %q:\n%s", bad, got)
		}
	}
}

func TestCleanOutgoingHTMLUnwrapsUnknownTagsAndDropsBadAttrs(t *testing.T) {
	got := CleanOutgoingHTML(`<html><head><title>T</title></head><body><section class="c" id="i">文<mark>字</mark></section>` +
		`<a href="ftp://x" target="_blank">f</a><img src="data:image/png;base64,AAAA"><div dir="evil">d</div></body></html>`)
	want := `文字<a>f</a><img><div>d</div>`
	if got != want {
		t.Fatalf("CleanOutgoingHTML = %q, want %q", got, want)
	}
}

func TestCleanOutgoingHTMLCapsSizeAndMalformedInput(t *testing.T) {
	big := strings.Repeat("字", MaxOutgoingHTMLBytes)
	if got := CleanOutgoingHTML(big); len(got) > MaxOutgoingHTMLBytes {
		t.Fatalf("len = %d, want <= %d", len(got), MaxOutgoingHTMLBytes)
	}
	deep := strings.Repeat("<div>", 2000) + "deep" + strings.Repeat("</div>", 2000)
	if got := CleanOutgoingHTML(deep); strings.Contains(got, "deep") {
		t.Fatalf("over-deep subtree should be dropped")
	}
	if got := CleanOutgoingHTML(`<p <b>"unterminated`); strings.Contains(got, "<p <") {
		t.Fatalf("malformed input rendered raw: %q", got)
	}
}
