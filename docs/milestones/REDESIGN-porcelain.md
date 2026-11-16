# 网页端白瓷改版（M8-P）

> **声明**：
> - 本文件取代 PR #244 的 `docs/milestones/M8-redesign.md`（Astryx / D-25 方案作废）；不改 M6/M7/M9 文件。
> - 参考概念图：`docs/design/porcelain/concept.jpg`（主人看过、认可的白瓷方向）。
> - 前置：PR #259（desktop-v7）已合入 main；本改版在 v7 结构之上只换外观与动效，不改后端、不改 API、不改业务逻辑。

> **执行提示**：每次会话只执行下面的 **1 张**卡，开工前确认该卡「前置」里的卡都已合入 `main`。每张卡新建/修改的正式代码文件不超过 **5 个**——依赖锁文件（`go.mod`、`go.sum`、`pnpm-lock.yaml`）、测试文件（`*_test.go`、`*.test.ts`、`*.test.tsx`）、测试辅助代码（`testdata/`、`backend/pkg/fakemail/`）、`.md` 文档、i18n 词典数据（`packages/shared/src/i18n/zh-CN.json`、`en-US.json`）不计入；`docs/openapi.yaml`、`package.json`、`tsconfig.json`、`Makefile`、`.env.example`、`scripts/*.sh`、`github/workflows/ci.yml`、`vite.config.ts`、`tailwind.config.ts`、`.css`、`.gitignore` 计入。单个 `.go`/`.ts`/`.tsx` 文件（含测试）不超过 **350 行**；若原文件已接近 350 行，先按业务动作拆出子组件再改外观（严禁 `_2`、`_part2`、`helper2` 等命名）。卡里没列出的文件一律不改（施工自查会判越界）；新增公共函数/组件/类型必须在 `CODE_MAP.md` 补一行。完成后跑通该卡「验收命令」与 `make test`，按 `AGENTS.md` 格式 `git commit -s`。不要提交 `packages/shared/src/types/`（生成物）与 `web/screenshots/`（本地截图验收物）。
>
> **视觉与动效总规矩**：施工 CLI 开工前必须先加载 `impeccable` 技能，严格按照 `reference/animate.md` 与 `reference/craft-floor.md` 施工及自检；纯外观卡只改视觉样式与交互动效，**绝不改动业务逻辑、鉴权与发信审批闸规则、接口调用参数及缓存状态数据流**。

---

## 1. 本改版目标

在 `desktop-v7` 稳定的三栏信息架构与全部既有功能之上，将「归一」(Unifold) 网页端整体焕新为**「白瓷」(Porcelain) 视觉与动效语言**（深色模式对应**「墨釉」**）：以温润的暖象牙哑光桌面为底、带釉厚边白瓷砖为容器、青花深钴蓝釉为唯一高权重动作点睛色，结合 **shadcn/ui（Radix）底子 + 受控引入的 Cult UI（MIT）增强组件 + Motion 物理动效**，让多邮箱收信、阅读与 AI 发信人工审批具备温润如瓷器般的触感、清晰的层级对比与零卡顿的日常操作体验。

---

## 2. 做完后你能看到什么

1. **温润不刺眼的白瓷桌面**：底色不再是冷硬纯白或死灰，而是带极细微哑光质感的暖象牙白；深夜或系统切深色时自动变成温润的「墨釉」深炭色，久看不累眼。
2. **像真瓷砖一样有厚度的卡片与选中态**：平时邮件列表安安静静平铺在瓷面上，点中哪封信，哪封信就像一块圆润带釉的白瓷砖轻轻浮起来——上沿有一道柔和的釉面反光，下沿看得见瓷片厚度，底下衬着暖灰色轻投影。
3. **一眼聚焦的「青花钴蓝」批准按钮与落款仪式感**：全界面克制用色，只有「批准」「发送」这类真正拍板的主按钮涂上饱满的深钴蓝青花釉色，旁边的「驳回」等按钮则是温润的白瓷描边按钮。待批准卡片悬停时会极轻微地晃一下提醒你注意；读完全文点下「批准」那一刻，按钮上会有一道柔和的青花釉光掠过，像盖章落款一样干脆利落。
4. **顶部「灵动岛」新邮件轻提示**：新邮件实时进来时，屏幕正上方会像手机灵动岛一样弹出一枚小巧圆润的深色胶囊（如「新邮件 · 教务处」），不挡视线，点一下直接跳进这封信。
5. **通透克制的磨砂浮层**：弹窗、右键菜单、下拉列表等浮层带有轻柔磨砂玻璃质感；而邮件列表每一行和正文阅读区则保持干净利落的纯实底，既保证长邮件字字清晰，又保证几百封信上下飞快滚动不掉一帧。

---

## 3. 设计令牌（白瓷浅色 / 墨釉深色）

### 3.1 设计令牌落点与文档权威关系

* **CSS 变量与工具类落点**：
  * `web/src/styles/porcelain.css`（新建）：存放 `:root`（白瓷浅色）与 `.dark`（墨釉深色）全量 CSS 变量、瓷砖厚度高光阴影工具类（`.porcelain-slab`、`.porcelain-tile`、`.porcelain-tile-raised`、`.porcelain-glass`、`.porcelain-btn-cobalt`、`.porcelain-btn-secondary`）及画布哑光微纹理伪元素；把原先塞在 `web/vite.config.ts` 里的长串主题变量抽离出来，使 `vite.config.ts` 从 339 行瘦身至约 185 行。
  * `web/tailwind.config.ts`（修改）：保留现有 shadcn 语义颜色映射（`background`、`card`、`primary`、`accent`、`border` 等），新增 `porcelain` 扩展颜色、圆角（`tile`、`slab`、`pill`）与瓷器阴影（`shadow-porcelain`、`shadow-porcelain-raised`、`shadow-porcelain-float`、`shadow-cobalt`、`shadow-porcelain-btn`）映射。
* **与 `AGENTS.md`、`DESIGN.md` 及 `docs/design/web/TOKENS.md` 的关系（落地方案）**：
  * `docs/design/web/` 按仓库原规矩属于只读历史归档稿，**一字不改**；
  * 新建 `docs/design/porcelain/TOKENS.md` 作为白瓷改版的正式设计令牌源；
  * **直接更新仓库根 `DESIGN.md` 的主令牌表、圆角、「层级与阴影」「动效」「主色用途」章节为本白瓷/墨釉规范**，并在 `DESIGN.md` 顶部写明「自 M8-P 起网页端现行视觉以 `docs/design/porcelain/TOKENS.md` 与本文件为准，`docs/design/web/` 作为 v2 历史存档保留只读；`web/src/components/cult/` 作为建立在 `web/src/components/ui/` 原语与 `motion` 之上的受控增强组件层」；
  * 同步在 `M8-P00` 微调 `AGENTS.md` 铁律 10 的权威路径与 `cult/` 增强层措辞（仍然严禁自写同类基础组件、不更换组件库），确保施工自查口径完全一致。归一品牌 Logo（`web/public/brand/`）与名称保持不变。

### 3.2 颜色与材质令牌表（双主题）

> `H S% L%` 供 Tailwind `hsl(var(--x) / <alpha-value>)` 使用，括号内为精确 Hex / RGBA 值。

| 令牌变量 | 用途说明 | 浅色（白瓷 Porcelain） | 深色（墨釉 Ink Glaze） |
| :--- | :--- | :--- | :--- |
| `--background` | 页面暖象牙哑光画布底 | `40 23.1% 93.1%` (`#F2EFE9`) | `40 8.1% 7.3%` (`#141311`) |
| `--porcelain-grain-opacity` | 画布哑光微纹理不透明度（**硬上限 ≤ 0.03**，仅画布 `body::before`，正文区禁用） | `0.022`（2.2%） | `0.018`（1.8%） |
| `--sidebar` | 左侧导航瓷盘底 | `40 27.3% 94.3%` (`#F5F2EC`) | `40 7.0% 8.4%` (`#171614`) |
| `--card` | 静止白瓷板 / 列表栏底面 | `40 42.9% 96.9%` (`#FAF8F4`) | `36 9.4% 10.4%` (`#1D1B18`) |
| `--porcelain-raised` | **凸起瓷砖面**（选中信件行、待批准卡、登录主卡） | `45 66.7% 99.2%` (`#FEFDFA`) | `34.3 10.1% 13.5%` (`#26231F`) |
| `--porcelain-reading` | **阅读正文纯实底**（邮件正文、审批全文、写信正文，零纹理零玻璃） | `45 40.0% 98.0%` (`#FCFBF8`) | `30 8.3% 9.4%` (`#1A1816`) |
| `--popover` | 非玻璃回退浮层实底 | `45 66.7% 99.2%` (`#FEFDFA`) | `34.3 10.1% 13.5%` (`#26231F`) |
| `--muted` | 悬停釉槽底 / 内凹次级块底 | `40 23.1% 90.2%` (`#ECE8E0`) | `34.3 11.1% 12.4%` (`#23201C`) |
| `--selected` | 侧栏导航/分段槽内凹选中底 | `40 22.4% 87.3%` (`#E6E1D7`) | `33.3 11.4% 15.5%` (`#2C2823`) |
| `--border` | 列表暖灰细分隔线 | `40 23.8% 86.9%` (`#E5E0D6`) | `33.3 10.8% 16.3%` (`#2E2A25`) |
| `--porcelain-rim` | 瓷砖可见厚边线色 | `40 20.5% 83.1%` (`#DDD7CB`) | `35.0 11.5% 20.4%` (`#3A352E`) |
| `--input` | 输入框槽边 / 白瓷次级按钮描边 | `39.1 19.6% 77.1%` (`#CFC8BA`) | `34.3 10.9% 25.1%` (`#474139`) |
| `--porcelain-highlight` | 瓷砖顶部釉面柔和高光（inset） | `rgba(255, 255, 255, 0.94)` | `rgba(255, 248, 236, 0.09)` |
| `--porcelain-bevel` | 瓷砖底部釉厚暗边（inset） | `rgba(192, 183, 168, 0.45)` | `rgba(0, 0, 0, 0.55)` |
| `--porcelain-shadow-rgb` | 暖灰褐投影基色（严禁冷纯黑灰） | `88 76 60` | `4 3 2` |
| `--foreground` | 主正文深墨色 | `36 9.8% 10.0%` (`#1C1A17`) | `40 27.3% 91.8%` (`#F0ECE4`) |
| `--muted-foreground` | 次要正文 / 摘要 / 表单说明 | `35 7.4% 31.8%` (`#57524B`) | `36.7 10.5% 65.5%` (`#B0A99E`) |
| `--faint` | 时间戳 / 占位符 / 辅助计数 | `36 7.3% 40.2%` (`#6E685F`) | `35.3 7.4% 51.6%` (`#8C857B`) |
| `--primary` | **青花深钴蓝主色**（仅批准/发送/登录等唯一主按钮） | `222.9 67.5% 32.5%` (`#1B3B8B`) | `222.6 62.0% 44.5%` (`#2B54B8`) |
| `--primary-foreground` | 钴蓝主按钮文字 | `45 40.0% 98.0%` (`#FCFBF8`) | `40 42.9% 96.9%` (`#FAF8F4`) |
| `--primary-hover` | 钴蓝主按钮悬停态 | `222.6 65.2% 40.0%` (`#2349A6`) | `222.1 59.5% 50.6%` (`#3663CC`) |
| `--primary-active` | 钴蓝主按钮按压态 | `223.1 67.9% 25.7%` (`#152E6E`) | `223.0 64.5% 36.5%` (`#214399`) |
| `--primary-disabled-bg` | 钴蓝主按钮禁用底色 | `220.9 42.3% 89.0%` (`#D8DFEE`) | `222.5 25.5% 18.4%` (`#232A3B`) |
| `--primary-disabled-fg` | 钴蓝主按钮禁用文字 | `222.3 19.0% 45.5%` (`#5E6B8A`) | `221.9 18.1% 51.6%` (`#6E7B99`) |
| `--accent` | 同色系青花蓝（未读圆点、正文链接、勾选态、光标） | `221.8 64.7% 40.0%` (`#244CA8`) | `221.8 100% 75.5%` (`#82A8FF`) |
| `--accent-foreground` | 青花蓝底上的反白字 | `45 40.0% 98.0%` (`#FCFBF8`) | `40 8.1% 7.3%` (`#141311`) |
| `--accent-soft` | `::selection` 文字选中浅青花晕染底 | `218.2 73.3% 93.7%` (`#E4ECFA`) | `221.7 37.5% 18.8%` (`#1E2942`) |
| `--ring` | 键盘 `:focus-visible` 焦点环（同色系亮钴蓝） | `225.0 78.6% 54.1%` (`#2E5CE6`) | `221.4 100% 71.6%` (`#6E9BFF`) |
| `--destructive` | 钧红釉（危险/失败/拦截文字与主危险态） | `7.5 62.7% 40.0%` (`#A63626`) | `9.0 78.6% 69.4%` (`#EE8674`) |
| `--destructive-foreground` | 钧红实底按钮文字（深色按钮底 `#B53D2B`） | `45 40.0% 98.0%` (`#FCFBF8`) | `40 42.9% 96.9%` (`#FAF8F4`) |
| `--destructive-soft` | 钧红浅釉提示底 | `9.5 63.3% 93.5%` (`#F8E8E5`) | `10.0 32.5% 15.1%` (`#331E1A`) |
| `--warning` | 琥珀茶黄釉（待审批/网络波动文字） | `34.4 76.5% 30.0%` (`#875512`) | `37.0 71.1% 65.1%` (`#E6B566`) |
| `--warning-soft` | 琥珀浅釉徽章底 | `38.2 68.8% 90.4%` (`#F7EBD6`) | `36.9 39.4% 12.9%` (`#2E2414`) |
| `--warning-dot` | 琥珀圆点 / 星标暖釉色 | `35.5 64.6% 52.9%` (`#D4953A`) | `35.7 63.3% 59.4%` (`#D9A456`) |
| `--success` | 龙泉豆青釉（连接正常/已发出文字） | `142.0 31.6% 30.4%` (`#356647`) | `137.7 36.9% 66.9%` (`#8CC99E`) |
| `--success-soft` | 龙泉浅釉提示底 | `136.4 29.7% 92.0%` (`#E5F0E8`) | `138.8 22.7% 13.7%` (`#1B2B20`) |
| `--success-dot` | 龙泉绿状态圆点 | `141.3 25.5% 48.6%` (`#5D9B73`) | `138.2 29.5% 56.1%` (`#6EB082`) |
| `--glass-bg` | **磨砂玻璃浮层底色**（仅弹窗/下拉/右键菜单等浮层） | `rgba(250, 248, 243, 0.78)` | `rgba(29, 27, 24, 0.80)` |
| `--glass-border` | 磨砂玻璃高光外缘 | `rgba(255, 255, 255, 0.75)` | `rgba(255, 248, 236, 0.12)` |
| `--glass-blur` | 磨砂模糊半径（配 `saturate(135%)`） | `16px` | `16px` |
| `--island-bg` | 顶部灵动岛墨玉胶囊底 | `rgba(20, 19, 18, 0.92)` | `rgba(38, 35, 31, 0.94)` |
| `--island-fg` | 顶部灵动岛胶囊文字 | `#FAF8F4` | `#F0ECE4` |
| `--logo-tile` | 邮箱服务商小图标圆瓷底 | `45 66.7% 99.2%` (`#FEFDFA`) | `38.2 16.9% 87.3%` (`#E4E0D9`) |

