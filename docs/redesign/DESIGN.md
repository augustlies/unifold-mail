# 归一 Unifold 网页端改版设计（M8，Astryx）

> 状态：**设计稿，待主人拍板**。本文件生效的前提是 `docs/milestones/M8-redesign.md` 的 M8-R00 把决定 D-25 写进 `docs/DECISIONS.md`（见文末「待确认」Q-R1）。在那之前，仓库根 `DESIGN.md`、`docs/design/web/` 和 AGENTS.md 铁律 10（shadcn/ui）仍然有效，任何 `web/` 代码都不能照本文件改。
>
> 原型：`docs/redesign/proto/`（浏览器直接打开，说明见该目录 README）。主题源：`docs/redesign/proto/src/unifoldTheme.ts`。
>
> 依据：Astryx CLI 0.7.16（`@astryxdesign/core@0.7.16`）实查的组件、属性与令牌；产品能力以 `CODE_MAP.md`、`docs/BLUEPRINT.md` 与 `web/src/` 现有代码为准，本稿不新增后端能力。

---

## 1. 设计论点

一句话：**白瓷底、钴蓝轨、墨黑笔**。一块冷白的「瓷面」铺满屏幕，邮件、阅读区、审批单是浮在上面的白色大圆角卡片；左侧一条钴蓝导航轨是整个产品唯一的大面积颜色；只有「写信」这一个全局动作用墨黑胶囊按钮。

为什么这样：

1. **多个邮箱，一个平静的面**。用户每天在十几个邮箱之间来回，界面本身要安静。底色用偏冷的瓷灰 `#EEF1F5`，不用米色、不用纸张暖色。
2. **人始终在发信闸口**。归一和别的邮件客户端最不一样的地方是「Agent 能起草，但发出去前必须有人看过正文并批准」。所以审批是全站唯一被认真编排的动效（封缄），待审批数量在导航轨上常驻，收件箱列表顶部常驻一条「下一步要你决定」的提示条。
3. **品牌色干活，不装饰**。归一蓝 `#1A56B8`（取自正式 logo，见 `docs/brand/USAGE.md`）只用于：选中、链接、焦点环、未读点、主按钮。钴蓝导航轨是归一蓝的深色版，承担「这是归一」的识别。
4. **排版按任务重排，不守传统三栏**。旧版是「侧栏 288 · 列表 400 · 阅读区」，侧栏里塞了聚合视图、智能分类、每个邮箱、文件夹四层树。新版把「看哪个邮箱」提到列表上方一条横向的**邮箱汇流条**，把「看哪个文件夹」收进标题旁的下拉，把「按 AI 分类筛」做成列表卡顶部的分段控件，左侧只剩 76px 的导航轨。阅读区因此多出约 210px。

### 1.1 方向是怎么定的（impeccable 流程记录）

非交互会话，没有主人在线回答，按 impeccable 技能的 Operate 模式在临时目录跑了一次 `concept-seed --scope direction --mode operate`（种子 `seed:9fbce4a737426390`）。从用户的文化世界里列了 7 个候选并按共鸣排序：①朱印签批 ②地铁线路图汇流 ③邮局分拣格 ④航空信封红蓝斜纹 ⑤邮票齿孔 ⑥书法「一」字一笔 ⑦**青花白瓷：白釉与钴蓝**。骰子指定第 7 个，它刚好和品牌（墨黑 + 归一蓝）、主人给的气质参考（白底大圆角卡片）都吻合，所以采用。

同一轮发来 6 个挑战者，逐个与「青花白瓷」比「用户能否认出这是自己的工具」和「产品是否清楚」两项，全部判为不胜出，但各借走一条纪律（只借纪律，不借外观）：

| 挑战者 | 判定 | 借来的纪律（已写进本稿） |
|---|---|---|
| 机场黄色导视 | 部分胜出（清楚度） | **一处只给下一个决定**：收件箱顶部的待审批提示条只说「谁、几封、去审批」，审批页底部决策栏只有「驳回 / 批准并发送」两个动作 |
| 十九世纪辞典页 | 不胜出 | **页眉导词**：列表标题下写「第 1–50 封，共 3,862 封」，告诉用户自己在哪一段 |
| 池田亮司数据场 | 不胜出 | **数字一律等宽对齐**（`hasTabularNumbers`），但不拿等宽字体装「技术感」 |
| Crouwel 网格字样 | 不胜出 | 所有间距落在 Astryx 4px 刻度（`--spacing-*`），不出现刻度外的值 |
| Saville 唱片目录 | 不胜出 | **同一件事只标一次**：邮箱身份只用头像右下角的服务商小标表达，行里不再重复写邮箱名或彩色竖条 |
| 拉班舞谱 | 不胜出 | **左右对称比对**：审批页「原信」与「Agent 草稿」两栏镜像排列，一眼对照 |

签名动作（signature move）：**审批封缄**（第 7 节）。辅助签名：发件人头像右下角的服务商小标（Astryx `Avatar` 的 `status` 槽）。

---

## 2. 信息架构与布局

### 2.1 外壳

