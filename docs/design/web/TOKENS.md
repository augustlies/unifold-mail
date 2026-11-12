# 归一网页版 · 设计令牌（design-web v2，2026-11-12 定稿）

网页前端卡（`web/`）的界面以本目录为准：`*.png` 截图（1440×900，2 倍图）是长相，`html/*.html` 是结构与文案，`html/shared.css` 是样式，本页是令牌。v2 相对 v1 只改三处：logo 换 F1、侧栏邮箱挂服务商小图标、配色与标题字体向 F1 靠；布局、功能、文案不动。

## 颜色

| 令牌 | 亮色 | 暗色 | 用在哪 |
|---|---|---|---|
| `--bg` | `#F6F4F0` | `#121110` | 侧栏、页面底 |
| `--surface` | `#FFFCF8` | `#181716` | 列表、阅读区 |
| `--text` | `#1A1816` | `#EDEDED` | 正文 |
| `--muted` | `#5C5854` | `#A39E98` | 次要文字 |
| `--faint` | `#8A8580` | `#7A7570` | 更弱的提示 |
| `--line` / `--line-strong` | `#E8E4DE` / `#D9D4CC` | `#2C2A28` / `#3C3936` | 分隔线 |
| `--hover` / `--selected` | `#F3F0EB` / `#EBE6DF` | `#1E1C1B` / `#2C2A28` | 悬停、选中底色 |
| **`--accent` 墨蓝** | **`#2E2963`** | **`#A9A3E0`** | 未读点、选中竖条、链接、勾选、光标、`::selection`（配 `--accent-soft`） |
| `--accent-soft` | `#ECEAF3` | `#24213A` | 选中文字底色、浅强调底 |
| `--brand-ink` | `#2A254E` | `#8A84C6` | logo 信封盖（只给 logo 用） |
| `--compose` / `--compose-text` | `#1A1816` / `#FFFCF8` | `#EDEDED` / `#121110` | 「写邮件」等主按钮 |

旧的蓝色 `#1A56B8` / `#6B9AFF` / `#E8EEF8` / `#1A2740` 已全部去掉，QQ 头像的蓝灰也换成墨蓝灰（`--av-qq-*`、`--acct-qq`）。

### 语义色（取自 F1 的另三种颜色）

| 语义 | 令牌 | 亮色文字 | 暗色文字 | 圆点 | 浅底 亮 / 暗 | 用在哪 |
|---|---|---|---|---|---|---|
| 赭红 · 可疑/危险 | `--risk`（`--danger` 同值） | `#A8432A` | `#E58C6F` | — | `#F6E7E1` / `#33201A` | 「可疑」标签、待确认页提示 |
| 鼠尾草 · 正常/完成 | `--ok` | `#4F6B4C` | `#9DB894` | `--ok-dot` `#8FAA88` | `#E9EFE6` / `#1F2A1E` | 账户页「IMAP/SMTP 正常」圆点 |
| 赭黄 · 提醒/待办 | `--notice` | `#8A5A12` | `#E2B36C` | `--notice-dot` `#D9A456` | `#F7ECD9` / `#2E2414` | 「待审批」「可能有误」标签、「SMTP 未登录」 |

对比度（WCAG 2.x）：墨蓝 `#2E2963` 在 `--surface` 上 12.7:1、在 `--selected` 上 10.5:1；暗色 `#A9A3E0` 在 `#181716` 上 7.7:1。三种语义文字色在亮/暗两种底和选中底上都 ≥ 4.7:1，满足 AA。圆点只作辅助，旁边一定有文字。

## 字体

- 正文、列表、按钮（无衬线）：`--font: Geist, "Noto Sans CJK SC", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`
- 标题（衬线）：`--font-serif: "Noto Serif SC", "Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", STSong, serif`，`letter-spacing: .01em`
  - 用在：页面大标题（`.list-head h1`、`.main-head h1`，20px/700）、邮件标题（`.pane-title`，22px/700）、侧栏字标「归一」（16px/700）。
  - 不用在：邮件列表里的主题、正文、表格、设置项，这些仍是无衬线。
- 数字一律 `font-variant-numeric: tabular-nums`。
- 只在 CSS 字体栈里写名字，仓库不打包任何字体文件（Noto Serif SC 是 OFL，属新许可，不进仓库）。截图机装了系统字体，Geist 只在渲染用的临时副本里注入（见 `html/build_web.py` 的 `GEIST_DIR`）。

## 圆角、间距、尺寸

- 圆角 `--radius: 6px`（按钮、导航行、搜索框、标签）；头像与邮箱图标是圆形。
- 三栏：侧栏 288px · 列表 400px · 阅读区自适应；宽页面（账户、附件、设置、写邮件）是侧栏 + 主区。
- 行高：侧栏导航 32px，侧栏邮箱 44px，邮件列表行 ≥ 68px，表格行 12px 上下内边距。
- 阅读区正文最大宽 640px，内边距 28px 40px。
- 选中：`--selected` 底 + 左侧 2px `--accent` 竖条（侧栏导航上下各留 4px）。
- 阴影只有阅读区左侧一道 `--pane-shadow`，其他地方不用阴影。

## Logo（F1）

- 源文件 `logo.svg`（`favicon.svg` 同图）：三只叠在一起的半透明信封——墨蓝盖（`#2A254E`）压在最上，赭红信封（`#C8643F`）在左后，鼠尾草信封（`#9DB394`）在右前，赭黄（`#EAB068`）是鼠尾草信封的折线；手写 SVG，无外链、无位图。
- 侧栏左上角 28×28，后接衬线字标「归一」。暗色主题把墨蓝盖提亮为 `#8A84C6`（`web_kit.mark("dark")`），其余颜色不变。
- favicon 用 `favicon.svg`；不要给 logo 加底板、描边或阴影，不要改颜色顺序。

## 邮箱服务商小图标

- 只用于「自己的邮箱」：侧栏「我的邮箱」、写邮件的发件邮箱选择、邮箱账户页。发件人头像（教/张/基/?）仍是字母头像。
- 按每个邮箱一行列出，不按品牌合并；同品牌两个邮箱就是两行、两个同样的图标。
- 按邮箱地址的域名挂图标（`html/web_kit.py` 的 `PROVIDERS` / `provider_logo()`）：
  - `gmail.com`、`googlemail.com` → Gmail 四色 M
  - `qq.com`、`vip.qq.com`、`foxmail.com` → QQ 企鹅
  - `163.com`、`vip.163.com` → 网易红底「163」；`126.com` → 「126」；`yeah.net` → 「yeah」
  - 以 `.edu.cn` 或 `.edu` 结尾 → 通用校徽（鼠尾草绿盾牌 + 学位帽）
  - 其他域名 → 回退字母头像（`.avatar` + 首字）
- 图标都是自己画的简化标识，内联 SVG，不外链、不用官方位图。外框是 `--logo-tile` 圆形底（亮 `#FFFCF8`，暗 `#E4E0D9`）加 1px `--line` 内描边；侧栏 28px（图形 18px），写邮件选择器 24px（16px），账户表 32px（20px）。

## 重新出图

在装有 google-chrome、Pillow、Noto Sans/Serif CJK 的机器上：`cd html && GEIST_DIR=<放 geist-latin*.woff2 的目录> python3 build_web.py`。脚本会重写 `html/*.html`、上一级的截图和 `overview.png`。