> **主色与次级按钮纪律**：
> - **深钴蓝 (`--primary`)** 只用于当前区域唯一核心确认动作：审批卡「批准」、写信窗「发送」、登录页「登录」、弹窗/表单唯一「保存/创建/确认导出」。
> - 其余操作（「驳回」「取消」「查看全文」「回复/转发」「编辑」等）一律用**白瓷次级按钮**（浅色 `#F7F4EE` 底 + `#CFC8BA` 瓷边 + 顶部 `1px` 内高光；深色 `#23201C` 底 + `#474139` 瓷边）。
> - 正文链接、未读釉点、复选框勾选采用略亮半档的同系青花蓝 `--accent`，键盘焦点环用 `--ring`（`2px solid` + `2px` 偏移），与深钴蓝主按钮形成清晰主次。

### 3.3 WCAG 2.1 对比度核算表（全部正文与占位符 ≥ 4.5:1）

| 前景文字 / 元素 | 承载背景 | 浅色对比度 | 深色对比度 | 达标等级 |
| :--- | :--- | :--- | :--- | :--- |
| 主正文 `--foreground` | 阅读区实底 `--porcelain-reading` | **16.8 : 1** (`#1C1A17` / `#FCFBF8`) | **15.0 : 1** (`#F0ECE4` / `#1A1816`) | AAA（远超 4.5:1） |
| 主正文 `--foreground` | 静止瓷卡 `--card` / 凸起瓷砖 `--porcelain-raised` | **16.4 : 1** / **17.1 : 1** | **14.5 : 1** / **13.2 : 1** | AAA |
| 主正文 `--foreground` | 侧栏选中底 `--selected` | **13.3 : 1** (`#1C1A17` / `#E6E1D7`) | **12.2 : 1** (`#F0ECE4` / `#2C2823`) | AAA |
| 次要文字 `--muted-foreground` | 阅读区实底 / 静止瓷卡 | **7.46 : 1** / **7.30 : 1** | **7.60 : 1** / **7.41 : 1** | AAA |
| 次要文字 `--muted-foreground` | 侧栏选中底 `--selected` | **5.91 : 1** | **6.20 : 1** | AA |
| 弱文字/时间戳/占位符 `--faint` | 静止瓷卡 `--card` / 画布 `--background` | **5.21 : 1** / **4.82 : 1** | **4.75 : 1** / **5.13 : 1** | **AA（满足 ≥ 4.5:1）** |
| 钴蓝按钮反白字 `--primary-foreground` | 钴蓝主按钮 `--primary`（含 hover 态） | **9.91 : 1**（hover **7.79 : 1**） | **6.43 : 1**（hover **5.18 : 1**） | AA / AAA |
| 青花蓝链接 `--accent` | 阅读区实底 `--porcelain-reading` | **7.67 : 1** (`#244CA8`) | **7.80 : 1** (`#82A8FF`) | AAA |
| 钧红 / 琥珀 / 龙泉语义字 | 各自 `*-soft` 浅釉底与瓷卡底 | **7.8 : 1** / **6.07 : 1** / **5.97 : 1** | **7.8 : 1** / **9.6 : 1** / **9.8 : 1** | AA / AAA |
| 灵动岛文字 `--island-fg` | 灵动岛胶囊 `--island-bg` | **17.4 : 1** | **12.8 : 1** | AAA |

### 3.4 圆角令牌

| 令牌变量 / Tailwind 映射 | 尺寸 | 适用对象 |
| :--- | :--- | :--- |
| `--radius-slab` (`rounded-slab`) | `18px` (`1.125rem`) | 桌面大工作台外框、阅读区大瓷板、模态弹窗（`Dialog` / `AlertDialog`）、写信浮窗 |
| `--radius-card` (`rounded-card`) | `16px` (`1rem`) | 标准白瓷卡片（账户卡、设置卡、待批准卡 `ApprovalCard`、登录主卡） |
| `--radius-row` (`rounded-row`) | `14px` (`0.875rem`) | 信件列表行与**选中的凸起信件瓷砖**（`MessageRow`） |
| `--radius` (`rounded-md` / `rounded-lg`) | `10px` (`0.625rem`) | 常规控件按钮、输入框（`Input` / `Select` / `Textarea`）、侧栏导航槽、右键菜单项 |
| `--radius-sm` (`rounded-sm`) | `7px` (`0.4375rem`) | 状态徽章、分类小标签 |
| `--radius-pill` (`rounded-full`) | `9999px` | **顶部灵动岛胶囊**、审批卡「批准 / 驳回」胶囊按钮、头像与邮箱服务商圆底 |

### 3.5 阴影令牌（可直接写入 CSS 的 `box-shadow` 值，含 inset 釉面高光与厚边）

> 遵循 `craft-floor.md`「单次声明高度、带偏移与柔化模糊、不用冷黑光晕」：用多层 `inset` 表达白瓷釉面顶光与底沿瓷厚，外加暖灰褐柔和落影。

* **静止白瓷砖 `--shadow-porcelain`（普通 `Card`、阅读大瓷板）**：
  * 浅色：
    `inset 0 1px 0 0 rgba(255, 255, 255, 0.92), inset 0 -1px 0 0 rgba(196, 188, 174, 0.38), inset 0 0 0 1px rgba(221, 215, 203, 0.85), 0 2px 6px -1px rgba(88, 76, 60, 0.06), 0 1px 2px 0 rgba(88, 76, 60, 0.04)`
  * 深色：
    `inset 0 1px 0 0 rgba(255, 248, 236, 0.08), inset 0 -1px 0 0 rgba(0, 0, 0, 0.50), inset 0 0 0 1px rgba(58, 53, 46, 0.90), 0 3px 8px -2px rgba(4, 3, 2, 0.45)`
* **凸起白瓷砖 `--shadow-porcelain-raised`（选中信件行 `MessageRow[aria-pressed="true"]`、待批准卡 `ApprovalCard[pending]`、登录卡）**：
  * 浅色：
    `inset 0 1.5px 0 0 rgba(255, 255, 255, 0.98), inset 0 -2px 0 0 rgba(192, 183, 168, 0.52), inset 0 0 0 1px rgba(214, 207, 194, 0.92), 0 10px 24px -6px rgba(88, 76, 60, 0.16), 0 3px 7px -2px rgba(88, 76, 60, 0.10)`
  * 深色：
    `inset 0 1.5px 0 0 rgba(255, 248, 236, 0.13), inset 0 -2px 0 0 rgba(0, 0, 0, 0.65), inset 0 0 0 1px rgba(74, 68, 59, 0.95), 0 12px 28px -6px rgba(4, 3, 2, 0.68), 0 4px 10px -2px rgba(4, 3, 2, 0.48)`
* **磨砂浮层阴影 `--shadow-porcelain-float`（弹窗、右键菜单、下拉列表、灵动岛）**：
  * 浅色：
    `inset 0 1px 0 0 rgba(255, 255, 255, 0.82), 0 18px 42px -10px rgba(88, 76, 60, 0.22), 0 6px 14px -4px rgba(88, 76, 60, 0.12)`
  * 深色：
    `inset 0 1px 0 0 rgba(255, 248, 236, 0.12), 0 20px 48px -10px rgba(0, 0, 0, 0.72), 0 6px 16px -4px rgba(0, 0, 0, 0.52)`
* **青花钴蓝釉主按钮阴影 `--shadow-cobalt`（「批准」「发送」等主按钮）**：
  * 浅色：
    `inset 0 1.5px 1px 0 rgba(255, 255, 255, 0.36), inset 0 -1.5px 0 0 rgba(12, 28, 74, 0.55), 0 4px 10px -2px rgba(27, 59, 139, 0.32), 0 1px 3px 0 rgba(27, 59, 139, 0.20)`
  * 深色：
    `inset 0 1.5px 1px 0 rgba(255, 255, 255, 0.28), inset 0 -1.5px 0 0 rgba(10, 22, 58, 0.65), 0 5px 14px -2px rgba(16, 36, 92, 0.55)`
* **白瓷次级描边按钮阴影 `--shadow-porcelain-btn`（「驳回」等次级按钮）**：
  * 浅色：
    `inset 0 1px 0 0 rgba(255, 255, 255, 0.95), inset 0 -1px 0 0 rgba(196, 188, 174, 0.35), 0 1px 2px 0 rgba(88, 76, 60, 0.06)`
  * 深色：
    `inset 0 1px 0 0 rgba(255, 248, 236, 0.08), inset 0 -1px 0 0 rgba(0, 0, 0, 0.45), 0 1px 2px 0 rgba(0, 0, 0, 0.35)`

### 3.6 动效命题与动效令牌（遵守 `impeccable` `animate.md`）

* **动效命题（Motion Thesis）**：
  * **唯一主角时刻（Focal Moment）**：「**批准发出 · 青花釉光落款**」——读完审批全文点下深钴蓝「批准」时，按钮做一次短促沉釉回弹并掠过一道斜向青花柔光带，确认发信请求拍板落定；单次、短促（420ms）、可立即中断跳过。
  * **连续性（Continuity）**：顶部新邮件灵动岛胶囊展开/收起、弹窗与抽屉弹簧入场、分段标签凸起瓷片平滑滑动。
  * **状态反馈（Feedback）**：信件行选中轻浮起（`-1.5px`）、待批准卡悬停单次极微幅轻晃（`≤ 0.45deg`）、按钮微下压与验证码/令牌复制对勾切换。
  * **性能红线**：动画只驱动 `transform` 与 `opacity`（辅助 `box-shadow` 仅限当前激活单卡），**绝不动画化 `height`、`width`、`top`、`margin` 等触发布局重排的属性**；页面初始渲染内容立即可见，绝不做整页载入编排动画。

| 动效令牌 | 数值 / Motion 参数 | 适用场景 | `prefers-reduced-motion: reduce` 替代行为 |
| :--- | :--- | :--- | :--- |
| `--duration-press` | `110ms` / `cubic-bezier(0.2, 0, 0, 1)` | 按钮按下微缩 `scale(0.985)`、复制对勾反馈 | 取消 `scale`，保留 `100ms` 背景色明暗反馈 |
| `--duration-lift` | `180ms` / `cubic-bezier(0.16, 1, 0.3, 1)` | **选中信件瓷砖轻浮起**（`translateY(-1.5px)` + 凸起阴影） | 取消 `translateY` 位移，直接切换凸起白瓷背景与边框 |
| `--duration-exit` | `140ms` / `cubic-bezier(0.4, 0, 1, 1)` | 浮层/菜单/灵动岛收起（退场快于进场） | `100ms` 纯 `opacity` 淡出 |
| `SPRING_PANEL` | `{ type: 'spring', stiffness: 420, damping: 34, mass: 0.85 }` | 弹窗、抽屉、写信窗、磨砂下拉弹簧滑入（位移 `8px`） | `{ duration: 0.12 }` 纯 `opacity: 0 -> 1`，无位移无缩放 |
| `SPRING_ISLAND` | `{ type: 'spring', stiffness: 380, damping: 30, mass: 0.8 }` | **顶部灵动岛**新邮件弹出与微展开 | 原地 `120ms` 淡入淡出，尺寸直接到位 |
| `SPRING_TAB_PILL` | `{ type: 'spring', stiffness: 460, damping: 36 }` | 状态筛选/标签页凸起白瓷滑块 `layoutId` 滑动 | 关闭 `layoutId` 位移，直接切换激活底色 |
| `WOBBLE_APPROVAL` | `rotate: [0, -0.45, 0.45, -0.2, 0]`，`320ms` ease-out（单次不循环） | **待批准卡鼠标移入轻晃提醒** | 完全禁止旋转晃动，仅保留边框亮度微提 |
| `SEAL_GLAZE_SWEEP` | `420ms` `cubic-bezier(0.16, 1, 0.3, 1)`，斜向高光层 `translateX(-120% -> 120%)` | **主角时刻：「批准」按钮青花落款流光** | 关闭流光扫描与缩放，改为按钮状态与图标 `120ms` 直接切换 |

---

## 4. 逐屏改动清单（全覆盖对照，零漏屏）

> **铁则**：以下每一屏**只改外观、布局细节与动效**；所有 API 请求、React Query 缓存键、URL 查询参数、快捷键语义、多租户与安全消毒边界保持原样不动。

### 4.1 全局桌面外壳与顶部新邮件灵动岛（`App.tsx`、`MailDynamicIsland.tsx`、`MasterKeyWarningBanner.tsx`、`PendingApprovals.tsx`）
* **改什么**：
  * 画布换暖象牙哑光底（`--background` + 极淡瓷纹），桌面三栏包裹在圆润白瓷大工作台内（照概念图整体瓷盘层次），清掉 `.v7-shell` / `.v7-aside` / `.v7-global-header` 类。
  * 在屏幕正上方居中挂载**新邮件灵动岛 `MailDynamicIsland`**（改编自 Cult UI `dynamic-island`）：复用现有实时流回调收到 `message.new`（`source === 'idle'`）时弹簧弹出深色圆胶囊「新邮件 · 发件人」（绝不额外新开 SSE 连接），悬停可微展显示主题摘要，点击直接切回 `inbox` 并打开对应会话，5 秒自动收起（悬停暂停计时）。
  * 左侧主导航（收件箱 / 待审批 / 邮箱账户 / 安全设置）激活态改为内凹暖釉圆槽（`bg-selected`，去掉旧版左侧细竖条）；「待审批」角标换琥珀浅釉徽章配 `RollingNumber` 数字滚动。
  * 右上角 `UserMenu` 下拉换磨砂玻璃浮层；置顶 `MasterKeyWarningBanner` 独立拆出并换钧红釉高对比警示条。
* **不改什么**：登录态探测 `checkSession`、主视图 URL 同步 `initialViewFromUrl` / `pushViewUrl`、系统深浅色监听、PWA Service Worker 注册与事件连接拓扑。

### 4.2 收件箱侧栏：账户、聚合文件夹与智能分类（`Sidebar.tsx`、`SidebarAccountRow.tsx`、`MailNavPanel.tsx`、`ProviderIcon.tsx`、`SortableList.tsx`）
* **改什么**：
  * 顶部「归一」`BrandLogo` 下方的「写邮件」入口采用温润厚边白瓷浮雕按钮（配深墨图标与文字，悬停釉面微亮，把深钴蓝留给发信与批准）。
  * 「聚合视图」「智能分类」「我的邮箱」三组小标题换暖石色细字重，折叠箭头改用暖釉圆按钮；激活行统一为 `10px` 圆角内凹暖釉槽（照概念图左侧 `Gmail 12` 选中质感）。
  * 每个邮箱行（拆出 `SidebarAccountRow.tsx`）配白瓷圆片 `ProviderIcon`、四色窑彩圆点、龙泉绿/琥珀/钧红连接状态点与 `RollingNumber` 未读计数；拖拽排序（`SortableList`）拿起时呈半透明凸起白瓷砖阴影。
