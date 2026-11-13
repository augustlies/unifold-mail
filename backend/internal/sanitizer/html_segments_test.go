package sanitizer

import (
	"strings"
	"testing"
)

func TestExtractSegmentsGitHubNotificationAndReplaceRender(t *testing.T) {
	rawHTML := `<!DOCTYPE html>
<html>
<head><title>Ignored Title</title><style>.btn{color:red}</style></head>
<body>
  <table role="presentation" class="wrapper">
    <tr>
      <td>
        <p>  Your CI workflow failed on main.  </p>
        <p>13</p>
        <p>https://github.com/org/repo/actions/runs/12345</p>
        <p>a1b2c3d4e5f6g7h8i9j0k1l2</p>
        <code>git status</code>
        <a href="https://github.com/org/repo/actions/runs/12345?email_token=SECRETTOKEN999" title="View">View run</a>
        <img src="https://example.com/logo.png" alt="Logo">
      </td>
    </tr>
  </table>
</body>
</html>`

	doc, segs := ExtractSegments(rawHTML, 50, 5000)
	if len(segs) != 2 {
		t.Fatalf("got %d segments %v, want 2", len(segs), segs)
	}
	if segs[0] != "Your CI workflow failed on main." || segs[1] != "View run" {
		t.Fatalf("unexpected segments: %v", segs)
	}
	for _, s := range segs {
		if strings.Contains(s, "email_token") || strings.Contains(s, "http") || strings.Contains(s, "color:red") {
			t.Fatalf("segment leaked URL/token/style: %q", s)
		}
	}

	doc.Replace(0, "您的 CI 工作流在 main 分支失败。")
	doc.Replace(1, "查看运行")
	rendered := doc.Render()

	if !strings.Contains(rendered, "  您的 CI 工作流在 main 分支失败。  ") {
		t.Fatalf("missing translated text with preserved whitespace: %s", rendered)
	}
	if !strings.Contains(rendered, `href="https://github.com/org/repo/actions/runs/12345?email_token=SECRETTOKEN999"`) {
		t.Fatalf("href was modified: %s", rendered)
	}
	if !strings.Contains(rendered, `<table role="presentation" class="wrapper">`) {
		t.Fatalf("table structure lost: %s", rendered)
	}
	if !strings.Contains(rendered, `<img src="https://example.com/logo.png" alt="Logo"/>`) &&
		!strings.Contains(rendered, `<img src="https://example.com/logo.png" alt="Logo">`) {
		t.Fatalf("img lost: %s", rendered)
	}
	if !strings.Contains(rendered, "<code>git status</code>") {
		t.Fatalf("code element lost: %s", rendered)
	}
}

func TestExtractSegmentsSkipsHiddenAndRespectsLimits(t *testing.T) {
	rawHTML := `<body>
  <div style="display:none">Hidden display none</div>
  <div style="color:#ffffff;background-color:#ffffff">White on white</div>
  <div aria-hidden="true">Screen reader hidden</div>
  <div hidden>HTML hidden</div>
  <p>First visible</p>
  <p>Second visible</p>
  <p>Third visible</p>
</body>`

	doc, segs := ExtractSegments(rawHTML, 2, 100)
	if len(segs) != 2 || segs[0] != "First visible" || segs[1] != "Second visible" {
		t.Fatalf("got %v, want [First visible, Second visible]", segs)
	}
	doc.Replace(0, "第一段")
	doc.Replace(1, "第二段")
	rendered := doc.Render()
	if !strings.Contains(rendered, "Third visible") {
		t.Fatalf("beyond-limit text should remain untouched: %s", rendered)
	}

	_, runeLimited := ExtractSegments(`<body><p>Alpha</p><p>BetaGammaDelta</p></body>`, 10, 6)
	if len(runeLimited) != 1 || runeLimited[0] != "Alpha" {
		t.Fatalf("rune limit failed: %v", runeLimited)
	}
}

func TestExtractSegmentsSanitizesOnRenderAndEscapesTranslation(t *testing.T) {
	rawHTML := `<body>
  <script>evil()</script>
  <p onclick="steal()">Hello</p>
  <a href="javascript:alert(1)">Click</a>
  <img src="data:image/png;base64,AAA" onerror="bad()">
  <img src="data:text/html,<script>x</script>">
</body>`

	doc, segs := ExtractSegments(rawHTML, 10, 1000)
	if len(segs) != 2 {
		t.Fatalf("got %d segments %v, want 2", len(segs), segs)
	}
	doc.Replace(0, `<script>alert(1)</script>`)
	rendered := doc.Render()

	if strings.Contains(rendered, "<script>") {
		t.Fatalf("unescaped <script> found in rendered HTML: %s", rendered)
	}
	if !strings.Contains(rendered, "&lt;script&gt;alert(1)&lt;/script&gt;") {
		t.Fatalf("translated text was not HTML-escaped: %s", rendered)
	}
	if strings.Contains(rendered, "onclick=") || strings.Contains(rendered, "onerror=") {
		t.Fatalf("event handler attribute survived: %s", rendered)
	}
	if strings.Contains(rendered, "javascript:") {
		t.Fatalf("javascript: href survived: %s", rendered)
	}
	if !strings.Contains(rendered, `src="data:image/png;base64,AAA"`) {
		t.Fatalf("safe data:image/ src should be kept: %s", rendered)
	}
	if strings.Contains(rendered, "data:text/html") {
		t.Fatalf("unsafe data:text/html src survived: %s", rendered)
	}
}

func TestPlainSegmentsAndJoin(t *testing.T) {
	orig := "Hello team,\n\nhttps://example.com/path\n\n42\n\nPlease review the PR.\n"
	segs := PlainSegments(orig, 10, 1000)
	if len(segs) != 2 || segs[0] != "Hello team," || segs[1] != "Please review the PR." {
		t.Fatalf("got %v, want [Hello team,, Please review the PR.]", segs)
	}
	joined := JoinPlainSegments(orig, []string{"大家好，", "请审阅 PR。"})
	want := "大家好，\n\nhttps://example.com/path\n\n42\n\n请审阅 PR。\n"
	if joined != want {
		t.Fatalf("JoinPlainSegments = %q, want %q", joined, want)
	}

	inline := "https://example.com/top\nHello team,\nhttps://example.com/path\n42\nPlease review the PR.\n"
	inlineSegs := PlainSegments(inline, 10, 1000)
	if len(inlineSegs) != 2 || inlineSegs[0] != "Hello team," || inlineSegs[1] != "Please review the PR." {
		t.Fatalf("inline got %v, want [Hello team,, Please review the PR.]", inlineSegs)
	}
	inlineJoined := JoinPlainSegments(inline, []string{"大家好，", "请审阅 PR。"})
	inlineWant := "https://example.com/top\n大家好，\nhttps://example.com/path\n42\n请审阅 PR。\n"
	if inlineJoined != inlineWant {
		t.Fatalf("inline JoinPlainSegments = %q, want %q", inlineJoined, inlineWant)
	}
}
