# 里程碑 M8：网页端界面改版（Astryx）

> **执行提示**：每次会话只执行下面的 **1 张**卡，开工前确认该卡「前置」里的卡都已合入 `main`。设计依据是 `docs/redesign/DESIGN.md`（下称「改版稿」），原型在 `docs/redesign/proto/`（`inbox.html`、`approval.html`、`mobile.html`，浏览器直接打开；源码在 `proto/src/`）。**M8-R00 合入前，本里程碑任何一张卡都不得开工**：在那之前 AGENTS.md 铁律 10（只用 shadcn/ui）仍然有效。
>
> **Astryx 怎么引入（每张卡都适用）**：
> - 包名与版本：`@astryxdesign/core@0.7.16`（MIT）、`@astryxdesign/theme-neutral@0.7.16`（MIT，只作主题基底）、`@stylexjs/stylex@^0.19.2`（MIT，core 的 peer）。只在 M8-R01 用 `pnpm --filter @unifold/web add @astryxdesign/core@0.7.16 @astryxdesign/theme-neutral@0.7.16 @stylexjs/stylex@^0.19.2` 安装一次；其他卡不新增依赖。传递依赖 `intl-messageformat`（BSD-3-Clause）、`@formatjs/*`（MIT）、`styleq`（MIT）、`lucide-react`（ISC）在白名单内，`tslib`（0BSD）按 D-21 在 `web/` 放行。
> - **CLI 不进 `package.json`**（它带进 MIT-0 的 `@csstools/css-syntax-patches-for-csstree`，不在白名单）。查组件、构建主题一律用 `pnpm dlx @astryxdesign/cli@0.7.16 <命令>`（下称 `astryx`），例如 `astryx component ListItem`、`astryx docs motion`、`astryx theme build web/src/themes/unifold/unifoldTheme.ts`。
> - 每个组件从自己的入口导入：`import {Button} from '@astryxdesign/core/Button'`。用一个组件前先跑 `astryx component <Name>` 读属性，不要凭记忆写属性名（例：`ListItem` 用 `label=` 不用 children；`MetadataListItem` 的值写在 children；`Text` 的语义是 `type=` 不是 `variant=`）。
> - **不装 StyleX 编译器**（依赖 MPL-2.0 的 `lightningcss`），所以 `web/` 里**禁止** `stylex.create`、`xstyle`、`astryx swizzle`、直接落地 Astryx 页面模板。自写样式用 `className` + 令牌 CSS 变量（`var(--color-accent)`、`var(--spacing-3)`、`var(--duration-medium)` 等），写在本卡列出的 `.css` 文件里。
> - **不加载网络字体**：不要 import `@astryxdesign/theme-neutral/fonts.css`。
> - 待确认事项（Q-R1…Q-R10）见改版稿第 9 节；卡里碰到与之相关的地方照「建议默认值」做，除非 R00 写进 DECISIONS 的结论不同。
>
> **本节通用规矩（每张卡都适用，审计照此检查）**：
> 1. **只改外观与组件，不改对外功能**：接口调用、路由与 URL 参数、`MainView` 取值、文案 key、键盘快捷键、`@unifold/shared` 一律不变；新增文案同时加 `packages/shared/src/i18n/zh-CN.json` 与 `en-US.json`（这两个 `.json` 不计入文件数）。
> 2. **每卡正式代码文件 ≤5 个**：测试文件（`*.test.ts(x)`）、`pnpm-lock.yaml`、`.md` 文档、`astryx theme build` 生成的主题产物（`web/src/themes/unifold/unifold.css`、`unifold.js`、`unifold.d.ts`、`unifold.css.d.ts`、`unifold.variants.d.ts`）不计入。单个 `.ts`/`.tsx` 文件 ≤350 行；超了按业务动作拆（拆出的文件算进 5 个），不申请放宽。
> 3. **测试保持全绿，不删用例**：可读名（按钮文字、`aria-label`）、角色、`data-testid` 原样保留（Astryx 组件会把 `data-*`/`aria-*` 透传到根元素）。只有下面两类断言可以按卡改写，且卡里点名了哪个测试文件：断言旧 Tailwind class 名或旧 DOM 层级的；Astryx 组件角色与旧组件不同的（如 `TabList` 用 `aria-current` 而不是 `aria-selected`、开关勾选改读 `checked`）。改写只换查询方式，不改断言的文案与行为。
> 4. **沙箱安全不降级**：`web/src/components/EmailSandboxFrame.tsx` 不在任何一张卡的文件清单里，不许改；`ThreadSandboxSecurity.test.tsx`、`ApprovalSandboxSecurity.test.tsx`、`EmailSandboxFrame.test.tsx` 一行不改且必须通过。
> 5. **动效照改版稿第 5 节**：时长/曲线只用 `--duration-*`、`--ease-*`；每个自写动效都要有 `prefers-reduced-motion: reduce` 分支；JS 判断用 M8-R03 的 `prefersReducedMotion()`。
> 6. **同步 `CODE_MAP.md`**：新增的导出组件/函数补一行；被换掉的组件条目改写外观说明；删掉的导出从地图删掉。
> 7. **执行者**：卡上标 `Hydrogen`（OpenCode gemini-4-hydrogen）或 `Opus`（难卡）。估时按一次会话写完 + 跑通验收计。
> 8. 每卡标准验收（卡里另有额外命令时一并跑）：`pnpm --filter @unifold/web typecheck && pnpm --filter @unifold/web test && make test && make lint`，全部退出码 0。
> 9. 崩了（测试不过又修不好）就停下输出 `BLOCKED: <原因>`，不要硬改测试。
>
> **顺序**：R00 → R01 → R02 → R03 → R04 → R05 → R06 → R07 → R08 → R09 → R10 → R11 → R12 → R13 → R14a → R14b → R14c → R15a → R15b → R15c → R16 → R17a → R17b → R18a → R18b → R18c → R18d → R18e → R18f → R19 → R20 → R21 → R22 → R23（串行）。

---

## 1. 地基

### M8-R00：拍板落档——Astryx 取代 shadcn、改版稿成为网页视觉依据
* **执行者**：Hydrogen · **估时**：0.5 小时
* **前置**：M7 全部卡已合入 `main`；主人已对改版稿第 9 节 Q-R1…Q-R10 给出答复（原话或「全部按建议默认值」）。没有主人答复就停下 `BLOCKED: 等主人拍板 Q-R1`。
* **要修改的文件**（只有文档）：
  * `docs/QUESTIONS.md`：按模板追加 Q-R1…Q-R10（问题、可选方案、建议默认值照改版稿第 9 节），每条后面写主人的答复与时间。
  * `docs/DECISIONS.md`：追加一行 D-25（照主人答复写：网页组件库改为 Astryx，`@astryxdesign/core` 锁 0.7.16；视觉以 `docs/redesign/DESIGN.md` 为准；CLI 只用 `pnpm dlx`；不装 StyleX 编译器；去掉米色主题；改版期间 shadcn 与 Astryx 共存，M8-R22 之后不再新增 shadcn 组件）。
  * `AGENTS.md`：铁律 10 改为「前端卡遵守 `docs/redesign/DESIGN.md`；只用 Astryx 组件（M8 改版期间尚未换装的页面可继续用 `web/src/components/ui/` 的 shadcn 组件，但不得新增 shadcn 组件），不自写同类基础组件；组件库定为 Astryx」；4A 节「网页前端设计稿」一句改为以 `docs/redesign/` 为准。其余条款一字不动。
  * `DESIGN.md`（仓库根）：开头加一段「自 D-25 起，网页视觉以 `docs/redesign/DESIGN.md` 为准；本文件只对 M8 尚未换装的 shadcn 页面有效，M8-R22 改写」。
  * `CODE_MAP.md`：「一、目录职责」补 `docs/redesign/`（改版稿与原型）一行。