* **不改什么**：聚合角色列表、五项智能分类定义、手动同步请求、分组折叠记忆与侧栏拖拽持久化顺序。

### 4.3 信件列表、凸起选中瓷砖、筛选条、批量操作与右键菜单（`InboxPage.tsx`、`MessageList.tsx`、`MessageRow.tsx`、`FolderTabs.tsx`、`CategoryFilter.tsx`、`ActionToolbar.tsx`、`MessageContextMenu.tsx`）
* **改什么**：
  * 列表栏底面为平整白瓷面（`--card`），普通未选中信件行安静平铺，以暖灰细线分隔；未读圆点换青花蓝釉点（`--accent`），星标换琥珀金釉星。
  * **选中的信件行（`MessageRow` `active=true`）** 抬升为概念图同款**凸起白瓷砖**（`bg-[hsl(var(--porcelain-raised))]` + `rounded-row` 14px + `--shadow-porcelain-raised` 顶光厚边暖灰阴影 + `-1.5px` 轻浮起过渡）；**严禁在任何列表行使用 `backdrop-filter`**。
  * 顶部 `FolderTabs` 与 `CategoryFilter` 改为温润内凹瓷槽配凸起小瓷片激活态；多选激活时的 `ActionToolbar` 借鉴 Cult UI `toolbar-expandable` 平滑浮现白瓷操作条；右键菜单 `MessageContextMenu` 采用 `--glass-bg` + `blur(16px)` 磨砂玻璃浮层。
* **不改什么**：虚拟/分页加载、乐观批量已读/星标/归档/删除缓存更新、长按 500ms 与 `Shift+F10` 键盘呼出右键菜单、草稿/特殊文件夹禁弹规则。

### 4.4 搜索槽（`SearchBar.tsx`）
* **改什么**：
  * 列表顶部 `SearchBar` 改为 `10px` 圆角内凹温润白瓷槽（浅底暖釉槽、内沿微凹边框，聚焦浮现青花蓝焦点环），清除按钮换柔和暖瓷小图标按钮，清掉 `v7-search-field` 旧类名。
* **不改什么**：后端双引擎搜索（≥3 字 FTS5 / 1–2 字范围扫描 / 远端穿透开关）与搜索防抖参数。

### 4.5 阅读/详情区：实底白瓷阅读板、验证码铭牌、翻译与回复（`ThreadReader.tsx`、`ThreadEntry.tsx`、`EmailSandboxFrame.tsx`、`VerificationCodeBlock.tsx`、`TranslatePanel.tsx`、`TranslatedView.tsx`、`ReplyActions.tsx`）
* **改什么**：
  * 右侧阅读区整体做成一块圆润厚边的白瓷阅读大板（照概念图右侧卡片结构），顶部操作栏（`ReplyActions` 回复/全部回复/转发 + `TranslateButton` 翻译）统一为白瓷次级描边按钮。
  * 拆出 `ThreadEntry.tsx`：邮件正文承载区强制使用**纯实底 `--porcelain-reading`**（零纹理、零玻璃模糊，确保正文对比度 ≥ 15:1）；附件下载芯片换白瓷厚边小卡。
  * 验证码卡片 `VerificationCodeBlock` 改为温润青花边白瓷铭牌，大号等宽数字配 Cult UI `PorcelainCopyButton` 一键复制对勾动效。
  * 翻译面板 `TranslatePanel` / `TranslatedView` 的译文/原文切换换瓷槽分段器，双栏对照加柔和暖瓷分隔线。
* **不改什么**：`EmailSandboxFrame` 的 DOMPurify 消毒与沙箱 `iframe` 安全属性、外链图片无 Referer 策略（D-22）、自动标已读 `useMarkThreadRead`、15 秒慢加载重试逻辑。

### 4.6 写信窗口：信笺浮窗、收件人输入、富文本与附件草稿（`ComposeWindow.tsx`、`RecipientInput.tsx`、`RichTextEditor.tsx`、`ComposeAttachments.tsx`、`DraftsSection.tsx`）
* **改什么**：
  * `ComposeWindow` 做成带磨砂顶栏与纯实底信笺区的厚边白瓷浮窗，打开时以 `SPRING_PANEL` 弹簧滑入；发件邮箱选择带白瓷圆底 `ProviderIcon`；右下角唯一「发送」按钮采用**深钴蓝釉主按钮**（`--shadow-cobalt`），保存草稿/最小化/丢弃使用白瓷次级按钮。
  * `RecipientInput` 收件人地址胶囊换圆润暖釉瓷片（格式错误地址用钧红浅釉边提示），联系人自动补全列表采用磨砂玻璃浮层。
  * `RichTextEditor` 格式工具栏换白瓷小图标按钮组，编辑正文区保持纯实底；`ComposeAttachments` 上传芯片换白瓷边 + 青花蓝进度条；`DraftsSection` 换白瓷列表行。
* **不改什么**：草稿自动保存 `useDraftAutosave`、XHR 上传进度与 20MB/25MB/10 个附件限制（D-24）、回复/转发引用组装 `composeInit.ts`。

### 4.7 审批全链路：待批凸起瓷砖、悬停轻晃与「批准」青花落款动效（`ApprovalsPage.tsx`、`ApprovalCard.tsx`、`ApprovalFullBody.tsx`、`ApprovalStatusFilter.tsx`、`ApprovalToastBanner.tsx`）
* **改什么**：
  * `ApprovalStatusFilter` 状态筛选条改为内凹瓷槽 + `SPRING_TAB_PILL` 滑动凸起白瓷块。
  * `ApprovalCard`：`status === 'pending'` 的卡片做成**高抬升凸起白瓷砖**（`16px` 圆角 + `--shadow-porcelain-raised`），鼠标移入卡片触发单次极轻微摆动（`WOBBLE_APPROVAL`，峰值 `0.45deg`）；操作区完全复刻概念图层级——右侧「批准」采用 `ApprovalSealButton` **深钴蓝釉胶囊主按钮**（读完全文点击时触发全场唯一主角时刻：**420ms 青花釉光斜掠落款动效**），左侧「驳回」采用概念图同款**白瓷描边胶囊按钮**（点后弹磨砂白瓷 `AlertDialog` 二次确认）。
  * `ApprovalFullBody` 全文展开区为纯实底 `--porcelain-reading`，上方「我已阅读将要发出的全文」整行可点瓷片配青花蓝复选框；内容不一致警告用钧红浅釉醒目框。
  * `ApprovalToastBanner`（桌面底部停靠条 / 手机底部浮卡）换凸起白瓷提示条，「查看并审批」用深钴蓝主按钮，「驳回」用白瓷次级按钮。
* **不改什么**：铁律 9 发信审批闸全部约束——横幅绝不提供直接批准、未展开勾选全文点批准只展开并聚焦勾选框不发请求、`ERR_APPROVAL_BODY_MISMATCH` 永久禁批、HTML 全文只走 `EmailSandboxFrame`。

### 4.8 近 24 小时验证码视图（`VerificationCodesView.tsx`）
* **改什么**：每条验证码做成温润厚边白瓷卡片，突出大字号 `tabular-nums` 等宽验证码，右侧配 `PorcelainCopyButton` 一键复制与「已复制」青花/龙泉绿反馈，来源邮箱配窑彩圆点。
* **不改什么**：`listVerificationCodes` 查询参数、时效过滤与复制剪贴板逻辑。

### 4.9 邮箱账户页、OAuth 回调提示与添加邮箱三步向导（`AccountsPage.tsx`、`OAuth2ReturnNotice.tsx`、`AddAccountModal.tsx`、`AddAccountOAuthButtons.tsx`、`AddAccountModalServerFields.tsx`、`AddAccountModalStep3.tsx`）
* **改什么**：
  * `AccountsPage` 每个邮箱一张 16px 圆角白瓷卡，左侧 32px `ProviderIcon`，龙泉绿/琥珀黄/钧红状态徽章，行内编辑展开区换柔和内凹暖釉底，页头「添加邮箱」用深钴蓝主按钮，卡内「编辑 / 删除」用白瓷次级按钮（删除带钧红字色）；`OAuth2ReturnNotice` 绑定回调条换龙泉绿/钧红浅釉白瓷条。
  * `AddAccountModal` 改为磨砂遮罩 + 弹簧滑入厚边白瓷弹窗；三步进度条用凸起瓷片高亮当前步；`AddAccountOAuthButtons`（Google / Microsoft 授权）做成带高光厚边的白瓷品牌按钮；`AddAccountModalServerFields` 的输入框与原生下拉统一内凹瓷槽；`AddAccountModalStep3` 直接继承 `ui/alert`、`ui/input`、`ui/button` 的龙泉绿/钧红浅釉探测框与深钴蓝保存主按钮。
* **不改什么**：三级自动发现、OAuth2 跳转与回调流程、IMAP/SMTP 连接测试及加密保存接口。

### 4.10 AI 令牌页、创建弹窗与接入说明弹窗（`AgentTokensPage.tsx`、`CreateTokenModal.tsx`、`SendApprovalFields.tsx`、`McpConfigSnippetModal.tsx`）
* **改什么**：
  * `AgentTokensPage` 表格外包圆润白瓷容器，表头暖釉浅底，三档权限（`read`/`organize`/`send`）配素雅釉色徽章，页头「创建 AI 令牌」用深钴蓝主按钮，行内「吊销」用钧红描边瓷按钮。
  * `CreateTokenModal` 与 `SendApprovalFields` 换白瓷弹窗、内凹输入框、青花蓝勾选框，关闭人工确认时的风险提示用琥珀/钧红浅釉框，提交用深钴蓝主按钮。
  * `McpConfigSnippetModal` 保持代码块完整展开不限高、由弹窗整体滚动（延续 v7 改进），一次性 `gy_pat_` 明文框与配置片段右上角统一换 `PorcelainCopyButton` 一键复制动效。
* **不改什么**：令牌掩码展示、一次性明文关闭二次确认、免确认每日发信上限正整数校验。

### 4.11 设置中心：账户安全、外观语言、AI 服务与发件人规则（`SecuritySettingsPage.tsx`、`SecuritySettingsTabs.tsx`、`UsernameChangePanel.tsx`、`PasswordSessionPanel.tsx`、`ThemePicker.tsx`、`LanguageSwitcher.tsx`、`AISettingsPanel.tsx`、`AIProfileList.tsx`、`AIProfileDialog.tsx`、`AIProviderPicker.tsx`、`ModelPickerDialog.tsx`、`AIReclassifyPanel.tsx`、`SenderRulesPanel.tsx`）
* **改什么**：
  * `SecuritySettingsTabs` 四个子标签（账户 / 安全 / AI 与审批 / 备份）改为内凹暖釉轨道 + 凸起白瓷滑块（手机端保持横向不换行滚动）。
  * `SecuritySettingsPage` 两步验证卡换白瓷卡，二维码始终镶嵌在独立纯白浅瓷片内确保扫码率，恢复码弹窗用磨砂白瓷 `Dialog`；`UsernameChangePanel` 与 `PasswordSessionPanel` 表单主保存按钮用深钴蓝，「登出所有设备」用钧红描边按钮。
  * `ThemePicker` 更新为「跟随系统 / 白瓷（浅色）/ 墨釉（深色）」瓷片单选器；`LanguageSwitcher` 换白瓷下拉框。
  * `AISettingsPanel`、`AIProfileList`、`AIReclassifyPanel`、`SenderRulesPanel` 统一换白瓷卡片、龙泉绿「已启用」徽章与青花蓝重分类进度条；`AIProfileDialog`、`AIProviderPicker`、`ModelPickerDialog` 换磨砂遮罩白瓷弹窗与磨砂搜索列表。
* **不改什么**：TOTP 绑定/解绑校验、改名/改密会话规则、AI 供应商目录拉取、模型列表兜底、重分类估算/启停轮询与发件人规则 CRUD。

### 4.12 审计日志与备份恢复（`AuditLogsPage.tsx`、`AuditLogEntry.tsx`、`BackupRestorePage.tsx`、`BackupConfigTransfer.tsx`）
* **改什么**：
  * `AuditLogsPage` 筛选胶囊与搜索槽白瓷化，每条 `AuditLogEntry` 用白瓷卡承载，执行者徽章与 `denied` 钧红「已拦截」徽章清晰对比，展开的脱敏 JSON 放在内凹暖釉等宽块中。
  * `BackupRestorePage` 与 `BackupConfigTransfer` 两张主白瓷卡：跨机器加密迁移包的「导出备份包 / 导入恢复」与整库快照的「下载整库快照」主提交按钮采用深钴蓝釉；整库备份与主密钥分离保管说明用醒目琥珀浅釉厚边提示框承载。
* **不改什么**：审计日志前端过滤与分页推进逻辑、备份密码 ≥8 位校验、导出下载后立即清空密码框的安全逻辑。

### 4.13 登录页与两步验证（`LoginPage.tsx`）
* **改什么**：暖象牙哑光画布（深色为墨釉画布）正中悬浮一张高抬升凸起白瓷大卡（`--shadow-porcelain-raised`），顶部居中 `BrandLogo` 与标题，用户名/密码与 TOTP/恢复码输入框采用温润内凹瓷槽，满宽「登录 / 验证」按钮采用**深钴蓝釉主按钮**，「改用恢复码 / 返回账号密码」采用青花蓝文字链接，错误提示用钧红浅釉框。
* **不改什么**：两步验证票据流转 `totpTicket`、登录限流错误文案与会话建立流程。

### 4.14 手机网页端（`MobileShell.tsx`、`MobileMailNav.tsx`）
* **改什么**：
  * `MobileShell` 底部导航栏采用轻磨砂白瓷底栏（全屏仅此一处固定底栏使用 `backdrop-filter: blur(14px)`，兼顾通透与帧率），激活项用青花蓝图标与加粗字重，保留底部安全区内边距。
  * `MobileMailNav` 侧滑抽屉换白瓷底面与 `SPRING_PANEL` 弹簧过渡，所有触控行高 ≥ 40px；手机端信件列表同样严禁 `backdrop-filter`。
* **不改什么**：响应式断点 `useIsDesktop`（`1024px`）与移动端路由切换逻辑。

