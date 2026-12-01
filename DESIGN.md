# DESIGN.md —— 「归一」(Unifold) 网页设计令牌与前端视觉规矩

> **现行视觉语言：Claude-inspired 暖奶油（Warm Canvas）**——暖奶油画布 `#faf9f5` + 珊瑚 CTA `#cc785c` 家族 + 衬线 display 标题 + 恒暗产品块。
> 数值的权威源是本文件与 `web/src/styles/porcelain.css`（CSS 变量只写在那里）；`docs/design/porcelain/TOKENS.md` 自本轮起降为**白瓷（M8-P）历史存档**，其数值不再作为施工依据。决定见 `docs/DECISIONS.md` D-27。
> 视觉层曾用名为「白瓷（浅色）/ 墨釉（深色）」；令牌变量名仍保留 `porcelain-*` 前缀（皮肤覆盖与守卫测试按名依赖），**只换值不改名**。

- **组件库定为 shadcn/ui，不再更换组件库。** 基础原语在 `web/src/components/ui/`（`pnpm dlx shadcn@2.3.0 add <名>` 生成，配置 `web/components.json`，Tailwind v3）。
- **每张前端卡只用 `web/src/components/ui/` 的 shadcn 组件，不自写同类基础组件**（按钮、输入框、卡片、徽章、标签页、开关、提示等）。
- `web/src/components/cult/` 只放从 Cult UI（MIT）手工改写为 Tailwind v3 的**受控增强组件**，且必须建立在 `ui/` 原语与 `motion`（MIT）之上，保留上游 MIT 版权头；不得另写按钮、输入框等基础原语。
- **不打包也不下载任何字体**：display 与正文都用系统字体栈（见「字体」）。唯一例外是 Kiroween 皮肤的 Creepster（D-26）。
- 落地三处必须同步：`web/src/styles/porcelain.css`（权威值）→ `web/tailwind.config.ts`（映射）→ `web/vite.config.ts` 的 `CSS_CODE`（首帧兜底）。
- 令牌写法：CSS 里写 `H S% L%` 三元组，消费端 `hsl(var(--x) / <alpha-value>)`。
- `web/components.json` 的 `tailwind.css` 指向 `vite.config.ts`（入口 CSS 是其中的虚拟模块 `CSS_CODE`）。若以后新加组件自带 `cssVars`/Tailwind 配置，CLI 会改写这两个文件：生成后用 `git diff` 检查，还原 CLI 的改动并按本文件手工补令牌。
- **悬停/聚焦浅底约定**：`--accent` 是暖赤强调色，不作悬停底。shadcn 生成的组件里用作悬停/聚焦浅底的 `bg-accent` 一律换成 `bg-muted`、`text-accent-foreground` 换成 `text-foreground`（含 `hover:`/`focus:`/`data-[state=open]:`/`aria-selected:`/`data-[selected=true]:` 前缀）；以后新生成的组件照此改。

## 1. 五条视觉主张

1. **奶油画布，绝不纯白**：整站底色是暖奶油 `#faf9f5`；卡片比画布**更亮一点**（`#fdfbf6`）但不是 `#ffffff`。冷灰、冷白一律不用。
2. **珊瑚稀缺**：`#cc785c` 家族只出现在**主 CTA、焦点环、激活标签页、NEW/BETA 徽章**。一个视口里珊瑚色块不超过 3 处；其余层次靠奶色阶梯与发丝线。
3. **衬线只做 display**：大标题用 Copernicus/Tiempos/Georgia 系统衬线、**字重 400、负字距**，**永不加粗**；正文、按钮、表格、列表主题一律 Inter 无衬线。
4. **暗面产品块**：登录页眉带、代码窗这类「产品展示」区块用恒暗墨色 `#181715`（`--island-*`），两个主题都不反转；这是唯一的深色大色块。
5. **色块优先、阴影罕见**：层级先靠 surface 色阶（cream → cream-card → island → coral-callout），阴影只留一档 `0 1px 3px rgba(20,20,19,0.08)`。

