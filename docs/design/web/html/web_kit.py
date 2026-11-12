"""Unifold web design kit: icons, F1 logo mark, mailbox provider logos, sidebar, page shell."""
from __future__ import annotations

from pathlib import Path

HERE = Path(__file__).resolve().parent
LOGO_SVG = (HERE.parent / "logo.svg").read_text(encoding="utf-8")

ICONS = {
    "inbox": '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    "mail": '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    "send": '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/>',
    "star": '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
    "clock": '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    "clipboard-check": '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
    "shield": '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    "undo-2": '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"/>',
    "paperclip": '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
    "plus": '<path d="M5 12h14"/><path d="M12 5v14"/>',
    "search": '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    "reply": '<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
    "archive": '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
    "trash": '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
    "more": '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
    "sparkles": '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/>',
    "chevron-down": '<path d="m6 9 6 6 6-6"/>',
    "check": '<path d="M20 6 9 17l-5-5"/>',
    "x": '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    "pencil": '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
    "settings": '<path d="M9.671 4.136H2.5v16h6.24"/><path d="M14 19.5v-8"/><path d="M18 19.5v-4"/><path d="M22 19.5v-2"/><path d="M22 13.5V4.136H12.329"/>',
    "settings-2": '<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
    "file-text": '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    "image": '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    "file-archive": '<path d="M16 22h2a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v18"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><rect width="8" height="5" x="6" y="14" rx="1"/><path d="M10 14v7"/>',
    "file": '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
    "key": '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
    "bot": '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
    "refresh": '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    "copy": '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
}
ICONS["square-pen"] = (
    '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>'
    '<path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"/>'
)


def ico(name, size=16, stroke=1.75, cls=""):
    return (
        f'<svg class="ico {cls}" width="{size}" height="{size}" viewBox="0 0 24 24" '
        f'fill="none" stroke="currentColor" stroke-width="{stroke}" '
        f'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
        f'{ICONS[name]}</svg>'
    )


# ── F1 logo mark (logo.svg is the source; dark theme lifts the 墨蓝 flap) ──
def mark(theme="light"):
    svg = LOGO_SVG.split("<svg", 1)[1]
    svg = "<svg" + svg
    svg = svg.replace('width="512" height="512" role="img" aria-label="归一"',
                      'class="mark" width="28" height="28" aria-hidden="true"')
    svg = svg.replace("<title>归一</title>", "")
    pre = f"mk-{theme}-"
    svg = svg.replace('id="f1-', f'id="{pre}').replace("url(#f1-", f"url(#{pre}")
    if theme == "dark":
        svg = svg.replace('fill="#2A254E" fill-opacity=".97"', 'fill="#8A84C6" fill-opacity=".95"')
    return svg


# ── Own-mailbox provider logos: simplified, self-drawn, inline SVG ─────────
def _gmail():
    return ('<svg viewBox="0 0 24 24" aria-hidden="true">'
            '<path d="M4 8.3v9.2a1 1 0 0 0 1 1h2.6v-8.1z" fill="#4285F4"/>'
            '<path d="M16.4 10.4v8.1H19a1 1 0 0 0 1-1V8.3z" fill="#34A853"/>'
            '<path d="M7.6 10.4 12 13.7l4.4-3.3V7.5L12 10.8 7.6 7.5z" fill="#EA4335"/>'
            '<path d="M4 8.3c0-1.5 1.7-2.3 2.9-1.4l.7.6v2.9z" fill="#C5221F"/>'
            '<path d="m16.4 7.5.7-.6c1.2-.9 2.9-.1 2.9 1.4l-3.6 2.1z" fill="#FBBC04"/></svg>')


def _qq():
    return ('<svg viewBox="0 0 24 24" aria-hidden="true">'
            '<ellipse cx="12" cy="12.6" rx="6" ry="7.6" fill="#1A1816"/>'
            '<ellipse cx="12" cy="15" rx="3.9" ry="4.9" fill="#FFFFFF"/>'
            '<path d="M7.4 12.6c3 1.4 6.2 1.4 9.2 0l-.5 1.8c-2.7 1.1-5.5 1.1-8.2 0z" fill="#E8382F"/>'
            '<circle cx="10.3" cy="9.3" r="1.15" fill="#FFFFFF"/><circle cx="13.7" cy="9.3" r="1.15" fill="#FFFFFF"/>'
            '<circle cx="10.5" cy="9.4" r=".55" fill="#1A1816"/><circle cx="13.5" cy="9.4" r=".55" fill="#1A1816"/>'
            '<ellipse cx="12" cy="11.3" rx="1.5" ry=".85" fill="#F5B000"/>'
            '<ellipse cx="9.2" cy="20.4" rx="2.2" ry=".95" fill="#F5B000"/>'
            '<ellipse cx="14.8" cy="20.4" rx="2.2" ry=".95" fill="#F5B000"/></svg>')


def _netease(label="163"):
    return ('<svg viewBox="0 0 24 24" aria-hidden="true">'
            '<rect x="2.5" y="5.5" width="19" height="13" rx="2.6" fill="#D7282F"/>'
            f'<text x="12" y="14.75" text-anchor="middle" font-family="Geist,Arial,sans-serif" '
            f'font-size="{7.6 if len(label) <= 3 else 6}" font-weight="700" fill="#FFFFFF" letter-spacing=".2">{label}</text></svg>')