* **验收命令与标准**：
  * 运行：`make test && make lint`
  * 标准：全部通过；`grep -n "D-25" docs/DECISIONS.md` 有结果；`git diff --stat` 只含上面 5 个 `.md`。

### M8-R01：引入 Astryx 依赖与「unifold」主题（只装不用）
* **执行者**：Hydrogen · **估时**：1.5 小时
* **前置**：M8-R00
* **要新建/修改的文件**（正式文件 3 个）：
  * `web/package.json`、`pnpm-lock.yaml`（修改：用卡首命令安装三个包；提交说明逐个写包名、版本、协议，含传递依赖 `intl-messageformat` BSD-3-Clause、`@formatjs/fast-memoize`/`@formatjs/icu-messageformat-parser`/`@formatjs/icu-skeleton-parser` MIT、`styleq` MIT）
  * `web/src/themes/unifold/unifoldTheme.ts`（新建：照抄 `docs/redesign/proto/src/unifoldTheme.ts`，`extends: neutralTheme`；数值不改）
  * `web/src/themes/unifold/unifoldTheme.doc.mjs`（新建：照抄 `docs/redesign/proto/src/unifoldTheme.doc.mjs`）
  * 生成产物（不计数）：在仓库根跑 `pnpm dlx @astryxdesign/cli@0.7.16 theme build web/src/themes/unifold/unifoldTheme.ts`，提交生成的 `unifold.css`、`unifold.js`、`unifold.d.ts`、`unifold.css.d.ts`、`unifold.variants.d.ts`；CODE_MAP 写明「生成物，改主题源后重跑」。
  * `web/src/themes/unifold/unifoldTheme.test.ts`（新建测试：用 `import.meta.glob('./unifold.css', {query: '?raw'})` 读产物，断言含 `--color-accent: light-dark(#1A56B8, #4C86F0)`、`--uf-rail`、`--radius-container: 16px`、`--duration-medium: 280ms`，且不含 `fonts.googleapis.com`）
  * `CODE_MAP.md`：补 `web/src/themes/unifold/`（主题源 + 生成物，构建命令）。
* **不做**：不改 `App.tsx`、`vite.config.ts`，不渲染任何 Astryx 组件（R02 做）。
* **验收命令与标准**：标准验收；另跑 `bash scripts/check-licenses.sh` 通过、`pnpm --filter @unifold/web build` 通过；`grep -n "@astryxdesign/cli" web/package.json` 无结果。

### M8-R02：CSS 层顺序、根挂载 AstryxRoot 与测试垫片（地基冒烟）
* **执行者**：Opus · **估时**：3 小时
* **前置**：M8-R01
* **要新建/修改的文件**（正式文件 4 个）：
  * `web/vite.config.ts`（修改：虚拟 CSS 照改版稿 7.2 加层顺序与三个 import、把 `@tailwind base` 包进 `@layer tw-preflight`；如 Vite 把 `@import` 提到层声明之前，就把层声明放进 `web/src/themes/layers.css` 并最先引入（这个文件算第 5 个）；`:root`/`.dark` 里旧 shadcn 变量的数值换成改版稿 3.1 的新配色（`--background` 用瓷底 `#EEF1F5`、`--card` 白、`--accent`/`--ring` 用归一蓝 `#1A56B8`/`#4C86F0`、`--primary` 墨黑不变），换算成 HSL；vitest 配置加 `test.setupFiles: ['./src/testing/astryxDomStubs.ts']`；文件仍 ≤350 行）
  * `web/src/AstryxRoot.tsx`（新建：`export function AstryxRoot({children})`：`InternationalizationProvider`（`locale` 由 `useLocale()` 映射成 `zh-CN`/`en-US`，`messages={{'zh-CN': zhCN}}`，`zhCN` 来自 `@astryxdesign/core/locales/zh-CN.generated.js`）+ `Theme theme={unifoldTheme} mode={mode}`，`mode` 读 `<html>` 的 `.dark`/`.light` 与 `prefers-color-scheme`（跟随系统时传 `'system'`））
  * `web/src/App.tsx`（修改：`App` 根包一层 `AstryxRoot`；其余不动）
  * `web/src/testing/astryxDomStubs.ts`（新建：仅测试用；按需补 `matchMedia`、`ResizeObserver`、`IntersectionObserver`、`Element.prototype.animate`、`CSS.supports` 的空实现——只补 jsdom 缺的，已存在的不覆盖；现有 `resizeObserverStub.ts` 保留不删）
  * `web/src/AstryxRoot.test.tsx`（新建测试「地基冒烟」：同一棵树里渲染 Astryx `Button label="写信"`、`TextInput label="搜索邮件"`、`List`+`ListItem label="王思远"` 与旧 shadcn `Button`，断言 `getByRole('button', {name: '写信'})`、`getByRole('textbox', {name: '搜索邮件'})`、`getByRole('listitem')` 都在；`data-testid` 透传到根元素；切换语言后 Astryx 自带文案（如 `TextInput hasClear` 的清除按钮名）为中文）
  * `CODE_MAP.md`：补 `AstryxRoot`、`astryxDomStubs`。
* **人工检查**（写进提交说明）：`make dev` 打开收件箱，旧页面无错位；临时页面不提交。
* **验收命令与标准**：标准验收；`pnpm --filter @unifold/web build` 通过，产物里 `astryx-base` 层在 Tailwind 工具类之前。

### M8-R03：动效工具与全局动效样式
* **执行者**：Hydrogen · **估时**：1.5 小时
* **前置**：M8-R02
* **要新建/修改的文件**（正式文件 3 个）：
  * `web/src/lib/motion.ts`（新建：`prefersReducedMotion(): boolean`；`withViewTransition(update: () => void)`：有 `document.startViewTransition` 且不减少动态时调用，否则直接 `update()`；`replayClass(el, className)`：移除→强制回流→加上，供换信/写信窗/新信复用）
  * `web/src/styles/motion.css`（新建：改版稿第 5 节的 keyframes 与类：`uf-reader-in`/`.uf-entering`、`uf-arrive`+`uf-flash`/`.uf-arriving`、`uf-leave`/`.uf-leaving`、`uf-grow`/`.uf-growing`、封缄 `.uf-sealed` 相关、`uf-tick`；统一的 `@media (prefers-reduced-motion: reduce)` 分支；值全部用令牌；照 `docs/redesign/proto/src/proto.css` 的动效段改名落地，布局段不搬）
  * `web/src/App.tsx`（修改：引入 `./styles/motion.css`）
  * `web/src/lib/motion.test.ts`（新建测试：`matchMedia` 返回 reduce 时 `prefersReducedMotion()` 为真且 `withViewTransition` 不调 `startViewTransition`；不支持时直接执行；`replayClass` 重复调用后类仍在）
  * `CODE_MAP.md`：补 `web/src/lib/motion.ts` 三个函数与 `motion.css`。
* **验收命令与标准**：标准验收。

## 2. 外壳

