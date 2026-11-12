"""Unifold web design pages (mail views) — content unchanged from design-web v1."""
from __future__ import annotations

from web_kit import ACCOUNTS, acct_badge, html_page, ico, sidebar

# 赭黄 (notice) for pending / maybe-misfiled labels; 赭红 stays for 可疑
NOTICE_CATS = {"待审批", "可能有误"}

# ── Page contents ──────────────────────────────────────────────────────────
MAILS = [
    dict(unread=True, sel=True, frm="东南大学教务处", subj="期末考试安排已发布，请及时查看",
         prev="各位同学，2025–2026 学年第一学期期末考试安排已在教务系统公布…", when="09:14", cat="重要", risk=False),
    dict(unread=True, sel=False, frm="网易账号中心", subj="登录验证码 184276，15 分钟内有效",
         prev="你正在登录归一。验证码 184276，请勿转发他人。", when="08:41", cat="", risk=False),
    dict(unread=True, sel=False, frm="张维（示例导师）", subj="下周三组会改到 14:00，请带上周报",
         prev="教室仍在教三 204。材料提前发到群里即可，不必打印。", when="08:12", cat="重要", risk=False),
    dict(unread=False, sel=False, frm="GitHub", subj="Dependabot 提醒：unifold-mail 有 1 条告警",
         prev="A moderate severity vulnerability was detected in a dependency.", when="07:42", cat="", risk=False),
    dict(unread=False, sel=False, frm="什么值得买（示例订阅）", subj="今日折扣精选，点击可退订",
         prev="本周编辑挑选了几件数码配件。若不需要，邮件底部可退订。", when="07:10", cat="", risk=False),
    dict(unread=False, sel=False, frm="林晓（示例）", subj="租房合同扫描件，请帮忙看一下条款",
         prev="主要想确认退租和押金这两段。原件在附件里。", when="昨天 21:06", cat="重要", risk=False, yesterday=True),
    dict(unread=True, sel=False, frm="未知发件人", subj="请点击领取 8000 元（钓鱼示例）",
         prev="链接指向一个与官方域名仅差一个字母的地址。不要打开。", when="昨天 16:22", cat="可疑", risk=True, yesterday=True),
]


def mail_rows(items, mark_first_section=True):
    parts = []
    saw_y = False
    if mark_first_section:
        parts.append('<div class="d-section">今天</div>')
    for m in items:
        if m.get("yesterday") and not saw_y:
            parts.append('<div class="d-section">昨天</div>')
            saw_y = True
        cls = "mail"
        if m.get("unread"):
            cls += " is-unread"
        if m.get("sel"):
            cls += " is-selected"
        cat = ""
        if m.get("cat"):
            rc = " is-risk" if m.get("risk") else (" is-notice" if m["cat"] in NOTICE_CATS else "")
            cat = f'<div class="cat{rc}">{m["cat"]}</div>'
        dot = "dot" if m.get("unread") else "dot off"
        parts.append(
            f'<div class="{cls}"><div class="{dot}"></div><div>'
            f'<div class="from">{m["frm"]}</div>'
            f'<div class="subject">{m["subj"]}</div>'
            f'<div class="preview">{m["prev"]}</div></div>'
            f'<div><div class="when tabular">{m["when"]}</div>{cat}</div></div>'
        )
    return "".join(parts)


def page_reading(theme="light"):
    mid = f'''<section class="col-list">
    <div class="list-head"><h1>全部收件箱</h1></div>
    <div class="col-search">{ico("search",14)}<span>搜索邮件</span></div>
    <div class="d-list">{mail_rows(MAILS)}</div>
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
      <h2 class="pane-title">期末考试安排已发布，请及时查看</h2>
      <div class="who">
        <div class="avatar seu">教</div>
        <div>
          <div class="name">东南大学教务处</div>
          <div class="addr">jw@seu.edu.cn · 发给我</div>
        </div>
        <div class="when tabular">今天 09:14</div>
      </div>
      <div class="summary">
        <div class="h">{ico("sparkles",14)}摘要</div>
        <p>期末考试安排已发布，需在本周五 17:00 前核对科目与考场；有冲突可在系统提交调整。</p>
      </div>
      <hr class="hr"/>
      <div class="letter">
        <p>各位同学：</p>
        <p>2025–2026 学年第一学期期末考试安排已在教务系统公布。请于本周五 17:00 前登录系统核对科目、时间与考场，如有冲突请通过系统提交调整申请。</p>
        <p>考试期间请携带学生证，按时入场。具体纪律要求见附件说明。</p>
        <p>教务处</p>
      </div>
      <div class="attach">{ico("paperclip",14)}<b>考试纪律说明.pdf</b><span class="sz tabular">128 KB</span></div>
    </div>
  </section>'''
    return html_page("归一 · 收件箱", theme, sidebar("inbox", theme) + mid, wide=False)