```
┌──76──┬──────────────────────────────── 主区（瓷底，内边距 16/20）───────────────────────────────┐
│ logo │ 标题「收件箱 ▾」+ 导词「全部邮箱 · 第 1–50 封，共 3,862 封 · 23 封未读」   [搜索 ⌘K] [写信●] │
│      │ 邮箱汇流条：全部邮箱 23 │ Gmail 6 │ QQ 4 │ 163 7 │ 清华邮箱 5 │ Outlook 1 │ …更多            │
│ 收件箱│ ┌── 列表卡 452 ───────────┐ ┌── 阅读卡（自适应，内容列 ≤ 760） ───────────────────────┐ │
│ 待审批²│ │[全部|重要|账单|推广|验证码]│ │ 工具条：归档 删除 未读 星标 ……… 翻译 更多              │ │
│ 验证码│ │ ▲ 周报助手有 2 封等你批准  │ │ 标签 · 主题（Heading 2）                                │ │
│ 邮箱  │ │ 邮件行 × N（≥ 76px）     │ │ 折叠的历史 / 发件人头 / 正文（沙箱 iframe）/ 附件        │ │
│ 设置  │ │                          │ │ 回复 · 回复全部 · 转发                                   │ │
│  头像 │ └──────────────────────────┘ └─────────────────────────────────────────────────────────┘ │
└──────┴──────────────────────────────────────────────────────────────────────────────────────────┘
```

- **导航轨**（76px，钴蓝，嵌套暗色 `Theme`）：品牌标（`/brand/mark-ondark.svg`）、5 个入口（图标 20px + 两字标签）、底部用户头像（点开 `DropdownMenu`：设置、退出）。入口：收件箱、待审批（常驻数量 `Badge`）、验证码（= 收件箱的 `codes` 视图快捷入口，不是新路由）、邮箱（账户页）、设置。`MainView` 仍是现有的 `inbox | approvals | accounts | security` 四个值，URL 参数不变。
- **顶部动作**：没有独立顶栏。标题行右侧放搜索框（带 `Kbd` ⌘K 提示）与「写信」。现有顶栏里的通知开关、安装 App、界面语言收进头像菜单与设置页（手机端已经这样做，见 M6-F19）。主密钥未备份提醒（`MasterKeyWarningBanner`）在主区最上方用 `Banner status="warning" container="section"`。
- **断点**：≥1280 列表 452 + 阅读区；1024–1279 列表 380；<1024 进入手机布局（第 8 节）。判断继续用现有 `useIsDesktop()`（`DESKTOP_MEDIA_QUERY`）。

### 2.2 各页面与状态

| 页面 / 视图 | 布局 | 关键状态 |
|---|---|---|
| 统一收件箱（默认） | 外壳 + 汇流条选「全部邮箱」+ 列表卡 + 阅读卡 | 首次加载：列表 6 行 `Skeleton`；没有邮箱：`EmptyState`（图标 AtSign、「还没有邮箱」、主按钮「添加邮箱」）；筛完为空：`EmptyState isCompact`「这个分类里没有邮件」；未选中邮件：阅读卡 `EmptyState`（MailOpen、「选一封邮件来读」）；新信到达：行插入动效 |
| 单个邮箱 | 汇流条选中某邮箱；标题下拉列出它的文件夹（现 `FolderTabs` 的主/更多分组逻辑 `splitFolderTabs`） | 同步失败：汇流条该项挂 `StatusDot variant="warning"`，列表顶 `Banner status="warning"` 说明原因 + 「去邮箱页」；`auth_error`：`Banner status="error"`「授权码失效」 |
| 文件夹 / 聚合视图 | 标题「收件箱 ▾」是 `DropdownMenu`：收件箱、星标、已发送、草稿箱、归档、垃圾邮件、废纸篓（`AGGREGATE_VIEWS` 顺序，跟随 `sidebar_order`） | 草稿箱：列表顶部先列未发草稿（现 `DraftsSection`） |
| 智能分类 | 列表卡顶 `SegmentedControl`：全部 / 重要 / 账单 / 推广 / 验证码（`SMART_CATEGORIES` + 现有 codes 视图） | 未配置 AI：分类项可选但列表顶 `Banner status="info"`「AI 分类未开启」+「去设置」 |
| 验证码 | 主区换成卡片网格（`Grid columns={{minWidth: 280}}`），每张：来源、验证码大字（等宽数字）、复制按钮、`Timestamp` 相对时间、「AI 识别」`Token` | 空：`EmptyState`「近 24 小时没有验证码」 |
| 读信 | 阅读卡；HTML 正文继续只经 `EmailSandboxFrame` | 加载：头部与正文 `Skeleton`；失败：`Banner status="error"` + 重试；翻译：宽屏左右对照（`TranslatedView`），窄屏原文/译文 `SegmentedControl` |
| 搜索 | 搜索框回车：列表卡变成结果，标题「搜索：发票」，导词「本地 37 封 · 远端未查」，无结果时出现「到服务器上查」（现有远端穿透逻辑） | ⌘K 打开 `CommandPalette`：最近搜索、跳转视图、切换邮箱、写信（命令，不是第二套搜索） |
| 写信 | 宽屏右下浮动卡 520×min(80vh,680)（`Card elevation="high"`），可最小化成标题条；手机 `BottomSheet` 全高 | 自动保存状态文字（`AutosaveStatus`）；发件邮箱 `Selector` 只列非 receive_only；附件 `Thumbnail` + `ProgressBar` |
| 待审批 | 外壳 + 左队列卡 340 + 两栏镜像：「它回复的是这封信 / Agent 令牌信息」与「将原样发出」草稿；草稿栏底部固定决策栏 | 正文 HTML 与纯文本不一致：`Banner status="error"`，批准按钮禁用并写明原因（现 `bodiesDiffer`/`approval-body-mismatch`）；没有原信（不是回复）时左栏只放令牌信息；空：`EmptyState`「没有等你批准的邮件」；批准后：封缄动效 → 状态 `Token` 依次「发送中」「已发送」/「发送失败」（SSE `approval.approved/failed`） |
| 邮箱管理 | 单列卡片列表：服务商图标 32、地址（等宽）、`StatusDot` + 同步说明、同步 `Switch`、更多菜单；右上「添加邮箱」 | 添加邮箱：`Dialog`（宽 560）+ `Stepper` 三步（地址 → 服务器 → 测试连接），OAuth 按钮在第一步 |
| 设置 | 主区内左侧分区列表（`List` 当导航，选中项 `isSelected`）+ 右侧面板，照 Astryx `settings-sidebar` 模板的结构：账户、安全、外观、AI 与分类、Agent 令牌、发件人规则、备份、审计日志 | 外观：`SegmentedControl` 跟随系统 / 浅色 / 深色（去掉米色主题） |
| 登录 | 瓷底居中 `Card` 400 宽：横排标志、用户名、密码、登录；两步验证同卡第二步；底部语言 `Selector` | 错误：`TextInput status={{type:'error'}}`；限流：`Banner status="warning"` 写明等待秒数 |

