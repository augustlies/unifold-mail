# DESIGN.md —— 「归一」(Unifold) 网页设计令牌与前端视觉规矩

> **网页视觉以 `docs/design/web/` 为准（`TOKENS.md`、截图、`html/shared.css`），本文件是它在 `web/` 的落地版，数值与 `TOKENS.md` 不一致时以 `TOKENS.md` 为准。** 设计稿目录只读，不改。

- **组件库定为 shadcn/ui，不再更换组件库。** 组件在 `web/src/components/ui/`（`pnpm dlx shadcn@2.3.0 add <名>` 生成，配置 `web/components.json`，Tailwind v3）。
- **每张前端卡只用 `web/src/components/ui/` 的 shadcn 组件，不自写同类基础组件**（按钮、输入框、卡片、徽章、标签页、开关、提示等）。
- **手机 Expo 端使用同一套 hex 数值**（下表 hex 列）。
- `web/components.json` 的 `tailwind.css` 指向 `vite.config.ts`（入口 CSS 是其中的虚拟模块 `CSS_CODE`，`web/` 不建 index.css）。若以后新加的组件自带 `cssVars`/Tailwind 配置，CLI 会改写这两个文件：生成后用 `git diff` 检查，还原 CLI 的改动并按本文件手工补令牌。
- 落地位置：CSS 变量数值在 `web/vite.config.ts`（虚拟 CSS 的 `:root` 与 `.dark`），Tailwind 映射在 `web/tailwind.config.ts`，`cn()` 在 `web/src/lib/utils.ts`。
- **悬停/聚焦浅底约定**：本项目 `accent` 是墨蓝强调色，不作悬停底。shadcn 生成的组件里用作悬停/聚焦浅底的 `bg-accent` 一律换成 `bg-muted`、`text-accent-foreground` 换成 `text-foreground`（含 `hover:`/`focus:`/`data-[state=open]:`/`aria-selected:`/`data-[selected=true]:` 前缀）；以后新生成的组件照此改。

## 页面 ↔ 设计稿对照

均在 `docs/design/web/`：截图 `*.png`（1440×900，2 倍图），结构与文案 `html/*.html`，样式 `html/shared.css`。

| 页面 | 截图 | html |
|---|---|---|
| 收件箱 | `inbox-desktop`（总览见 `overview.png`） | `html/inbox-desktop.html`；暗色 `html/inbox-desktop-dark.html` |
| 邮件详情 | `reading-desktop.png`；暗色 `reading-desktop-dark.png` | `html/reading-desktop.html`、`html/reading-desktop-dark.html` |
| 审批 | `approval-desktop.png` | `html/approval-desktop.html` |
| 待确认 | `confirm-desktop.png` | `html/confirm-desktop.html` |
| 账户 | `accounts-desktop.png` | `html/accounts-desktop.html` |
| 设置 | `settings-desktop.png` | `html/settings-desktop.html` |
| 搜索 | `search-desktop.png` | `html/search-desktop.html` |
| 附件 | `attachments-desktop.png` | `html/attachments-desktop.html` |
| 写邮件 | `compose-desktop.png` | `html/compose-desktop.html` |
| 救援 | `rescue-desktop.png` | `html/rescue-desktop.html` |

## 颜色

`H S% L%` 供 `hsl(var(--x))` 使用，由 hex 换算、保留一位小数；**hex 为准**、供 Expo。