## 2. 颜色

`H S% L%` 供 `hsl(var(--x) / <alpha-value>)` 使用，括号内为精确 hex。

| 令牌 | 用在哪 | 浅色（暖奶油 Warm Cream） | 深色（暖夜 Warm Night） |
|---|---|---|---|
| `--background` | 页面画布底 | `48 33.3% 97.1%` / #faf9f5 | `40 6.7% 8.8%` / #181715 |
| `--sidebar` | 左侧导航盘 | `40 40.5% 92.7%` / #f4efe5 | `45 8% 9.8%` / #1b1a17 |
| `--card` | 卡片 / 列表栏 / 输入框面 | `42.9 63.6% 97.8%` / #fdfbf6 | `45 6.9% 11.4%` / #1f1e1b |
| `--porcelain-raised` | 凸起片（选中行、激活片、登录卡） | `41.1 37.3% 90%` / #efe9dc | `36 7.2% 13.5%` / #252320 |
| `--porcelain-reading` | 邮件正文实底（零纹理零玻璃） | `48 55.6% 98.2%` / #fdfcf8 | `40 8.1% 7.3%` / #141311 |
| `--popover` | 浮层实底 | `45 100% 99.2%` / #fffefb | `36 7.2% 13.5%` / #252320 |
| `--muted` | 悬停底 / 内凹槽底 | `41.1 42.2% 91.2%` / #f2ecdf | `30 7.7% 15.3%` / #2a2724 |
| `--selected` | 侧栏与分段槽选中底 | `38.2 32.4% 86.7%` / #e8e0d2 | `37.5 8.9% 17.6%` / #312e29 |
| `--border` | 发丝分隔线 | `30 21.9% 87.5%` / #e6dfd8 | `37.5 9.5% 16.5%` / #2e2b26 |
| `--porcelain-rim` | 可见边线（浮层、瓷砖） | `36.9 27.7% 81.6%` / #ddd3c3 | `40 10.9% 21.6%` / #3d3931 |
| `--input` | 输入框边 / 次级按钮描边 | `36.9 24.5% 79.2%` / #d7cdbd | `35 9.4% 25.1%` / #46413a |
| `--foreground` | 主正文暖墨 | `60 2.6% 7.6%` / #141413 | `48 33.3% 97.1%` / #faf9f5 |
| `--muted-foreground` | 次要正文 / 摘要 / 表单说明 | `60 2.5% 23.3%` / #3d3d3a | `42.4 13.6% 75.5%` / #c9c4b8 |
| `--faint` | 时间戳 / 占位符 / 辅助计数 | `42 5.5% 35.7%` / #605d56 | `42 5% 60.8%` / #a09d96 |
| `--primary` | 珊瑚主按钮（深赤档） | `14 46.2% 43.7%` / #a3543c | `15 52.3% 58%` / #cc785c |
| `--primary-foreground` | 主按钮文字（浅色反白、深色反墨） | `40 100% 98.8%` / #fffdf9 | `40 6.7% 8.8%` / #181715 |
| `--primary-hover` / `--primary-active` | 主按钮悬停 / 按压 | `14.6 46.3% 45.3%` / #a9583e；`14.5 51.4% 36.3%` / #8c442d | `17 58.2% 64.3%` / #d98d6f；`17 45.3% 54.1%` / #bf7355 |
| `--primary-disabled` / `-foreground` | 主按钮禁用 | `36.7 28.1% 87.5%`；`36.9 7.7% 33.1%` | `30 12.5% 15.7%`；`34.7 8.8% 57.5%` |
| `--accent` | 暖赤：未读点、正文链接、勾选、光标 | `14.4 47.3% 43.1%` / #a2533a | `17.8 66.2% 71%` / #e6a184 |
| `--accent-soft` | `::selection` 暖赤晕染 | `23.5 53.5% 91.6%` / #f5e7de | `22.1 22.9% 16.3%` / #332720 |
| `--ring` | 键盘焦点环（品牌珊瑚本色） | `15 52.3% 58%` / #cc785c | `15 52.3% 58%` / #cc785c |
| `--destructive` / `-soft` | 危险/失败/拦截 | `2.5 52.6% 45.5%` / #b13c37；`10.9 57.9% 92.5%` / #f7e5e1 | `6.7 65.2% 65.1%` / #e0796c；`10.9 27.5% 15.7%` / #33211d |
| `--warning` / `-soft` / `-dot` | 待审批 / 提醒 / 星标 | `41 80% 29.4%` / #87610f；`43.8 67.3% 89.2%`；`43.5 80.4% 46.1%` | `41.4 64.7% 57.8%` / #d9ae4e；`39.1 31.5% 14.3%`；`43.5 80.4% 46.1%` |
| `--success` / `-soft` / `-dot` | 连接正常 / 已发出 | `139 39% 30.2%` / #2f6b42；`124.6 31.7% 92%`；`133.8 39.1% 54.3%` | `135.8 37.9% 62.7%` / #7cc48f；`135 16.2% 14.5%`；`133.8 39.1% 54.3%` |
| `--island-bg` / `-fg` / `-soft` / `-rim` | 恒暗产品块（登录页眉带、代码窗） | `#181715` / `#faf9f5` / `#b8b2a6` / `rgba(250,249,245,0.16)` | `#141311` / `#faf9f5` / `#bdb7ab` / `rgba(250,249,245,0.12)` |
| `--glass-bg` / `--glass-border` | 浮层磨砂底 / 外缘 | `rgba(255,254,251,.94)` / `rgba(230,223,216,.9)` | `rgba(37,35,32,.94)` / `rgba(250,249,245,.1)` |
| `--logo-tile` | 服务商图标圆底 | `42.9 100% 98.6%` / #fffdf8 | `48 33.3% 97.1%` / #faf9f5 |