---

## 3. 配色、字体与令牌

### 3.1 颜色（主题 `unifold`，`defineTheme({extends: neutralTheme})`）

全部写成 Astryx 语义令牌，`[浅色, 深色]` 两值编译成 CSS `light-dark()`。对比度按 WCAG 2.x 实算。

| Astryx 令牌 | 用途 | 浅色 | 深色 | 对比度（浅 / 深） |
|---|---|---|---|---|
| `--uf-ground`（localTokens） | 瓷底：页面底色 | `#EEF1F5` | `#0D1015` | — |
| `--color-background-body` | 同上（给 Astryx 组件用） | `#EEF1F5` | `#0D1015` | — |
| `--color-background-card` / `-surface` | 卡片、列表、阅读区 | `#FFFFFF` | `#151920` | — |
| `--color-background-popover` | 浮层 | `#FFFFFF` | `#1B2029` | — |
| `--color-background-muted` | 悬停底、折叠历史条、分段控件槽 | `#F4F6F9` | `#1B2029` | — |
| `--color-text-primary` | 正文 | `#14171C` | `#E8ECF2` | 17.96 / 14.86 |
| `--color-text-secondary` | 次要文字、摘要 | `#596170` | `#9BA5B4` | 6.23（卡）5.50（瓷底）/ 7.08 |
| `--color-border` | 分隔线 | `#E3E7EE` | `#252B35` | 装饰性 |
| `--color-border-emphasized` | 输入框边框 | `#848D9C` | `#6A7486` | 3.35 / 3.74（≥3:1） |
| `--color-accent` | 归一蓝：主按钮、选中、焦点环、未读点 | `#1A56B8` | `#4C86F0` | 白字 6.85 / 深字 `#0B1220` 5.33 |
| `--color-text-accent` | 链接 | `#1A56B8` | `#7FA8F5` | 6.85 / 7.40 |
| `--color-accent-muted` | 选中行底、选中标签底 | `#E8EFFB` | `#17243D` | 蓝字在其上 5.92 |
| `--color-on-accent` | 蓝底上的字 | `#FFFFFF` | `#0B1220` | 同上 |
| `--uf-rail`（localTokens） | 钴蓝导航轨 | `#12306A` | `#10275A` | 白字 12.68；标签 `#C9D6EE` 8.65 / `#AFC0E0` 7.84 |
| `--color-success` | 正常 / 已发送 | `#1F7A4D` | `#4CC38A` | 5.32 / 7.95 |
| `--color-warning` | 待批准 / 需处理 | `#9A5B00` | `#F0B357` | 5.43 / 9.47 |
| `--color-error` | 失败 / 危险 | `#C2362B` | `#F2786D` | 5.45 / 6.45 |
| `button` 组件新变体 `ink` | 只给「写信」 | 底 `#14171C` 字 `#FFFFFF` | 底 `#E8ECF2` 字 `#0D1015` | 17.96 |

- 邮箱区分：每个邮箱用服务商小标（`ProviderIcon` 现有规则：gmail / qq / 163 / 126 / yeah / edu / 回退字母）。若同一服务商有两个邮箱，汇流条上的名字（显示名或地址前缀）区分；不再给每个邮箱分配彩色圆点（「同一件事只标一次」）。现有测试 `account-dot-*` 的处理见 9.4。
- AI 分类标签用 Astryx 分类色 `Token color`：重要 `blue`、账单 `green`、推广 `orange`、验证码 `purple`。
- 不用米色、不用渐变、不用玻璃模糊。深色模式不是反相：卡片比底亮一级（`#151920` 对 `#0D1015`），靠明度分层，不靠阴影。

### 3.2 字体

只写字体栈，不打包字体文件、不加载网络字体（**不要** import `@astryxdesign/theme-neutral/fonts.css`，它会去 Google Fonts 拉 Figtree）。