| 令牌 | 用在哪（TOKENS.md 原名） | 浅色 HSL | 浅色 hex | 深色 HSL | 深色 hex |
|---|---|---|---|---|---|
| `--background` | 页面底、侧栏（TOKENS `--bg`） | `0 0% 100%` | #FFFFFF | `30 5.9% 6.7%` | #121110 |
| `--foreground` | 正文（`--text`） | `0 0% 9%` | #1A1816 | `0 0% 92.9%` | #EDEDED |
| `--card` | 列表、阅读区、卡片（`--surface`） | `0 0% 100%` | #FFFFFF | `30 4.3% 9%` | #181716 |
| `--popover` | 浮层（同 `--surface`） | `0 0% 100%` | #FFFFFF | `30 4.3% 9%` | #181716 |
| `--sidebar` | 侧栏（同 `--bg`） | `0 0% 100%` | #FFFFFF | `30 5.9% 6.7%` | #121110 |
| `--muted` | 悬停底（`--hover`） | `0 0% 96.1%` | #F5F5F5 | `20 5.3% 11.2%` | #1E1C1B |
| `--muted-foreground` | 次要文字（`--muted`） | `0 0% 40%` | #5C5854 | `32.7 5.6% 61.8%` | #A39E98 |
| `--faint` | 更弱的提示（`--faint`） | `0 0% 55%` | #8A8580 | `30 4.3% 45.9%` | #7A7570 |
| `--selected` | 选中底（`--selected`） | `0 0% 92.2%` | #EBE6DF | `30 4.8% 16.5%` | #2C2A28 |
| `--primary` | 主按钮「写邮件」「批准」等（`--compose`） | `0 0% 9%` | #1A1816 | `0 0% 92.9%` | #EDEDED |
| `--primary-foreground` | 主按钮文字（`--compose-text`） | `0 0% 100%` | #FFFFFF | `30 5.9% 6.7%` | #121110 |
| `--accent` | 墨蓝：未读点、选中竖条、链接、勾选、光标、焦点环（`--accent`） | `245.2 41.4% 27.5%` | #2E2963 | `245.9 49.6% 75.9%` | #A9A3E0 |
| `--accent-foreground` | 墨蓝底上的文字 | `0 0% 100%` | #FFFFFF | `30 5.9% 6.7%` | #121110 |
| `--accent-soft` | 选中文字底、浅强调底（`--accent-soft`） | `253.3 27.3% 93.5%` | #ECEAF3 | `247.2 27.5% 17.8%` | #24213A |
| `--border` | 分隔线（`--line`） | `0 0% 89.8%` | #E8E4DE | `30 4.8% 16.5%` | #2C2A28 |
| `--input` | 输入框边框（`--line-strong`） | `0 0% 83.1%` | #D9D4CC | `30 5.3% 22.4%` | #3C3936 |
| `--ring` | 焦点环（= `--accent`） | `245.2 41.4% 27.5%` | #2E2963 | `245.9 49.6% 75.9%` | #A9A3E0 |
| `--destructive` | 赭红 · 可疑/危险（`--risk`/`--danger`） | `11.9 60% 41.2%` | #A8432A | `14.7 69.4% 66.7%` | #E58C6F |
| `--destructive-foreground` | 赭红底上的文字 | `0 0% 100%` | #FFFFFF | `30 5.9% 6.7%` | #121110 |
| `--destructive-soft` | 赭红浅底 | `17.1 53.8% 92.4%` | #F6E7E1 | `14.4 32.5% 15.1%` | #33201A |
| `--success` | 鼠尾草 · 正常/完成（`--ok`） | `114.2 16.9% 35.9%` | #4F6B4C | `105 20.2% 65.1%` | #9DB894 |
| `--success-soft` | 鼠尾草浅底 | `100 22% 92%` | #E9EFE6 | `115 16.7% 14.1%` | #1F2A1E |
| `--success-dot` | 鼠尾草圆点（`--ok-dot`） | `107.6 16.7% 60%` | #8FAA88 | `107.6 16.7% 60%` | #8FAA88 |
| `--warning` | 赭黄 · 提醒/待办（`--notice`） | `36 76.9% 30.6%` | #8A5A12 | `36.1 67% 65.5%` | #E2B36C |
| `--warning-soft` | 赭黄浅底 | `38 65.2% 91%` | #F7ECD9 | `36.9 39.4% 12.9%` | #2E2414 |
| `--warning-dot` | 赭黄圆点（`--notice-dot`） | `35.7 63.3% 59.4%` | #D9A456 | `35.7 63.3% 59.4%` | #D9A456 |
| `--brand-ink` | logo 信封盖（只给 logo 用） | `247.3 35.7% 22.5%` | #2A254E | `245.5 36.7% 64.7%` | #8A84C6 |
| `--logo-tile` | 邮箱服务商图标圆底 | `0 0% 100%` | #FFFCF8 | `38.2 16.9% 87.3%` | #E4E0D9 |

- `card-foreground`、`popover-foreground`、`secondary-foreground`、`sidebar-foreground` = `--foreground`；`--secondary` = `--muted`。不设 info 色。
- 对比度见 `TOKENS.md`：正文、次要文字、墨蓝与三种语义文字色在亮/暗底与选中底上均 ≥ 4.5:1。
- 墨蓝 `--accent` 只用于未读点、选中竖条、链接、勾选、光标、焦点环；主按钮用 `--primary`（深墨色），不用墨蓝。
- 语义色只表达可疑/正常/提醒；圆点只作辅助，旁边一定有文字。

## 字体

只在字体栈里写名字，仓库不打包任何字体文件、不引入网络字体。