### 4.15 通用状态与浏览器原生表面（空状态、加载骨架、错误、Toast、Dialog/Dropdown/Tooltip、滚动条）
* **改什么**：
  * 空状态：统一 24px 暖石色 lucide 图标 + 一句清晰说明 + 可选白瓷/钴蓝操作按钮，不用插画不用 emoji。
  * 加载骨架 `Skeleton`：暖象牙釉柔和明暗呼吸（浅色 `#EAE5DC`、深色 `#26231F`），不用刺眼冷灰闪白。
  * 全局通知 `PorcelainToaster`（基于 `ui/sonner`，改编自 Cult UI `halo-toast`）：右上/底部温润白瓷通知片，配龙泉绿/琥珀/钧红釉边。
  * 浏览器原生表面：`::selection` 用 `--accent-soft` 浅青花底，输入光标 `caret-color` 用 `--accent` 青花蓝，滚动条滑块为圆润暖石细条，所有时间/计数/金额数字统一 `tabular-nums`。

---

## 5. 组件选型（Cult UI 受控引入 + shadcn/ui 换皮）

### 5.1 选用的 Cult UI 组件清单（全部 MIT，保持 Tailwind v3 手工适配）

> **许可与构建原则**：Cult UI（`nolly-studio/cult-ui`）仓库为 **MIT** 协议。因上游组件默认面向 Tailwind v4（直接升 v4 会将 `lightningcss` MPL-2.0 带入 `web/` 依赖树，违反铁律 1 与 D-21 范围限制），本改版**保持 Tailwind v3.4**，不运行 CLI 拉取 v4 产物，而是只挑选下表 **6 个零额外异构依赖**的 Cult UI 组件，保留上游 MIT 版权注释头，手工适配为 Tailwind v3 类名放进 `web/src/components/cult/`，且按钮与通知增强件一律**建立在现有 `web/src/components/ui/` 原语之上**（遵守铁律 10，不另写同类基础原语）。全工程**仅新增 `motion`（MIT）1 个 npm 包**（其传递依赖 `framer-motion`/`motion-dom`/`motion-utils` 均为 MIT，`tslib` 0BSD 已由 D-21 `scope=web` 放行）。

| Cult UI 源组件名 | 本仓落点文件 | 用在哪些界面 | 新增/用到的 npm 依赖与许可 | Tailwind v3 改写与白瓷定制要点 |
| :--- | :--- | :--- | :--- | :--- |
| `dynamic-island` | `web/src/components/cult/MailDynamicIsland.tsx` | 桌面/移动端顶部「新邮件 · 发件人」实时胶囊提示 | `motion` (MIT)、`lucide-react` (ISC，已装) | 去掉 v4 专属类名（如 `shadow-xs`/`outline-hidden` 换为 `focus-visible:outline-none` + `--shadow-porcelain-float`）；套 `--island-bg` 墨玉胶囊色；加 `usePorcelainMotion()` 在减少动效时改为原地淡入淡出 |
| `neumorph-button` | `web/src/components/cult/ApprovalSealButton.tsx` | 审批卡「批准」主按钮（承载唯一主角时刻：青花釉光落款） | `motion` (MIT)、`class-variance-authority` (Apache-2.0，已装)、`lucide-react` (ISC，已装)，**底层复用 `ui/button`** | **基于 `ui/button` 封装（不另写按钮原语）**；将新拟态冷灰阴影改为 `--shadow-cobalt` 深钴蓝釉顶光厚边；内置单次 420ms 斜向釉光流过层（仅 `transform: translateX` + `opacity`），支持点击中断与 `prefers-reduced-motion` 静默切换 |
| `copy-button` | `web/src/components/cult/PorcelainCopyButton.tsx` | 阅读区 `VerificationCodeBlock`、近 24 小时验证码页、`McpConfigSnippetModal` 密钥与配置复制 | `motion` (MIT)、`lucide-react` (ISC，已装)，**底层复用 `ui/button`** | **基于 `ui/button` 封装**，复制图标与对勾图标做 150ms `scale`/`opacity` 交替，配白瓷次级按钮描边与无障碍 `aria-live="polite"` |
| `rolling-number` | `web/src/components/cult/RollingNumber.tsx` | 侧栏「待审批」数量角标、侧栏各邮箱未读数徽章 | `motion` (MIT) | 强制 `tabular-nums` 等宽数字，位变化时做短促垂直微滚（160ms），减少动效时直接渲染纯文本数字，>99 保持显示 `99+` |
| `halo-toast` | `web/src/components/cult/PorcelainToaster.tsx` | 全局轻量操作反馈 Toast（挂载于 `App.tsx`） | `motion` (MIT)、`sonner` (MIT，已装)、`lucide-react` (ISC，已装)，**底层复用 `ui/sonner`** | **基于现有 `ui/sonner`（`Toaster`）封装**，把炫彩渐变光圈改为白瓷厚边与龙泉绿/琥珀黄/钧红三色温和釉边，去掉 v4 `@theme` 变量，直接读 `porcelain.css` 令牌 |
| `toolbar-expandable`（交互模式内化） | 直接融入 `web/src/components/ActionToolbar.tsx` | 收件箱勾选邮件后的顶部批量操作工具条 | `motion` (MIT)、`@radix-ui/react-scroll-area` (MIT，已装) | 不另起包装文件，直接在 `ActionToolbar` 用 `AnimatePresence` + 白瓷槽过渡勾选计数与动作按钮组，避免布局跳动 |

* **画布微纹理说明**：参考 Cult UI `texture-overlay`（零 npm 依赖）纯静态实现思路，直接在 `porcelain.css` 的 `body::before` 使用极小静态单色噪点 Data-URI 平铺（`pointer-events: none; position: fixed; inset: 0; z-index: 0; opacity: var(--porcelain-grain-opacity)`），**不使用运行时动态重算的 SVG `feTurbulence` 滤镜挂在滚动容器上**，零 GPU 重绘开销。

### 5.2 继续使用并原位换皮的 `web/src/components/ui/`（shadcn/ui）组件

以下 24 个现有 `ui/` 组件全部保留原路径与对外 Props 签名（遵守铁律 10，绝不另起炉灶重写基础原语），仅通过 CSS 变量与 CVA 类名升级为白瓷/墨釉质感：
* **实底白瓷与表单类**：`button.tsx`（`default` 深钴蓝釉、`outline`/`secondary` 白瓷厚边按钮、`destructive` 钧红釉、`ghost` 暖釉悬停、`link` 青花蓝）、`card.tsx`（16px 圆角 + `--shadow-porcelain`，新增可选 `raised` 布尔或类名约定）、`input.tsx`、`textarea.tsx`、`label.tsx`、`checkbox.tsx`（青花蓝勾选底）、`switch.tsx`（开启态青花蓝轨道 + 白瓷圆珠）、`badge.tsx`、`table.tsx`、`alert.tsx`、`skeleton.tsx`、`separator.tsx`、`avatar.tsx`、`scroll-area.tsx`。
* **磨砂玻璃与浮层类**：`dialog.tsx`、`alert-dialog.tsx`、`sheet.tsx`、`select.tsx`、`dropdown-menu.tsx`、`popover.tsx`、`command.tsx`、`tooltip.tsx`、`tabs.tsx`、`sonner.tsx`。

---

## 6. 卡片拆分（`M8-P00` ～ `M8-P19`，含 `M8-P04b` 共 21 张）

### M8-P00：拍板落档与白瓷/墨釉设计令牌地基
* **规模**：M
* **预计工时**：3.5 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：Opus
* **前置**：无（PR #259 `desktop-v7` 已合入 `main`）
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 对比度红线——正文、次要文字与 `--faint` 占位符在白瓷与墨釉两套底色上全部实算 ≥ 4.5:1；2. 阴影必须带偏移与暖灰褐柔化模糊，严禁冷黑无偏移光晕；3. 浏览器原生表面（`::selection`、光标、滚动条、焦点环、`tabular-nums`）全部由令牌接管。
* **要新建/修改的文件**：
  * `docs/DECISIONS.md`（修改：`main` 现最后一条为 `D-24`，PR #244 草拟、未合入的同号 Astryx 提案作废，本条接用 `D-25`，记录「网页端改版采用白瓷（浅色）/ 墨釉（深色）视觉语言 + shadcn/ui 底子 + 受控 Cult UI（MIT）与 Motion（MIT）动效，保持 Tailwind v3；PR #244 草拟、未合入的同号 Astryx 提案作废」）
  * `docs/design/porcelain/TOKENS.md`（新建：完整写入本文件第 3 节的白瓷/墨釉颜色、圆角、阴影、动效与对比度表；`docs/design/web/` 保持只读不碰）
  * `DESIGN.md`（修改：更新主令牌表、圆角，并明确将「层级与阴影」「动效」「主色用途」这几节改写为白瓷/墨釉规则——允许白瓷卡与按钮使用 `shadow-porcelain*` / `shadow-cobalt` 令牌阴影、唯一主按钮使用深钴蓝 `--primary`、勾选与链接使用青花蓝 `--accent`；顶部注明现行权威源为 `docs/design/porcelain/TOKENS.md`）
  * `AGENTS.md`（修改：仅调整铁律 10 的措辞——令牌权威源改为 `docs/design/porcelain/TOKENS.md`（`docs/design/web/` 为只读历史存档）；允许 `web/src/components/cult/` 存放从 Cult UI（MIT）手工改写、**建立在 `web/src/components/ui/` 原语之上**的增强组件；仍然保留「不自写同类基础组件、组件库定为 shadcn/ui 不再更换」）
  * `web/src/styles/porcelain.css`（新建，≤240 行：定义 `:root` 白瓷与 `.dark` 墨釉全套 CSS 变量、`body::before` 极淡静态哑光微纹理 `opacity <= 0.022`、`.porcelain-slab`/`.porcelain-tile`/`.porcelain-tile-raised`/`.porcelain-glass` 工具类，以及过渡期对 `.v7-*` 变量的温和色值桥接）
  * `web/tailwind.config.ts`（修改，现 68 行 → ≤112 行：映射新增 `porcelain-raised`、`porcelain-reading`、`porcelain-rim`、`primary-hover`/`active`/`disabled`、圆角 `slab`/`card`/`row` 与 `porcelain`/`porcelain-raised`/`porcelain-float`/`porcelain-btn`/`cobalt` 系列 `boxShadow`）
  * `web/vite.config.ts`（修改，现 339 行 → ≤195 行：抽走内联长串 `LIGHT_VARS`/`DESKTOP_LIGHT_VARS`/`CREAM_VARS`/`DARK_VARS` 与桌面覆盖类，保留 `@tailwind` 指令、基础滚动条/焦点环/`:root` 兜底及 HTML 外壳 `theme-color: #F2EFE9`，兼容旧 `'cream'` 存储值不报错）
  * `web/src/App.tsx`（修改，现 340 行 → ≤342 行：在 `./styles/desktop-v7.css` 之后引入 `./styles/porcelain.css`）
  * `.gitignore`（修改：追加 `web/screenshots/` 拦截本地截图产物）
  * `web/src/styles/porcelainTokens.test.ts`（新建测试，≤120 行：解析 `porcelain.css` 校验核心变量存在、纹理不透明度 ≤ 0.03、浅/深色关键前景与背景 WCAG 对比度函数断言 ≥ 4.5:1）
  * `CODE_MAP.md`（修改：补充 `porcelain.css`、`docs/design/porcelain/TOKENS.md` 与新增 Tailwind 令牌入口）
* **具体要做什么**：先把双主题令牌、Tailwind 映射、`DESIGN.md` / `AGENTS.md` 铁律口径与 `vite.config.ts` 瘦身一次性立稳；确保在不破坏现有任何页面测试与布局的前提下，全站底色与色彩变量切入白瓷/墨釉体系。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && pnpm --filter @unifold/web build && make test`
  * 截图自查：起前端服务用 Playwright/Chromium 在浅色、深色、`prefers-reduced-motion: reduce` 三种模式下各截一张首页图存 `web/screenshots/M8-P00/`，对照 `craft-floor.md` 核查底色、文字对比度与滚动条/焦点环主题化。

---

### M8-P01：引入 Motion 依赖、动效工具与受控 Cult UI 原子件
* **规模**：M
* **预计工时**：3.5 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：Opus
* **前置**：M8-P00
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. `animate.md` 性能铁律——只动画化 `transform` 与 `opacity`，绝不触发布局重排；2. 每个动效原子件必须内置 `prefers-reduced-motion` 无位移降级路径；3. 默认态内容必须可见，脚本未就绪时不隐藏文字。
* **要新建/修改的文件**：
  * `web/package.json`、`pnpm-lock.yaml`（修改：在 `dependencies` 仅新增 `"motion": "^12.6.0"`（MIT）；提交说明写明 `motion` MIT 及其传递依赖 `framer-motion`/`motion-dom`/`motion-utils` MIT、`tslib` 0BSD 按 D-21 放行）
  * `web/src/lib/motion.ts`（新建，≤110 行：导出 `SPRING_PANEL`、`SPRING_ISLAND`、`SPRING_TAB_PILL`、`WOBBLE_APPROVAL`、`EASE_OUT_EXPO` 常量及 `usePorcelainMotion()` 钩子，统一读取 `useReducedMotion()` 与媒体查询兜底）
  * `web/src/components/cult/PorcelainCopyButton.tsx`（新建，≤110 行：改编自 Cult UI `copy-button`，保留上游 MIT 版权注释头；**基于 `ui/button` 封装**，带复制图标→对勾 150ms 切换与 `aria-live` 状态提示）
  * `web/src/components/cult/RollingNumber.tsx`（新建，≤95 行：改编自 Cult UI `rolling-number`，保留 MIT 注释头；`tabular-nums` 数字微滚过渡，`> max` 显示 `99+`，减少动效时静态直出）
  * `web/src/components/cult/ApprovalSealButton.tsx`（新建，≤155 行：**基于 `ui/button` 封装（严禁另写按钮原语）**，结合 Cult UI `neumorph-button` 触感与全场唯一主角时刻「批准 · 青花落款釉光」；深钴蓝釉顶光厚边，对外提供 `triggerSeal()` 或点击回调触发单次 420ms 斜向釉光掠过，可随时中断，减少动效下关闭流光扫描）
  * `web/src/components/cult/cultPrimitives.test.tsx`（新建测试，≤160 行：测试复制按钮剪贴板回调与文案切换、`RollingNumber` 数值与 `99+` 边界、`ApprovalSealButton` 正常点击/禁用拦截/减少动效降级渲染）
  * `CODE_MAP.md`（修改：补充 `web/src/lib/motion.ts` 与三个 `cult/` 组件条目）
* **具体要做什么**：装入唯一新增运行期依赖 `motion`，封装动效参数中枢与三个建立在 `ui/` 原语之上的 Cult UI v3 适配组件，实跑许可检查脚本验证零违规。
* **验收命令与标准**：
  * 运行：`pnpm install && bash scripts/check-licenses.sh && pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 标准：`check-licenses.sh` 退出码为 `0`，类型检查与前后端全部单测通过。

---

