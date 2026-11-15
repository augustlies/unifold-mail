package repository

import (
	"context"
	"strings"
	"testing"
)

func TestStripLinkNoise(t *testing.T) {
	long := "https://r.openai.com/ls/click?upn=u001.I-2FaYIbqh" + strings.Repeat("Ab-2F", 60)
	for in, want := range map[string]string{
		"(" + long + ")\n\n(" + long + ")\n大理石雕像 还是 黏土动画？": "大理石雕像 还是 黏土动画？",
		"(" + long: "",
		"[https://x.com/a] [https://x.com/b]\n----\n你好": "你好",
		"<https://x.com/a>\n| · |\nHello":               "Hello",
		long + " 确认你的邮件地址":                              "确认你的邮件地址",
		"会议改到明天下午三点。(https://example.com/m)":            "会议改到明天下午三点。",
		"Visit www.example.com today":                   "Visit today",
		"价格 (含税) 100 元 [详情]":                            "价格 (含税) 100 元 [详情]",
		"🎉\n(https://x.com)":                            "🎉",
		"http 协议和 https 的区别":                            "http 协议和 https 的区别",
	} {
		if got := CleanSnippetText(StripLinkNoise(in)); got != want {
			t.Errorf("StripLinkNoise(%.40q) = %q, want %q", in, got, want)
		}
	}
}

func TestSnippetFromBodySkipsLeadingLinks(t *testing.T) {
	plain := "(https://r.example.com/ls/click?upn=abc)\n\n[https://r.example.com/img]\n—— \n你好，这是正文第一句。点此 https://x.com/y 查看"
	if got := snippetFromBody(plain, ""); got != "你好，这是正文第一句。点此 查看" {
		t.Fatalf("snippetFromBody = %q", got)
	}
	html := `<a href="https://x.com"><img src="https://x.com/a.png"></a><p>(https://r.example.com/c)</p><p>Hello from HTML</p>`
	if got := snippetFromBody("(https://r.example.com/only)", html); got != "Hello from HTML" {
		t.Fatalf("link-only plain should fall back to HTML, got %q", got)
	}
}

func TestMaintenanceLinkSnippetsListAndRebuild(t *testing.T) {
	ctx := context.Background()
	repo := newTestRepo(t)
	alice := mustUser(t, repo, "alice")
	id := mustMessageWithBody(t, repo, alice.ID, "alice@163.com")
	msg, err := repo.GetMessage(ctx, alice.ID, id)
	if err != nil {
		t.Fatalf("GetMessage: %v", err)
	}
	normal := mustMessageWithBody(t, repo, alice.ID, "alice2@163.com")
	nmsg, _ := repo.GetMessage(ctx, alice.ID, normal)
	setSnippet(t, repo, alice.ID, normal, "请查看 (https://x.com/a) 的说明")
	if ids, _ := repo.ListCodeSnippetMessages(ctx, alice.ID, nmsg.AccountID, 0); len(ids) != 0 {
		t.Fatalf("link inside a sentence should not be listed: %v", ids)
	}

	setSnippet(t, repo, alice.ID, id, "(https://r.openai.com/ls/click?upn=u001.I-2FaYIbqh")
	ids, err := repo.ListCodeSnippetMessages(ctx, alice.ID, msg.AccountID, 0)
	if err != nil || len(ids) != 1 || ids[0] != id {
		t.Fatalf("ListCodeSnippetMessages = %v, %v; want [%s]", ids, err, id)
	}
	if got, err := repo.RebuildSnippet(ctx, alice.ID, id); err != nil || got != "正文" {
		t.Fatalf("RebuildSnippet with body = %q, %v; want 正文", got, err)
	}
	// no stored body: the links are stripped from the stored preview itself
	dropBody(t, repo, alice.ID, id)
	setSnippet(t, repo, alice.ID, id, "(https://r.example.com/a) [https://r.example.com/b] 你好，欢迎")
	if got, err := repo.RebuildSnippet(ctx, alice.ID, id); err != nil || got != "你好，欢迎" || snippetOf(t, repo, alice.ID, id) != "你好，欢迎" {
		t.Fatalf("RebuildSnippet without body = %q, %v; want 你好，欢迎", got, err)
	}
	setSnippet(t, repo, alice.ID, id, "https://r.example.com/only-a-cut-link")
	if got, _ := repo.RebuildSnippet(ctx, alice.ID, id); got != "" {
		t.Fatalf("link-only preview without body = %q, want empty", got)
	}
}