- `card-foreground`、`popover-foreground`、`secondary-foreground`、`sidebar-foreground` = `--foreground`；`--secondary` = `--muted`；不设 info 色。
- **为什么 `--primary` 不是品牌珊瑚 `#cc785c` 而是深一档的 `#a3543c`**：白字在 `#cc785c` 上只有 3.3:1，达不到正文 AA；把珊瑚家族拆成「深赤 `#a3543c` 承担按钮实底 + 品牌珊瑚 `#cc785c` 只做焦点环与高光」，两处都达标（见 §3）。品牌珊瑚值仍完整保留在 `--ring`（焦点环）里。
- **珊瑚 `--primary` 只用于当前区域唯一核心确认动作**：批准、发送、登录、唯一保存/创建。
- **暖赤 `--accent` 只用于未读点、正文链接、勾选态、输入光标**，不作大面积铺底、不作悬停底。
- 语义色只表达危险/提醒/正常；圆点只作辅助，旁边一定有文字。
- 品牌服务商图标保留官方品牌色（`ProviderIcon`），不受本表约束。

## 3. 对比度

权威实算在守卫测试 `web/src/styles/porcelainTokens.test.ts` / `segmentContrast.test.ts` / `kiroweenContrast.test.ts`：正文、次要文字、`--faint` 占位符、主按钮文字与暖赤链接在两套底色上全部 ≥ 4.5:1；焦点环、图形与圆点 ≥ 3:1。改任何一个值都要先过这三支测试。

## 4. 字体

只在字体栈里写名字，仓库不打包任何字体文件、不引入网络字体。