### M8-R04：桌面外壳——钴蓝导航轨与标题区
* **执行者**：Hydrogen · **估时**：3 小时
* **前置**：M8-R03
* **设计稿**：改版稿 2.1；`docs/redesign/proto/inbox.html` 左侧导航轨与第一行。
* **要新建/修改的文件**（正式文件 4 个）：
  * `web/src/components/shell/AppRail.tsx`（新建：`AppRail({view, onNavigate, pendingCount, onPickCodes, user})`：嵌套 `Theme mode="dark"` 的 76px 竖条（底色 `var(--uf-rail)`），`BrandLogo` 的 ondark 标、5 个入口（收件箱/待审批/验证码/邮箱/设置，`IconButton` + `Text` 标签，当前项 `variant="secondary"`），待审批 `Badge variant="warning"`；每个入口保留现在的 `aria-pressed` 与可读名 `t('nav.*')`；「验证码」入口调用 `setMailSelection` 到 `codes` 视图并切到 `inbox`，可读名用新文案 key `nav.codes`）
  * `web/src/components/shell/AppUserMenu.tsx`（新建：从 `App.tsx` 搬出 `UserMenu`，改用 `Avatar` + Astryx `DropdownMenu`；菜单项：设置、界面语言（子菜单）、新信通知、安装 App、退出；现有 `DeviceTools` 的功能挪进菜单，`InstallAppButton`/`useNewMailNotifications` 逻辑复用不改）
  * `web/src/components/BrandLogo.tsx`（修改：加 `tone?: 'auto' | 'ondark'`，`ondark` 时用 `/brand/mark-ondark.svg`；默认行为不变）
  * `web/src/App.tsx`（修改：桌面 `aside` 换成 `AppRail`；去掉 52px 顶栏，`MasterKeyWarningBanner` 改放主区最上方；`UserMenu` 改用 `AppUserMenu`；文件行数下降）
  * `web/src/AppNavigation.test.tsx`、`web/src/components/BrandLogo.test.tsx`（只在断言旧 class 或旧顶栏层级的地方按新结构改写查询；导航可读名、`aria-pressed`、URL 行为断言不改）
  * `CODE_MAP.md`：`App.tsx` 条目改写外壳说明，补 `AppRail`、`AppUserMenu`。
* **验收命令与标准**：标准验收；`grep -n "lg:grid-cols-\[288px" web/src/App.tsx` 无结果。

### M8-R05：手机外壳——底部导航栏换装
* **执行者**：Hydrogen · **估时**：1.5 小时
* **前置**：M8-R04
* **设计稿**：改版稿第 6 节；`docs/redesign/proto/mobile.html` 底栏。
* **要修改的文件**（正式文件 2 个）：
  * `web/src/components/MobileShell.tsx`（修改：`MobileTabBar` 用 `HStack` + `IconButton` + `Text` 重做，选中项 `variant="secondary"`，待审批 `Badge`，高 56 + `env(safe-area-inset-bottom)`；`DeviceTools` 的 `layout="settings"` 分支外观换成 Astryx `Switch`/`Button`；导出名不变）
  * `web/src/App.tsx`（修改：手机顶栏去掉，只保留内容区与底栏）
  * `web/src/components/MobileShell.test.tsx`（只改断言旧 class 的查询）
  * `CODE_MAP.md`：`MobileShell` 条目补外观说明。
* **验收命令与标准**：标准验收。

## 3. 收件箱主路径

### M8-R06：收件箱页面骨架——两张卡并排、加载与空状态
* **执行者**：Hydrogen · **估时**：2.5 小时
* **前置**：M8-R05
* **设计稿**：改版稿 2.1、2.2「统一收件箱」行；`proto/inbox.html`。
* **要新建/修改的文件**（正式文件 3 个）：
  * `web/src/pages/InboxPage.tsx`（修改：桌面布局改为「标题行 + 汇流条挂载点 + 列表卡（452，≥1024 且 <1280 时 380）+ 阅读卡」，两张都是 Astryx `Card padding={0}`，瓷底由外壳给；邮箱加载 `Skeleton`、没有邮箱与未选中邮件用 `EmptyState`（文案沿用现有 key）；暂时把现有 `Sidebar` 仍挂在列表卡左侧不删（R07 换掉）；文件 ≤350 行，超了把标题行拆到下一个文件）
  * `web/src/components/mail/InboxHeader.tsx`（新建：`Heading level={1}` 标题 + 导词（`第 {from}–{to} 封，共 {total} 封 · {unread} 封未读`，数字 `hasTabularNumbers`，总数用 M7-B08 的真实总数）+ 搜索挂载点 + `Button variant="ink"`「写信」（调用现有 `useCompose().openCompose`））
  * `web/src/styles/inbox.css`（新建：两卡布局、宽度断点、阅读卡内容列 ≤760 与正文 ≤68ch；只用令牌变量）
  * `web/src/pages/InboxLayout.test.tsx`、`web/src/pages/InboxPage.test.tsx`（只改断言旧宽度 class 的查询）
  * `CODE_MAP.md`：`InboxPage` 条目改写，补 `InboxHeader`。
* **验收命令与标准**：标准验收。

### M8-R07：邮箱汇流条（MailboxStrip）取代侧栏「我的邮箱」
* **执行者**：Hydrogen · **估时**：2.5 小时
* **前置**：M8-R06
* **设计稿**：改版稿 2.1、第 4 节「侧栏…我的邮箱」行；`proto/inbox.html` 第二行。
* **要新建/修改的文件**（正式文件 3 个）：
  * `web/src/components/mail/MailboxStrip.tsx`（新建：`TabList` + `Tab`：第一项「全部邮箱」，其余每个邮箱一项，`icon` 为 `ProviderIcon size={16}`，`endContent` 为未读 `Badge`；顺序用 `useSidebarOrder` 的 `applyOrder`；放不下时 `OverflowList` 收进 `MoreMenu`；同步失败或 `auth_error` 的邮箱挂 `StatusDot variant="warning"`/`"error"` 并带文字说明；选中写 `setMailSelection`（复用 `useMailSelection`，URL 参数 `box`/`role`/`fid` 不变）；切换时用 `withViewTransition`；每个 `Tab` 保留现有侧栏邮箱行的可读名与刷新动作（刷新进 `MoreMenu`））
  * `web/src/pages/InboxPage.tsx`（修改：挂 `MailboxStrip`，桌面不再挂 `Sidebar`；手机路径不动）
  * `web/src/App.tsx`（修改：不再挂 `MailNavPanel`）
  * `web/src/components/mail/MailboxStrip.test.tsx`（新建：渲染 3 个邮箱 → 4 个 tab；点第二个后 `setMailSelection` 收到对应 `accountId`；当前项 `aria-current="true"`；`auth_error` 邮箱有「授权失效」文字；顺序跟随 `sidebar_order`）
  * `web/src/pages/InboxI18n.test.tsx`、`web/src/AppNavigation.test.tsx`（只把查询侧栏邮箱行的地方改为查汇流条 tab，按可读名查）
  * `CODE_MAP.md`：补 `MailboxStrip`；`MailNavPanel`、`Sidebar` 条目注明「桌面已不挂载，R22 删除」。
* **不做**：`Sidebar.tsx`、`MailNavPanel.tsx` 及其测试本卡不删不改。
* **验收命令与标准**：标准验收。