### M8-P02：基础控件换装（一）：按钮、白瓷卡、输入框与窑彩徽章
* **规模**：M
* **预计工时**：2.5 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：DS（DeepSeek V4.1 Flash）
* **前置**：M8-P00, M8-P01
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 主按钮深钴蓝釉、次级按钮白瓷厚边描边，禁用态必须同时具备可读对比度与明确降级质感；2. 卡片圆角锁定 `16px`，单次通过 `--shadow-porcelain` 声明厚度与暖灰轻阴影，禁止鬼影双边框；3. 输入框占位符文字用 `--faint` 保证对比度 ≥ 4.5:1。
* **要新建/修改的文件**：
  * `web/src/components/ui/button.tsx`（修改，现 57 行 → ≤85 行：`default` 用深钴蓝釉 `--primary` + `shadow-cobalt` + `active:scale-[0.985]`；`outline` 与 `secondary` 用白瓷次级按钮 `shadow-porcelain-btn`；`destructive` 钧红釉；`ghost` 悬停 `bg-muted`；新增 `pill` 圆角支持供胶囊按钮复用）
  * `web/src/components/ui/card.tsx`（修改，现 76 行 → ≤95 行：换 `rounded-card`（16px）+ `shadow-porcelain` 顶光瓷边，去掉冲突裸边框或与内描边合一，支持 `raised?: boolean` 切换 `bg-[hsl(var(--porcelain-raised))] shadow-porcelain-raised`）
  * `web/src/components/ui/input.tsx`（修改，现 22 行 → ≤36 行：`rounded-md`（10px）内凹温润瓷槽底、清晰 `--input` 边与 `focus-visible:ring-ring` 青花焦点环）
  * `web/src/components/ui/textarea.tsx`（修改，现 22 行 → ≤36 行：与 `Input` 同系内凹白瓷槽质感）
  * `web/src/components/ui/badge.tsx`（修改，现 38 行 → ≤55 行：`rounded-sm`（7px），`success`/`warning`/`destructive`/`secondary` 全部对齐龙泉豆青、琥珀茶黄、钧红、暖石浅釉令牌）
  * `web/src/components/ui/designTokenRules.test.ts`（修改测试：按 `M8-P00` 更新后的 `DESIGN.md` 白瓷阴影规则同步改写旧守卫断言——允许 `shadow-porcelain*` 与 `shadow-cobalt` 令牌阴影类，仍严禁 `shadow-sm`/`md`/`lg`/`xl`/`2xl` 等裸阴影类，`Button` `default` 断言带 `shadow-cobalt`）
  * `web/src/components/ui/designTokens.test.ts`（修改测试，≤120 行：更新并补充 `Button` 各变体、`Card` 普通与 `raised` 态、`Input`、`Badge` 渲染断言）
  * `CODE_MAP.md`（修改：更新 `ui/button.tsx` 与 `ui/card.tsx` 新增 `raised`/`pill` 说明）
* **具体要做什么**：完成全站使用面最广的 5 个实底基础原语换皮，保持原有导出名与 Props 100% 向下兼容；将 `designTokenRules.test.ts` 中与本卡白瓷阴影新行为直接矛盾的旧无阴影断言按新 `DESIGN.md` 同步改写（属 `AGENTS.md` 铁律 8 明确允许情形，**严禁删测试文件或加 `skip`**）。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下截按钮/卡片/输入框页面状态存 `web/screenshots/M8-P02/`，按 `craft-floor.md` 核对 hover/focus-visible/disabled 态。

---

### M8-P03：基础控件换装（二）：磨砂玻璃浮层体系与全局 Toast
* **规模**：M
* **预计工时**：3.0 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：DS（DeepSeek V4.1 Flash）
* **前置**：M8-P02
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 磨砂模糊 `backdrop-filter` 严格限定在独立浮层 Portal 容器上，不做装饰性滥用；2. 浮层退场（140ms）快于进场（200ms），遵守 `prefers-reduced-motion`；3. 遮罩采用暖墨半透而非死黑 `bg-black/80`。
* **要新建/修改的文件**：
  * `web/src/components/ui/dialog.tsx`（修改，现 122 行 → ≤140 行：遮罩改为暖墨 `bg-[#1C1A17]/45 backdrop-blur-[3px]`，内容框 `rounded-slab`（18px）+ 厚边白瓷实底/轻磨砂边 + `shadow-porcelain-float`）
  * `web/src/components/ui/alert-dialog.tsx`（修改，现 141 行 → ≤155 行：与 `Dialog` 同系暖墨遮罩与厚边白瓷确认框）
  * `web/src/components/ui/dropdown-menu.tsx`（修改，现 201 行 → ≤215 行：菜单浮层应用 `.porcelain-glass`（`--glass-bg` + `blur(16px)` + `--glass-border` + `shadow-porcelain-float`），悬停项暖釉圆角槽）
  * `web/src/components/ui/popover.tsx`（修改，现 31 行 → ≤45 行：应用 `.porcelain-glass` 磨砂浮层样式）
  * `web/src/components/cult/PorcelainToaster.tsx`（新建，≤120 行：**基于现有 `ui/sonner`（`Toaster`）封装**，改编自 Cult UI `halo-toast`，保留 MIT 注释头，提供白瓷厚边与龙泉绿/琥珀/钧红釉边通知器）
  * `web/src/components/cult/PorcelainToaster.test.tsx`（新建测试，≤80 行：校验 `PorcelainToaster` 挂载与浅/深色类名）
  * `CODE_MAP.md`（修改：补充 `PorcelainToaster` 条目）
* **具体要做什么**：统一弹窗、二次确认框、下拉菜单、气泡浮层与全局 Toast 的磨砂白瓷质感，确保所有 Radix 无障碍属性与焦点陷阱原封不动。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下打开弹窗与下拉菜单各截一张存 `web/screenshots/M8-P03/`，检查浮层可读性与遮罩层次。

---

### M8-P04：基础控件换装（三）：标签页、下拉选择、抽屉、命令与提示
* **规模**：S
* **预计工时**：2.0 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：DS（DeepSeek V4.1 Flash）
* **前置**：M8-P02, M8-P03
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 激活态标签用凸起白瓷片表达高度，不堆叠多余彩色粗边框；2. 搜索命令与下拉列表保证键盘上下键聚焦态清晰可辨。
* **要新建/修改的文件**：
  * `web/src/components/ui/tabs.tsx`（修改，现 53 行 → ≤70 行：`TabsList` 为内凹暖釉槽 `bg-muted`，激活 `TabsTrigger` 为凸起白瓷片 `data-[state=active]:bg-[hsl(var(--porcelain-raised))] data-[state=active]:shadow-porcelain-btn`）
  * `web/src/components/ui/select.tsx`（修改，现 157 行 → ≤175 行：触发器对齐 `Input` 内凹瓷槽，弹出面板应用 `.porcelain-glass` 磨砂浮层）
  * `web/src/components/ui/sheet.tsx`（修改，现 138 行 → ≤155 行：侧滑/底滑抽屉采用暖墨遮罩 + 白瓷厚边板 + `shadow-porcelain-float`）
  * `web/src/components/ui/command.tsx`（修改，现 153 行 → ≤170 行：搜索栏暖瓷分隔线、选中项 `data-[selected=true]:bg-selected` 暖釉圆槽）
  * `web/src/components/ui/tooltip.tsx`（修改，现 32 行 → ≤45 行：小巧墨玉/白瓷提示浮片配柔和阴影）
  * `web/src/components/ui/overlaysPorcelain.test.tsx`（新建测试，≤100 行：覆盖 `Tabs`、`Select`、`Tooltip`、`Command` 基础渲染与激活类名）
* **具体要做什么**：完成 5 个交互容器原语的白瓷与磨砂浮层收口。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下验证标签页与下拉菜单渲染存 `web/screenshots/M8-P04/`。

---

### M8-P04b：基础控件换装（四）：勾选框、开关、骨架、提示框与表格
* **规模**：S
* **预计工时**：2.0 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：DS（DeepSeek V4.1 Flash）
* **前置**：M8-P02
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 勾选框与开关开启态采用青花蓝 `--accent`，焦点环清晰；2. 加载骨架使用暖象牙/墨釉柔和呼吸，不用冷灰闪白；3. 提示框与表格用单次温润瓷边或暖灰细线，不叠鬼影阴影。
* **要新建/修改的文件**：
  * `web/src/components/ui/checkbox.tsx`（修改，现 30 行 → ≤42 行：未勾选为温润内凹白瓷小方框，`data-[state=checked]` 换青花蓝 `--accent` 底与反白对勾）
  * `web/src/components/ui/switch.tsx`（修改，现 27 行 → ≤40 行：关闭态暖釉凹槽，开启态青花蓝 `--accent` 轨道配带顶光白瓷圆珠 `shadow-porcelain-btn`）
  * `web/src/components/ui/skeleton.tsx`（修改，现 15 行 → ≤25 行：换暖象牙浅釉 `bg-muted/85` 柔和明暗呼吸，深色自动落墨釉暗槽）
  * `web/src/components/ui/alert.tsx`（修改，现 59 行 → ≤75 行：`rounded-md`（10px）温润浅釉提示框，`destructive` 默认带 `--destructive-soft` 浅底与钧红细边，默认变体带暖瓷细边）
  * `web/src/components/ui/table.tsx`（修改，现 120 行 → ≤135 行：表头 `bg-muted/60` 暖石色字重，表体行 `border-border/80` 暖灰细线与悬停 `hover:bg-muted/65`、`tabular-nums` 对齐）
  * `web/src/components/ui/designTokens.test.ts`、`web/src/components/ui/designTokenRules.test.ts`（修改测试：补充 `Checkbox`、`Switch`、`Skeleton`、`Alert`、`Table` 的白瓷令牌类名断言，并在 `designTokenRules.test.ts` 对齐 `Switch` 圆珠的 `shadow-porcelain-btn` 令牌规则）
* **具体要做什么**：补齐勾选框、开关、加载骨架、提示框与数据表格 5 个基础原语的白瓷换皮，为收件箱、审批、设置与令牌页扫清全部底层组件依赖。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下验证勾选框、开关、提示框与表格渲染存 `web/screenshots/M8-P04b/`。

---

### M8-P05：顶部「新邮件」灵动岛与桌面工作台外壳换装
* **规模**：L
* **预计工时**：4.5 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：Opus
* **前置**：M8-P03, M8-P04
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 灵动岛严格遵守 `animate.md`——使用 `SPRING_ISLAND` 仅动画化 `transform`/`opacity`，支持键盘聚焦与点击直达，`prefers-reduced-motion` 下原地淡入淡出；2. **严守铁律 2（1 核 1G 资源红线）**：绝不为灵动岛新增额外 SSE 连接；3. 外壳严禁出现标题上方小标签（eyebrow），`App.tsx` 先拆出 `MasterKeyWarningBanner` 控制单文件远低于 350 行。
* **要新建/修改的文件**：
  * `web/src/hooks/useRealtimeEvents.ts`（修改，现 68 行 → ≤92 行：先核查 `client.subscribeEvents` 是否复用底层 SSE 连接——若每次调用都会新开连接，绝不在灵动岛再调 `subscribeEvents`，而是在本文件现有收到 `message.new`（`data.source === 'idle'`）回调处通过轻量内存监听器顺带把新邮件摘要推给灵动岛，零新增连接、不改原有缓存数据流）
  * `web/src/components/cult/MailDynamicIsland.tsx`（新建，≤225 行：改编自 Cult UI `dynamic-island`，保留 MIT 注释头；消费上述新邮件事件在前台弹出顶部居中墨玉圆胶囊 `新邮件 · <发件人或邮箱>`，悬停微展显示主题，点击切换至 `inbox` 并定位 `thread_id`，5 秒自动收起、悬停暂停、可按 Esc 关闭）
  * `web/src/components/MasterKeyWarningBanner.tsx`（新建，≤95 行：从 `App.tsx` 无损拆出主密钥未备份置顶警告，换钧红实底釉条与白瓷确认按钮）
  * `web/src/App.tsx`（修改，现 340 行 → 拆出后 ≤305 行：桌面外壳换暖象牙画布 + 白瓷圆润工作台，主导航行改为内凹暖釉槽，挂载 `MailDynamicIsland` 与 `PorcelainToaster`，清掉 `App.tsx` 内全部 `v7-*` 类名）
  * `web/src/components/PendingApprovals.tsx`（修改，现 60 行 → ≤75 行：待审批角标换琥珀浅釉胶囊并接入 `RollingNumber`）
  * `packages/shared/src/i18n/zh-CN.json`、`packages/shared/src/i18n/en-US.json`（修改：补充灵动岛提示与关闭按钮无障碍词条 `island.newMail`、`island.dismiss`）
  * `web/src/components/cult/MailDynamicIsland.test.tsx`（新建测试，≤190 行：**断言挂载 `MailDynamicIsland` 后 `client.subscribeEvents` 调用次数不增加**；测试新邮件事件弹出胶囊、非 `idle` 来源不误弹、点击跳转会话、5 秒自动收起、`prefers-reduced-motion` 降级）
  * `CODE_MAP.md`（修改：补充 `MailDynamicIsland`、`MasterKeyWarningBanner` 与 `useRealtimeEvents` 新邮件转发说明）
* **具体要做什么**：完成桌面主工作台白瓷框架焕新，并在零新增 SSE 连接的前提下落地概念图顶部标志性的「新邮件 · 教务处」灵动岛实时提醒。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下截取桌面外壳及触发灵动岛态存 `web/screenshots/M8-P05/`，对照概念图与 `craft-floor.md` 自检。

---

### M8-P06：收件箱侧栏换装：聚合视图、智能分类与邮箱瓷行
* **规模**：M
* **预计工时**：3.0 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：DS（DeepSeek V4.1 Flash）
* **前置**：M8-P05
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 侧栏分组紧凑、组间留白充裕，分组标题上方间距大于下方间距；2. 侧栏「写邮件」用温润厚边白瓷浮雕按钮，不抢占「批准/发送」的深钴蓝视觉焦点；3. 先拆出 `SidebarAccountRow.tsx` 确保单文件远低于 350 行。
* **要新建/修改的文件**：
  * `web/src/components/SidebarAccountRow.tsx`（新建，≤165 行：从 `Sidebar.tsx` 拆出 `AccountHeader`、`AccountHeaderProps` 与单邮箱同步行；配白瓷圆片 `ProviderIcon`、窑彩圆点、状态圆点与 `RollingNumber` 未读徽章，去掉 `v7-account-*` 类）
  * `web/src/components/Sidebar.tsx`（修改，现 330 行 → 拆出后 ≤225 行：重导出 `AccountHeader`/`AccountHeaderProps` 保持兼容；聚合视图与智能分类行改为 `10px` 圆角内凹暖釉激活槽；「写邮件」改为厚边白瓷浮雕主入口；清掉全部 `v7-*` 类）
  * `web/src/components/MailNavPanel.tsx`（修改，现 68 行 → ≤75 行：侧栏内边距与滚动槽适配白瓷侧栏）
  * `web/src/components/ProviderIcon.tsx`（修改，现 182 行 → ≤195 行：外框 `--logo-tile` 白瓷圆底增加柔和顶光内边与暖石细描边）
  * `web/src/components/SortableList.tsx`（修改，现 167 行 → ≤180 行：拖拽激活项套用凸起白瓷砖阴影 `shadow-porcelain-raised`）
  * `web/src/components/Sidebar.test.tsx`（修改，≤240 行：更新激活态断言并核验未读计数、邮箱点击切换与折叠交互全绿）
  * `CODE_MAP.md`（修改：补充 `SidebarAccountRow.tsx` 说明）