- **Display 标题（`font-serif`）**：`Copernicus, Tiempos Headline, Georgia, Times New Roman, serif`，**字重 400（禁止 bold/semibold）**，`letter-spacing: -0.01em`（令牌 `tracking-display-sm` 等）。只用于页面大标题、邮件主题、登录主标题、弹窗标题、侧栏字标「归一」。列表行主题、正文、表格、设置项不用衬线。
- **正文（`font-sans`）**：`Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`。
- **等宽（`font-mono`）**：`JetBrains Mono, ui-monospace, "SF Mono", Menlo, Consolas, monospace`；只用于邮箱地址、令牌、代码、验证码。
- **字号**：正文 14.5px（`body` 基准）/ 行高 1.6；`fontSize.display-sm` 为页面标题档；列表发件人 14px、主题 14px、摘要 13px；`text-[11px]` 只给大写小标签（`uppercase tracking-[0.14em]` 的分组标题与 eyebrow）。
- 数字（计数、时间、金额、表格数字）一律 `tabular-nums`（全局 `font-variant-numeric: tabular-nums`）。

## 5. 圆角、布局与间距

- 圆角只有四档：`--radius` 8px（`rounded-md`：按钮、输入框、下拉项）、`--radius-card`/`--radius-row` 12px（`rounded-card`/`rounded-row`：卡片、列表行）、`--radius-slab` 16px（`rounded-slab`：工作台外框、对话框、登录卡）、`--radius-pill` 9999px（胶囊、头像）。徽章 `--radius-sm` 6px。
- 三栏：侧栏 288px · 列表 400px · 阅读区自适应；宽页面（账户、设置等）是侧栏 + 主区。
- 间距 4px 基网格：段间距 32/48/96px 三档；卡片内衬 20–28px；页面主区 `px-8 py-10`。
- 侧栏导航行 40px、侧栏邮箱行 44px、邮件列表行 ≥ 72px、顶栏 56px。
- 阅读区正文最大宽 640px、内边距 28px 40px。
- **相邻 band 不得同 surface**：cream（画布）→ cream-card（卡片）→ dark island（暗面块）→ cream → coral-callout（唯一珊瑚块）→ dark footer。footer 恒暗 `#181715`、四列、64px 竖向内衬，永不反转。

## 6. 选中、层级与阴影

- 选中态：`--selected` 底（`bg-selected`）内凹暖槽；悬停 `--muted` 底（`bg-muted`）。选中的信件行抬升为**凸起片**：`bg-[hsl(var(--porcelain-raised))]` + `rounded-row` + `shadow-porcelain-raised` + `-1.5px` 轻浮起。
- **高度只声明一次**：要么阴影、要么 1px 边框，不叠鬼影双边框。阴影令牌只有一档强度：`--shadow-porcelain` / `-raised` / `-float` / `-btn` / `-cobalt` 都以 `inset 0 0 0 1px hsl(var(--border))` 加一层 `0 1px 3px rgba(20,20,19,0.08)` 收尾；严禁冷黑无偏移光晕与硬偏移块阴影。
- 普通未选中邮件行零阴影、零模糊；仅当前唯一选中的 1 条信件行挂凸起阴影。
- 浮层（弹窗、下拉、右键菜单）用 `.porcelain-glass`（`--glass-bg` + `blur(14px)` + `--glass-border` + `shadow-porcelain-float`）；邮件列表行、阅读正文、抽屉内部严禁 `backdrop-filter`。
- 页面上唯一的非令牌阴影是阅读区左侧一道 `--pane-shadow`（Tailwind `shadow-pane`）。
- 层级顺序（由低到高）：画布 → 卡片 → 凸起片 → 恒暗产品块 → 浮层。

## 7. 动效

- 唯一主角时刻：「批准发出 · 珊瑚落款」——点下珊瑚「批准」时按钮短促沉釉回弹并掠过一道斜向高光带（单次 420ms，可中断）。
- 状态反馈：按钮按下 `scale(0.985)`（110ms）、选中信件轻浮起（180ms，`-1.5px`）、待批准卡悬停单次轻晃（峰值 0.45deg）、复制对勾切换。
- 只动画化 `transform` 与 `opacity`（`box-shadow` 仅限当前激活单卡），绝不动画化 `height`/`width`/`top`/`margin`。
- 尊重 `prefers-reduced-motion`：取消位移、缩放、旋转与流光，只保留 ≤120ms 的明暗/透明度反馈。
- 不做页面载入编排；初始内容立即可见。