### M8-R08：文件夹下拉（FolderMenu）与智能分类分段控件
* **执行者**：Hydrogen · **估时**：2.5 小时
* **前置**：M8-R07
* **要新建/修改的文件**（正式文件 3 个）：
  * `web/src/components/mail/FolderMenu.tsx`（新建：标题旁「收件箱 ▾」，Astryx `DropdownMenu`：全部邮箱时列 `AGGREGATE_VIEWS`（顺序跟 `sidebar_order`，`codes` 除外），单邮箱时用 `splitFolderTabs`/`folderDisplayNames`/`folderLabel` 列主文件夹 + 「更多」分组；选中项 `DropdownMenuRadioItem`；选中写 `setMailSelection`）
  * `web/src/components/mail/SmartFilter.tsx`（新建：列表卡顶 `SegmentedControl`：全部/重要/账单/推广/验证码，对应 `SMART_CATEGORIES` 与 `codes` 视图；未配置 AI 时下方 `Banner status="info"`「AI 分类未开启」+「去设置」（跳 `security` 的 `ai` 标签））
  * `web/src/components/mail/InboxHeader.tsx`（修改：标题换成 `FolderMenu`）
  * `web/src/pages/InboxPage.tsx`（修改：列表卡顶挂 `SmartFilter`；单邮箱时不再渲染横向 `FolderTabs`）
  * `web/src/components/mail/FolderMenu.test.tsx`、`web/src/components/mail/SmartFilter.test.tsx`（新建：选项顺序、选中写入、未配置 AI 提示）
  * `web/src/components/FolderTabs.test.tsx`（不改；`FolderTabs.tsx` 的纯函数继续被复用）
  * `CODE_MAP.md`：补两个组件；`FolderTabs` 条目注明组件已不挂载、纯函数仍在用。
* **验收命令与标准**：标准验收。

### M8-R09：邮件列表行换成 Astryx List，选中、新信插入与移除动效
* **执行者**：Opus · **估时**：3.5 小时
* **前置**：M8-R08
* **设计稿**：改版稿第 4 节「邮件列表」行、第 5 节「列表选中」「新信到达」「归档」；`proto/inbox.html`（3 秒后新信插入，按 `e` 归档，`j`/`k` 换信）。
* **要新建/修改的文件**（正式文件 3 个）：
  * `web/src/components/mail/MailRow.tsx`（新建：单行 `ListItem`：`itemKey`=邮件 id，`startContent`=`Avatar name` + `status` 槽放收件邮箱的 `ProviderIcon size={12}`（白底圆托），`label`=发件人（未读 `weight="semibold"`）+ AI 分类 `Token size="sm"`（重要 blue/账单 green/推广 orange/验证码 purple），`description`=主题 + 摘要（各一行省略），`endContent`=时间（`hasTabularNumbers`，沿用 `relativeTime`）+ 附件图标 + 未读 `StatusDot variant="accent" label="未读"`（保留 `data-testid="unread-dot"`）；会话封数用 `Token`；`isSelected`）
  * `web/src/components/MessageList.tsx`（修改：`List hasDividers edge="bleed" animatedLayout={useAnimatedLayout(...)}` + `MailRow`；新到的行（比上次渲染多出的 id）加 `.uf-arriving`；被移除的行由 `animatedLayout` 收起；列表 > 200 行时不传 `animatedLayout`；加载 `Skeleton index`、空状态 `EmptyState`；游标分页、去重、`location-pill` 等现有行为与 testid 不变；≤350 行）
  * `web/src/styles/inbox.css`（修改：行最小高 76、服务商小标白托、选中底色过渡）
  * `web/src/components/MessageList.test.tsx`、`web/src/components/MailListI18n.test.tsx`（只改断言旧 class（`bg-selected`、`font-bold`）的地方为断言 `aria-selected`/`aria-current` 或 `data-*`；文案与行为断言不改）
  * `web/src/components/mail/MailRow.test.tsx`（新建：未读加粗与未读点、服务商小标、分类标签文字、选中态、附件图标可读名）
  * `CODE_MAP.md`：`MessageList` 条目改写外观，补 `MailRow`。
* **额外检查**：在提交说明里写清 300 行列表下滚动与插入是否掉帧（Chrome Performance 面板，`make dev`）。
* **验收命令与标准**：标准验收。

### M8-R10：整理工具条换装
* **执行者**：Hydrogen · **估时**：2 小时
* **前置**：M8-R09
* **要修改的文件**（正式文件 2 个）：
  * `web/src/components/ActionToolbar.tsx`（修改：`Toolbar` + `IconButton`（`tooltip` 写「归档 · E」等，`label` 沿用现有 `aria-label`）+ `CheckboxInput`（全选）+ `DropdownMenu`（移动到，按邮箱分组、跨邮箱禁用提示不变）+ `AlertDialog`（永久删除，`actionVariant="destructive"`）；错误提示 `Banner status="error"`；快捷键 e/#/r/s 不变；`selected-count` testid 保留）
  * `web/src/styles/inbox.css`（修改：工具条吸顶）
  * `web/src/components/ActionToolbar.test.tsx`（勾选断言按 Astryx `CheckboxInput` 改读 `checked`；其余不改）
  * `CODE_MAP.md`：`ActionToolbar` 条目改写外观。
* **验收命令与标准**：标准验收。

### M8-R11：读信卡换装与换信动效【必审】
* **执行者**：Opus · **估时**：3.5 小时
* **前置**：M8-R10
* **设计稿**：改版稿 2.2「读信」、第 4 节、第 5 节「换信」；`proto/inbox.html` 右卡。
* **要修改的文件**（正式文件 4 个）：
  * `web/src/components/ThreadReader.tsx`（修改：吸顶工具条、标签行（AI 分类 + 封数 `Token`）、`Heading level={2}` 主题、历史邮件 `Collapsible`（折叠时一行：头像、发件人、摘要、时间）、每封发件人头（`Avatar` + 名字 + `Text type="code"` 地址 + 收件邮箱说明 + 时间）、附件 `Token onClick` 下载（保留 `attachment-card` testid 与下载链接）；加载 `Skeleton`，失败 `Banner status="error"` + 重试；换会话时对正文容器调用 `replayClass(el, 'uf-entering')`；HTML 正文仍只经 `EmailSandboxFrame`，传参不变；≤350 行，超了把发件人头拆成 `components/mail/MessageHeader.tsx`（算进本卡文件数））
  * `web/src/components/ReplyActions.tsx`（修改：回复 `secondary`、回复全部/转发 `ghost`，窄屏 `IconButton`；`reader-actions` testid 保留）
  * `web/src/components/TranslatePanel.tsx`（修改：翻译按钮、错误提示换 Astryx `Button`/`Banner`）
  * `web/src/components/TranslatedView.tsx`（修改：窄屏原文/译文 `SegmentedControl`）
  * `web/src/components/ThreadReader.test.tsx`、`web/src/components/MailReaderI18n.test.tsx`、`web/src/components/TranslatePanel.test.tsx`、`web/src/components/TranslatedView.test.tsx`（只改旧 class / 旧层级查询）
  * `CODE_MAP.md`：`ThreadReader`、`ReplyActions`、翻译条目改写外观。
* **安全要求（审计逐条核对）**：`EmailSandboxFrame.tsx` 未改；`ThreadSandboxSecurity.test.tsx` 未改且通过；正文没有任何路径绕过沙箱直接 `dangerouslySetInnerHTML`。
* **验收命令与标准**：标准验收。

### M8-R12：搜索框换装
* **执行者**：Hydrogen · **估时**：1.5 小时
* **前置**：M8-R11
* **要修改的文件**（正式文件 2 个）：
  * `web/src/components/SearchBar.tsx`（修改：`TextInput startIcon={Search} hasClear isLabelHidden`（`label` 用现有可读名）+ `Kbd keys="mod+k"` + `CheckboxInput`「只看未读」+ 远端穿透 `Button variant="ghost" size="sm"`（只在无结果时出现，逻辑不变））
  * `web/src/components/mail/InboxHeader.tsx`（修改：搜索挂载点放 `SearchBar`；搜索中标题显示「搜索：{q}」、导词显示本地条数）
  * `web/src/components/SearchBar.test.tsx`（只改勾选断言读 `checked`、清除按钮按新可读名查）
  * `CODE_MAP.md`：`SearchBar` 条目改写外观。
