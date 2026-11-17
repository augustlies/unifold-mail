# DESIGN.md —— 「归一」(Unifold) 网页设计令牌与前端视觉规矩

> **自 M8-P 起，网页端现行视觉权威源为 `docs/design/porcelain/TOKENS.md` 与本文件；`docs/design/web/`（v2 纯白/米色方案）降为只读历史存档，不再修改。** 数值不一致时以 `docs/design/porcelain/TOKENS.md` 为准。
> 视觉语言：**白瓷（浅色）/ 墨釉（深色）**，暖象牙哑光画布 + 带釉厚边白瓷砖 + 暖灰褐柔化投影；深钴蓝只给唯一确认动作。决定见 `docs/DECISIONS.md` D-25。

- **组件库定为 shadcn/ui，不再更换组件库。** 基础原语在 `web/src/components/ui/`（`pnpm dlx shadcn@2.3.0 add <名>` 生成，配置 `web/components.json`，Tailwind v3）。
- **每张前端卡只用 `web/src/components/ui/` 的 shadcn 组件，不自写同类基础组件**（按钮、输入框、卡片、徽章、标签页、开关、提示等）。
- `web/src/components/cult/` 只放从 Cult UI（MIT）手工改写为 Tailwind v3 的**受控增强组件**，且必须建立在 `ui/` 原语与 `motion`（MIT）之上，保留上游 MIT 版权注释头；不得另写按钮、输入框等基础原语。
- **手机 Expo 端使用同一套 hex 数值**（下表括号内 hex）。
- `web/components.json` 的 `tailwind.css` 指向 `vite.config.ts`（入口 CSS 是其中的虚拟模块 `CSS_CODE`）。若以后新加组件自带 `cssVars`/Tailwind 配置，CLI 会改写这两个文件：生成后用 `git diff` 检查，还原 CLI 的改动并按本文件手工补令牌。
- 落地位置：CSS 变量与工具类在 `web/src/styles/porcelain.css`，Tailwind 映射在 `web/tailwind.config.ts`，浏览器表面兜底在 `web/vite.config.ts`，`cn()` 在 `web/src/lib/utils.ts`。
- **悬停/聚焦浅底约定**：`accent` 是青花蓝强调色，不作悬停底。shadcn 生成的组件里用作悬停/聚焦浅底的 `bg-accent` 一律换成 `bg-muted`、`text-accent-foreground` 换成 `text-foreground`（含 `hover:`/`focus:`/`data-[state=open]:`/`aria-selected:`/`data-[selected=true]:` 前缀）；以后新生成的组件照此改。

## 颜色

`H S% L%` 供 `hsl(var(--x) / <alpha-value>)` 使用，括号内为精确 hex。完整表与对比度实算见 `docs/design/porcelain/TOKENS.md`。