- 正文 / 标题（同一家族）：`Geist, "PingFang SC", "Noto Sans SC", "Noto Sans CJK SC", "Microsoft YaHei", system-ui, sans-serif`。旧版的衬线标题取消：Operate 界面一族无衬线够用，标题靠字重与字号。
- 等宽：`"Geist Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace`，只用于邮箱地址、令牌、验证码数字、代码（`Text type="code"`）。
- 字号：`typography.scale {base: 14, ratio: 1.2}` → 12 / 14 / 17 / 20 / 24 / 29。页面标题 `Heading level={1}`（24/700），阅读区主题 `level={2}`（20/700），卡片小标题 `level={3}`（17/600），正文 14/1.5，阅读正文行高 1.75、宽 ≤ 68ch。
- 数字：计数、时间、金额一律 `hasTabularNumbers`。

### 3.3 形状、间距、阴影

- 圆角（令牌显式写死，不靠倍率）：`--radius-container: 16px`（卡片、弹窗）、`--radius-element: 10px`（按钮、输入框、列表选中块）、`--radius-inner: 6px`（标签、内嵌块）、`--radius-page: 24px`（手机抽屉顶角）、`--radius-full`（头像、「写信」胶囊、计数）。卡片圆角守 12–16px。
- 间距：只用 Astryx `--spacing-*`（4px 一格）；`HStack/VStack` 的 `gap`/`padding` 传刻度值（如 `gap={3}` = 12px）。
- 阴影：卡片默认不加阴影、不加描边以外的修饰（`Card elevation="none"`，Astryx 自带 1px 边）；只有浮在内容上的东西加阴影：写信窗、Toast、手机抽屉用 `elevation="high"`，下拉/弹窗用组件默认。`--shadow-low` / `--shadow-med` 已改成偏冷的墨色（见主题源）。

### 3.4 主题源（M8-R01 原样落地）

见 `docs/redesign/proto/src/unifoldTheme.ts`。已在临时工程里用 `astryx theme build` 实际构建通过（204 个令牌覆盖、`button` 新变体 `ink`），原型 HTML 用的就是这份构建产物。

---

## 4. Astryx 组件映射表

导入路径一律按组件单独入口（`@astryxdesign/core/<Name>`），以 `astryx component <Name>` 输出为准。