## 8. 按钮

- 主按钮 `default`：珊瑚 `--primary` + `--primary-foreground` + `shadow-cobalt`，每个区域最多一个、视口内最多三处；悬停 `--primary-hover`、按压 `--primary-active`、禁用 `--primary-disabled`。
- 次级 `outline` / `secondary`：奶白厚边按钮（`--card` 底 + `--input` 边 + `shadow-porcelain-btn`），悬停落 `--muted`。
- 危险 `destructive`：钧红 `--destructive`；大面积危险操作可用钧红描边奶白按钮。
- 工具栏图标按钮用 `ghost` + `size="icon"`，必须有 `aria-label`。
- 状态齐全：hover、focus-visible（2px `--ring` 偏移 2px）、active、disabled、loading（按钮内 lucide `Loader2` 旋转 + 保留文字）。

## 9. 卡片与暗面块

- shadcn `Card`：`--card` 底 + `rounded-card` + `shadow-porcelain`（书面含发丝线，不再叠 1px 边框）；`raised` 态用 `--porcelain-raised` + `shadow-porcelain-raised`。
- **暗面产品块**用 `bg-island` + `text-island-fg` + `ring-1 ring-inset ring-island-rim`：登录页顶部品牌带、多行代码/配置窗（如 MCP 配置窗）。恒暗、不随主题反转、一屏最多一块。
- 不在卡片里再套卡片；子分组用发丝分隔线或 `--muted` 内凹底。

## 10. 表单

- `Label` 在上、输入框 40px 高（`min-h-[2.5rem]`）；输入框为暖奶槽（`--card` 底 + `--input` 边 + `rounded-md`），聚焦浮现珊瑚焦点环。
- 占位符用 `--faint`，保证对比度 ≥ 4.5:1。
- 错误文字用 `text-destructive`，写明问题与恢复办法；必填用文字标注，不用颜色区分。

## 11. 徽章与标签

- `Badge` 变体：`default`（珊瑚，只给 NEW/BETA 这类「新/测试」标记）、`secondary`、`outline`、`destructive`、`success`、`warning`，圆角 `rounded-sm` 6px。
- 分组标题与 eyebrow 用 `text-[11px] uppercase tracking-[0.14em] text-faint`，不复用珊瑚。

## 12. 空状态与加载

- 空状态：lucide 图标（`text-muted-foreground`）+ 一句衬线说明（`font-serif text-[17px] font-normal`）+ 一个主操作按钮；不用插画、不用 emoji。
- 加载用 `Skeleton`：奶色柔和呼吸（浅色 `#efe9dc` 档、深色 `#2a2724` 档），不用刺眼冷灰闪白。

## 13. 图标

- 界面图标只用 lucide-react，描边 1.75（`strokeWidth={1.75}`），控件内 16px、导航 20px。
- 品牌 logo 用 `web/public/brand/` 正式素材，规范见 `docs/brand/USAGE.md`；邮箱服务商小图标用内联 SVG 组件并保留官方品牌色。

## 14. 深浅色用法

- `.dark` 类切换（Tailwind `darkMode: 'class'`）。未加 `.dark` 时默认暖奶油浅色；`prefers-color-scheme: dark` 在首帧前由 HTML 内联脚本补 `.dark`，App 挂载后继续跟随系统。
- 外观三档：**跟随系统 / 浅色 / 深色**（界面文案沿用历史皮肤名，见 §15）。旧 localStorage 值 `'cream'` 归入浅色（`:root.theme-cream` 与 `:root` 同值，不报错），不再维护第二套暖浅色。
- 浏览器自带部分按令牌主题化：选中文字（`::selection` 用 `--accent-soft` 底）、光标（`caret-color: --accent`）、滚动条（`--input` 滑块、悬停 `--faint`）、焦点环（`--ring`）、数字（`tabular-nums`）。
- 画布微纹理只挂在 `body::before`，`opacity ≤ 0.03`；阅读正文与列表行不铺纹理。