| 令牌 | 用在哪 | 浅色（白瓷）HSL / hex | 深色（墨釉）HSL / hex |
|---|---|---|---|
| `--background` | 页面暖象牙哑光画布底 | `40 23.1% 93.1%` / #F2EFE9 | `40 8.1% 7.3%` / #141311 |
| `--foreground` | 主正文深墨色 | `36 9.8% 10%` / #1C1A17 | `40 27.3% 91.8%` / #F0ECE4 |
| `--sidebar` | 左侧导航瓷盘底 | `40 27.3% 94.3%` / #F5F2EC | `40 7% 8.4%` / #171614 |
| `--card` | 静止白瓷板 / 列表栏底面 | `40 42.9% 96.9%` / #FAF8F4 | `36 9.4% 10.4%` / #1D1B18 |
| `--porcelain-raised` | 凸起瓷砖面（选中行、待批准卡、登录卡） | `45 66.7% 99.2%` / #FEFDFA | `34.3 10.1% 13.5%` / #26231F |
| `--porcelain-reading` | 阅读正文纯实底（零纹理零玻璃） | `45 40% 98%` / #FCFBF8 | `30 8.3% 9.4%` / #1A1816 |
| `--popover` | 非玻璃回退浮层实底 | `45 66.7% 99.2%` / #FEFDFA | `34.3 10.1% 13.5%` / #26231F |
| `--muted` | 悬停釉槽底 / 内凹次级块底 | `40 23.1% 90.2%` / #ECE8E0 | `34.3 11.1% 12.4%` / #23201C |
| `--selected` | 侧栏导航/分段槽内凹选中底 | `40 22.4% 87.3%` / #E6E1D7 | `33.3 11.4% 15.5%` / #2C2823 |
| `--border` | 列表暖灰细分隔线 | `40 23.8% 86.9%` / #E5E0D6 | `33.3 10.8% 16.3%` / #2E2A25 |
| `--porcelain-rim` | 瓷砖可见厚边线色 | `40 20.5% 83.1%` / #DDD7CB | `35 11.5% 20.4%` / #3A352E |
| `--input` | 输入框槽边 / 白瓷次级按钮描边 | `39.1 19.6% 77.1%` / #CFC8BA | `34.3 10.9% 25.1%` / #474139 |
| `--muted-foreground` | 次要正文 / 摘要 / 表单说明 | `35 7.4% 31.8%` / #57524B | `36.7 10.5% 65.5%` / #B0A99E |
| `--faint` | 时间戳 / 占位符 / 辅助计数 | `36 7.3% 40.2%` / #6E685F | `35.3 7.4% 51.6%` / #8C857B |
| `--primary` | 青花深钴蓝：唯一确认动作 | `222.9 67.5% 32.5%` / #1B3B8B | `222.6 62% 44.5%` / #2B54B8 |
| `--primary-foreground` | 钴蓝主按钮文字 | `45 40% 98%` / #FCFBF8 | `40 42.9% 96.9%` / #FAF8F4 |
| `--primary-hover` / `--primary-active` | 钴蓝主按钮悬停 / 按压 | `222.6 65.2% 40%` / `223.1 67.9% 25.7%` | `222.1 59.5% 50.6%` / `223 64.5% 36.5%` |
| `--accent` | 青花蓝：未读点、链接、勾选、光标 | `221.8 64.7% 40%` / #244CA8 | `221.8 100% 75.5%` / #82A8FF |
| `--accent-foreground` | 青花蓝底上的反白字 | `45 40% 98%` / #FCFBF8 | `40 8.1% 7.3%` / #141311 |
| `--accent-soft` | `::selection` 浅青花晕染底 | `218.2 73.3% 93.7%` / #E4ECFA | `221.7 37.5% 18.8%` / #1E2942 |
| `--ring` | 键盘 `:focus-visible` 焦点环 | `225 78.6% 54.1%` / #2E5CE6 | `221.4 100% 71.6%` / #6E9BFF |
| `--destructive` / `-soft` | 钧红：危险/失败/拦截 | `7.5 62.7% 40%` / `9.5 63.3% 93.5%` | `9 78.6% 69.4%` / `10 32.5% 15.1%` |
| `--warning` / `-soft` / `-dot` | 琥珀茶黄：待审批/提醒/星标 | `34.4 76.5% 30%` / `38.2 68.8% 90.4%` / `35.5 64.6% 52.9%` | `37 71.1% 65.1%` / `36.9 39.4% 12.9%` / `35.7 63.3% 59.4%` |
| `--success` / `-soft` / `-dot` | 龙泉豆青：连接正常/已发出 | `142 31.6% 30.4%` / `136.4 29.7% 92%` / `141.3 25.5% 48.6%` | `137.7 36.9% 66.9%` / `138.8 22.7% 13.7%` / `138.2 29.5% 56.1%` |
| `--glass-bg` / `--glass-border` | 磨砂浮层底 / 高光外缘 | `rgba(250,248,243,.78)` / `rgba(255,255,255,.75)` | `rgba(29,27,24,.80)` / `rgba(255,248,236,.12)` |
| `--logo-tile` | 邮箱服务商图标圆瓷底 | `45 66.7% 99.2%` / #FEFDFA | `38.2 16.9% 87.3%` / #E4E0D9 |

