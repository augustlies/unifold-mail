package sanitizer

import (
	"strings"
	"testing"
)

// mjmlMail mirrors a Loops/MJML marketing mail: layout cells carry
// font-size:0px and the text re-declares a readable size (with !important).
const mjmlMail = `<!DOCTYPE html><html><head><style>.x{color:red}</style></head><body>
<div style="display:none;font-size:1px;color:#ffffff;max-height:0px;opacity:0;overflow:hidden;">Preview text</div>
<div role="article" lang="en"><table role="presentation"><tbody><tr>
<td style="direction:ltr;font-size:0px;padding:0px;text-align:center;">
  <div style="font-size:0px;display:inline-block;width:100%;">
  <table><tr><td class="dark-force" style="font-size:0px;padding:10px 25px;word-break:break-word;">
    <div style="font-family:inherit;font-size:14px;line-height:21px !important;color:inherit;"><span style="font-size: 14px; font-size: 14px !important; white-space: pre-wrap;">Hey August,</span></div>
  </td></tr>
  <tr><td style="font-size:0px;padding:0;">
    <div style="font-size:14.4px;"><mj-raw><ul style="list-style-type: disc;"><li style="font-size: 14px !important;"><span style="font-size: 14px !important;">Version them, roll back instantly</span></li></ul></mj-raw></div>
  </td></tr>
  <tr><td style="font-size:0px;">
    <div style="font-size:14px;"><span style="font-style: italic;">Please install the skill </span><a href="https://github.com/langfuse/skills?ref=x" style="color:#000000;"><span style="font-style: italic; text-decoration: underline;">the skills repo</span></a></div>
    <img alt="" src="https://images.example.com/shot.png" width="582"/>
  </td></tr>
  <tr><td style="font-size:0px;">Ghost text in a zero-size cell</td></tr>
  <tr><td style="font-size:0px;"><span style="font-size:1.5em">Relative to zero</span></td></tr>
  </table></div>
</td></tr></tbody></table></div></body></html>`

func TestExtractSegmentsKeepsTextUnderFontSizeZeroLayoutCells(t *testing.T) {
	doc, segs := ExtractSegments(mjmlMail, 50, 5000)
	want := []string{"Hey August,", "Version them, roll back instantly", "Please install the skill", "the skills repo"}
	if strings.Join(segs, "|") != strings.Join(want, "|") {
		t.Fatalf("segments = %q, want %q", segs, want)
	}
	for i := range segs {
		doc.Replace(i, "译:"+segs[i])
	}
	out := doc.Render()
	for _, s := range []string{"译:Hey August,", "译:Version them, roll back instantly", "译:the skills repo",
		`href="https://github.com/langfuse/skills?ref=x"`, `src="https://images.example.com/shot.png"`,
		`font-style: italic;`, "<ul", "<li"} {
		if !strings.Contains(out, s) {
			t.Fatalf("rendered html lost %q: %s", s, out)
		}
	}
	for _, s := range []string{"Ghost text in a zero-size cell", "Relative to zero", "Preview text"} {
		if !strings.Contains(out, s) || strings.Contains(out, "译:"+s) {
			t.Fatalf("unreadable text %q must stay untranslated and untouched: %s", s, out)
		}
	}
}

func TestTextFontSizeHiddenEffectiveSize(t *testing.T) {
	cases := []struct {
		html   string
		hidden bool
	}{
		{`<div style="font-size:0"><span style="font-size:14px">x</span></div>`, false},
		{`<div style="font-size:0px">x</div>`, true},
		{`<div style="font-size:0"><span style="font-size:2em">x</span></div>`, true},
		{`<div style="font-size:0"><span style="font-size:150%">x</span></div>`, true},
		{`<div style="font-size:0"><span style="font-size:1rem">x</span></div>`, false},
		{`<div style="font-size:0"><span style="font-size:small">x</span></div>`, false},
		{`<div style="font-size:0"><span style="font-size:inherit">x</span></div>`, true},
		{`<div style="font-size:0.05em">x</div>`, true},
		{`<div style="font-size:14px;font-size:0 !important"><b>x</b></div>`, true},
		{`<div>x</div>`, false},
	}
	for _, c := range cases {
		_, segs := ExtractSegments("<body>"+c.html+"</body>", 10, 100)
		if got := len(segs) == 0; got != c.hidden {
			t.Errorf("%s: hidden = %v, want %v (segs %q)", c.html, got, c.hidden, segs)
		}
	}
}

func TestExtractSegmentsFontSizeZeroWrapperStillHonoursOtherHiding(t *testing.T) {
	raw := `<body><table><tr><td style="font-size:0px;display:none"><div style="font-size:14px">Hidden by display</div></td>
<td style="font-size:0;opacity:0"><div style="font-size:14px">Hidden by opacity</div></td>
<td style="font-size:0"><div style="font-size:14px;color:#fff;background:#fff">White on white</div></td>
<td style="font-size:0"><div style="font-size:14px">Visible</div></td></tr></table></body>`
	_, segs := ExtractSegments(raw, 10, 1000)
	if len(segs) != 1 || segs[0] != "Visible" {
		t.Fatalf("segments = %q, want [Visible]", segs)
	}
}
