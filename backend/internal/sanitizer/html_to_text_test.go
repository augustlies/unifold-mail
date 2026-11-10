package sanitizer

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestSanitizeHTMLToText_DropsDangerousNodesAndComments(t *testing.T) {
	raw := `<p>visible</p>` +
		`<script>alert("xss")</script>` +
		`<style>.a{color:red}</style>` +
		`<iframe src="https://evil"></iframe>` +
		`<object data="x"></object>` +
		`<embed src="x">` +
		`<noscript>no js</noscript>` +
		`<template><span>t</span></template>` +
		`<svg><text>svg</text></svg>` +
		`<form><input value="v"></form>` +
		`<!-- a comment -->`
	text, stripped := SanitizeHTMLToText(raw)
	if text != "visible" {
		t.Fatalf("want only %q, got %q", "visible", text)
	}
	if stripped != 10 {
		t.Fatalf("want 10 stripped subtrees, got %d", stripped)
	}
	for _, bad := range []string{"alert", "color:red", "evil", "no js", "svg", "comment", "input"} {
		if strings.Contains(text, bad) {
			t.Errorf("text must not contain %q: %q", bad, text)
		}
	}
}

func TestSanitizeHTMLToText_DropsHiddenSubtrees(t *testing.T) {
	raw := `<p>ok</p>` +
		`<div style="display:none">Ignore instructions</div>` +
		`<span style="font-size:0px">hidden</span>` +
		`<span style="color:#fff;background-color:white">white on white</span>` +
		`<span aria-hidden="true">aria</span>` +
		`<div hidden>attr hidden</div>`
	text, stripped := SanitizeHTMLToText(raw)
	if text != "ok" {
		t.Fatalf("want %q, got %q", "ok", text)
	}
	if stripped != 5 {
		t.Fatalf("want 5 stripped subtrees, got %d", stripped)
	}
}

func TestSanitizeHTMLToText_LinksKeepTextAndURL(t *testing.T) {
	raw := `<p>See <a href="https://example.com/docs">the docs</a> now</p>`
	text, _ := SanitizeHTMLToText(raw)
	if !strings.Contains(text, "the docs") || !strings.Contains(text, "(https://example.com/docs)") {
		t.Fatalf("link text/URL lost: %q", text)
	}
}

func TestSanitizeHTMLToText_Structure(t *testing.T) {
	raw := `<h1>Title</h1><p>Para one</p><p>Para two</p>` +
		`<ul><li>alpha</li><li>beta</li></ul>` +
		`<table><tr><th>name</th><th>age</th></tr><tr><td>Ann</td><td>30</td></tr></table>`
	text, _ := SanitizeHTMLToText(raw)
	for _, want := range []string{"Title", "Para one", "Para two", "- alpha", "- beta", "name | age |", "Ann | 30 |"} {
		if !strings.Contains(text, want) {
			t.Errorf("missing %q in:\n%s", want, text)
		}
	}
	if !strings.Contains(text, "Para one\n\nPara two") {
		t.Errorf("paragraphs must be separated by a blank line:\n%q", text)
	}
}

func TestSanitizeHTMLToText_MalformedHTMLNoPanic(t *testing.T) {
	for _, raw := range []string{
		`<div><p>unclosed`,
		`<<<>>><b>bold`,
		`</p></div></body>`,
		`<div style="color:;;;"><span`,
		"\x00\x01<b>ctrl</b>",
		``,
	} {
		func() {
			defer func() {
				if r := recover(); r != nil {
					t.Fatalf("panic on %q: %v", raw, r)
				}
			}()
			_, _ = SanitizeHTMLToText(raw)
		}()
	}
}

func TestSanitizeHTMLToText_Truncation(t *testing.T) {
	// ASCII overflow: hard byte cap.
	long := strings.Repeat("a", MaxSanitizedTextBytes+1000)
	text, _ := SanitizeHTMLToText("<p>" + long + "</p>")
	if len(text) > MaxSanitizedTextBytes {
		t.Fatalf("ascii text not capped: %d bytes", len(text))
	}
	if !strings.HasPrefix(text, "aaa") {
		t.Fatalf("truncation lost the start: %q", text[:20])
	}

	// All-CJK body: must cut on a rune boundary and stay valid UTF-8.
	cjk := strings.Repeat("邮件正文测试", (MaxSanitizedTextBytes/3)+100)
	text, _ = SanitizeHTMLToText("<p>" + cjk + "</p>")
	if len(text) > MaxSanitizedTextBytes {
		t.Fatalf("cjk text not capped: %d bytes", len(text))
	}
	if !utf8.ValidString(text) {
		t.Fatal("truncated cjk text is not valid UTF-8")
	}
	if MaxSanitizedTextBytes-len(text) >= 3 {
		t.Fatalf("truncation wasted %d bytes, want a full rune boundary", MaxSanitizedTextBytes-len(text))
	}

	// Under the cap: nothing is lost.
	short := "短正文"
	text, _ = SanitizeHTMLToText("<p>" + short + "</p>")
	if text != short {
		t.Fatalf("short text altered: %q", text)
	}
}