- 正文、列表、按钮、表格（`font-sans`）：`Geist, "Noto Sans CJK SC", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`
- 标题（`font-serif`）：`"Noto Serif SC", "Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", STSong, serif`，`letter-spacing: .01em`；只用于页面大标题（20px/700）、邮件标题（22px/700）、侧栏字标「归一」（16px/700）。邮件列表主题、正文、表格、设置项不用衬线。
- 等宽（`font-mono`）：`ui-monospace, "SF Mono", Menlo, Consolas, monospace`，只用于邮箱地址、令牌、代码。
- 数字（计数、时间、表格数字）一律 `tabular-nums`。
- 字号以 `docs/design/web/html/shared.css` 为准：正文 14px；行高正文 1.5、标题 1.3。

## 圆角、布局与间距

- 圆角 `--radius: 0.375rem`（6px）：按钮、导航行、搜索框、标签、输入框、卡片。Tailwind 的 `rounded-md` 与 `rounded-lg` 都等于 `--radius`，`rounded-sm` 为 4px；头像与邮箱图标是圆形（`rounded-full`）。
- 三栏：侧栏 288px · 列表 400px · 阅读区自适应；宽页面（账户、设置等）是侧栏 + 主区。
- 侧栏导航行 32px、侧栏邮箱行 44px、邮件列表行 ≥ 68px、表格行上下内边距 12px。
- 阅读区正文最大宽 640px、内边距 28px 40px。
- 间距用 4px 网格（Tailwind 默认刻度）。

## 选中、层级与阴影

- 选中态：`--selected` 底（`bg-selected`）+ 左侧 2px `--accent` 竖条（侧栏导航竖条上下各留 4px）；悬停 `--muted` 底（`bg-muted`）。
- 卡片只用 1px `border`（`--border`）、不加阴影、不叠卡片。
- 页面上唯一的阴影是阅读区左侧一道（`--pane-shadow`，Tailwind `shadow-pane`，照 `html/shared.css`）。
- 浮层（下拉、弹窗、提示）保留 shadcn 默认阴影，此外不用阴影。

## 动效

- 150–200ms、ease-out，只表达状态变化（悬停、展开、加载、出现）。
- 尊重 `prefers-reduced-motion`（全局 CSS 已把动画与过渡压到近 0）。
- 不做页面载入编排。

## 按钮

- 主按钮 `default`（`--primary`），每个区域最多一个；次要 `outline`；危险 `destructive`（`--destructive`）。
- 工具栏图标按钮用 `ghost` + `size="icon"`，必须有 `aria-label`。
- 状态齐全：hover、focus-visible（2px `--ring`，偏移 2px）、active、disabled、loading（按钮内 lucide `Loader2` 旋转 + 保留文字）。

## 卡片

- shadcn `Card`：`--card` 底 + 1px `--border`；不加阴影、不在卡片里再套卡片。

## 表单

- `Label` 在上、输入框 36px 高（`h-9`）；输入框边框用 `--faint` 60%，保证与白底对比 ≥ 3:1。
- 错误文字用 `text-destructive`，写明问题与恢复办法。
- 必填用文字标注，不用颜色区分。

## 徽章

- `Badge` 变体：`default`、`secondary`、`outline`、`destructive`，另加 `success`、`warning`（浅底 `*-soft` + 同色文字）。

## 空状态与加载

- 空状态：lucide 图标 24px（`text-muted-foreground`）+ 一句说明这里会出现什么 + 一个主操作按钮；不用插画、不用 emoji。
- 加载用 `Skeleton`，不用居中转圈。

## 图标

- 界面图标只用 lucide-react，描边 1.75（`strokeWidth={1.75}`），控件内 16px、导航 20px。
- 品牌 logo 用 `web/public/brand/` 正式素材，规范见 `docs/brand/USAGE.md`；邮箱服务商小图标由 M6-U00b 按 `docs/design/web/` 做成内联 SVG 组件。

## 深浅色用法

- `.dark` 类切换（Tailwind `darkMode: 'class'`）。未加 `.dark` 时默认跟随系统 `prefers-color-scheme`（`.light` 类可强制浅色）；深浅色不加切换按钮（仍跟随系统/`.light`/`.dark`），浅色底色可选纯白/米色。
- 浅色有两套底色——默认纯白（`:root`），可选米色（`<html>` 加 `.theme-cream`，值为 #93 前的米白暖色），在安全设置「外观主题」里切换、存 localStorage `unifold.web.theme`、启动时由 HTML 内联脚本套用。
- 浏览器自带部分按令牌主题化：选中文字（`::selection` 用 `--accent-soft` 底）、光标（`caret-color: --accent`）、滚动条（`--input` 滑块）、焦点环（`--ring`）。

## 禁用清单

- 渐变文字
- 标题上方小标签（eyebrow）
- 除选中竖条（2px `--accent`）以外的彩色左/右边框
- 卡片套卡片
- emoji 当图标
- 装饰性玻璃模糊
- 硬偏移阴影
- 墨蓝大面积铺底
