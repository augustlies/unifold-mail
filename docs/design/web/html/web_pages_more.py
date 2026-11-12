"""Unifold web design pages (wide views + search) — content unchanged from design-web v1."""
from __future__ import annotations

from web_kit import ACCOUNTS, acct_badge, html_page, ico, sidebar
from web_pages import MAILS, mail_rows  # noqa: F401


def page_accounts(theme="light"):
    rows = [
        ("gmail", "G", "lin.xiao@gmail.com", "Gmail", "IMAP 正常", "SMTP 正常", "今天 09:41", "3", False),
        ("qq", "Q", "linxiao@qq.com", "QQ 邮箱", "IMAP 正常", "SMTP 正常", "今天 09:40", "2", False),
        ("n163", "网", "lin.xiao@163.com", "163 邮箱", "IMAP 正常", "SMTP 未登录", "昨天 22:18", "—", True),
        ("seu", "东", "linxiao@seu.edu.cn", "东南大学", "IMAP 正常", "SMTP 正常", "今天 09:41", "3", False),
    ]
    trs = []
    for key, ini, addr, name, imap, smtp, sync, unread, warn in rows:
        smtp_cls = "warn" if warn else "ok"
        act = '<span class="act">重新登录</span>' if warn else ''
        trs.append(f'''<tr>
          <td><div class="name">{acct_badge(dict(key=key, initial=ini, addr=addr, name=name))}<div><div>{addr}</div><div class="muted">{name}</div></div></div></td>
          <td><span class="status"><i></i>{imap}</span></td>
          <td class="{smtp_cls}"><span class="status{' is-warn' if warn else ''}"><i></i>{smtp}</span> {act}</td>
          <td class="muted num">{sync}</td>
          <td class="num">{unread}</td>
        </tr>''')
    main = f'''<section class="main">
    <div class="main-head"><h1>邮箱账户</h1><span class="sub">4 个邮箱</span>
      <div class="tools"><button class="tool is-primary">{ico("plus",16)}添加账户</button></div>
    </div>
    <div class="main-body">
      <table class="table">
        <thead><tr><th>账户</th><th>收信</th><th>发信</th><th class="num">上次同步</th><th class="num">未读</th></tr></thead>
        <tbody>{''.join(trs)}</tbody>
      </table>
    </div>
  </section>'''
    return html_page("归一 · 邮箱账户", theme, sidebar("accounts", theme) + main, wide=True)


def page_files(theme="light"):
    files = [
        (True, "file-text", "考试纪律说明.pdf", "PDF", "东南大学", "教务处", "今天 09:14", "128 KB"),
        (False, "file-text", "租房合同扫描件.pdf", "PDF", "Gmail", "林晓", "昨天 21:06", "2.4 MB"),
        (False, "file-text", "周报-11月.pdf", "PDF", "东南大学", "我", "周一", "540 KB"),
        (False, "image", "实验室门口.jpg", "图片", "QQ 邮箱", "张维", "10月28日", "1.1 MB"),
        (False, "file-archive", "unifold-mail-log.zip", "压缩包", "Gmail", "GitHub", "10月21日", "86 KB"),
        (False, "file", "开题报告-草稿.docx", "文档", "东南大学", "我", "10月19日", "1.8 MB"),
        (False, "file-text", "报销发票.pdf", "PDF", "163 邮箱", "财务处（示例）", "10月12日", "320 KB"),
    ]
    trs = []
    for sel, icon, name, typ, box, frm, when, size in files:
        cls = ' class="is-selected"' if sel else ""
        trs.append(f'''<tr{cls}>
          <td class="clip"><div class="name">{ico(icon,16)}{name}</div></td>
          <td class="muted">{typ}</td>
          <td class="muted">{box}</td>
          <td class="muted">{frm}</td>
          <td class="muted num">{when}</td>
          <td class="muted num">{size}</td>
        </tr>''')
    main = f'''<section class="main">
    <div class="main-head"><h1>附件管理</h1><span class="sub">7 个文件</span></div>
    <div class="main-body">
      <div class="filters">
        <span class="chip is-on">全部邮箱</span>
        <span class="chip">东南大学</span>
        <span class="chip">Gmail</span>
        <span class="chip">QQ 邮箱</span>
        <span class="chip">163 邮箱</span>
        <span class="sep"></span>
        <span class="chip is-on">全部类型</span>
        <span class="chip">PDF</span>
        <span class="chip">图片</span>
        <span class="chip">压缩包</span>
      </div>
      <table class="table">
        <thead><tr><th>文件</th><th>类型</th><th>邮箱</th><th>来自</th><th class="num">时间</th><th class="num">大小</th></tr></thead>
        <tbody>{''.join(trs)}</tbody>
      </table>
    </div>
  </section>'''
    return html_page("归一 · 附件管理", theme, sidebar("files", theme) + main, wide=True)