def page_compose(theme="light"):
    opts = []
    for a in ACCOUNTS:
        on = " is-on" if a["key"] == "seu" else ""
        chk = ico("check", 14) if a["key"] == "seu" else ""
        opts.append(
            f'<div class="opt{on}">{acct_badge(a)}'
            f'<div class="name">{a["name"]}</div><div class="addr">{a["addr"]}</div>{chk}</div>'
        )
    main = f'''<section class="main">
    <div class="main-head"><h1>写邮件</h1>
      <div class="tools">
        <button class="tool">{ico("clock",16)}存草稿</button>
        <button class="tool is-primary">{ico("send",16)}发送</button>
      </div>
    </div>
    <div class="main-body">
      <div class="form">
        <div class="field picker">
          <div class="lbl">发件人</div>
          <div class="opts">{''.join(opts)}</div>
        </div>
        <div class="field"><div class="lbl">收件人</div><div class="val">张维 &lt;zhang.wei@seu.edu.cn&gt;</div></div>
        <div class="field"><div class="lbl">抄送</div><div class="val" style="color:var(--muted)">添加抄送</div></div>
        <div class="field"><div class="lbl">主题</div><div class="val">本周组会材料已放在网盘</div></div>
        <div class="body-area">
          <p>张老师您好：</p>
          <p>本周组会材料已整理好，包括上周进度与下阶段计划，放在课题组网盘「11 月组会」文件夹。如时间仍为周三 14:00、教三 204，我将按时到场。</p>
          <p>如需补充实验数据，请告诉我，周五前可以补上。</p>
          <p>林晓</p>
        </div>
        <div class="compose-foot">
          <div class="file">{ico("paperclip",16)}<b>周报-11月.pdf</b> · 540 KB</div>
          <div class="sp"></div>
        </div>
      </div>
    </div>
  </section>'''
    return html_page("归一 · 写邮件", theme, sidebar("compose", theme) + main, wide=True)


def page_approval(theme="light"):
    items = [
        dict(sel=True, unread=True, frm="Agent「文书」", subj="请校外专家审阅开题报告（草稿）",
             prev="收件人 张维 · 待你批准后由东南大学发出", when="刚刚", cat="待审批", risk=False),
        dict(sel=False, unread=True, frm="Agent「事务」", subj="实验室耗材采购询价",
             prev="收件人 供应商（示例）· 待批准", when="昨天", cat="待审批", risk=False),
    ]
    mid = f'''<section class="col-list">
    <div class="list-head"><h1>待审批</h1><span class="sub">2 封草稿</span></div>
    <div class="d-list"><div class="d-section">待发出</div>{mail_rows(items, False)}</div>
  </section>
  <section class="pane">
    <div class="pane-toolbar">
      <button class="tool is-ghost">{ico("pencil",16)}编辑</button>
      <button class="tool">驳回</button>
      <button class="tool is-primary right">{ico("check",16)}批准并发送</button>
    </div>
    <div class="pane-body">
      <div class="pane-kicker"><span class="acct-dot seu"></span>由 Agent「文书」起草 · 尚未发出</div>
      <h2 class="pane-title">请校外专家审阅开题报告</h2>
      <div class="meta-row"><div class="k">发件人</div><div class="v">林晓 · linxiao@seu.edu.cn</div></div>
      <div class="meta-row"><div class="k">收件人</div><div class="v">张维 &lt;zhang.wei@seu.edu.cn&gt;</div></div>
      <div class="meta-row"><div class="k">起草</div><div class="v agent-tag">{ico("bot",14)}Agent「文书」 · 根据开题材料拟稿，发送前须你确认</div></div>
      <hr class="hr"/>
      <div class="letter">
        <p>张老师您好：</p>
        <p>附上开题报告最新稿，烦请转交校外审阅专家。相较上次，主要补充了实验设计的对照说明，以及风险与进度表。如格式或称呼需要改动，我按您的意见再改一版。</p>
        <p>希望本周五前能得到初步意见，以便在组会上讨论。</p>
        <p>谢谢，顺颂教安。</p>
        <p>林晓<br/>东南大学</p>
      </div>
      <div class="attach">{ico("paperclip",14)}<b>开题报告-草稿.docx</b><span class="sz tabular">1.8 MB</span></div>
    </div>
  </section>'''
    return html_page("归一 · 待审批", theme, sidebar("approval", theme) + mid)