- `card-foreground`、`popover-foreground`、`secondary-foreground`、`sidebar-foreground` = `--foreground`；`--secondary` = `--muted`。不设 info 色。
- 对比度见 `docs/design/porcelain/TOKENS.md`：正文、次要文字、`--faint` 占位符、钴蓝按钮文字与青花蓝链接在两套底色上全部实算 ≥ 4.5:1。
- **深钴蓝 `--primary` 只用于当前区域唯一核心确认动作**：批准、发送、登录、唯一保存/创建。其余操作一律白瓷次级按钮（`outline`/`secondary`）。
- **青花蓝 `--accent` 只用于未读点、正文链接、勾选态、输入光标、焦点环**，不作大面积铺底、不作悬停底。
- 语义色只表达危险/提醒/正常；圆点只作辅助，旁边一定有文字。

## 字体

只在字体栈里写名字，仓库不打包任何字体文件、不引入网络字体。

- 正文、列表、按钮、表格（`font-sans`）：`Geist, "Noto Sans CJK SC", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`
- 标题（`font-serif`）：`"Noto Serif SC", "Noto Serif CJK SC", "Source Han Serif SC", "Songti SC", STSong, serif`，`letter-spacing: .01em`；只用于页面大标题、邮件标题、侧栏字标「归一」。邮件列表主题、正文、表格、设置项不用衬线。
- 等宽（`font-mono`）：`ui-monospace, "SF Mono", Menlo, Consolas, monospace`，只用于邮箱地址、令牌、代码、验证码。
- 数字（计数、时间、金额、表格数字）一律 `tabular-nums`（全局 `font-variant-numeric: tabular-nums`）。
- 字号：正文 14px；行高正文 1.5、标题 1.3。

## 圆角、布局与间距

- 圆角：大瓷板 `--radius-slab` 18px（`rounded-slab`）；卡片 `--radius-card` 16px（`rounded-card`）；列表行 `--radius-row` 14px（`rounded-row`）；控件 `--radius` 10px（`rounded-md`/`rounded-lg`）；徽章 `--radius-sm` 7px（`rounded-sm`）；胶囊与头像 `--radius-pill`（`rounded-full`）。
- 三栏：侧栏 288px · 列表 400px · 阅读区自适应；宽页面（账户、设置等）是侧栏 + 主区。
- 侧栏导航行 32px、侧栏邮箱行 44px、邮件列表行 ≥ 68px、表格行上下内边距 12px。
- 阅读区正文最大宽 640px、内边距 28px 40px。
- 间距用 4px 网格（Tailwind 默认刻度）。

## 选中、层级与阴影

- 选中态：`--selected` 底（`bg-selected`）内凹暖釉槽；悬停 `--muted` 底（`bg-muted`）。选中的信件行抬升为**凸起白瓷砖**：`bg-[hsl(var(--porcelain-raised))]` + `rounded-row` + `shadow-porcelain-raised` + `-1.5px` 轻浮起。
- **高度只声明一次：要么阴影，要么 1px 边框，不叠鬼影双边框。** 白瓷卡与按钮使用令牌阴影 `shadow-porcelain` / `shadow-porcelain-raised` / `shadow-porcelain-float` / `shadow-porcelain-btn` / `shadow-cobalt`；阴影必须带偏移与暖灰褐柔化模糊，严禁冷黑无偏移光晕与硬偏移块阴影。
- 普通未选中邮件行零阴影、零模糊；仅当前唯一选中的 1 条信件行挂凸起阴影。
- 浮层（弹窗、下拉、右键菜单）用 `.porcelain-glass`（`--glass-bg` + `blur(16px)` + `--glass-border` + `shadow-porcelain-float`）；邮件列表行、阅读正文、抽屉内部严禁 `backdrop-filter`。
- 页面上唯一的非令牌阴影是阅读区左侧一道 `--pane-shadow`（Tailwind `shadow-pane`）。

## 动效

- 唯一主角时刻：「批准发出 · 青花釉光落款」——点下深钴蓝「批准」时按钮短促沉釉回弹并掠过一道斜向青花柔光带（单次 420ms，可中断）。
- 状态反馈：按钮按下 `scale(0.985)`（110ms）、选中信件轻浮起（180ms，`-1.5px`）、待批准卡悬停单次轻晃（峰值 0.45deg）、复制对勾切换。
- 只动画化 `transform` 与 `opacity`（`box-shadow` 仅限当前激活单卡），绝不动画化 `height`/`width`/`top`/`margin`。
- 尊重 `prefers-reduced-motion`：取消位移、缩放、旋转与流光，只保留 ≤120ms 的明暗/透明度反馈。
- 不做页面载入编排；初始内容立即可见。