| 现有界面块（文件） | Astryx 组件 | 说明 |
|---|---|---|
| 外壳布局（`App.tsx` 的 grid / aside / header） | `HStack`/`VStack` + 嵌套 `Theme mode="dark"`（导航轨） | 不用 `AppShell`/`SideNav`：它们的侧栏是宽导航树，与 76px 图标轨不符；主区仍是普通 `main` 区域 |
| 主导航按钮（`App.tsx` `MAIN_VIEWS`） | `IconButton`（选中 `variant="secondary"`，其余 `ghost`）+ `Text` 标签 + `Badge variant="warning"` | 保留 `aria-pressed` 与可读名 `t('nav.*')` |
| 用户菜单 `UserMenu`、设备工具 `DeviceTools` | `Avatar` + `DropdownMenu` / `DropdownMenuItem` / `DropdownMenuDivider` | 语言、通知、安装 App 入口收进菜单 |
| 手机底部导航 `MobileTabBar` | `HStack` + `IconButton` + `Text`（Astryx 无底部标签栏组件） | 记一条 gap-report 候选，不自写按钮 |
| 侧栏 `Sidebar` / `MailNavPanel` 的「我的邮箱」 | `TabList` + `Tab`（`icon`=服务商小标，`endContent`=`Badge`）= **邮箱汇流条** `MailboxStrip`；放不下时 `OverflowList` + `MoreMenu` | 拖拽排序移到邮箱管理页（复用 `SortableList` + `useSidebarOrder`） |
| 侧栏聚合视图 `AGGREGATE_VIEWS`、`FolderTabs` | `DropdownMenu`（标题旁「收件箱 ▾」）`FolderMenu` | 复用 `splitFolderTabs`、`folderLabel`、`folderDisplayNames` |
| 智能分类 `SMART_CATEGORIES` | `SegmentedControl` + `SegmentedControlItem` | |
| 邮件列表 `MessageList` | `List hasDividers edge="bleed" animatedLayout` + `ListItem`（`startContent`=`Avatar`+`status` 服务商小标，`endContent`=`Timestamp`/`StatusDot variant="accent"`/附件图标）；AI 分类 `Token size="sm"` | 选中用 `isSelected`；插入/删除动画用 `useAnimatedLayout` + `itemKey`；手机 `swipeActions` 归档 |
| 列表加载 / 空 | `Skeleton`（`index` 递增做错峰）/ `EmptyState` | |
| 整理工具条 `ActionToolbar` | `Toolbar` + `IconButton tooltip="归档 · E"` + `DropdownMenu`（移动到）+ `AlertDialog`（永久删除）+ `CheckboxInput`（全选） | 批量选择时用 `TableSelectionToolbar` 不合适（非表格），保持 `Toolbar` |
| 搜索框 `SearchBar` | `TextInput startIcon={Search} hasClear` + `Kbd keys="mod+k"` + `CheckboxInput`（只看未读）+ `Button variant="ghost"`（远端） | |
| ⌘K（新增） | `CommandPalette` + `CommandPaletteInput/List/Group/Item/Empty` | 只放已有动作：跳转、切邮箱、写信、搜索 |
| 读信 `ThreadReader` | `Card padding={0}` + `Heading` + `Avatar` + `Text type="code"`（地址）+ `Collapsible`（历史邮件）+ `Token`（附件，`onClick` 下载）+ `Banner`（加载失败） | HTML 正文仍只经 `EmailSandboxFrame`（不改） |
| 回复按钮组 `ReplyActions` | `Button`（回复 `secondary`，其余 `ghost`）/ 窄屏 `IconButton` | |
| 翻译 `TranslatePanel` / `TranslatedView` | `Button`（翻译）+ `SegmentedControl`（窄屏原文/译文）+ `Banner`（错误、未配置） | |
| 写信窗 `ComposeWindow` | `Card elevation="high"`（宽屏）/ `BottomSheet`（手机）+ `Selector`（发件邮箱，`renderOption` 带服务商小标）+ `TextInput` + `Button` | |
| 收件人 `RecipientInput` | 收件人片 `Token onRemove`；输入与补全保留现有逻辑，补全下拉换 `Typeahead` 的菜单需评估（见 Q-R5） | 键盘行为不变是硬约束 |
| 富文本 `RichTextEditor` 工具栏 | `ToggleButtonGroup` + `ToggleButton`（加粗等，`aria-pressed`） | 编辑区仍是 `contentEditable` |
| 写信附件 `ComposeAttachments` | `Thumbnail`（`onRemove`、`isLoading`）+ `ProgressBar` | |
| 草稿区 `DraftsSection` | `List` + `ListItem` + `AlertDialog`（删除确认） | |
| 验证码 `VerificationCodesView` | `Grid` + `Card` + `Text type="code"` + `Button`（复制）+ `Timestamp` + `Token` | |
| 审批页 `ApprovalsPage` / `ApprovalStatusFilter` | `SegmentedControl`（状态）+ `Card` + `List`/`ListItem`（队列） | |
| 审批卡 `ApprovalCard` / `ApprovalFullBody` | 两栏 `Card` + `MetadataList`/`MetadataListItem`（发件/收件/主题/令牌/今日已发）+ `Banner`（一致性）+ 决策栏 `Button`×2 + `AlertDialog`（驳回确认） | 沙箱不降级 |
| 审批提醒 `ApprovalToastBanner` | 收件箱列表卡内 `Banner status="warning" container="section"`；其他页面 `Toast` | |
| 邮箱管理 `AccountsPage` | `Card` + `List` + `ListItem`（`endContent`=`Switch`+`MoreMenu`）+ `StatusDot` | |
| 添加邮箱 `AddAccountModal*` | `Dialog` + `DialogHeader` + `Stepper`/`Step` + `TextInput` + `Selector`（加密方式）+ `NumberInput`（端口）+ `Banner`（测试结果） | |
| 设置 `SecuritySettingsPage` / `SecuritySettingsTabs` | 左 `List`（`isSelected` 导航）+ 右 `Section`；表单用 `FormLayout` + `Field` | 保留 `security-panel-*` testid |
| 改密码 / 用户名 / 两步验证面板 | `TextInput type="password"` + `Button` + `Banner` + `AlertDialog`（登出所有设备） | |
| 外观 `ThemePicker` | `SegmentedControl`（跟随系统 / 浅色 / 深色） | 去掉米色（Q-R4） |
| 界面语言 `LanguageSwitcher` | `Selector` | `#language-switcher` 测试选择器保留 |
| AI 设置 `AISettingsPanel`、`AIProfileList`、`AIProfileDialog`、`AIProviderPicker`、`ModelPickerDialog`、`AIReclassifyPanel` | `Card` + `List` + `Dialog` + `Selector hasSearch`（服务商、模型）+ `TextInput type="password"` + `Switch` + `ProgressBar`（重新分类进度） | |
| Agent 令牌 `AgentTokensPage` / `CreateTokenModal` / `McpConfigSnippetModal` | `Table`（令牌列表）+ `Dialog` + `RadioList`（权限三档）+ `CheckboxList`（邮箱白名单）+ `NumberInput`（每日上限）+ `CodeBlock`（MCP 配置片段，自带复制） | |
| 备份 `BackupRestorePage` / `BackupConfigTransfer` | `Card` + `FileInput` + `TextInput type="password"` + `Banner` | |
| 审计日志 `AuditLogsPage` / `AuditLogEntry` | `List` + `ListItem` + `Collapsible`（详情）+ `TextInput`（筛选）+ `Pagination` | |
| 发件人规则（M7-B06 产出） | `ContextMenu`（列表右键/长按改分类）+ `List`（设置里规则列表）+ `AlertDialog`（删除） | |
| 登录 `LoginPage` | `Center` + `Card` + `TextInput` + `Button variant="primary"` + `Banner` | |
| 全局提示 `sonner` | `Toast` | |
| 品牌 `BrandLogo` / 服务商 `ProviderIcon` | 保留（内联 SVG / 正式素材），只加 `ondark` 用法 | 不是同类基础组件 |
| 主密钥提醒、OAuth 回跳提示 | `Banner` | |

---

## 5. 动效方案

时长与曲线全部取主题令牌，主题设 `motion: {fast: 150, medium: 280, slow: 640, ratio: 0.75, character: 'crisp'}`，构建结果：

| 令牌 | 值 | 用在哪 |
|---|---|---|
| `--duration-fast-min` / `fast` / `fast-max` | 115 / 150 / 200ms | 悬停、按压、离开（exit） |
| `--duration-medium-min` / `medium` / `medium-max` | 210 / 280 / 375ms | 换信、选中滑动、抽屉、写信窗 |
| `--duration-slow` | 640ms | 只用于新信高亮淡出 |
| `--ease-entrance` / `--ease-move` | `cubic-bezier(0, 0, 0.2, 1)`（crisp，无回弹） | 出现、移动 |
| `--ease-exit` | Astryx 默认加速曲线 | 离开 |