def page_confirm(theme="light"):
    items = [
        dict(sel=True, unread=True, frm="未知发件人", subj="请点击领取 8000 元（钓鱼示例）",
             prev="系统标为可疑。链接域名与官方仅差一个字母。", when="昨天 16:22", cat="可疑", risk=True),
        dict(sel=False, unread=True, frm="什么值得买（示例订阅）", subj="今日折扣精选，点击可退订",
             prev="建议归入订阅。可确认或改为广告。", when="今天 07:10", cat="订阅", risk=False),
        dict(sel=False, unread=True, frm="GitHub", subj="Dependabot 提醒：unifold-mail 有 1 条告警",
             prev="建议归入通知。发件人已在常用联系人中。", when="今天 07:42", cat="通知", risk=False),
    ]
    mid = f'''<section class="col-list">
    <div class="list-head"><h1>待确认</h1><span class="sub">3 封</span></div>
    <div class="d-list"><div class="d-section">需你过目</div>{mail_rows(items, False)}</div>
  </section>
  <section class="pane">
    <div class="pane-toolbar">
      <button class="tool is-ghost">这是正常邮件</button>
      <button class="tool">保持可疑标记</button>
      <button class="tool is-primary right">标为垃圾邮件</button>
    </div>
    <div class="pane-body">
      <div class="pane-kicker"><span class="is-risk">可疑</span> · 未知发件人 · 未通过发件域名检查</div>
      <h2 class="pane-title">请点击领取 8000 元（钓鱼示例）</h2>
      <div class="who">
        <div class="avatar gmail">?</div>
        <div>
          <div class="name">未知发件人</div>
          <div class="addr">support@paypa1-secure.example</div>
        </div>
        <div class="when tabular">昨天 16:22</div>
      </div>
      <div class="call">
        <p class="q">归一将此信标为可疑：发件域名与常见品牌仅差一个字母，正文催促点击领取款项。建议不要打开链接。</p>
      </div>
      <hr class="hr"/>
      <div class="letter">
        <p>尊敬的用户：</p>
        <p>您有一笔 8000 元待领取，请于 24 小时内点击下方链接完成验证，否则将视为放弃。（此段为演示用的仿钓鱼样本，并未包含真实链接。）</p>
      </div>
    </div>
  </section>'''
    return html_page("归一 · 待确认", theme, sidebar("confirm", theme) + mid)


def page_rescue(theme="light"):
    items = [
        dict(sel=True, unread=False, frm="国家自然科学基金委员会（示例）", subj="申请回执：项目材料已收到",
             prev="被自动归入广告。回执类邮件，建议恢复到收件箱。", when="周一 11:20", cat="可能有误", risk=False),
    ]
    mid = f'''<section class="col-list">
    <div class="list-head"><h1>救援</h1><span class="sub">1 封</span></div>
    <div class="d-list"><div class="d-section">可能被分错过</div>{mail_rows(items, False)}</div>
  </section>
  <section class="pane">
    <div class="pane-toolbar">
      <button class="tool">保持原分类</button>
      <button class="tool is-primary right">{ico("undo-2",16)}恢复到收件箱</button>
    </div>
    <div class="pane-body">
      <div class="pane-kicker"><span class="acct-dot seu"></span>东南大学 · 原归入「广告」</div>
      <h2 class="pane-title">申请回执：项目材料已收到</h2>
      <div class="who">
        <div class="avatar seu">基</div>
        <div>
          <div class="name">国家自然科学基金委员会（示例）</div>
          <div class="addr">receipt@nsfc.example.edu.cn · 发给我</div>
        </div>
        <div class="when tabular">周一 11:20</div>
      </div>
      <div class="summary">
        <div class="h">{ico("sparkles",14)}为何出现在这里</div>
        <p>系统将这封回执归入广告。正文含有项目编号与受理说明，更像事务通知。你可以把它恢复到收件箱，或维持原分类。</p>
      </div>
      <hr class="hr"/>
      <div class="letter">
        <p>林晓同志：</p>
        <p>你提交的项目申请材料已于 11 月 10 日收妥。请在系统中核对应答编号 NSFC-2026-00XXXX，无需再寄纸质件。本邮件为演示用的示例回执，并非真实来函。</p>
        <p>办公室</p>
      </div>
    </div>
  </section>'''
    return html_page("归一 · 救援", theme, sidebar("rescue", theme) + mid)