* **具体要做什么**：完成左侧邮件导航区白瓷化与 `Sidebar.tsx` 行数减负，复刻概念图左侧邮箱列表的温润内凹选中槽与服务商圆瓷片细节。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下截取侧栏展开/选中/拖拽态存 `web/screenshots/M8-P06/`。

---

### M8-P07：信件列表、凸起选中瓷砖、批量工具条与磨砂右键菜单
* **规模**：L
* **预计工时**：4.5 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：Opus
* **前置**：M8-P04b, M8-P05, M8-P06
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. **性能死命令**：`MessageRow` 与 `MessageList` 严禁出现任何 `backdrop-filter` 或逐行昂贵滤镜；2. 选中行轻浮起只用 `transform: translateY(-1.5px)` + `--shadow-porcelain-raised`，绝不改变行高或间距造成相邻行抖动；3. `InboxPage.tsx` 已 343 行，只做类名替换与精简，确保 ≤ 338 行。
* **要新建/修改的文件**：
  * `web/src/pages/InboxPage.tsx`（修改，现 343 行 → ≤338 行：清掉 `v7-inbox-frame`/`v7-list-lane`/`v7-reading-pane` 等旧类，改为白瓷列表栏与右侧阅读大瓷板双栏结构）
  * `web/src/components/MessageList.tsx`（修改，现 164 行 → ≤180 行：列表滚动槽留出 `px-2.5 py-2` 让凸起选中瓷砖的暖灰投影不被裁切，更新暖瓷骨架与空状态）
  * `web/src/components/MessageRow.tsx`（修改，现 233 行 → ≤265 行：**核心视觉**——普通行安静平铺 + 暖灰细底线；`active=true` 抬升为 `rounded-row`（14px）凸起白瓷砖 `porcelain-tile-raised` 伴 `-1.5px` 轻浮起过渡；未读点用青花蓝 `--accent`，星标用琥珀金釉，复选框用青花蓝勾选，清掉 `v7-*` 类）
  * `web/src/components/ActionToolbar.tsx`（修改，现 254 行 → ≤285 行：融入 Cult UI `toolbar-expandable` 过渡思路，勾选邮件时批量操作条在暖瓷槽内平滑显现，按钮统一白瓷次级小按钮）
  * `web/src/components/MessageContextMenu.tsx`（修改，现 151 行 → ≤170 行：右键菜单换 `.porcelain-glass` 磨砂玻璃浮层 + 150ms 柔和缩放入场，危险项用钧红字色）
  * `web/src/components/MessageList.test.tsx`、`web/src/components/MessageContextMenu.test.tsx`（修改，各 ≤260 行：补选中行凸起瓷砖类名与列表行无 `backdrop-blur` 断言，确保右键菜单与多选测试全绿）
* **具体要做什么**：完整落地概念图中间栏「平铺信件列表 + 凸起厚边选中白瓷砖」的核心质感，以及批量工具条与磨砂右键菜单。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下截取信件选中凸起态、多选工具栏与右键菜单存 `web/screenshots/M8-P07/`，对照概念图检查瓷砖厚边高光与暖灰落影。

---

### M8-P08：文件夹切换、分类筛选与搜索槽
* **规模**：S
* **预计工时**：1.5 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：DS（DeepSeek V4.1 Flash）
* **前置**：M8-P04, M8-P07
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 搜索框占位符对比度 ≥ 4.5:1，聚焦态清晰浮现青花环；2. 激活分类胶囊使用凸起白瓷片，不加多余彩色粗边。
* **要新建/修改的文件**：
  * `web/src/components/FolderTabs.tsx`（修改，现 227 行 → ≤240 行：单邮箱文件夹切换改为内凹暖釉槽配凸起白瓷激活片）
  * `web/src/components/CategoryFilter.tsx`（修改，现 39 行 → ≤55 行：AI 分类筛选胶囊换白瓷描边与选中凸起瓷片）
  * `web/src/components/SearchBar.tsx`（修改，现 94 行 → ≤108 行：改为内凹温润白瓷搜索槽与柔和清除按钮，聚焦呈现青花焦点环，清掉 `v7-search-field` 类）
  * `web/src/pages/InboxPage.test.tsx`（修改测试，≤240 行：核验文件夹切换、分类筛选与搜索框输入交互在换皮后保持全绿）
* **具体要做什么**：补齐信件列表顶部的单邮箱文件夹切换、AI 分类筛选胶囊与搜索输入槽的白瓷化外观，不新增额外交互入口。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下截取列表顶栏文件夹切换、分类筛选与搜索聚焦态存 `web/screenshots/M8-P08/`。

---

### M8-P09：阅读详情大瓷板、可复制验证码铭牌与译文视图
* **规模**：M
* **预计工时**：3.5 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：Opus
* **前置**：M8-P04b, M8-P07
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. **可读性铁律**：邮件正文阅读面必须使用 100% 纯实底 `--porcelain-reading`，绝不叠纹理、绝不用玻璃模糊，行宽控制在舒适阅读尺度（65–75ch）；2. 先从 `ThreadReader.tsx`（331 行）拆出 `ThreadEntry.tsx` 避免超 350 行；3. `EmailSandboxFrame.tsx` 沙箱与消毒属性只字不改。
* **要新建/修改的文件**：
  * `web/src/components/ThreadEntry.tsx`（新建，≤165 行：从 `ThreadReader.tsx` 拆出单封会话条目、纯文本链接渲染与附件下载白瓷芯片；展开正文区固定 `bg-[hsl(var(--porcelain-reading))]` 实底，发件人头像换暖釉圆片）
  * `web/src/components/ThreadReader.tsx`（修改，现 331 行 → 拆出后 ≤225 行：外框做成概念图右侧同款圆润厚边白瓷阅读大板 `.porcelain-slab`，顶栏操作组换白瓷次级按钮，换信时做 150ms 轻柔 `opacity` 过渡，清掉 `v7-*` 类）
  * `web/src/components/VerificationCodeBlock.tsx`（修改，现 83 行 → ≤115 行：做成温润青花细边白瓷铭牌，大号等宽验证码右侧接入 `PorcelainCopyButton` 一键复制动效）
  * `web/src/components/TranslatePanel.tsx`（修改，现 146 行 → ≤160 行：翻译按钮与错误提示换白瓷次级按钮与钧红浅釉框）
  * `web/src/components/TranslatedView.tsx`（修改，现 150 行 → ≤165 行：译文/原文切换采用内凹瓷槽分段器，译文区同样保持纯实底高对比阅读面）
  * `web/src/components/VerificationCodeBlock.test.tsx`（修改，≤140 行：验证验证码展示与点击 `PorcelainCopyButton` 复制行为保持全绿）
  * `CODE_MAP.md`（修改：补充 `ThreadEntry.tsx` 条目）
* **具体要做什么**：完成概念图右侧白瓷阅读大板、验证码青花铭牌与双语译文面板改造，确保长信阅读清晰温润且沙箱安全零降级。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下截取邮件详情（含验证码块与附件芯片）存 `web/screenshots/M8-P09/`，核查正文对比度与行宽。

---

### M8-P10：写信窗口、收件人胶囊、富文本工具栏与附件草稿换装
* **规模**：M
* **预计工时**：3.5 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：DS（DeepSeek V4.1 Flash）
* **前置**：M8-P03, M8-P04, M8-P04b
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 写信窗唯一主动作「发送」使用深钴蓝釉主按钮，其余动作一律用白瓷次级/幽灵按钮；2. `ComposeWindow.tsx`（310 行）与 `RecipientInput.tsx`（317 行）严格控制改动不超 340 行；3. 编辑正文区用纯实底不用玻璃。
* **要新建/修改的文件**：
  * `web/src/components/ComposeWindow.tsx`（修改，现 310 行 → ≤338 行：外框换 `rounded-slab` 厚边白瓷信笺浮窗 + `SPRING_PANEL` 弹簧展开，顶栏轻暖瓷底，底部「发送」换深钴蓝釉主按钮）
  * `web/src/components/RecipientInput.tsx`（修改，现 317 行 → ≤338 行：收件人地址胶囊换圆润暖釉小瓷片，无效地址用钧红浅釉边，自动补全下拉换 `.porcelain-glass` 磨砂浮层）
  * `web/src/components/RichTextEditor.tsx`（修改，现 220 行 → ≤235 行：格式工具栏换白瓷小图标按钮组，写信正文区固定 `--porcelain-reading` 纯实底）
  * `web/src/components/ComposeAttachments.tsx`（修改，现 224 行 → ≤240 行：附件卡片换白瓷厚边芯片，上传进度条用青花蓝 `--accent`）
  * `web/src/components/DraftsSection.tsx`（修改，现 104 行 → ≤115 行：草稿条目换白瓷行与次级描边操作按钮）
* **具体要做什么**：把写邮件全流程（收件人补全、富文本编辑、附件上传、草稿箱）统一成温润白瓷信笺体验。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下截取打开的写信窗口（含收件人胶囊与发送按钮）存 `web/screenshots/M8-P10/`。

---

### M8-P11：审批高光体验：凸起待批瓷砖、悬停轻晃与青花落款动效【核心必审】
* **规模**：L
* **预计工时**：5.0 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：Opus
* **前置**：M8-P01, M8-P03, M8-P04b, M8-P05
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 忠实还原概念图「待批准」凸起白瓷卡 + 左侧白瓷描边胶囊「驳回」+ 右侧深钴蓝釉胶囊「批准」的视觉构成；2. 悬停轻晃幅度严格 `≤ 0.45deg` 单次不循环，「批准」青花落款釉光严格单次 420ms 可中断，`prefers-reduced-motion` 下全部降级为无位移状态切换；3. **铁律 9 零妥协**：未展开并勾选「我已阅读」时点「批准」不得播放落款完成动画、不得发请求，必须照常展开全文并聚焦勾选框。
* **要新建/修改的文件**：
  * `web/src/pages/ApprovalsPage.tsx`（修改，现 210 行 → ≤230 行：审批页白瓷页头、暖瓷加载骨架与空状态，清掉 `v7-*` 类）
  * `web/src/pages/ApprovalCard.tsx`（修改，现 225 行 → ≤280 行：`pending` 卡应用 `porcelain-tile-raised` 高抬升凸起白瓷砖与 `onPointerEnter` 触发 `WOBBLE_APPROVAL` 极轻微单次轻晃；「批准」替换为 `ApprovalSealButton`（深钴蓝胶囊主按钮，仅在 `ready && !locked && !blocked` 真正发起批准时触发 420ms 青花釉光流过）；「驳回」改为白瓷描边胶囊按钮 + 磨砂白瓷 `AlertDialog` 二次确认；清掉 `v7-*` 类）
  * `web/src/components/ApprovalFullBody.tsx`（修改，现 147 行 → ≤170 行：全文展示容器用纯实底 `--porcelain-reading`，顶部「我已阅读将要发出的全文」做成醒目暖釉勾选瓷条配青花蓝 Checkbox，`EmailSandboxFrame` 不动）
  * `web/src/pages/ApprovalStatusFilter.tsx`（修改，现 118 行 → ≤140 行：状态胶囊栏改为内凹瓷槽 + `SPRING_TAB_PILL` 滑动凸起白瓷块，保留完整键盘方向键导航）
  * `web/src/components/ApprovalToastBanner.tsx`（修改，现 315 行 → ≤338 行：桌面底部待批停靠栏换温润凸起白瓷条，移动端浮卡换磨砂白瓷浮层，「查看并审批」用深钴蓝主按钮、「驳回」用白瓷次级按钮，清掉 `v7-approval-dock` 类）
  * `web/src/pages/ApprovalsPorcelainMotion.test.tsx`（新建测试，≤180 行：验证未读全文点「批准」只展开聚焦不发请求且不误触发落款完成态、读完勾选后点「批准」正常调 `approveApproval`、`body_mismatch` 永久禁用、`prefers-reduced-motion` 下无位移渲染）
  * `CODE_MAP.md`（修改：更新 `ApprovalCard` 与 `ApprovalStatusFilter` 的白瓷动效说明）
* **具体要做什么**：完成本改版最具辨识度的 AI 发信人工审批界面与全场唯一主角动效，做到既有青花白瓷器物美感，又严守发信审批闸每一道安全防线。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下截取待批准卡片（收起态、全文展开已勾选态、底部停靠提醒条）存 `web/screenshots/M8-P11/`，与概念图逐项比对。

---

### M8-P12：邮箱账户管理页、OAuth 回调提示与三步添加邮箱向导换装
* **规模**：M
* **预计工时**：3.0 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：DS（DeepSeek V4.1 Flash）
* **前置**：M8-P03, M8-P04, M8-P04b
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 禁止卡片套卡片——邮箱卡内的行内编辑区用柔和分隔线与内凹暖釉底表达层级，不再套一层带阴影的子卡片；2. 表单错误文字写清原因与恢复路径。
* **要新建/修改的文件**：
  * `web/src/pages/AccountsPage.tsx`（修改，现 297 行 → ≤320 行：每个邮箱一张厚边白瓷卡，页头「添加邮箱」深钴蓝主按钮，卡内编辑/删除用白瓷次级按钮，行内编辑区换内凹暖釉槽，清掉 `v7-*` 类）
  * `web/src/components/OAuth2ReturnNotice.tsx`（修改，现 68 行 → ≤80 行：OAuth2 账号绑定回调横幅换龙泉绿/钧红浅釉白瓷提示条）
  * `web/src/components/AddAccountModal.tsx`（修改，现 269 行 → ≤295 行：向导弹窗换暖墨磨砂遮罩 + 厚边白瓷弹窗 + `SPRING_PANEL` 进场，三步条用凸起瓷块高亮当前步，授权码指南用琥珀浅釉框，清掉 `v7-dialog` 类）
  * `web/src/components/AddAccountOAuthButtons.tsx`（修改，现 98 行 → ≤110 行：Google / Microsoft 一键授权按钮改为高质感白瓷厚边浮雕按钮）
  * `web/src/components/AddAccountModalServerFields.tsx`（修改，现 45 行 → ≤60 行：更新导出的 `selectField` 等共享表单样式常量为内凹白瓷槽与青花焦点环；注：`AddAccountModalStep3.tsx` 已纯用 `ui/label`、`ui/input`、`ui/alert`、`ui/button` 与语义色变量，自动继承 `M8-P02`/`M8-P04b` 的白瓷槽、龙泉绿/钧红探测框与深钴蓝保存按钮）