| 交互 | 动效 | 时长 / 曲线 | 实现 |
|---|---|---|---|
| **批准发信（焦点动效）** | 草稿正文自下而上被 `clip-path` 收起（封缄）→ 绿色圆环与对勾描出 → 状态 `Token` 依次「发送中」「已发送」，顶部待审批数字上翻一格 | 正文 375ms exit，圆环 280ms 延迟 210ms，对勾 150ms 延迟 375ms | CSS transition + 两个 SVG `stroke-dashoffset`；按钮先 `isLoading`，接口 202 回来再播；失败则倒放并显示 `Banner status="error"` |
| 列表选中 | 选中底块在行间滑动（不是每行各自淡入） | medium / move | `ListItem isSelected` 的底色加 `transition`；原型用一块绝对定位的「镜片」演示 |
| 换信 | 阅读卡内容上升 6px、去 2px 模糊、淡入 | medium / entrance | CSS keyframes，`key={threadId}` 触发 |
| 新信到达（SSE `message.new`） | 新行从上方展开，后续行下移，行底淡蓝一闪后褪去 | 375ms entrance + 1.4s 底色褪去 | `List animatedLayout`（`useAnimatedLayout`）+ `itemKey`；一闪是 CSS |
| 归档 / 删除 / 移动 | 行向左滑出 28px 并淡出，其余行补位 | fast / exit；补位 medium | `animatedLayout` 负责补位；乐观更新失败时行回到原位（现有回滚逻辑） |
| 切换邮箱 / 分类 | 列表淡出淡入，按汇流条前后方向位移 12px | fast exit + medium entrance | `document.startViewTransition`（有就用，没有直接换） |
| 写信窗 | 从右下角长出（scale .96→1、上移 12px、淡入）；最小化反向 | medium / entrance | CSS keyframes，`transform-origin: 100% 100%` |
| 浮层（下拉、提示、弹窗、`CommandPalette`、`Toast`） | Astryx 组件自带 | 组件默认 | 不改 |
| 手机栈式导航 | 新页从右推入，下层左移 28% 并压暗 6%；返回反向 | medium / move | CSS transform，`popstate` 也走同一动画 |
| 手机底部抽屉 | 自下而上；遮罩淡入 | medium / entrance | `BottomSheet` 自带 |
| 手机左滑归档 | 跟手 | 跟手 | `ListItem swipeActions` 自带 |
| 骨架屏 | Astryx 自带微光 | 组件默认 | `Skeleton index` 错峰 |
| 悬停 / 按压 | 只换底色；按钮按压由 Astryx 处理 | fast | 不加位移、不加缩放 |

不做的：页面载入编排、滚动视差、悬停上浮、计数滚动动画以外的数字特效。

**`prefers-reduced-motion: reduce`**：Astryx 组件按其规则自动处理（鼠标下立即切换，触屏下只做 ≤200ms 透明度）。自写动效统一在一个 `@media (prefers-reduced-motion: reduce)` 块里改成：不位移、不缩放、不模糊、不描线；换信、写信窗、新信改为 150ms 淡入；封缄改为正文透明度降到 0.3 + 对勾直接出现（仍然能看出「已批准」）；View Transition 不调用。JS 侧统一用 `web/src/lib/motion.ts` 的 `prefersReducedMotion()`（M8-R03 新建）判断。

性能预算：只动 `transform`、`opacity`、`clip-path`、`filter: blur(≤2px)`（只在阅读卡一次）；动画期间才加 `will-change`；列表超过 200 行时关闭补位动画（`animatedLayout` 只在可视行生效，见 Q-R6）。

---

## 6. 移动端（<1024px）

- **底部导航**：收件箱、待审批（数量）、邮箱、设置四项（与现在 `MobileTabBar` 一致），高 56 + 安全区；选中项 `IconButton variant="secondary"`。
- **收件箱**：顶部标题 + 搜索图标 + 「写信」墨黑胶囊；下面一行可横滑的邮箱 `Token`（全部 23、Gmail 6 …）；列表卡左右各留 12px，行高 ≥ 72，左滑归档、右滑标已读（`swipeActions`）。
- **三级栈**：现有 `MobileMailNav` 的「邮箱列表 → 文件夹 → 邮件列表」保留语义与 `history.pushState` 记录（`?m=account&id=` 等），读信页从右推入，左上角「返回」带上一级名字。
- **读信**：内边距 16，主题单独一行，底部固定一个主操作「回复」，其他动作在右上更多菜单。
- **审批**：队列是列表，点开从底部弹出 `BottomSheet`（`snapPoints` 50% / 92%），里面是收件人、一致性提示、全文、「批准并发送」整宽主按钮与「驳回…」；封缄动效同桌面。
- **写信**：`BottomSheet` 全高。
- **邮箱管理**：每个邮箱一行，状态与开关在同一行。
- 触控目标 ≥ 44px（Astryx 列表行在触屏下自动扩到 44）。

---

## 7. 迁移策略：从 Tailwind + Radix（shadcn）渐进换到 Astryx

### 7.1 依赖与安装