def _edu():
    return ('<svg viewBox="0 0 24 24" aria-hidden="true">'
            '<path d="M12 2.8 19.2 5.4v5.8c0 4.7-3.1 8-7.2 9.8-4.1-1.8-7.2-5.1-7.2-9.8V5.4z" fill="#5B7757"/>'
            '<path d="M12 7.6 17 9.9l-5 2.3-5-2.3z" fill="#FFFCF8"/>'
            '<path d="M9.2 11.2v2.6c1.8 1.1 3.8 1.1 5.6 0v-2.6" fill="none" stroke="#FFFCF8" stroke-width="1.1" stroke-linejoin="round"/>'
            '<path d="M16.4 10.2v3.4" stroke="#E7AE62" stroke-width="1" stroke-linecap="round"/></svg>')


PROVIDERS = {
    "gmail.com": _gmail, "googlemail.com": _gmail,
    "qq.com": _qq, "vip.qq.com": _qq, "foxmail.com": _qq,
    "163.com": lambda: _netease("163"), "vip.163.com": lambda: _netease("163"),
    "126.com": lambda: _netease("126"), "yeah.net": lambda: _netease("yeah"),
}


def provider_logo(addr: str):
    """Inline SVG for a mailbox's provider by its domain, or None if unknown."""
    dom = addr.rsplit("@", 1)[-1].lower()
    if dom in PROVIDERS:
        return PROVIDERS[dom]()
    if dom.endswith(".edu.cn") or dom.endswith(".edu"):
        return _edu()
    return None


def acct_badge(a: dict) -> str:
    """Provider logo for one mailbox; falls back to the letter avatar."""
    svg = provider_logo(a["addr"])
    if svg:
        return f'<div class="acct-logo" title="{a["name"]}">{svg}</div>'
    return f'<div class="avatar {a["key"]}">{a["initial"]}</div>'


ACCOUNTS = [
    dict(key="gmail", initial="G", addr="lin.xiao@gmail.com", name="Gmail", unread=3),
    dict(key="qq", initial="Q", addr="linxiao@qq.com", name="QQ 邮箱", unread=2),
    dict(key="n163", initial="网", addr="lin.xiao@163.com", name="163 邮箱", unread=0),
    dict(key="seu", initial="东", addr="linxiao@seu.edu.cn", name="东南大学", unread=3),
]


def sidebar(active: str, theme: str = "light") -> str:
    def row(key, icon, label, count=None, attn=False):
        on = " is-on" if active == key else ""
        cnt = ""
        if count is not None:
            cls = "count tabular" + (" is-attn" if attn else "")
            cnt = f'<span class="{cls}">{count}</span>'
        return f'<div class="row{on}">{ico(icon,16)}<span class="label">{label}</span>{cnt}</div>'

    accts = []
    for a in ACCOUNTS:
        unread = f'<span class="count tabular">{a["unread"]}</span>' if a["unread"] else ""
        accts.append(
            f'<div class="acct">{acct_badge(a)}'
            f'<div class="meta"><div class="addr">{a["addr"]}</div>'
            f'<div class="prov">{a["name"]}</div></div>{unread}</div>'
        )
    set_on = " is-on" if active == "settings" else ""
    return f'''<aside class="side">
    <div class="side-brand">{mark(theme)}<div class="wordmark">归一</div></div>
    <button class="compose">{ico("square-pen" if "square-pen" in ICONS else "pencil",16)}写邮件</button>
    <div class="scroll">
      <div class="sec"><div class="sec-h">常用</div>
        {row("inbox","inbox","全部收件箱","8")}
        {row("unread","mail","全部未读","8")}
        {row("sent","send","全部已发")}
        {row("star","star","全部星标","3")}
        {row("drafts","clock","待发送","1",True)}
      </div>
      <div class="sec"><div class="sec-h">待处理</div>
        {row("approval","clipboard-check","待审批","2",True)}
        {row("confirm","shield","待确认","3",True)}
        {row("rescue","undo-2","救援","1",True)}
      </div>
      <div class="sec"><div class="sec-h">我的邮箱<button class="icon-btn" aria-label="添加邮箱">{ico("plus",14)}</button></div>
        {''.join(accts)}
      </div>
      <div class="sec"><div class="sec-h">工具</div>
        {row("files","paperclip","附件管理")}
      </div>
    </div>
    <div class="foot"><span class="hint">示例数据</span>
      <button class="set{set_on}">{ico("settings-2",14)}设置</button>
    </div>
  </aside>'''


def html_page(title: str, theme: str, desk_inner: str, wide: bool = False) -> str:
    th = ' data-theme="dark"' if theme == "dark" else ""
    wide_cls = " is-wide" if wide else ""
    return f'''<!DOCTYPE html>
<html lang="zh-CN"{th}>
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=1440, initial-scale=1"/>
<title>{title}</title>
<link rel="icon" type="image/svg+xml" href="../favicon.svg"/>
<link rel="stylesheet" href="shared.css"/>
</head>
<body>
<div class="desk{wide_cls}">
{desk_inner}
</div>
</body>
</html>'''