* **具体要做什么**：完成邮箱账户列表、OAuth2 回调提示条与三步添加向导（含 OAuth 按钮与服务器字段）的白瓷化换装。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下截取邮箱账户页与添加邮箱弹窗存 `web/screenshots/M8-P12/`。

---

### M8-P13：AI 令牌管理、创建/接入弹窗与近 24 小时验证码视图
* **规模**：M
* **预计工时**：3.0 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：DS（DeepSeek V4.1 Flash）
* **前置**：M8-P01, M8-P03, M8-P04b
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 等宽字体只用于令牌前缀、`gy_pat_` 密钥、JSON 配置与验证码数字，不滥作装饰；2. 表格行保持充裕上下内边距（`12px`）与 `tabular-nums`。
* **要新建/修改的文件**：
  * `web/src/pages/AgentTokensPage.tsx`（修改，现 289 行 → ≤310 行：令牌表格外包 `rounded-card` 白瓷容器与暖灰细横线，页头「创建 AI 令牌」用深钴蓝主按钮，吊销按钮用钧红描边白瓷按钮，清掉 `v7-*` 类）
  * `web/src/components/CreateTokenModal.tsx`（修改，现 262 行 → ≤285 行：新建令牌弹窗换厚边白瓷弹窗 + `SPRING_PANEL` 进场，三档权限选择换白瓷可选片，提交用深钴蓝主按钮，清掉 `v7-dialog` 类）
  * `web/src/components/SendApprovalFields.tsx`（修改，现 120 行 → ≤135 行：发信人工确认复选框换青花蓝勾选，免确认风险提示换琥珀浅釉框）
  * `web/src/components/McpConfigSnippetModal.tsx`（修改，现 195 行 → ≤215 行：保留代码块完整展开由弹窗整体滚动，一次性密钥与配置块复制按钮统一替换为 `PorcelainCopyButton`，清掉 `v7-dialog` 类）
  * `web/src/components/VerificationCodesView.tsx`（修改，现 229 行 → ≤250 行：近 24 小时验证码列表换白瓷卡片，验证码数字配 `PorcelainCopyButton` 一键复制动效）
  * `web/src/pages/AgentTokensCreateFlow.test.tsx`、`web/src/components/McpConfigSnippetModal.test.tsx`（修改，各 ≤260 行：核验新建令牌至弹出接入说明及复制交互全绿）
* **具体要做什么**：完成 AI 令牌全生命周期界面与近 24 小时验证码集中取码页的白瓷化，并统一接入 `PorcelainCopyButton` 触感复制反馈。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下截取令牌列表、接入说明弹窗与验证码视图存 `web/screenshots/M8-P13/`。

---

### M8-P14：登录页、设置中心外框、两步验证与外观语言选择器
* **规模**：M
* **预计工时**：3.0 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：DS（DeepSeek V4.1 Flash）
* **前置**：M8-P03, M8-P04, M8-P04b
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 登录主卡作为独立焦点卡采用凸起白瓷砖 `--shadow-porcelain-raised`，满宽「登录」用深钴蓝釉主按钮；2. TOTP 二维码底衬无论浅色深色必须保持高对比浅瓷片，确保手机相机秒扫。
* **要新建/修改的文件**：
  * `web/src/pages/LoginPage.tsx`（修改，现 222 行 → ≤245 行：暖象牙/墨釉画布居中悬浮凸起厚白瓷卡，`BrandLogo` + 标题，内凹输入框，满宽深钴蓝釉登录按钮，「改用恢复码/返回」青花蓝文字链接，清掉 `v7-login` 类）
  * `web/src/pages/SecuritySettingsPage.tsx`（修改，现 281 行 → ≤300 行：设置页白瓷标题头，退出登录用白瓷次级按钮，TOTP 区块用白瓷卡 + 独立纯白二维码瓷片 + 磨砂白瓷恢复码弹窗，清掉 `v7-*` 类）
  * `web/src/components/SecuritySettingsTabs.tsx`（修改，现 204 行 → ≤225 行：四个设置标签换内凹暖釉槽 + `SPRING_TAB_PILL` 凸起白瓷激活块，移动端保持横向滚动）
  * `web/src/components/ThemePicker.tsx`（修改，现 80 行 → ≤105 行：更新为「跟随系统 / 白瓷（浅色）/ 墨釉（深色）」三档瓷片切换器，将历史 `'cream'` 存储值平滑视为浅色白瓷，读写 `unifold.web.theme` 并同步 `<html>` 的 `.light` / `.dark` 类）
  * `web/src/components/LanguageSwitcher.tsx`（修改，现 85 行 → ≤95 行：界面语言切换器对齐内凹白瓷选择器样式）
  * `packages/shared/src/i18n/zh-CN.json`、`packages/shared/src/i18n/en-US.json`（修改：更新外观主题选项文案为白瓷浅色 / 墨釉深色 / 跟随系统）
* **具体要做什么**：完成登录大门、安全设置外框、TOTP 两步验证以及白瓷/墨釉主题切换器的改造。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下截取登录页与安全设置页存 `web/screenshots/M8-P14/`。

---

### M8-P15：账户凭据面板、发件人规则、AI 分组与重分类面板换装
* **规模**：S
* **预计工时**：2.0 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：DS（DeepSeek V4.1 Flash）
* **前置**：M8-P04b, M8-P14
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 同一设置面板内避免卡片套卡片，子分组采用暖灰分隔线或内凹暖釉底；2. 每个独立表单最多一个深钴蓝保存主按钮。
* **要新建/修改的文件**：
  * `web/src/components/UsernameChangePanel.tsx`（修改，现 116 行 → ≤125 行：修改用户名白瓷卡，提交按钮用深钴蓝主按钮）
  * `web/src/components/PasswordSessionPanel.tsx`（修改，现 160 行 → ≤175 行：改密提交用深钴蓝主按钮，「登出所有设备」区域用钧红描边白瓷危险按钮）
  * `web/src/components/SenderRulesPanel.tsx`（修改，现 115 行 → ≤130 行：发件人分类规则列表换白瓷容器与分类釉色徽章）
  * `web/src/components/AIReclassifyPanel.tsx`（修改，现 205 行 → ≤220 行：历史邮件重新分类面板换白瓷卡，进度条用青花蓝 `--accent`，「开始重新分类」用深钴蓝主按钮、「停止」用白瓷次级按钮）
  * `web/src/components/AISettingsPanel.tsx`（修改，现 165 行 → ≤180 行：分类/翻译双分组外框换温润白瓷布局与分隔间距）
* **具体要做什么**：统一设置中心下账户改名/改密、会话吊销、发件人规则与 AI 总面板的白瓷卡片与按钮层级。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下截取设置账户标签与 AI 标签上半区存 `web/screenshots/M8-P15/`。

---

### M8-P16：AI 配置列表、新增编辑弹窗与服务商/模型磨砂选择器
* **规模**：M
* **预计工时**：3.0 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：DS（DeepSeek V4.1 Flash）
* **前置**：M8-P15
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. **350 行红线严防**：`AIProfileList.tsx`（336 行）与 `AIProfileDialog.tsx`（328 行）仅原地替换类名与令牌，不增加多余包装行数，严格保持 ≤ 342 行；2. API Key 输入框始终维持密文掩码不回显明文（铁律 6）。
* **要新建/修改的文件**：
  * `web/src/components/AIProfileList.tsx`（修改，现 336 行 → ≤342 行：已保存 AI 配置条目换白瓷厚边行/卡，当前激活配置配龙泉绿徽章，连通测试结果用龙泉绿/钧红浅釉片）
  * `web/src/components/AIProfileDialog.tsx`（修改，现 328 行 → ≤342 行：新增/编辑 AI 配置弹窗换厚边白瓷弹窗，服务商预设采用温润瓷芯片，保存用深钴蓝主按钮）
  * `web/src/components/AIProviderPicker.tsx`（修改，现 176 行 → ≤190 行：服务商下拉选择器换 `.porcelain-glass` 磨砂浮层与暖釉选中行）
  * `web/src/components/ModelPickerDialog.tsx`（修改，现 209 行 → ≤225 行：模型搜索选择弹窗换厚边白瓷弹窗与暖釉键盘高亮行）
* **具体要做什么**：完成 AI 供应商可插拔配置列表、配置编辑弹窗及服务商/模型选择器的白瓷与磨砂浮层改造。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下截取 AI 配置列表、编辑弹窗与模型选择器存 `web/screenshots/M8-P16/`。

---

### M8-P17：安全审计日志与备份恢复页换装
* **规模**：S
* **预计工时**：2.0 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：DS（DeepSeek V4.1 Flash）
* **前置**：M8-P04b, M8-P14
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 审计时间戳统一 `tabular-nums`，展开的 JSON 详情块使用内凹暖釉实底配等宽字体；2. 整库备份与主密钥分离保管的警告框保持醒目高对比度。
* **要新建/修改的文件**：
  * `web/src/pages/AuditLogsPage.tsx`（修改，现 149 行 → ≤165 行：执行者筛选胶囊换内凹瓷槽，关键词搜索换内凹白瓷框，清掉 `v7-*` 类）
  * `web/src/components/AuditLogEntry.tsx`（修改，现 145 行 → ≤160 行：单条审计记录换白瓷卡，人类/AI/系统徽章与 `denied` 钧红「已拦截」徽章清晰分明，详情 JSON 块换内凹暖釉底）
  * `web/src/pages/BackupRestorePage.tsx`（修改，现 138 行 → ≤155 行：两张主白瓷卡，整库备份分离保管提示用琥珀浅釉厚边框，「下载整库快照」用深钴蓝主按钮，清掉 `v7-*` 类）
  * `web/src/components/BackupConfigTransfer.tsx`（修改，现 289 行 → ≤308 行：导出/导入分区用暖灰细分隔线，文件选择按钮白瓷化，「导出备份包 / 开始导入」用深钴蓝主按钮）