| 包 | 版本 | 协议 | 放哪 | 备注 |
|---|---|---|---|---|
| `@astryxdesign/core` | `0.7.16`（锁定） | MIT | `web` dependencies | 依赖 `intl-messageformat`（BSD-3-Clause）→ `@formatjs/*`（MIT）、`tslib`（0BSD，D-21 已放行 web） |
| `@stylexjs/stylex` | `^0.19.2` | MIT | `web` dependencies | core 的 peer；依赖 `styleq`（MIT） |
| `@astryxdesign/theme-neutral` | `0.7.16` | MIT | `web` dependencies | 只作 `extends` 的基底；依赖 `lucide-react`（ISC，已在用） |
| `@astryxdesign/cli` | `0.7.16` | MIT | **不进** `package.json` | 它带进 `@csstools/css-syntax-patches-for-csstree`（MIT-0，不在白名单，也不是 D-19 点名的包），所以只用 `pnpm dlx @astryxdesign/cli@0.7.16 <命令>` 临时跑（同 shadcn 的 `pnpm dlx shadcn@2.3.0` 用法），产物提交进仓库 |

安装命令（M8-R01）：`pnpm --filter @unifold/web add @astryxdesign/core@0.7.16 @astryxdesign/theme-neutral@0.7.16 @stylexjs/stylex@^0.19.2`。`@astryxdesign/core` 的 postinstall 只打印一句「去跑 astryx init」，不联网、不改文件；pnpm 默认不执行未批准脚本也没关系。

**不装 StyleX 编译器**：`@stylexjs/rollup-plugin` 与 `@stylexjs/unplugin` 都依赖 `lightningcss`（MPL-2.0，只在 `mobile/` 放行）。Astryx 组件样式是预编译好的 `astryx.css`，不需要编译器；代价是 `web/` 自己的代码**不能写 `stylex.create`**，也不能 `astryx swizzle`；Astryx 页面模板（模板里带 `stylex.create`）只能当结构参考、照着用组件属性和 CSS 类重写。自写样式用 `className` + 令牌 CSS 变量。

### 7.2 共存期 CSS 层顺序（M8-R02）

Tailwind v3 与 Astryx 同时存在。`web/vite.config.ts` 的虚拟 CSS 改成：

```css
@layer reset, tw-preflight, astryx-base, astryx-theme;
@import "@astryxdesign/core/reset.css";
@import "@astryxdesign/core/astryx.css";
@import "<web/src/themes/unifold/unifold.css>";
@layer tw-preflight { @tailwind base; }
@tailwind components;
@tailwind utilities;   /* 不进层：旧页面的工具类继续赢 */
```

层顺序那一行必须在所有 `@import` 之前；如果 Vite 把 `@import` 提到前面，就拆一个 `layers.css` 先引入（Astryx 迁移文档的做法）。改完先跑「地基冒烟测试」：一个测试页同时渲染 Astryx `Button`/`TextInput`/`ListItem` 与旧 shadcn `Button`，断言都能渲染、角色正确；再在 `make dev` 里人工看一眼两者内边距没被 preflight 吃掉。

同一卡里把旧 shadcn 的 CSS 变量（`--background`、`--accent` 等）的数值换成新配色（瓷底、归一蓝），让还没换装的页面不至于和新页面撞色；`.theme-cream` 保留到 M8-R18a 再删。

### 7.3 根挂载

`App.tsx` 外层加 `AstryxRoot`（新文件）：`<InternationalizationProvider locale={zh-CN|en-US} messages={{'zh-CN': zhCN}}>` + `<Theme theme={unifoldTheme} mode={mode}>`。`mode` 由现有 `useSystemColorScheme` 的结果给出（跟随系统，`.light`/`.dark` 强制时传 `light`/`dark`）；`<html>` 上的 `.dark` 类继续加，旧 Tailwind `dark:` 变体照常工作。语言跟 `useLocale()`。

### 7.4 换装顺序

1. 地基：依赖 + 主题（R01）→ 层顺序 + 根挂载 + 测试垫片（R02）→ 动效工具（R03）。
2. 外壳：导航轨、标题区、头像菜单、手机底栏（R04–R05）。外壳先换，后面每一页都在最终的框里换。
3. 收件箱主路径（用户每天用的）：页面骨架 → 汇流条 → 文件夹菜单与分类 → 列表行 → 工具条 → 读信 → 搜索 → ⌘K（R06–R13）。
4. 写信（R14a–c）。
5. 审批（R15a–c，【必审】）。
6. 验证码、邮箱管理、添加邮箱（R16–R17b）。
7. 设置各面板、登录（R18a–R19）。
8. 手机栈式导航、左滑与审批抽屉（R20–R21）。
9. 清理：删掉不再被引用的 shadcn 组件、Radix 依赖与旧侧栏（R22），总验收（R23）。

每张卡只换自己列出的文件；没换的页面继续用 shadcn，两者可以同屏。

### 7.5 测试选择器与 ARIA 怎么保住

现有 82 个测试文件里，`getByRole` 470 处、`getByText` 288 处、`getByLabelText` 133 处、`getByTestId` 81 处、断言 class 名约 44 处（15 个文件）。规则：