## 15. Kiroween 皮肤（KW-01，可切换）

- 万圣节皮肤叠在暖奶油/暖夜之上：`<html data-theme="kiroween">`，与 `.light` / `.dark` 正交，浅色是骨白羊皮纸 + 焦橙，深色是墓园紫黑 `#1A0B2E` + 南瓜橙 `#FF7518`（女巫紫只作点缀与选中晕染）。决定见 `docs/DECISIONS.md` D-26，令牌与对比度实算见 `docs/design/porcelain/TOKENS.md` 第 8 节，规矩见 `.kiro/steering/kiroween-theme.md`。
- **只覆盖令牌**：全部写在 `web/src/styles/kiroween.css`，覆盖 `porcelain.css` 已有变量，不改暖奶油/暖夜任何数值，页面不加皮肤专属类名。两套都按 WCAG 2.2 AA 实算（`web/src/styles/kiroweenContrast.test.ts`）。
- **皮肤名**：设置里的「默认（白瓷）」是历史文案、由测试锁定，指的就是本文件的暖奶油画布，不指白瓷旧值。
- **切换**：设置 → 外观主题卡片里的「皮肤」两档：默认 / 万圣节 Kiroween，存 `unifold.web.skin`；没选过时用构建参数 `VITE_DEFAULT_SKIN`（空 = 默认，`kiroween` = 万圣节）。首帧内联脚本先落属性，不闪。
- **字体**：本节是「仓库不打包字体文件」的唯一例外：Creepster（SIL OFL 1.1，D-26）自托管在 `web/public/fonts/kiroween/`，只给 `h1.font-serif`，后接原衬线标题栈；正文、列表行、读信主题、按钮、输入框一律不用。
- **装饰**：`web/src/components/kiroween/` 手绘 SVG（蝙蝠、幽灵、南瓜、蛛网），只在皮肤开启时出现：顶部栏左侧空白一角、登录页四角（`md` 以上）。`aria-hidden`、不拦截点击、不压按钮与文字、在弹窗与提示之下；邮件列表、审批卡、阅读区不放装饰；只动 `transform`，减少动效时静止。这是「空状态不用插画」之外的皮肤专属例外，只限上述位置。
- **KW-03 加料**（仍只在皮肤开启时）：侧栏右上角蛛网 + 吊丝蜘蛛；顶部栏蛛网下多一只吊丝蜘蛛、蝙蝠与幽灵慢慢横飘、右端一弯小月亮；外壳背后的夜空；登录页月亮、墓园剪影与漂雾；阅读区未选邮件时换水晶球幽灵插画；空状态换墓碑幽灵 / 南瓜灯 / 坩埚插画与 `kiroween.empty.*` 文案；未读点换南瓜剪影；按钮悬停与键盘聚焦叠一层带下偏移的南瓜微光；待审批数徽章成墓碑轮廓；指针换成带小蝙蝠的紫箭头 / 南瓜箭头。月亮描边与墓园剪影两套都 ≥ 3:1。所有动效只动 transform/opacity，减少动效时全部静止。

## 16. 历史存档

- `docs/design/porcelain/TOKENS.md` 与 `docs/design/porcelain/concept.jpg` 是**白瓷（M8-P）时代**的令牌表与概念图，自 D-27 起只读保留；其中的 `#F2EFE9` 画布、深钴蓝主色、18px 大圆角、釉面多层阴影**均已作废**，不得据其施工。
- `docs/design/web/` 是更早的 v2 纯白/米色方案截图与 HTML，自 M8-P 起即只读。
- `docs/milestones/REDESIGN-porcelain.md` 是本轮改版的施工卡，记录每张卡的验收命令。

