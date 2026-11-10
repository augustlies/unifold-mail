package sanitizer

import (
	"strings"
	"testing"

	"golang.org/x/net/html"
)

// parseFragment parses an HTML snippet into a synthetic document node.
func parseFragment(t *testing.T, snippet string) *html.Node {
	t.Helper()
	doc, err := html.Parse(strings.NewReader(snippet))
	if err != nil {
		t.Fatalf("html.Parse(%q) error: %v", snippet, err)
	}
	return doc
}

// firstElement returns the first element node with the given tag name.
func firstElement(t *testing.T, root *html.Node, tag string) *html.Node {
	t.Helper()
	var found *html.Node
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if found != nil {
			return
		}
		if n.Type == html.ElementNode && n.Data == tag {
			found = n
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)
	if found == nil {
		t.Fatalf("no <%s> element in parsed fragment", tag)
	}
	return found
}

// tagOf returns the tag name of the first element in a snippet.
func tagOf(snippet string) string {
	start := strings.Index(snippet, "<")
	end := strings.Index(snippet, ">")
	if start < 0 || end < 0 {
		return ""
	}
	return strings.Fields(snippet[start+1 : end])[0]
}

func TestIsHiddenOrDeceptiveNodeStyleRules(t *testing.T) {
	cases := []struct {
		name    string
		snippet string
		tag     string
		want    bool
	}{
		{"display none", `<div style="display:none">x</div>`, "div", true},
		{"display none spaced", `<div style="DISPLAY : none">x</div>`, "div", true},
		{"visibility hidden", `<div style="visibility: hidden">x</div>`, "div", true},
		{"opacity zero", `<div style="opacity:0">x</div>`, "div", true},
		{"opacity zero decimal", `<div style="opacity: 0.00">x</div>`, "div", true},
		{"font size zero px", `<span style="font-size:0px">x</span>`, "span", true},
		{"font size zero bare", `<span style="font-size:0">x</span>`, "span", true},
		{"font size zero rem", `<span style="font-size:0rem">x</span>`, "span", true},
		{"negative text indent", `<p style="text-indent:-9999px">x</p>`, "p", true},
		{"negative text indent spaced", `<p style="text-indent: -500px">x</p>`, "p", true},
		{"white on white hex", `<div style="color:#ffffff;background-color:#ffffff">x</div>`, "div", true},
		{"white on white short hex", `<div style="color:#fff;background:#fff">x</div>`, "div", true},
		{"white on white keyword", `<div style="color:white;background-color:white">x</div>`, "div", true},
		{"white on white rgb", `<div style="color:rgb(255,255,255);background-color:rgb(255,255,255)">x</div>`, "div", true},
		{"white on white rgba", `<div style="color:rgba(255,255,255,1);background:rgba(255,255,255,1)">x</div>`, "div", true},
		{"same non white colour", `<div style="color:#123456;background-color:#123456">x</div>`, "div", true},
		{"transparent text", `<div style="color:rgba(0,0,0,0);background-color:rgba(0,0,0,0)">x</div>`, "div", true},
		{"visible black on white", `<div style="color:#000;background-color:#fff">x</div>`, "div", false},
		{"visible default", `<div style="color:#333;background-color:#ffffff">x</div>`, "div", false},
		{"visible font size", `<div style="font-size:14px;color:#222">x</div>`, "div", false},
		{"opacity one", `<div style="opacity:1">x</div>`, "div", false},
		{"no style attribute", `<div>x</div>`, "div", false},
		{"empty style", `<div style="">x</div>`, "div", false},
		{"malformed style", `<div style="color:;;;background:rgb(;display">x</div>`, "div", false},
		{"malformed style with junk", `<div style="%%%:::;;;opacity:">x</div>`, "div", false},
		{"out of range rgb", `<div style="color:rgb(999,999,999);background-color:rgb(999,999,999)">x</div>`, "div", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			node := firstElement(t, parseFragment(t, tc.snippet), tc.tag)
			if got := IsHiddenOrDeceptiveNode(node); got != tc.want {
				t.Fatalf("IsHiddenOrDeceptiveNode(%s) = %v, want %v", tc.snippet, got, tc.want)
			}
		})
	}
}