* **具体要做什么**：完成设置中心下安全审计日志与跨机器备份恢复页的白瓷化收口。
* **验收命令与标准**：
  * 运行：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test`
  * 截图自查：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下截取审计日志（含展开详情）与备份恢复页存 `web/screenshots/M8-P17/`。

---

### M8-P18：手机网页端换装、触控收口与退役 `desktop-v7.css`
* **规模**：M
* **预计工时**：3.0 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：DS（DeepSeek V4.1 Flash）
* **前置**：M8-P06, M8-P07, M8-P09, M8-P11, M8-P12, M8-P13, M8-P16, M8-P17
* **施工前**：先加载 `impeccable` 技能，并特别遵守：1. 移动端仅底部固定导航栏允许轻磨砂，信件列表与抽屉内部严禁模糊滤镜；2. 手机按钮与导航项触控高度 ≥ 40px；3. 彻底清零 `.v7-*` 历史类名并物理删除 `desktop-v7.css`，消除双样式表隐患。
* **要新建/修改的文件**：
  * `web/src/components/MobileShell.tsx`（修改，现 102 行 → ≤118 行：`MobileTabBar` 换轻磨砂白瓷底栏 `.porcelain-glass`、激活项青花蓝图标与字重、`DeviceTools` 适配白瓷控件）
  * `web/src/components/MobileMailNav.tsx`（修改，现 335 行 → ≤342 行：手机端邮箱与文件夹抽屉换白瓷底面、内凹选中槽与 44px 触控行高）
  * `web/src/components/ReplyActions.tsx`（修改，现 60 行 → ≤72 行：回复/全部回复/转发白瓷描边按钮在桌面与手机端的间距及 `h-10 sm:h-8` 触控高度对齐）
  * `web/src/App.tsx`（修改，现 ≤305 行 → ≤304 行：移除 `import './styles/desktop-v7.css'`）
  * `web/src/styles/desktop-v7.css`（删除：`git rm` 物理删除旧版桌面样式表）
  * `CODE_MAP.md`（修改：移除 `desktop-v7.css` 相关旧记录，更新 `MobileShell` 说明）
* **具体要做什么**：完成手机网页端底栏、侧滑邮箱导航与回复操作按钮的白瓷换装，移除 `App.tsx` 对 `desktop-v7.css` 的引用并物理删除 `web/src/styles/desktop-v7.css`，同时确认组件内 `v7-*` 类残留清零（`porcelain.css` 内的过渡桥接规则留在 `M8-P19` 移除）。
* **验收命令与标准**：
  * 运行：`! grep -rn "v7-" web/src/ --exclude="porcelain.css" && pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && pnpm --filter @unifold/web build && make test`
  * 截图自查：Playwright 用手机视口（390×844）在浅色、深色、`prefers-reduced-motion: reduce` 下截取手机收件箱、抽屉导航与阅读页存 `web/screenshots/M8-P18/`。

---

### M8-P19：全站白瓷改版联合验收、AA 对比度与滚动性能守卫
* **规模**：L
* **预计工时**：4.5 小时（AI 施工 + 验收的墙钟时间）
* **推荐写码模型**：Opus
* **前置**：M8-P08, M8-P10, M8-P18
* **施工前**：先加载 `impeccable` 技能，逐条跑完 `reference/craft-floor.md` 与 `reference/animate.md` 终审清单：对比度、瓷砖厚度阴影、分组留白、正文行宽、唯一主角动效、全部交互态（hover/disabled/loading/error/empty/focus-visible）、浏览器原生表面及禁止项零违规。
* **要新建/修改的文件**：
  * `web/src/styles/porcelain.css`（修改，≤220 行：移除 `M8-P00` 预留的 `.v7-*` 过渡桥接规则，对走查发现的细微对比度或阴影边角做像素级收口）
  * `web/src/components/LabelSection.tsx`（修改，现 35 行 → ≤45 行：补齐自定义标签行白瓷内凹槽细节）
  * `web/src/styles/porcelainAudit.test.tsx`（新建防回退守卫测试，≤220 行：自动断言 1. 白瓷浅色与墨釉深色全部核心前景/背景对计算对比度 ≥ 4.5:1；2. 画布纹理不透明度 ≤ 0.03 且阅读区 `--porcelain-reading` 无纹理；3. 渲染 100 条 `MessageRow` 时 DOM 类名与计算样式绝不含 `backdrop-blur` / `backdrop-filter`；4. 全仓 `web/src` 零残留 `v7-` 类名；5. 全仓 `.ts`/`.tsx` 单文件行数全部 ≤ 350 行）
  * （预留最多 2 个正式文件名额：仅当 Playwright 全站走查发现个别页面存在文字溢出或深色细节瑕疵时微调该文件，否则不改）
  * `CODE_MAP.md`（修改：核对全部新增 `cult/`、拆分子组件与 `porcelain.css` 映射完整准确）
* **具体要做什么**：执行桌面（1440×900）与手机（390×844）全页面走查（收件箱、阅读、写信、灵动岛、审批、账户、添加向导、令牌、接入弹窗、设置四标签、审计、备份、登录），测量 200 封信件列表连续滚动帧率（无长任务掉帧、零 `backdrop-filter`），锁定自动化防回退测试。
* **验收命令与标准**：
  * 运行：`bash scripts/check-licenses.sh && pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && pnpm --filter @unifold/web build && make lint && make test`
  * 截图与性能标准：Playwright 在浅色、深色、`prefers-reduced-motion: reduce` 下完成全站核心页面截图归档于本地 `web/screenshots/M8-P19/`（确认 `git status` 未追踪该目录）；全部测试、Lint、构建与许可检查退出码为 `0`。

---

## 7. 汇总表

| 卡号 | 标题 | 规模 | 预计工时 | 推荐写码模型 | 前置 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `M8-P00` | 拍板落档与白瓷/墨釉设计令牌地基 | M | 3.5 小时 | Opus | 无（PR #259 已合入） |
| `M8-P01` | 引入 Motion 依赖、动效工具与受控 Cult UI 原子件 | M | 3.5 小时 | Opus | M8-P00 |
| `M8-P02` | 基础控件换装（一）：按钮、白瓷卡、输入框与窑彩徽章 | M | 2.5 小时 | DS | M8-P00, M8-P01 |
| `M8-P03` | 基础控件换装（二）：磨砂玻璃浮层体系与全局 Toast | M | 3.0 小时 | DS | M8-P02 |
| `M8-P04` | 基础控件换装（三）：标签页、下拉选择、抽屉、命令与提示 | S | 2.0 小时 | DS | M8-P02, M8-P03 |
| `M8-P04b` | 基础控件换装（四）：勾选框、开关、骨架、提示框与表格 | S | 2.0 小时 | DS | M8-P02 |
| `M8-P05` | 顶部「新邮件」灵动岛与桌面工作台外壳换装 | L | 4.5 小时 | Opus | M8-P03, M8-P04 |
| `M8-P06` | 收件箱侧栏换装：聚合视图、智能分类与邮箱瓷行 | M | 3.0 小时 | DS | M8-P05 |
| `M8-P07` | 信件列表、凸起选中瓷砖、批量工具条与磨砂右键菜单 | L | 4.5 小时 | Opus | M8-P04b, M8-P05, M8-P06 |
| `M8-P08` | 文件夹切换、分类筛选与搜索槽 | S | 1.5 小时 | DS | M8-P04, M8-P07 |
| `M8-P09` | 阅读详情大瓷板、可复制验证码铭牌与译文视图 | M | 3.5 小时 | Opus | M8-P04b, M8-P07 |
| `M8-P10` | 写信窗口、收件人胶囊、富文本工具栏与附件草稿换装 | M | 3.5 小时 | DS | M8-P03, M8-P04, M8-P04b |
| `M8-P11` | 审批高光体验：凸起待批瓷砖、悬停轻晃与青花落款动效 | L | 5.0 小时 | Opus | M8-P01, M8-P03, M8-P04b, M8-P05 |
| `M8-P12` | 邮箱账户管理页、OAuth 回调提示与三步添加邮箱向导换装 | M | 3.0 小时 | DS | M8-P03, M8-P04, M8-P04b |
| `M8-P13` | AI 令牌管理、创建/接入弹窗与近 24 小时验证码视图 | M | 3.0 小时 | DS | M8-P01, M8-P03, M8-P04b |
| `M8-P14` | 登录页、设置中心外框、两步验证与外观语言选择器 | M | 3.0 小时 | DS | M8-P03, M8-P04, M8-P04b |
| `M8-P15` | 账户凭据面板、发件人规则、AI 分组与重分类面板换装 | S | 2.0 小时 | DS | M8-P04b, M8-P14 |
| `M8-P16` | AI 配置列表、新增编辑弹窗与服务商/模型磨砂选择器 | M | 3.0 小时 | DS | M8-P15 |
| `M8-P17` | 安全审计日志与备份恢复页换装 | S | 2.0 小时 | DS | M8-P04b, M8-P14 |
| `M8-P18` | 手机网页端换装、触控收口与退役 desktop-v7 样式表 | M | 3.0 小时 | DS | M8-P06, M8-P07, M8-P09, M8-P11, M8-P12, M8-P13, M8-P16, M8-P17 |
| `M8-P19` | 全站白瓷改版联合验收、AA 对比度与滚动性能守卫 | L | 4.5 小时 | Opus | M8-P08, M8-P10, M8-P18 |

* **总卡数**：**21 张**（S 卡 5 张共 9.5 小时；M 卡 12 张共 37.5 小时；L 卡 4 张共 18.5 小时）。
* **总预计工时**：**65.5 小时**（其中 Opus 负责 7 张关键架构/高工艺动效卡共 29.0 小时，DS 负责 14 张组件与页面换装卡共 36.5 小时）。

---

## 8. 风险与应对

1. **长邮件列表滚动掉帧与模糊滤镜性能风险**：
   * *风险*：多层瓷砖阴影或误用 `backdrop-filter`、动态 SVG `feTurbulence` 滤镜会导致百封邮件滚动时合成层爆炸；多组件各自订阅 SSE 会增加微型机连接负担。
   * *应对*：普通未选中邮件行零阴影、零模糊，仅当前唯一选中的 1 条信件行挂 `--shadow-porcelain-raised`；画布微纹理采用固定单层极小静态平铺图（`opacity <= 0.022`）而非实时滤镜；灵动岛复用现有 `useRealtimeEvents` 回调、零新增 SSE 连接；`M8-P19` 用单测硬性拦截 `MessageRow` 出现任何 `backdrop-*` 样式。
2. **暖调底色与微纹理削弱正文可读性风险**：
   * *风险*：象牙暖底如果偏黄过深、弱文字 `--faint` 太浅，会让时间戳和长邮件显脏难读；深色模式下 HTML 邮件若底色反转不当会看不清字。
   * *应对*：邮件与审批全文区强制使用纯实底 `--porcelain-reading`（无纹理、无半透），浅色正文对比度高达 `16.8:1`，`--faint` 提深至 `#6E685F` 确保连时间戳与占位符都 ≥ `4.8:1`；`EmailSandboxFrame` 保持既有安全隔离与可读底色逻辑不乱改。
3. **第三方依赖许可越界风险（铁律 1）**：
   * *风险*：若直接跑 `shadcn` CLI 拉取 Cult UI 针对 Tailwind v4 编写的注册表项，或引入带 `@base-ui/react` / `@paper-design/shaders-react` / `lightningcss` 的组件，可能混入 `MPL-2.0` 或其他白名单外协议。
   * *应对*：锁定 Tailwind v3.4，只新增 `motion`（MIT）一个包，仅选用 6 个纯 `motion` + 已装依赖的 Cult UI 组件手工适配进 `web/src/components/cult/`，并在 `M8-P01` 与 `M8-P19` 强制实跑 `bash scripts/check-licenses.sh`。
4. **逐卡合入期间与 `desktop-v7.css` 样式打架风险**：
   * *风险*：`desktop-v7.css` 在 `>=1024px` 下写死了 `.v7-*` 的纯白底与 `#171717` 黑按钮，分 21 张卡渐进合入时若一刀先删或完全不处理会出现半新半旧割裂。
   * *应对*：`M8-P00` 将 `porcelain.css` 排在 `desktop-v7.css` 之后加载并桥接 `.v7-*` CSS 变量为暖白瓷色值；`M8-P05`～`M8-P17` 按屏逐个剥离 `.v7-*` 类；`M8-P18` 确认全仓零引用后物理删除 `desktop-v7.css`，保证任意中间 PR 线上视觉完整可用。
5. **单文件 350 行红线超标与范围蔓延风险（铁律 2 / 铁律 7）**：
   * *风险*：`desktop-v7` 中 `InboxPage.tsx`（343 行）、`App.tsx`（340 行）、`vite.config.ts`（339 行）、`AIProfileList.tsx`（336 行）、`MobileMailNav.tsx`（335 行）、`ThreadReader.tsx`（331 行）、`Sidebar.tsx`（330 行）、`AIProfileDialog.tsx`（328 行）均已逼近 350 行红线。
   * *应对*：已在对应卡中预先规划结构性减负——`M8-P00` 抽离 CSS 变量使 `vite.config.ts` 降至 ~185 行；`M8-P05` 从 `App.tsx` 拆出 `MasterKeyWarningBanner.tsx`；`M8-P06` 从 `Sidebar.tsx` 拆出 `SidebarAccountRow.tsx`；`M8-P09` 从 `ThreadReader.tsx` 拆出 `ThreadEntry.tsx`；并在 `M8-P19` 写入单文件行数自动守卫断言。此外，`⌘K` 全局命令面板属于全新功能而非外观换装，不在本改版范围内，后续按独立功能需求另行立卡。

---

## 9. 需要主人拍板的问题

### [Q-P-01] 关联任务：M8-P00 / M8-P01 —— Tailwind CSS 版本与 `lightningcss`（MPL-2.0）许可处理
- **问题描述**：Cult UI 上游新版组件默认按 Tailwind v4 编写，但升级 Tailwind v4 会通过 `@tailwindcss/node` 把 `lightningcss`（**MPL-2.0**）带进 `web/` 依赖树；而 `docs/DECISIONS.md` D-21 对 `MPL-2.0` 的放行仅限 `mobile/` 目录，按铁律 1 未经主人批准绝不可放进 `web/`。
- **可选方案**：
  - 方案 A：**保持现有 Tailwind v3.4**，仅新增 `motion`（MIT）一个运行期包，将选用的 6 个 Cult UI 组件源码（MIT）手工改写为 v3 类名放进 `web/src/components/cult/`。优点：零新协议风险、`scripts/check-licenses.sh` 原样通过、构建稳定；缺点：拷贝组件时需改几行类名。
  - 方案 B：主人特批新增决定条目（`D-26`）并在 `scripts/license-exceptions.txt` 中将 `lightningcss`（MPL-2.0，仅构建期只用不改）放行到 `scope=web`，全站升级 Tailwind v4。优点：可直接用 v4 语法；缺点：需扩大许可例外范围且全量排查现有样式兼容。
- **建议默认值**：**方案 A（保持 Tailwind v3.4、手工改写组件源码）**。

### [Q-P-02] 关联任务：M8-P00 / M8-P14 —— 原「米色主题（`.theme-cream`）」开关是否合并退役
- **问题描述**：此前默认浅色是冷纯白，因此单独提供了「米色（`.theme-cream`）」暖底开关；改版后「白瓷」默认浅色本身就是温润暖象牙底（`#F2EFE9`），与旧米色定位重叠。
- **可选方案**：
  - 方案 A：外观设置简化并升级为**「跟随系统 / 白瓷（浅色）/ 墨釉（深色）」**三档（补齐此前缺失的手动深浅切换能力），旧 `localStorage` 中的 `'cream'` 自动平滑归入「白瓷（浅色）」，不再维护两套相近的暖浅色变量。
  - 方案 B：除白瓷与墨釉外，额外保留第四档更黄一度的旧米色 `.theme-cream`。
- **建议默认值**：**方案 A（合并为跟随系统 / 白瓷浅色 / 墨釉深色三档）**。

### [Q-P-03] 关联任务：M8-P06 —— 左侧栏「写邮件」按钮用白瓷浮雕样式还是深钴蓝釉样式
- **问题描述**：主人已定深钴蓝主色只用在「批准」等主按钮，概念图中侧栏保持温润素雅，全场仅右侧审批卡的「批准」涂上深钴蓝，视觉重心非常高级；但旧版侧栏「写邮件」曾用实心深色主按钮。
- **可选方案**：
  - 方案 A：侧栏「写邮件」采用**温润厚边白瓷浮雕按钮**（深墨色图标与文字 + 顶部釉光边），把深钴蓝釉严格留给「批准」「发送」「登录/保存」等拍板提交动作。
  - 方案 B：侧栏「写邮件」也涂上深钴蓝釉主色。
- **建议默认值**：**方案 A（侧栏「写邮件」用厚边白瓷浮雕按钮，把深钴蓝焦点留给「批准」与「发送」）**。

### [Q-P-04] 关联任务：M8-P05 —— 顶部「新邮件」灵动岛的弹出时机
- **问题描述**：当收到新邮件事件时，顶部墨玉灵动岛胶囊在什么条件下弹出最舒服、不扰民？
- **可选方案**：
  - 方案 A：**仅当前标签页可见且收到实时推送**（`message.new` 且 `source === 'idle'`）时从顶部弹出停留 5 秒（鼠标悬停暂停倒计时，点击直达该邮件）；标签页在后台时仍走既有系统通知，切回前台不补弹历史队列以免连环刷屏。
  - 方案 B：后台期间积压的新邮件在用户切回标签页时也汇总弹一次「N 封新邮件」。
- **建议默认值**：**方案 A（仅前台实时到达时弹出 5 秒，后台走系统通知不重复刷屏）**。

### [Q-P-05] 关联任务：M8-P00 —— `AGENTS.md` 铁律 10 措辞微调（令牌权威源 + 允许 `cult/` 增强组件层）
- **问题描述**：`AGENTS.md` 铁律 10 原文写死「数值与 `docs/design/web/TOKENS.md` 不一致时以 TOKENS.md 为准」且「只用 `web/src/components/ui/` 的 shadcn/ui 组件」；切换到白瓷令牌源 `docs/design/porcelain/TOKENS.md` 并放入 Cult UI（MIT）受控增强件时，需同步更新铁律 10 字面口径以免施工自查误判冲突。
- **可选方案**：
  - 方案 A：在 `M8-P00` 同步修改 `AGENTS.md` 铁律 10——将现行令牌权威源指向 `docs/design/porcelain/TOKENS.md`（保留 `docs/design/web/` 只读历史归档），并允许 `web/src/components/cult/` 存放建立在 `web/src/components/ui/` 原语之上的受控 Cult UI 增强件，同时维持「严禁自写同类基础组件、组件库定为 shadcn/ui 不更换」。
  - 方案 B：不建 `web/src/components/cult/` 目录，把 5 个增强组件也直接放进 `web/src/components/ui/`，只更新令牌源路径。
- **建议默认值**：**方案 A（同意在 `M8-P00` 一并微调 `AGENTS.md` 铁律 10，清晰区分 `ui/` 基础原语与 `cult/` 增强层）**。

---

## 主人拍板结果（2026-11-16 19:48 CST）

- Q-P-01：方案 A，保持 Tailwind v3.4，手工改写 Cult 组件。
- Q-P-02：方案 A，跟随系统 / 白瓷 / 墨釉三档，旧米色归入白瓷。
- Q-P-03：方案 A，侧栏「写邮件」用白瓷浮雕按钮。
- Q-P-04：**灵动岛暂不做**（主人：「弹窗暂时不做」）。M8-P05 只做桌面外壳换装；令牌可保留不用。
- Q-P-05：同意微调 AGENTS.md 铁律 10。
- 写码：全部卡由 Pi + DeepSeek V4.1 Flash（high）施工，不再分 Opus。