## 17. 禁用清单

- 纯白 `#ffffff` 或冷灰（`gray-100`/`slate-*`）当画布、卡片或正文底
- 深色页面里用冷黑（`#000`/`#0A0A0A`），深色画布必须是暖墨 `#181715`
- display 标题加粗（bold/semibold）或用 Inter 之类的无衬线做 display
- 珊瑚色大面积铺底、当悬停底、或一屏超过三处色块
- 渐变文字
- 除选中竖条（2px `--accent`）以外的彩色左/右边框
- 卡片套卡片
- emoji 当图标
- 装饰性玻璃模糊（浮层与移动端底栏除外）
- 硬偏移阴影、冷黑无偏移光晕；除本文件阴影令牌外的自定义投影
- 相邻两个 band 用同一 surface
- 在邮件列表行、阅读正文、抽屉内部使用 `backdrop-filter`

## 18. 液态玻璃皮肤（GL-01，可切换）

- 第三套皮肤，与「默认（暖奶油）」「万圣节 Kiroween」三选一，和浅色/深色/跟随系统正交：`<html data-theme="glass">`。浅色是 Parchment `#f5f5f7` 画布 + 纯白卡面 + 墨字 `#1d1d1f`，深色是纯黑画布 + `#1d1d1f` tile；Action Blue `#0066cc` 是唯一交互色，深色链接与焦点环用 `#2997ff`。决定见 `docs/DECISIONS.md` D-29（待主人确认），令牌、实测对比度与对 Apple 规范的取舍见 `docs/design/glass/TOKENS.md`，规矩见 `.kiro/steering/glass-theme.md`。
- **只覆盖令牌**：全部写在 `web/src/styles/glass.css`，覆盖 `porcelain.css` 已有变量，新增的只有皮肤专用 `--gl-*`；不改暖奶油、暖夜与 Kiroween 任何数值，页面不加皮肤专属类名。两套都按 WCAG 2.2 AA 实算（`web/src/styles/glassContrast.test.ts`，半透明面按压在最不利实底上的合成色算）。
- **本皮肤内的例外**：第 17 节禁用清单里的「纯白画布/卡片」「深色用冷黑」「display 标题加粗」「装饰性玻璃模糊」只在 glass 皮肤下放开（照 Apple 语言：纯白卡面、纯黑深色画布、display 字重 600、外壳 chrome 玻璃），其他皮肤照旧禁止。
- **材质**：外壳 chrome（顶部栏、侧栏、手机底栏、登录卡）背后挂 Glisse（MIT）`Glass` 装饰底层，`aria-hidden`、不拦截点击、不包裹也不替换控件；按钮、输入框、菜单仍是 shadcn/ui。Glisse 按需懒加载，只在本皮肤下出现。弹层、下拉、提示用近不透明 `--glass-bg`。
- **可读性**：邮件列表、阅读区、审批卡、表单输入都在实底正文区里，不透明、不模糊。不支持 `backdrop-filter` 或系统要求减少透明度时，玻璃层隐藏，chrome 回到实色令牌。
- **背景**：只有本皮肤有的 CSS 柔和色场（浅色淡蓝/淡紫光晕，深色深蓝/靛蓝光晕），`fixed`、`aria-hidden`、不拦截点击；不用任何 Apple 壁纸、图片、图标。光晕漂移只动 transform，减少动效时静止。
- **切换与默认**：设置 → 外观主题里的「皮肤」三档与顶栏账户菜单都可选，存 `unifold.web.skin`；没选过时构建参数 `VITE_DEFAULT_SKIN=glass` 可设为默认。字体只写系统 SF Pro 栈名字，不打包字体文件。