* **验收命令与标准**：标准验收。

### M8-R13：⌘K 命令面板
* **执行者**：Hydrogen · **估时**：2.5 小时
* **前置**：M8-R12
* **要新建/修改的文件**（正式文件 3 个）：
  * `web/src/components/shell/CommandMenu.tsx`（新建：Astryx `CommandPalette`；`mod+k` 打开（输入框里也生效，Esc 关）；分组：跳转（收件箱/待审批/验证码/邮箱/设置）、切换邮箱（列出邮箱，选中写 `setMailSelection`）、动作（写信）、搜索（把当前输入当关键词交给 `SearchBar` 的提交）；只调用已有函数，不新增接口）
  * `web/src/App.tsx`（修改：挂 `CommandMenu`）
  * `web/src/components/SearchBar.tsx`（修改：导出一个触发搜索的回调或用现有 store，供命令面板调用；行为不变）
  * `web/src/components/shell/CommandMenu.test.tsx`（新建：`ctrl+k` 打开、输入「待审」回车切到 approvals、选邮箱后 selection 改变、Esc 关闭后焦点回到触发前元素）
  * `CODE_MAP.md`：补 `CommandMenu`。
* **验收命令与标准**：标准验收。

## 4. 写信

### M8-R14a：写信窗外框与字段
* **执行者**：Hydrogen · **估时**：2.5 小时
* **前置**：M8-R13
* **设计稿**：改版稿 2.2「写信」、第 5 节「写信窗」；`proto/inbox.html` 点「写信」。
* **要修改的文件**（正式文件 3 个）：
  * `web/src/components/ComposeWindow.tsx`（修改：宽屏 `Card elevation="high"` 浮动 520 宽、最小化成标题条、展开成右侧整栏（现有三态不变），打开时 `replayClass(el, 'uf-growing')`；手机改用 Astryx `BottomSheet`（替换 `ui/sheet`，`compose-sheet` testid 保留）；发件邮箱 `Selector`（`renderOption` 带 `ProviderIcon`，只列非 receive_only，回退提示不变）；主题 `TextInput`；抄送/密送默认收起；自动保存状态 `Text type="supporting"`；`compose-window` testid 保留；≤350 行，超了把头部拆成 `components/compose/ComposeHeader.tsx`）
  * `web/src/components/SendApprovalFields.tsx`（修改：`Switch`/`CheckboxInput` + 说明文字）
  * `web/src/styles/compose.css`（新建：浮动定位与最小化条）
  * `web/src/components/ComposeWindow.test.tsx`、`web/src/components/ComposeWindowSend.test.tsx`、`web/src/components/ComposeEntry.test.tsx`（只改 `Select` → `Selector` 的交互查询与旧 class 查询）
  * `CODE_MAP.md`：`ComposeWindow` 条目改写外观。
* **验收命令与标准**：标准验收。

### M8-R14b：收件人输入换装（逻辑不动）
* **执行者**：Hydrogen · **估时**：2 小时
* **前置**：M8-R14a
* **要修改的文件**（正式文件 1 个）：
  * `web/src/components/RecipientInput.tsx`（修改：收件人片换成 Astryx `Token`（`onRemove`，非法地址 `color="red"`，`recipient-chip` testid 保留），外框照 `TextInput` 观感（边框 `var(--color-border-emphasized)`、圆角 `var(--radius-element)`、错误时 `var(--color-error)`）；输入、回车/逗号/失焦成片、Backspace 删片、粘贴拆分、补全 `combobox`/`listbox` 与键盘行为一律不改（Q-R5））
  * `web/src/components/RecipientInput.test.tsx`（只改断言旧 `Badge` class 的查询）
  * `CODE_MAP.md`：`RecipientInput` 条目改写外观。
* **验收命令与标准**：标准验收。

### M8-R14c：富文本工具栏、附件卡与草稿区换装
* **执行者**：Hydrogen · **估时**：2 小时
* **前置**：M8-R14b
* **要修改的文件**（正式文件 3 个）：
  * `web/src/components/RichTextEditor.tsx`（修改：工具栏换 `ToggleButtonGroup` + `ToggleButton`（`aria-pressed` 保留，单 Tab 停靠点与方向键行为保留）；编辑区与粘贴清洗不动）
  * `web/src/components/ComposeAttachments.tsx`（修改：每个附件 `Thumbnail`（`onRemove`、`isLoading`）+ `ProgressBar`；上限常量与提示文案不变；`compose-attachments` testid 保留）
  * `web/src/components/DraftsSection.tsx`（修改：`List` + `ListItem`，删除确认 `AlertDialog`；`drafts-section`、`draft-row-*`、`delete-draft-*` testid 保留）
  * `web/src/components/RichTextEditor.test.tsx`、`web/src/components/DraftsSection.test.tsx`（只改旧 class 查询）
  * `CODE_MAP.md`：三个条目改写外观。
* **验收命令与标准**：标准验收。

## 5. 审批

### M8-R15a：审批页框架与队列
* **执行者**：Hydrogen · **估时**：2.5 小时
* **前置**：M8-R14c
* **设计稿**：改版稿 2.2「待审批」；`proto/approval.html`。
* **要修改的文件**（正式文件 3 个）：
  * `web/src/pages/ApprovalsPage.tsx`（修改：标题行 `Heading` + 导词「{n} 封等你确认 · 今天已批准 {a} 封、驳回 {r} 封」（只用列表已有数据统计；拿不到就只写第一句）+ 状态 `SegmentedControl`；左队列卡 340（`List` + `ListItem`：主题、`令牌名 → 收件人`、时间、状态 `Token`），右侧放选中单的 `ApprovalCard`；`approvals-page`/`approvals-empty`/`approvals-loading` testid 保留；空 `EmptyState`）
  * `web/src/pages/ApprovalStatusFilter.tsx`（修改：换 `SegmentedControl`，取值不变）
  * `web/src/styles/approval.css`（新建：队列宽度、两栏镜像布局）
  * `web/src/pages/ApprovalsPage.test.tsx`、`web/src/pages/ApprovalsHistory.test.tsx`、`web/src/pages/ApprovalsI18n.test.tsx`（只改旧 class / 旧筛选按钮的查询）
  * `CODE_MAP.md`：审批页条目改写外观。
* **验收命令与标准**：标准验收。