## 按钮

- 主按钮 `default`：深钴蓝 `--primary` + `--primary-foreground` + `shadow-cobalt`，每个区域最多一个；悬停 `--primary-hover`、按压 `--primary-active`、禁用 `--primary-disabled`。
- 次级 `outline` / `secondary`：白瓷厚边按钮（`--card` 底 + `--input` 瓷边 + `shadow-porcelain-btn`）。
- 危险 `destructive`：钧红 `--destructive`；大面积危险操作可用钧红描边白瓷按钮。
- 工具栏图标按钮用 `ghost` + `size="icon"`，必须有 `aria-label`。
- 状态齐全：hover、focus-visible（2px `--ring`，偏移 2px）、active、disabled、loading（按钮内 lucide `Loader2` 旋转 + 保留文字）。

## 卡片

- shadcn `Card`：`--card` 底 + `rounded-card`（16px）+ `shadow-porcelain`（阴影内含釉面顶光与瓷边，不再叠 1px 边框）；可选 `raised` 态用 `--porcelain-raised` + `shadow-porcelain-raised`。
- 不在卡片里再套卡片；子分组用暖灰分隔线或内凹暖釉底。

## 表单

- `Label` 在上、输入框 36px 高（`h-9`）；输入框为内凹温润瓷槽（`--card` 底 + `--input` 边 + `rounded-md` 10px），聚焦浮现 `--ring` 青花焦点环。
- 占位符用 `--faint`，保证对比度 ≥ 4.5:1。
- 错误文字用 `text-destructive`，写明问题与恢复办法；必填用文字标注，不用颜色区分。

## 徽章

- `Badge` 变体：`default`、`secondary`、`outline`、`destructive`，另加 `success`、`warning`（浅底 `*-soft` + 同色文字），圆角 `rounded-sm` 7px。

## 空状态与加载

- 空状态：lucide 图标 24px（`text-muted-foreground`）+ 一句说明这里会出现什么 + 一个主操作按钮；不用插画、不用 emoji。
- 加载用 `Skeleton`：暖象牙釉柔和明暗呼吸（浅色 `#EAE5DC`、深色 `#26231F`），不用刺眼冷灰闪白。

## 图标

- 界面图标只用 lucide-react，描边 1.75（`strokeWidth={1.75}`），控件内 16px、导航 20px。
- 品牌 logo 用 `web/public/brand/` 正式素材，规范见 `docs/brand/USAGE.md`；邮箱服务商小图标用内联 SVG 组件。

## 深浅色用法

- `.dark` 类切换（Tailwind `darkMode: 'class'`）。未加 `.dark` 时默认白瓷浅色；`prefers-color-scheme: dark` 在首帧前由 HTML 内联脚本补 `.dark`，App 挂载后继续跟随系统。
- 外观三档：**跟随系统 / 白瓷（浅色）/ 墨釉（深色）**。旧 localStorage 值 `'cream'` 归入白瓷（`<html>` 加 `.theme-cream` 与白瓷同值，不报错），不再维护第二套暖浅色。
- 浏览器自带部分按令牌主题化：选中文字（`::selection` 用 `--accent-soft` 底）、光标（`caret-color: --accent`）、滚动条（`--input` 滑块、悬停 `--faint`）、焦点环（`--ring`）、数字（`tabular-nums`）。
- 画布微纹理只挂在 `body::before`，`opacity ≤ 0.03`；阅读正文与列表行不铺纹理。

## Kiroween 皮肤（KW-01，可切换）