1. **可读名与角色不变**：每个按钮的可读名（`label`/`aria-label`）沿用现有 `t(...)` 文案；Astryx `Button` 的 `label` 就是可见文字，`IconButton` 的 `label` 落到 `aria-label`。原来是 `button` 的仍是 `button`，原来 `aria-pressed` 的继续传 `aria-pressed`（Astryx 组件把多余的 `aria-*` / `data-*` 透传到根元素，文档 styling-basics「Rest Props」）。
2. **`data-testid` 原样带上**：上表列出的 `inbox-page`、`approval-card`、`approval-decision-hint`、`email-sandbox`、`recipient-chip`、`compose-window`、`security-panel-*` 等 40 多个，换装时作为属性直接传给 Astryx 组件。
3. **角色会变的地方提前说明**：Astryx `TabList` 的选中态是 `aria-current="true"` 而不是 `aria-selected`；`List` 是 `role="list"` + `li`；`Switch`/`CheckboxInput` 是原生 `input`（勾选断言改读 `checked`）。哪张卡碰到，就在卡里写明「哪个测试的哪条断言按新角色改」，只改查询方式，不改断言的行为与文案。
4. **class 名断言**：断言旧 Tailwind class（如 `bg-selected`、`font-bold`）的地方，按 M6 6U 的先例可以改写成断言状态（`aria-selected`、`aria-current`、`data-*`），每张卡点名要改的测试文件。
5. **jsdom 垫片**：Astryx 组件可能用到 `matchMedia`、`ResizeObserver`、`IntersectionObserver`、`Element.animate`、`CSS.supports`。R02 新建 `web/src/testing/astryxDomStubs.ts`（只给测试用，不进生产包），在 vitest 的 `setupFiles` 一处引入，不再逐个测试文件加 import。
6. **安全回归测试必须原样通过**：`ThreadSandboxSecurity.test.tsx`、`ApprovalSandboxSecurity.test.tsx`、`EmailSandboxFrame.test.tsx` 一行不改。`EmailSandboxFrame.tsx` 不在任何卡的文件清单里。

### 7.6 风险

- Astryx 是 0.x，补丁版本也可能改 API：锁 `0.7.16`，升级另开卡（`astryx upgrade --from 0.7.16`）。
- 包体：`astryx.css` 0.7.16 实测 292,182 字节，gzip -9 后 42,973 字节（R23 复测整包），单二进制 embed 可接受；按组件入口导入保证 JS 摇树。
- 旧 Tailwind 继续存在：本轮不删 Tailwind，只删 shadcn 组件和 Radix（Q-R7）。

---

## 8. 禁用清单（新版）

- 米色、纸张暖色底；渐变；装饰性玻璃模糊；彩色左/右竖条（>1px）；卡片套卡片（列表卡里的 `List` 不算）。
- 标题上方的小标签（eyebrow）；emoji 当图标（图标只用 lucide，描边 1.75，控件内 16、导航 20）。
- 自写按钮、输入框、卡片、徽章、标签页、开关、提示等同类基础组件（换成 Astryx 后同样适用）。
- `stylex.create`、`astryx swizzle`、Astryx 页面模板直接落地（见 7.1）。
- 加载网络字体、打包字体文件。
- 第 5 节表外的动效。

---

## 9. 待确认（写给主人）

| 编号 | 问题 | 建议默认值 |
|---|---|---|
| Q-R1 | AGENTS.md 铁律 10 写着「组件库定为 shadcn/ui，不再更换」，4A 节写着网页视觉以 `docs/design/web/` 为准。改版要换成 Astryx 并以本文件为准，需要主人新拍板 D-25，并改铁律 10、4A 与根 `DESIGN.md` | 同意，D-25：「网页组件库改为 Astryx（`@astryxdesign/core` 锁 0.7.16），视觉以 `docs/redesign/DESIGN.md` 为准；改版期间 shadcn 与 Astryx 共存，M8-R22 后不再新增 shadcn 组件」 |
| Q-R2 | Astryx CLI 依赖里有 `@csstools/css-syntax-patches-for-csstree`（MIT-0）。是否允许把 CLI 加进 `devDependencies`？ | 不加；只用 `pnpm dlx @astryxdesign/cli@0.7.16` 临时跑主题构建，产物提交 |
| Q-R3 | 不装 StyleX 编译器（依赖 MPL-2.0 的 `lightningcss`），因此不能用 `stylex.create`、swizzle 和带 StyleX 的页面模板。可以接受吗？ | 接受；需要时再单独问是否给 `lightningcss` 开 web 的开发期例外 |
| Q-R4 | 主人说「不要米色」，现有「外观主题：纯白 / 米色」（M6-U07）要去掉米色，换成「跟随系统 / 浅色 / 深色」。localStorage `unifold.web.theme` 旧值 `cream` 按浅色处理 | 同意 |
| Q-R5 | `RecipientInput` 的补全下拉是否换成 Astryx `Tokenizer`？换了能少写代码，但键盘细节（逗号成片、粘贴拆分、Backspace 删片）要逐条核对 | 本轮只换外观（`Token` 收件人片），逻辑不动；`Tokenizer` 另开评估卡 |
| Q-R6 | `List animatedLayout` 在长列表（游标分页加载到几百行）上的开销没实测 | R09 卡内实测；超过 200 行时只对可视行动画 |
| Q-R7 | Tailwind 是否在本轮一并移除？ | 不移除；本轮只删 shadcn 组件与 Radix 依赖，Tailwind 留作布局工具类，以后单独评估 |
| Q-R8 | 侧栏拖拽排序（`sidebar_order`）挪到邮箱管理页，汇流条只按顺序显示、不能直接拖。可以吗？ | 可以；聚合视图顺序在设置「外观」里调 |
| Q-R9 | 「验证码」放进导航轨，是现有 `codes` 视图的快捷入口，不新增 `MainView` | 同意 |
| Q-R10 | 改版卡排在 M7 全部卡之后（M7-B06 发件人规则网页、B07 补全、B08 总数还没做） | 是；R00 前置写「M7 全部合入」 |