def page_settings(theme="light"):
    perms = [
        ("读取收件箱与已发送", True),
        ("起草回复与新邮件", True),
        ("不经审批直接发送", False),
        ("修改邮件分类", True),
        ("读取附件", True),
    ]
    perm_html = "".join(
        f'<div class="perm"><span>{n}</span><span class="{"on" if on else "off"}">{"允许" if on else "禁止"}</span></div>'
        for n, on in perms
    )
    main = f'''<section class="main">
    <div class="main-head"><h1>设置</h1></div>
    <div class="main-body">
      <div class="settings">
        <nav class="set-nav">
          <a>通用</a>
          <a>通知</a>
          <a class="is-on">AI Agent</a>
          <a>MCP 令牌</a>
          <a>关于</a>
        </nav>
        <div class="set-pane">
          <h2>AI Agent</h2>
          <p class="lead">代理可以起草和整理，但不能绕过你直接往外发信。</p>

          <div class="group-label">已启用的代理</div>
          <div class="kv"><div class="k">Agent「文书」</div><div class="v">起草回复与摘要</div><div class="switch" title="开"></div></div>
          <div class="kv"><div class="k">Agent「事务」</div><div class="v">采购与行程草稿</div><div class="switch" title="开"></div></div>

          <div class="group-label">权限</div>
          {perm_html}

          <div class="group-label">MCP 令牌</div>
          <div class="kv"><div class="k">Cursor 本地</div><div class="v">只读邮件 · 今天用过</div><div class="act">撤销</div></div>
          <div class="kv"><div class="k">实验室自动化</div><div class="v">起草与读附件 · 9月2日创建</div><div class="act">撤销</div></div>
          <div style="margin-top:16px"><button class="tool is-ghost">{ico("plus",14)}新建令牌</button></div>
        </div>
      </div>
    </div>
  </section>'''
    return html_page("归一 · 设置", theme, sidebar("settings", theme) + main, wide=True)


def page_search(theme="light"):
    items = [
        dict(sel=True, unread=True, frm="张维（示例导师）", subj="下周三组会改到 14:00，请带上周报",
             prev="教室仍在教三 204。材料提前发到群里即可，不必打印。", when="今天 08:12", cat="重要", risk=False),
        dict(sel=False, unread=False, frm="我", subj="本周组会材料已放在网盘",
             prev="草稿 · 尚未发送", when="今天 09:20", cat="草稿", risk=False),
        dict(sel=False, unread=False, frm="林晓（示例）", subj="上周组会纪要",
             prev="已发送 · 东南大学", when="11月5日", cat="", risk=False),
    ]
    mid = f'''<section class="col-list">
    <div class="list-head"><h1>搜索</h1><span class="sub">3 封</span></div>
    <div class="col-search">{ico("search",14)}<span class="q">组会</span><span class="sp"></span>{ico("x",14)}</div>
    <div class="d-list"><div class="d-section">结果</div>{mail_rows(items, False)}</div>
  </section>
  <section class="pane">
    <div class="pane-toolbar">
      <button class="tool">{ico("reply",16)}回复</button>
      <button class="tool">{ico("archive",16)}归档</button>
      <button class="tool">{ico("trash",16)}删除</button>
      <button class="tool right">{ico("more",16)}</button>
    </div>
    <div class="pane-body">
      <div class="pane-kicker"><span class="acct-dot seu"></span>重要 · 东南大学</div>
      <h2 class="pane-title">下周三组会改到 14:00，请带上周报</h2>
      <div class="who">
        <div class="avatar seu">张</div>
        <div>
          <div class="name">张维（示例导师）</div>
          <div class="addr">zhang.wei@seu.edu.cn · 发给我</div>
        </div>
        <div class="when tabular">今天 08:12</div>
      </div>
      <div class="summary">
        <div class="h">{ico("sparkles",14)}摘要</div>
        <p>下周三组会改到 14:00，教三 204，请带上周报；材料可先发到群里，不必打印。</p>
      </div>
      <hr class="hr"/>
      <div class="letter">
        <p>林晓：</p>
        <p>下周三组会改到 14:00，教室仍在教三 204。请带上周报，材料提前发到群里即可，不必打印。</p>
        <p>张维</p>
      </div>
    </div>
  </section>'''
    return html_page("归一 · 搜索", theme, sidebar("inbox", theme) + mid)