- 万圣节皮肤叠在白瓷/墨釉之上：`<html data-theme="kiroween">`，与 `.light` / `.dark` 正交，浅色是骨白羊皮纸 + 焦橙，深色是墓园紫黑 `#1A0B2E` + 南瓜橙 `#FF7518`（女巫紫只作点缀与选中晕染）。决定见 `docs/DECISIONS.md` D-26，令牌与对比度实算见 `docs/design/porcelain/TOKENS.md` 第 8 节，规矩见 `.kiro/steering/kiroween-theme.md`。
- **只覆盖令牌**：全部写在 `web/src/styles/kiroween.css`，覆盖 `porcelain.css` 已有变量，不改白瓷/墨釉任何数值，页面不加皮肤专属类名。两套都按 WCAG 2.2 AA 实算（`web/src/styles/kiroweenContrast.test.ts`）。
- **切换**：设置 → 外观主题卡片里的「皮肤」两档：默认（白瓷）/ 万圣节 Kiroween，存 `unifold.web.skin`；没选过时用构建参数 `VITE_DEFAULT_SKIN`（空 = 白瓷，`kiroween` = 万圣节）。首帧内联脚本先落属性，不闪。
- **字体**：本节是「仓库不打包字体文件」的唯一例外：Creepster（SIL OFL 1.1）自托管在 `web/public/fonts/kiroween/`，只给 `h1.font-serif`（页面大标题、登录主标题），后接原衬线标题栈，中文落到 Noto Serif SC 等；正文、列表行、读信主题、按钮、输入框一律不用。
- **装饰**：`web/src/components/kiroween/` 手绘 SVG（蝙蝠、幽灵、南瓜、蛛网），只在皮肤开启时出现：顶部栏左侧空白一角（蛛网 + 蝙蝠 + 幽灵）、登录页四角（`md` 以上）。`aria-hidden`、不拦截点击、不压按钮与文字、在弹窗与提示之下；邮件列表、审批卡、阅读区不放装饰；只动 `transform`，减少动效时静止。这是「空状态不用插画」之外的皮肤专属例外，只限上述位置。
- **KW-03 加料**（仍只在皮肤开启时）：侧栏右上角蛛网 + 吊丝蜘蛛（垂在写信按钮右侧留白）；顶部栏蛛网下多一只吊丝蜘蛛、蝙蝠与幽灵慢慢横飘、右端一弯小月亮；外壳背后的夜空（右上紫色夜光、底部两条漂雾；KW-04 去掉了被视口角裁切的大月亮，App 根节点 `data-shell="app"` 在皮肤下 `isolation: isolate`，背景层 `-z-10` 永远在外壳内容之下）；登录页加月亮、墓园剪影与漂雾（高剪影只在左右两侧，登录卡与标语下方只有压低的坡地，浅色皮肤坡地调淡）；阅读区未选邮件时换水晶球幽灵插画 +「挑一封信，看看里面藏着什么……」，原提示作第二行，上方留白一只幽灵横飘。空状态（邮件列表 / 搜索 / 审批无待办）换墓碑幽灵 / 南瓜灯 / 坩埚插画与 `kiroween.empty.*` 文案；未读点换约 14px 的南瓜剪影（遮罩 + `--accent`，只 `transform` 放大不挪版）；按钮悬停与键盘聚焦叠一层带下偏移的南瓜微光（原釉面阴影与焦点环保留）；待审批数徽章成墓碑轮廓；指针换成带小蝙蝠的紫箭头 / 南瓜箭头（`auto` / `pointer` 兜底），文字输入保持 `text`。月亮描边与墓园剪影两套都 ≥ 3:1（TOKENS.md §8）。所有动效只动 transform/opacity，减少动效时全部静止。

## 历史存档

`docs/design/web/` 是 v2 纯白/米色方案的截图、HTML 与 `TOKENS.md`，自 M8-P 起只读保留，不再作为施工依据。白瓷方向概念图见 `docs/design/porcelain/concept.jpg`。

## 禁用清单

- 渐变文字
- 标题上方小标签（eyebrow）
- 除选中竖条（2px `--accent`）以外的彩色左/右边框
- 卡片套卡片
- emoji 当图标
- 装饰性玻璃模糊（浮层与移动端底栏除外）
- 硬偏移阴影、冷黑无偏移光晕
- 深钴蓝大面积铺底或用于非唯一确认动作
- 在邮件列表行、阅读正文、抽屉内部使用 `backdrop-filter`
