package imapengine

import "testing"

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