### M8-R15b：审批单两栏镜像、决策栏与封缄动效【必审】
* **执行者**：Opus · **估时**：3.5 小时
* **前置**：M8-R15a
* **设计稿**：改版稿第 5 节「批准发信（焦点动效）」；`proto/approval.html` 点「批准并发送」（或 ⌘/Ctrl+Enter）。
* **要修改的文件**（正式文件 3 个）：
  * `web/src/pages/ApprovalCard.tsx`（修改：左栏——审批单带 `in_reply_to_message_id` 时显示「它回复的是这封信」（用现有读信接口取标题、发件人、纯文本前几段，次要色），否则只显示令牌信息；令牌信息用 `MetadataList`（令牌名 + 权限 `Token`、可用邮箱、今天已发 x / 上限、提交时间）；右栏——`MetadataList`（发件/收件/抄送/主题）、正文一致性 `Banner`（一致 `success`；不一致 `error`，批准按钮禁用并写原因，`approval-card-mismatch`/`approval-body-mismatch` testid 保留）、全文（`ApprovalFullBody`）、底部吸住的决策栏：说明文字（`approval-decision-hint`）+「驳回…」（`AlertDialog` 二次确认）+「批准并发送」`Button variant="primary" isLoading`；⌘/Ctrl+Enter 等同点击批准；接口回 202 后给卡片加 `.uf-sealed` 播封缄，状态 `Token`（`approval-status`）随 SSE 变「发送中 → 已发送 / 发送失败」，失败去掉 `.uf-sealed` 并显示 `Banner status="error"`；现有读完确认（`approval-read-confirm`）、防误触与禁用原因逻辑不变；≤350 行，超了把决策栏拆成 `pages/ApprovalDecisionBar.tsx`（算进本卡））
  * `web/src/components/ApprovalFullBody.tsx`（修改：外框换 `Card`/`Skeleton`；沙箱调用不变；`approval-full-body`、`approval-full-body-loading`、`approval-body-text` testid 保留）
  * `web/src/styles/approval.css`（修改：封缄用到的 SVG 尺寸与位置）
  * `web/src/pages/ApprovalCard.test.tsx`（只改旧 class 查询；新增一条：批准成功后卡片带 `uf-sealed` 类，`matchMedia` 为 reduce 时同样带该类、状态文字正确）
  * `CODE_MAP.md`：`ApprovalCard`、`ApprovalFullBody` 条目改写外观。
* **安全要求（审计逐条核对）**：`ApprovalSandboxSecurity.test.tsx` 未改且通过；批准仍只走 `POST /api/v1/approvals/{id}/approve`；Agent 令牌仍不能批准（前端不新增任何绕过入口）；`bodiesDiffer` 为真时前端按钮禁用、后端 409 仍是最终防线。
* **验收命令与标准**：标准验收。

### M8-R15c：待审批提醒——收件箱提示条与全局 Toast
* **执行者**：Hydrogen · **估时**：2 小时
* **前置**：M8-R15b
* **要修改的文件**（正式文件 3 个）：
  * `web/src/components/ApprovalToastBanner.tsx`（修改：在收件箱视图时不浮动，改为向列表卡顶部挂载点渲染 `Banner status="warning" container="section"`（标题「「{令牌名}」有 {n} 封外发邮件等你批准」，说明一句，`endContent`「去审批」）；在其他视图时用 Astryx `Toast`；`approval-toast*` testid、计数、预览、错误逻辑保留；数量变化时数字加 `.uf-ticking`）
  * `web/src/pages/InboxPage.tsx`（修改：列表卡顶部给提示条留挂载点）
  * `web/src/components/ui/sonner.tsx` 不动；`web/src/App.tsx`（修改：如 sonner 的 `Toaster` 只剩审批在用，换成 Astryx Toast 的容器；还有别处在用就不动并在提交说明写明）
  * `web/src/components/ApprovalToastBanner.test.tsx`（只改旧层级查询）
  * `CODE_MAP.md`：`ApprovalToastBanner` 条目改写。
* **验收命令与标准**：标准验收。

## 6. 验证码与邮箱

### M8-R16：验证码视图换装
* **执行者**：Hydrogen · **估时**：1.5 小时
* **前置**：M8-R15c
* **要修改的文件**（正式文件 1 个）：
  * `web/src/components/VerificationCodesView.tsx`（修改：`Grid columns={{minWidth: 280}}` + `Card`；验证码 `Text type="code" size="2xl" hasTabularNumbers`、复制 `Button`（复制后 `label` 变「已复制」1.5 秒）、`Timestamp format="relative"`、「AI 识别」`Token`、跳原信 `Button variant="ghost"`；空 `EmptyState`；行为不变）
  * `web/src/components/VerificationCodesView.test.tsx`（只改旧 class 查询）
  * `CODE_MAP.md`：条目改写外观。
* **验收命令与标准**：标准验收。

### M8-R17a：邮箱管理页换装（含排序挪入）
* **执行者**：Hydrogen · **估时**：2.5 小时
* **前置**：M8-R16
* **设计稿**：改版稿 2.2「邮箱管理」；`proto/mobile.html` 第三屏。
* **要修改的文件**（正式文件 2 个）：
  * `web/src/pages/AccountsPage.tsx`（修改：单列 `Card` + `List`：每行 `ProviderIcon size={32}`、地址 `Text type="code"`、`StatusDot` + 同步说明（IMAP/SMTP 状态、上次同步 `Timestamp`）、同步 `Switch`、`MoreMenu`（编辑、改授权码、删除（`AlertDialog`））；右上「添加邮箱」；行可拖拽排序（复用 `SortableList` 与 `useSidebarOrder`，顺序即汇流条顺序，Q-R8）；`accounts-page` testid 保留；≤350 行，超了把单行拆成 `components/accounts/AccountRow.tsx`）
  * `web/src/components/OAuth2ReturnNotice.tsx`（修改：换 `Banner`）
  * `web/src/pages/AccountsPage.test.tsx`、`web/src/pages/AccountsI18n.test.tsx`、`web/src/components/OAuth2ReturnNotice.test.tsx`（`Switch` 断言读 `checked`、旧 class 查询改写）
  * `CODE_MAP.md`：条目改写；`useSidebarOrder` 条目补「排序入口在邮箱管理页」。
* **验收命令与标准**：标准验收。

### M8-R17b：添加邮箱向导换装
* **执行者**：Hydrogen · **估时**：2.5 小时
* **前置**：M8-R17a
* **要修改的文件**（正式文件 4 个）：
  * `web/src/components/AddAccountModal.tsx`（修改：Astryx `Dialog width={560}` + `DialogHeader` + `Stepper`（地址 → 服务器 → 测试连接）；步骤逻辑、自动探测、「推测」标记、测试超时文案不变）
  * `web/src/components/AddAccountModalServerFields.tsx`（修改：`TextInput`、`NumberInput`（端口）、`Selector`（加密方式））
  * `web/src/components/AddAccountModalStep3.tsx`（修改：测试结果 `Banner`，失败步骤说明不变）
  * `web/src/components/AddAccountOAuthButtons.tsx`（修改：`Button`；`oauth2-buttons` testid 保留）
  * `web/src/components/AddAccountModalStep3.test.tsx`、`web/src/components/AddAccountOAuthButtons.test.tsx`、`web/src/components/SecurityTabsI18n.test.tsx`（`Select` → `Selector` 交互查询、旧 class 查询改写）
  * `CODE_MAP.md`：条目改写外观。
* **验收命令与标准**：标准验收。

## 7. 设置与登录

### M8-R18a：设置页框架与「外观」（去掉米色）
* **执行者**：Hydrogen · **估时**：2.5 小时
* **前置**：M8-R17b
* **要修改的文件**（正式文件 4 个）：
  * `web/src/components/SecuritySettingsTabs.tsx`（修改：左侧分区 `List`（`isSelected` 表示当前分区，键盘上下切换）+ 右侧 `Section`；分区 id 与 URL `tab` 参数不变，新增「外观」分区 id `appearance`（只在前端）；`security-panel-*` testid 保留）
  * `web/src/components/ThemePicker.tsx`（修改：改为 `SegmentedControl`：跟随系统 / 浅色 / 深色，存 `unifold.web.theme`（值 `system`/`light`/`dark`，旧值 `white`/`cream` 读成 `light`）；`applyLightTheme` 改为给 `<html>` 加 `.light`/`.dark` 或都不加；导出名保留，语义按 Q-R4 改）
  * `web/vite.config.ts`（修改：删掉 `.theme-cream` 变量块与启动内联脚本里的米色分支，内联脚本改为读新取值）
  * `web/src/AstryxRoot.tsx`（修改：`mode` 跟随 `ThemePicker` 的取值）
  * `web/src/components/ThemePicker.test.tsx`、`web/src/components/SecuritySettingsTabs.test.tsx`（米色相关断言按 Q-R4 改写为新三档；其余只改旧 class 查询）
  * `CODE_MAP.md`：`ThemePicker` 条目改写；DESIGN.md（根）「深浅色用法」一段在 R22 改。