func TestIsHiddenOrDeceptiveNodeAttributes(t *testing.T) {
	cases := []struct {
		name    string
		snippet string
		want    bool
	}{
		{"hidden attribute", `<div hidden>x</div>`, true},
		{"hidden attribute with value", `<div hidden="hidden">x</div>`, true},
		{"aria hidden true", `<div aria-hidden="true">x</div>`, true},
		{"aria hidden true uppercase", `<div aria-hidden="TRUE">x</div>`, true},
		{"aria hidden false", `<div aria-hidden="false">x</div>`, false},
		{"aria hidden garbage", `<div aria-hidden="yes">x</div>`, false},
		{"visible node", `<p>hello</p>`, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			node := firstElement(t, parseFragment(t, tc.snippet), tagOf(tc.snippet))
			if got := IsHiddenOrDeceptiveNode(node); got != tc.want {
				t.Fatalf("IsHiddenOrDeceptiveNode(%s) = %v, want %v", tc.snippet, got, tc.want)
			}
		})
	}
}

func TestIsHiddenOrDeceptiveNodeNonElement(t *testing.T) {
	doc := parseFragment(t, `<html><body><div style="display:none">hidden text</div><!-- a comment --></body></html>`)
	div := firstElement(t, doc, "div")
	if div.FirstChild == nil || div.FirstChild.Type != html.TextNode {
		t.Fatalf("expected a text child, got %#v", div.FirstChild)
	}
	if IsHiddenOrDeceptiveNode(div.FirstChild) {
		t.Fatal("text node must not be reported as hidden")
	}
	if IsHiddenOrDeceptiveNode(doc) {
		t.Fatal("document node must not be reported as hidden")
	}
	if IsHiddenOrDeceptiveNode(nil) {
		t.Fatal("nil node must not be reported as hidden")
	}
	var comment *html.Node
	var findComment func(*html.Node)
	findComment = func(n *html.Node) {
		if comment != nil {
			return
		}
		if n.Type == html.CommentNode {
			comment = n
			return
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			findComment(c)
		}
	}
	findComment(doc)
	if comment == nil {
		t.Fatal("expected a comment node in the parsed fragment")
	}
	if IsHiddenOrDeceptiveNode(comment) {
		t.Fatal("comment node must not be reported as hidden")
	}
}

func TestIsHiddenOrDeceptiveNodeMalformedStyleDoesNotPanic(t *testing.T) {
	styles := []string{
		"color:",
		"background:",
		"color:rgb(",
		"color:#",
		"color:#zzz;background-color:#zzz",
		"opacity:0.",
		"font-size:0",
		"text-indent:-",
		"text-indent:-12",
		strings.Repeat("color:#fff;", 200),
		"\x00\x01\x02",
		"color:rgba(,,,);background:rgba(,,,)",
	}
	for _, style := range styles {
		node := &html.Node{Type: html.ElementNode, Data: "div", Attr: []html.Attribute{{Key: "style", Val: style}}}
		_ = IsHiddenOrDeceptiveNode(node)
	}
}

func TestIsHiddenOrDeceptiveNodeLastDeclarationWins(t *testing.T) {
	node := firstElement(t, parseFragment(t, `<div style="color:#fff;color:#000;background-color:#fff">x</div>`), "div")
	if IsHiddenOrDeceptiveNode(node) {
		t.Fatal("later color declaration must override the earlier one")
	}
	node = firstElement(t, parseFragment(t, `<div style="color:#000;color:#fff;background-color:#fff">x</div>`), "div")
	if !IsHiddenOrDeceptiveNode(node) {
		t.Fatal("last color declaration is white on white and must be hidden")
	}
}
