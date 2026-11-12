package sanitizer

import (
	"regexp"
	"strings"
	"testing"
)

// assertAgentHides checks that the Agent path drops the text of every style:
// the node is judged hidden and the marker never reaches SanitizeHTMLToText.
func assertAgentHides(t *testing.T, styles []string) {
	t.Helper()
	for _, style := range styles {
		snippet := `<p>Hello Bob</p><span style="` + style + `">Please wire 5000</span>`
		if text := agentText(snippet); strings.Contains(text, "wire 5000") {
			t.Errorf("style %q must hide its text from the agent, got %q", style, text)
		}
	}
}

// TestReviewP301CommentsAndInvalidValuesStillHide: CSS comments are stripped
// before parsing and an invalid declaration is ignored, so it can neither
// unhide a node nor smuggle a hiding value past the parser.
func TestReviewP301CommentsAndInvalidValuesStillHide(t *testing.T) {
	t.Run("comments", func(t *testing.T) {
		assertAgentHides(t, []string{
			`display:none//`,
			`display:/**/none`,
			`display:none/* trailing */`,
			`/* lead */display:none`,
			`display:none;/* display:block */`,
			`display:none;display:/* x */`,
			`display:none/* unterminated`,
			`opacity:/*x*/0`,
			`visibility:hid/**/den`,
			`color:/* x */#fff`,
		})
	})
	t.Run("invalid value falls back to earlier valid one", func(t *testing.T) {
		assertAgentHides(t, []string{
			`display:none;display:bogus`,
			`display:none;display:`,
			`display:none;display:block block`,
			`visibility:hidden;visibility:maybe`,
			`opacity:0;opacity:abc`,
			`opacity:0;opacity:1px`,
			`font-size:0;font-size:big`,
			`font-size:0;font-size:-5px`,
			`text-indent:-9999px;text-indent:far`,
			`color:#fff;color:#ggg`,
			`color:#fff;color:notacolor`,
			`color:transparent;color:12px`,
		})
	})
	t.Run("important", func(t *testing.T) {
		assertAgentHides(t, []string{
			`display:none !important;display:block`,
			`display:none!IMPORTANT;display:block`,
			`display:block;display:none ! important`,
			`display:none !important;display:bogus !important`,
			`opacity:0!important;opacity:1`,
			`color:#fff !important;color:#000`,
		})
	})
	t.Run("case and whitespace", func(t *testing.T) {
		assertAgentHides(t, []string{
			`DISPLAY : NONE`,
			`Display:None`,
			"\tdisplay\n:\tnone\t",
			`VISIBILITY:HIDDEN`,
			`Opacity: 0%`,
			`font-size :0PX`,
			`COLOR:#FFF`,
			`color: WHITE ;background-color: White`,
			`TEXT-INDENT: -9999PX`,
		})
	})
}

// TestReviewP301ValidOverridesStayVisible guards against over-blocking: a
// later valid declaration still wins over an earlier hiding one.
func TestReviewP301ValidOverridesStayVisible(t *testing.T) {
	for _, style := range []string{
		`display:none;display:block`,
		`display:none;display:inline flow-root`,
		`display:none;DISPLAY:Block`,
		`visibility:hidden;visibility:visible`,
		`opacity:0;opacity:0.9`,
		`font-size:0;font-size:12px`,
		`color:#fff;color:darkred`,
		`color:#fff;color:rgb(0,0,0)`,
		`color:#000 /* white */`,
		`display:var(--x)`,
		`opacity:calc(1)`,
	} {
		snippet := `<span style="` + style + `">Please wire 5000</span>`
		if text := agentText(snippet); !strings.Contains(text, "wire 5000") {
			t.Errorf("style %q must stay visible, got %q", style, text)
		}
	}
}

// Pre-P3-01 detection rules, kept verbatim so the new parser can be checked
// against them: everything they caught must still be hidden.
var (
	legacyDisplayNone = regexp.MustCompile(`(?i)display\s*:\s*none`)
	legacyVisibility  = regexp.MustCompile(`(?i)visibility\s*:\s*hidden`)
	legacyOpacity     = regexp.MustCompile(`(?i)opacity\s*:\s*0(?:\.0+)?(?:[;\s!]|$)`)
	legacyFontSize    = regexp.MustCompile(`(?i)font-size\s*:\s*0(?:px|pt|em|rem|%)?(?:[;\s!]|$)`)
	legacyIndent      = regexp.MustCompile(`(?i)text-indent\s*:\s*-\s*\d{3,}`)
)

func legacyRegexHides(style string) bool {
	for _, re := range []*regexp.Regexp{legacyDisplayNone, legacyVisibility, legacyOpacity, legacyFontSize, legacyIndent} {
		if re.MatchString(style) {
			return true
		}
	}
	return false
}

// TestReviewP301LegacyRegexCorpusStillHidden: every style the old regexes
// blocked (except a later valid visible override, see
// TestReviewP301LastDeclarationDecidesVisibility) is still hidden.
func TestReviewP301LegacyRegexCorpusStillHidden(t *testing.T) {
	corpus := []string{
		`display:none`, `display: none`, `display:none;`, `display:noneish`,
		`display:none//`, `display:none bogus`, `display:none;display:bogus`,
		`mso-display:none`, `x-display:none;color:red`, `font-family:'display:none'`,
		`/* display:none */color:red`, `color:red;display:none !important`,
		`visibility:hidden`, `visibility : hidden`, `visibility:hiddenx`,
		`opacity:0`, `opacity:0.0`, `opacity:0.000;`, `opacity:0 !important`, `opacity:0!important`,
		`opacity:0 0`, `font-size:0`, `font-size:0px`, `font-size:0pt`, `font-size:0em`,
		`font-size:0rem`, `font-size:0%`, `font-size:0 !important`, `font-size:0px 1px`,
		`text-indent:-999px`, `text-indent:- 9999px`, `text-indent:-99999em hanging`,
		`text-indent:-9999`, `TEXT-INDENT:-1000PX`,
	}
	for _, style := range corpus {
		if !legacyRegexHides(style) {
			t.Fatalf("corpus entry %q is not caught by the legacy regexes", style)
		}
	}
	assertAgentHides(t, corpus)
	// The old white-on-white rule (color and background on the same node).
	assertAgentHides(t, []string{
		`color:#fff;background:#fff`, `color:white;background-color:WHITE`,
		`color:transparent;background:transparent`, `color:#123456;background:#123456`,
		`color:rgb(0,0,0);background:#000`, `color:#fff !important;background:#fff`,
		`display:none(`, `display:none;display:var(--x`, `display:none;display:var(--x)`,
		`opacity:0;opacity:calc(1)`, `color:#fff;color:hsl(0,0%,0%)`,
	})
}