* **验收命令与标准**：标准验收；`grep -rn "theme-cream" web/src web/vite.config.ts` 无结果。

### M8-R18b：账户与安全面板换装
* **执行者**：Hydrogen · **估时**：2 小时
* **前置**：M8-R18a
* **要修改的文件**（正式文件 3 个）：
  * `web/src/pages/SecuritySettingsPage.tsx`（修改：两步验证区块、恢复码、主密钥提醒换 `Card`/`Banner`/`Button`/`TextInput`；`device-settings-slot` testid 保留）
  * `web/src/components/PasswordSessionPanel.tsx`（修改：`TextInput type="password"`、`Button`、「登出所有设备」`AlertDialog`）
  * `web/src/components/UsernameChangePanel.tsx`（修改：同上）
  * `web/src/pages/SecuritySettingsPage.test.tsx`、`web/src/components/PasswordSessionPanel.test.tsx`、`web/src/components/UsernameChangePanel.test.tsx`（只改旧 class 查询）
  * `CODE_MAP.md`：三个条目改写外观。
* **验收命令与标准**：标准验收。

### M8-R18c：AI 设置面板换装（一）——总面板、配置列表、重新分类
* **执行者**：Hydrogen · **估时**：2.5 小时
* **前置**：M8-R18b
* **要修改的文件**（正式文件 3 个）：
  * `web/src/components/AISettingsPanel.tsx`（修改：`Card` + `Switch` + 今日用量 `Text hasTabularNumbers`）
  * `web/src/components/AIProfileList.tsx`（修改：`List` + `ListItem`（当前使用 `Token color="blue"`）+ `MoreMenu`（测试、复制到另一组、删除 `AlertDialog`））
  * `web/src/components/AIReclassifyPanel.tsx`（修改：`ProgressBar` + `Button`）
  * `web/src/components/AISettingsPanel.test.tsx`、`web/src/components/AIProfileList.test.tsx`、`web/src/components/AIReclassifyPanel.test.tsx`（只改旧 class / 旧菜单查询）
  * `CODE_MAP.md`：三个条目改写外观。
* **验收命令与标准**：标准验收。

### M8-R18d：AI 设置面板换装（二）——新增/编辑配置弹窗、服务商与模型选择
* **执行者**：Hydrogen · **估时**：2.5 小时
* **前置**：M8-R18c
* **要修改的文件**（正式文件 3 个）：
  * `web/src/components/AIProfileDialog.tsx`（修改：`Dialog` + `FormLayout` + `TextInput`（key 用 `type="password"`）+ `Banner`（测试结果））
  * `web/src/components/AIProviderPicker.tsx`（修改：`Selector hasSearch`，自定义接口项保留）
  * `web/src/components/ModelPickerDialog.tsx`（修改：`Dialog` + `Selector hasSearch` 或 `List`，目录兜底逻辑不变）
  * `web/src/components/AIProfileDialog.test.tsx`、`web/src/components/AIProviderPicker.test.tsx`、`web/src/components/ModelPickerDialog.test.tsx`（`Select`/`Command` → `Selector` 交互查询改写）
  * `CODE_MAP.md`：条目改写外观。
* **验收命令与标准**：标准验收。

### M8-R18e：Agent 令牌页与创建弹窗换装
* **执行者**：Hydrogen · **估时**：2.5 小时
* **前置**：M8-R18d
* **要修改的文件**（正式文件 3 个）：
  * `web/src/pages/AgentTokensPage.tsx`（修改：Astryx `Table`（名称、权限、可用邮箱、免确认/每日上限、最近使用、操作 `MoreMenu`），手机按 `Table` 窄屏行为；吊销 `AlertDialog`；`agent-token-row` testid 保留）
  * `web/src/components/CreateTokenModal.tsx`（修改：`Dialog` + `RadioList`（read/organize/send）+ `CheckboxList`（邮箱白名单）+ `Switch`（免确认）+ `NumberInput`（每日上限）；明文令牌只显示一次的逻辑与 `mcp-token-plaintext` testid 不变）
  * `web/src/components/McpConfigSnippetModal.tsx`（修改：`Dialog` + `CodeBlock`（自带复制）；`mcp-config-snippet` testid 保留）
  * `web/src/pages/AgentTokensPage.test.tsx`、`web/src/pages/AgentTokensI18n.test.tsx`、`web/src/pages/AgentTokensCreateFlow.test.tsx`、`web/src/components/CreateTokenModal.test.tsx`、`web/src/components/CreateTokenSubmit.test.tsx`、`web/src/components/McpConfigSnippetModal.test.tsx`（勾选断言读 `checked`、表格行查询按 `row` 角色、旧 class 查询改写）
  * `CODE_MAP.md`：条目改写外观。
* **验收命令与标准**：标准验收。

### M8-R18f：备份、审计日志、发件人规则面板换装
* **执行者**：Hydrogen · **估时**：2.5 小时
* **前置**：M8-R18e
* **要修改的文件**（正式文件 ≤5 个）：
  * `web/src/pages/BackupRestorePage.tsx`、`web/src/components/BackupConfigTransfer.tsx`（修改：`Card` + `FileInput` + `TextInput type="password"` + `Banner`（备份与主密钥分开保管的说明不变））
  * `web/src/pages/AuditLogsPage.tsx`、`web/src/components/AuditLogEntry.tsx`（修改：筛选 `TextInput`、`List` + `ListItem` + `Collapsible`（详情）、`Pagination`；`audit-row`/`audit-actor`/`audit-detail`/`audit-denied` testid 保留）
  * M7-B06 产出的「设置里查看/删除发件人规则」面板文件（1 个；修改：`List` + `AlertDialog`；邮件列表右键改分类菜单改用 Astryx `ContextMenu`——若该菜单在另一个文件且会让本卡超过 5 个正式文件，就把右键菜单留给 R22 前单独补一张卡，并在提交说明写明）
  * 对应测试（`BackupRestorePage.test.tsx`、`BackupI18n.test.tsx`、`BackupConfigTransfer.test.tsx`、`AuditLogsPage.test.tsx`、`AuditI18n.test.tsx`、`AuditLogEntry.test.tsx` 与 B06 的测试）只改旧 class 查询
  * `CODE_MAP.md`：条目改写外观。
* **验收命令与标准**：标准验收。

### M8-R19：登录页与界面语言下拉换装
* **执行者**：Hydrogen · **估时**：2 小时
* **前置**：M8-R18f
* **要修改的文件**（正式文件 2 个）：
  * `web/src/pages/LoginPage.tsx`（修改：瓷底 `Center` + `Card`（400 宽）+ 横排标志 + `TextInput` + `Button variant="primary"`；两步验证同卡第二步；错误 `status={{type: 'error', message}}`，限流 `Banner status="warning"`；检查登录态时的加载态换 `Spinner`）
  * `web/src/components/LanguageSwitcher.tsx`（修改：Astryx `Selector`；`id="language-switcher"` 保留；未登录只切本地语言的行为不变）
  * `web/src/pages/LoginPage.test.tsx`、`web/src/components/LanguageSwitcher.test.tsx`（`Select` → `Selector` 交互查询改写）
  * `CODE_MAP.md`：条目改写外观。
* **验收命令与标准**：标准验收。

