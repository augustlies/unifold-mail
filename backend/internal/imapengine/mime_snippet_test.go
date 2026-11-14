package imapengine

import (
	"strings"
	"testing"
)

func TestExtractSnippetCleansHTMLAndZeroWidth(t *testing.T) {
	htmlBody := `<!--[if !mso]><!--><style>@media screen and (max-width:600px){.a{color:red;}}</style><!--<![endif]-->` +
		"<div>&#847;\u200bHello\u200c\u200d\ufeff\u00ad   <b>World</b>!</div>"
	got := ExtractSnippet("", htmlBody)
	if got != "Hello World !" {
		t.Fatalf("got %q, want %q", got, "Hello World !")
	}
}

func TestExtractSnippetPlainTextZeroWidth(t *testing.T) {
	plain := "Hi\u034f\u200b\u200c\u200d\ufeff\u00ad  there\n\nfriend"
	got := ExtractSnippet(plain, "<p>ignored</p>")
	if got != "Hi there friend" {
		t.Fatalf("got %q, want %q", got, "Hi there friend")
	}
}

func TestExtractSnippetTruncatedInsideStyle(t *testing.T) {
	htmlBody := `<html><head><!--[if gte mso 16]><style>@media screen { .x { color: red; } }` +
		`</style><![endif]--><style type="text/css">/** * Google webfonts. Recommended to include the .woff version for cross-client compatibility. */ ` +
		`@font-face { font-family: 'Söhne'; src: url(https://cdn.example/a.woff2)`
	got := ExtractSnippet("", htmlBody)
	if strings.Contains(got, "{") || strings.Contains(got, "webfonts") {
		t.Fatalf("truncated style leaked into snippet: %q", got)
	}
}

func TestExtractSnippetTextAfterStyle(t *testing.T) {
	htmlBody := `<html><head><style>/* reset */ body { margin: 0; } p { color: #333; }</style></head>` +
		`<body><p>Your verification code is 123456.</p></body></html>`
	got := ExtractSnippet("", htmlBody)
	if got != "Your verification code is 123456." {
		t.Fatalf("got %q", got)
	}
}

func TestExtractSnippetUnclosedCSSComment(t *testing.T) {
	got := ExtractSnippet("", `<div>你好，欢迎使用</div><p>/* tracking pixel styles .a{color:red}`)
	if got != "你好，欢迎使用" {
		t.Fatalf("got %q", got)
	}
}

func TestExtractSnippetPlainTextKept(t *testing.T) {
	got := ExtractSnippet("会议改到明天下午三点。(https://example.com/m)", "<p>other</p>")
	if got != "会议改到明天下午三点。(https://example.com/m)" {
		t.Fatalf("got %q", got)
	}
}

func TestExtractSnippetPlainCSSFallsBackToHTML(t *testing.T) {
	plain := "@media only screen and (max-width:600px) { .wrap { width: 100% !important; } }"
	got := ExtractSnippet(plain, "<style>.a{color:red}</style><p>Hello from HTML</p>")
	if got != "Hello from HTML" {
		t.Fatalf("got %q", got)
	}
	if got := ExtractSnippet(plain, ""); got != "" {
		t.Fatalf("code-only plain text should give empty snippet, got %q", got)
	}
}