## 8. 手机

### M8-R20：手机三级栈式导航换装与推入/返回动效
* **执行者**：Opus · **估时**：3 小时
* **前置**：M8-R19
* **设计稿**：改版稿第 6 节；`proto/mobile.html` 第一屏（点一封信推入、点「收件箱」返回）。
* **要修改的文件**（正式文件 3 个）：
  * `web/src/components/MobileMailNav.tsx`（修改：每层 `VStack` + 顶部返回 `Button variant="ghost"`（带上一级名字）、列表卡左右 12px；进栈新层从右推入、下层左移 28% 压暗，出栈反向（`.uf-layer[data-pos]`，减少动态时直接切换）；`history.pushState`/`popstate` 与 `?m=` 参数逻辑不变；`mobile-mail-nav` testid 保留；≤350 行，超了把动画层容器拆成 `components/mobile/StackLayers.tsx`）
  * `web/src/styles/mobile.css`（新建：层与推入动画，取自 `proto/src/proto.css` 手机段）
  * `web/src/pages/InboxPage.tsx`（修改：手机路径的标题区换成「收件箱 + 搜索图标 + 写信胶囊 + 横滑邮箱 `Token`」）
  * `web/src/components/MobileMailNav.test.tsx`（只改旧 class 查询）
  * `CODE_MAP.md`：`MobileMailNav` 条目改写外观。
* **验收命令与标准**：标准验收。

### M8-R21：手机左滑归档与审批底部抽屉
* **执行者**：Hydrogen · **估时**：2.5 小时
* **前置**：M8-R20
* **要修改的文件**（正式文件 3 个）：
  * `web/src/components/mail/MailRow.tsx`（修改：手机时传 `swipeActions`：左滑「归档」、右滑「标为已读/未读」，调用现有乐观更新动作）
  * `web/src/pages/ApprovalsPage.tsx`（修改：<1024 时点队列项打开 Astryx `BottomSheet`（`snapPoints` 0.5 / 0.92），里面放 `ApprovalCard` 的手机布局：整宽「批准并发送」+「驳回…」）
  * `web/src/pages/ApprovalCard.tsx`（修改：接收 `layout="sheet"`，决策栏改竖排；其余逻辑不动）
  * `web/src/components/mail/MailRow.test.tsx`、`web/src/pages/ApprovalsPage.test.tsx`（新增：手机下点队列项出现抽屉、抽屉内批准按钮可读名不变）
  * `CODE_MAP.md`：条目补一句。
* **验收命令与标准**：标准验收。

## 9. 收尾

### M8-R22：清理——删掉不再使用的 shadcn 组件、Radix 依赖与旧侧栏
* **执行者**：Opus · **估时**：3 小时
* **前置**：M8-R21
* **要删除/修改的文件**（正式文件按删除计；删除不计入 5 个上限，修改 ≤5 个）：
  * 删除：`grep -rln "components/ui/<名>" web/src --include=*.tsx | grep -v test` 已无生产引用的 `web/src/components/ui/*.tsx`（逐个核对后删）；`web/src/components/Sidebar.tsx`、`web/src/components/MailNavPanel.tsx`、`web/src/components/LabelSection.tsx`（M7 留下的占位）及其测试 `Sidebar.test.tsx`、`LabelSection.test.tsx`（本卡明确要求删除，因为被测组件已删）；`Sidebar.tsx` 里仍被别处 import 的导出（`AGGREGATE_VIEWS`、`SMART_CATEGORIES`、`SmartCategory`、`MailSelection`）先搬到 `web/src/components/mail/mailViews.ts`（修改计数 1）并改 import 处（计数）
  * `web/package.json`、`pnpm-lock.yaml`（修改：删掉已无引用的 `@radix-ui/*`、`cmdk`、`sonner`、`next-themes`、`tailwindcss-animate`（若无引用）；`class-variance-authority`/`clsx`/`tailwind-merge` 还有引用就留）
  * `web/src/components/ui/designTokenRules.test.ts`、`designTokens.test.ts`（被测组件删掉的用例随组件删除；剩余组件的用例保留）
  * `DESIGN.md`（仓库根，改写为指向 `docs/redesign/DESIGN.md` 的一页摘要：令牌表换成新值、组件库写 Astryx、禁用清单换成改版稿第 8 节）
  * `CODE_MAP.md`：删掉已删组件的条目，`web/src/components/ui/` 条目改写为剩余清单。
* **不做**：不删 Tailwind（Q-R7）；不改 `docs/design/web/`（只读历史稿）。
* **验收命令与标准**：标准验收；`pnpm --filter @unifold/web build` 通过；`grep -rn "@radix-ui" web/src` 无结果（若仍有组件必须保留 Radix，提交说明写清原因）。

### M8-R23：改版联合验收
* **执行者**：Hydrogen · **估时**：2 小时
* **前置**：M8-R22
* **要做什么**（不改产品代码；发现问题写进 `docs/QUESTIONS.md` 或开修复卡）：
  * 跑 `make test && make lint && make build`，全部通过。
  * 记录 `web` 构建产物大小（JS、CSS 原始与 gzip）与 R01 前对比，写进本卡提交说明。
  * 1440×900、1280×800、390×844 三个尺寸，浅色与深色，对照 `docs/redesign/proto/` 与改版稿逐页核对：收件箱、读信、搜索、写信、待审批（含批准封缄）、验证码、邮箱管理、添加邮箱、设置各分区、登录；`prefers-reduced-motion: reduce` 下再走一遍收件箱与审批。
  * 键盘：只用键盘完成「切邮箱 → 选信 → 归档 → 写信 → 打开待审批 → 批准」。
  * 结果写进 `docs/redesign/ACCEPTANCE.md`（新建，表格：页面 / 尺寸 / 主题 / 结论 / 问题链接）。
* **验收命令与标准**：`make test && make lint && make build` 退出码 0；`docs/redesign/ACCEPTANCE.md` 每页都有结论。

---

## 汇总

| 卡 | 执行者 | 估时（小时） |
|---|---|---|
| R00 | Hydrogen | 0.5 |
| R01 | Hydrogen | 1.5 |
| R02 | Opus | 3 |
| R03 | Hydrogen | 1.5 |
| R04 | Hydrogen | 3 |
| R05 | Hydrogen | 1.5 |
| R06 | Hydrogen | 2.5 |
| R07 | Hydrogen | 2.5 |
| R08 | Hydrogen | 2.5 |
| R09 | Opus | 3.5 |
| R10 | Hydrogen | 2 |
| R11 | Opus | 3.5 |
| R12 | Hydrogen | 1.5 |
| R13 | Hydrogen | 2.5 |
| R14a | Hydrogen | 2.5 |
| R14b | Hydrogen | 2 |
| R14c | Hydrogen | 2 |
| R15a | Hydrogen | 2.5 |
| R15b | Opus | 3.5 |
| R15c | Hydrogen | 2 |
| R16 | Hydrogen | 1.5 |
| R17a | Hydrogen | 2.5 |
| R17b | Hydrogen | 2.5 |
| R18a | Hydrogen | 2.5 |
| R18b | Hydrogen | 2 |
| R18c | Hydrogen | 2.5 |
| R18d | Hydrogen | 2.5 |
| R18e | Hydrogen | 2.5 |
| R18f | Hydrogen | 2.5 |
| R19 | Hydrogen | 2 |
| R20 | Opus | 3 |
| R21 | Hydrogen | 2.5 |
| R22 | Opus | 3 |
| R23 | Hydrogen | 2 |
| **合计 34 张** | Hydrogen 28 · Opus 6 | **79.5** |
