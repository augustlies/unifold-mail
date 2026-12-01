# 液态玻璃 Liquid Glass 皮肤令牌（GL-01）

> 落地文件：`web/src/styles/glass.css`（数值只写在那里）。守卫：`web/src/styles/glassContrast.test.ts`。
> 设计输入：本目录 `APPLE-DESIGN.md`（`npx getdesign@latest add apple` 生成，决定**令牌**）+ Glisse `glisse@1.0.1`（MIT，决定**材质**）。
> 开关：`<html data-theme="glass">`，与 `.light` / `.dark` 正交；浅色 `:root[data-theme="glass"]:not(.dark)`，深色 `:root.dark[data-theme="glass"]`。
> 决定：`docs/DECISIONS.md` D-29（待主人确认）。规矩速查：`.kiro/steering/glass-theme.md`。

## 1. 颜色

`H S% L%` 三元组供 `hsl(var(--x) / <alpha-value>)` 使用，括号内为 hex。porcelain.css 定义的每个 HSL 颜色令牌两套都覆盖（测试检查）。

| 令牌 | 浅色 | 深色 | Apple 出处 |
|---|---|---|---|
| `--background` | `240 11.1% 96.5%` (#f5f5f7) | `0 0% 0%` (#000000) | canvas-parchment / surface-black |
| `--sidebar` | `240 11.1% 96.5%` (#f5f5f7) | `240 2.2% 8.8%` (#161617) | 只在实色回落时可见（平时被玻璃盖住） |
| `--card` | `0 0% 100%` (#ffffff) | `240 3.3% 11.8%` (#1d1d1f) | canvas / ink 作暗面 |
| `--porcelain-raised` | `240 25% 98.4%` (#fafafc) | `240 2.3% 16.9%` (#2a2a2c) | surface-pearl / surface-tile-2 |
| `--porcelain-reading` | `0 0% 100%` (#ffffff) | `240 3.3% 11.8%` (#1d1d1f) | 阅读区实底 |
| `--popover` | `0 0% 100%` (#ffffff) | `240 2.3% 16.9%` (#2a2a2c) | 弹层的实色回落 |
| `--muted` / `--secondary` | `0 0% 94.1%` (#f0f0f0) | `240 2.6% 14.9%` (#252527) | divider-soft / surface-tile-3 |
| `--selected` | `240 12.2% 92%` (#e8e8ed) | `240 2.2% 17.6%` (#2c2c2e) | 自定（介于 hairline 与 divider-soft） |
| `--border` | `0 0% 87.8%` (#e0e0e0) | `240 2% 19.2%` (#303032) | hairline |
| `--porcelain-rim` | `240 5.9% 83.3%` (#d2d2d7) | `240 1.7% 23.1%` (#3a3a3c) | surface-chip-translucent |
| `--input` | `0 0% 47.8%` (#7a7a7a) | `240 2.1% 53.5%` (#86868b) | ink-muted-48（浅色） |
| `--foreground` 及各 `*-foreground` | `240 3.3% 11.8%` (#1d1d1f) | `240 11.1% 96.5%` (#f5f5f7) | ink / parchment |
| `--muted-foreground` | `240 2.9% 20.6%` (#333336) | `0 0% 80%` (#cccccc) | ink-muted-80 / body-muted |
| `--faint` | `240 2.6% 37.8%` (#5e5e63) | `240 2.7% 64.1%` (#a1a1a6) | 自定（见 §5） |
| `--primary` | `210 100% 40%` (#0066cc) | `210.1 100% 44.5%` (#0071e3) | primary / primary-focus |
| `--primary-hover` / `-active` | #0060c0 / #0055aa | #0066cc / #005bb8 | 自定（Apple 按压只缩放不换色） |
| `--primary-foreground` | #ffffff | #ffffff | on-primary |
| `--primary-disabled` / `-foreground` | #e8e8ed / #5e5e63 | #333336 / #a1a1a6 | 自定 |
| `--accent`（链接、未读点、勾选、光标） | `210 100% 40%` (#0066cc) | `209.2 100% 58%` (#2997ff) | primary / primary-on-dark |
| `--accent-foreground` | #ffffff | #000000 | |
| `--accent-soft`（选中文字晕染） | #dceafa | #0b2c4f | 自定蓝晕 |
| `--ring` | `210.1 100% 44.5%` (#0071e3) | `209.2 100% 58%` (#2997ff) | primary-focus |
| `--destructive` / `-soft` | #c0281e / #fbe9e7 | #ff6961 / #3a1715 | APPLE-DESIGN 无语义色，自定 |
| `--warning` / `-soft` / `-dot` | #8a5300 / #fbefd9 / #e3a008 | #ffcc4d / #33270a / #ffd60a | 同上 |
| `--success` / `-soft` / `-dot` | #1d7a3a / #e3f4e7 / #34c759 | #4cd97b / #0f2e19 / #30d158 | 同上 |
| `--island-bg` / `-fg` / `-soft` / `-rim` | #1d1d1f / #fff / #ccc / `rgba(255,255,255,.14)` | #272729 / #fff / #ccc / `rgba(255,255,255,.12)` | ink / surface-tile-1 |
| `--logo-tile` / `--brand-ink` | #ffffff / #1d1d1f | #f5f5f7 / #f5f5f7 | |
| `--compose` / `-foreground` | #1d1d1f / #fff | #f5f5f7 / #1d1d1f | button-dark-utility |

### 半透明面

| 令牌 | 浅色 | 深色 | 用在哪 |
|---|---|---|---|
| `--glass-bg` | `rgba(255,255,255,0.86)` | `rgba(42,42,44,0.86)` | `.porcelain-glass` 弹层、下拉、提示、手机审批提示条（近不透明） |
| `--glass-border` | `rgba(0,0,0,0.08)` | `rgba(255,255,255,0.12)` | 弹层外缘（Apple soft hairline） |
| `--glass-blur` | 20px | 20px | Apple `saturate(180%) blur(20px)` 基线（porcelain-glass 自带 saturate 130%） |
| `--gl-chrome-fill` | `rgba(255,255,255,0.72)` | `rgba(28,28,30,0.72)` | 外壳玻璃填色，写进 Glisse 的 `--lg-glass` |
| `--gl-ambient-a` / `-alpha` | `211 100% 82%` / 0.55 | `214 85% 30%` / 0.55 | 环境背景淡蓝 / 深蓝光晕（峰值） |
| `--gl-ambient-b` / `-alpha` | `262 90% 86%` / 0.5 | `236 60% 32%` / 0.5 | 环境背景淡紫 / 靛蓝光晕（峰值） |

## 2. 字体、圆角、阴影

- **字体**（只写名字，不打包字体文件）：正文 `"SF Pro Text", -apple-system, BlinkMacSystemFont, system-ui, "Helvetica Neue", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif`；display（`.font-serif` / `.font-display`）换成 `"SF Pro Display"` 起手的同一栈，`letter-spacing: -0.01em`，`h1–h3.font-serif` 字重 600。`font-mono` 不动。
- **圆角**（Apple rounded 阶 5 / 8 / 11 / 18 / 9999）：`--radius-sm` 5px（徽章）、`--radius` 8px（按钮、输入框、下拉项）、`--radius-row` / `--radius-card` 11px（列表行、卡片、浮层）、`--radius-slab` 18px（工作台外框、对话框、登录卡）、`--radius-pill` 9999px。
- **阴影**：卡片 `inset 0 0 0 1px rgba(0,0,0,.08)`（深色 `rgba(255,255,255,.08)`）一根发丝线；凸起片再加 `0 1px 2px`；浮层一档 `0 12px 32px -8px rgba(0,0,0,.18)`（深色 `0 16px 40px -8px rgba(0,0,0,.6)`）；按钮阴影 `--shadow-cobalt` / `--shadow-porcelain-btn` 为 `0 0 #0000`（Apple：按钮不加阴影）。
- **画布纹理**：`--porcelain-grain-opacity: 0`（Apple 没有纸纹）。

## 3. 材质与可读性

- 半透明 + 模糊**只在外壳 chrome**：顶部栏、侧栏、手机底栏、登录卡（Glisse `Glass variant="regular"` 装饰底层），弹层/下拉/提示（`--glass-bg` 近不透明）。工作台外框（`data-chrome="frame"`）透明以露出环境背景；正文区 `<main data-surface="content">` 恒为实底（手机 `--background`、桌面 `--card`），邮件列表、阅读区、审批卡、表单输入都在它里面，不透明。
- 回落：`@supports not (backdrop-filter: blur(1px))` 与 `@media (prefers-reduced-transparency: reduce)` 下隐藏玻璃层，侧栏 `--sidebar`、顶部栏 `--card`、登录卡 `--porcelain-raised`、底栏与弹层 `--popover`，全部实色。
- 减少动效：环境背景光晕漂移 `.gl-drift`（只动 transform，60s）关闭；Glisse 玻璃本身不可交互，无按压动效；全局 `prefers-reduced-motion` 兜底在 `vite.config.ts`。

## 4. 实测对比度（`glassContrast.test.ts`，WCAG 2.x 相对亮度，HSL 按浏览器取整）

阈值同 Kiroween：文字 ≥ 4.5:1，`--input` / `--ring` ≥ 3:1，语义色在自身 soft 底、卡片、画布、凸起片上 ≥ 4.5:1 且彼此与强调色色相 ≥ 20°。

| 项目 | 浅色最低 | 深色最低 |
|---|---|---|
| `--foreground`（8 种实色面） | 13.78（selected） | 12.80（selected） |
| `--muted-foreground` | 10.31（selected） | 8.68（selected） |
| `--faint` | 5.28（selected） | 5.42（selected） |
| `--accent` 链接文字 | **4.56**（selected） | **4.62**（selected） |
| 主按钮白字 `primary` / `hover` / `active` | 5.57 / 6.11 / 7.29 | **4.70** / 5.57 / 6.59 |
| 禁用按钮文字 | 5.28 | 4.90 |
| `destructive` / `warning` / `success` 最低 | 5.03 / 5.56 / **4.71**（success-soft） | 5.08 / 9.55 / 7.86 |
| `--input` / `--ring`（≥ 3:1） | 3.94 / 4.31 | 3.95 / 4.75 |
| 外壳玻璃 `--gl-chrome-fill` 上最低（accent） | 5.12 | 5.39 |
| 弹层 `--glass-bg` 上最低（accent） | 5.35 | 4.75 |
| 恒暗产品块 `island-soft` / `island-fg` | 10.48 / 16.83 | 9.28 / 14.91 |

**全皮肤最低值：浅色 `--accent` 压在 `--selected` 上 4.56:1。**

半透明面的算法：把 `--gl-chrome-fill` / `--glass-bg` 按 alpha 合成到「最不利的实色」上再算，候选实色是环境背景的三档（画布本身、两团光晕在峰值不透明度时压在画布上的颜色）加 7 种页面实底（background、card、muted、selected、porcelain-raised、porcelain-reading、popover），取四级文字（foreground / muted-foreground / faint / accent）里的最小值。没算进去的：恒暗产品块与主按钮这类小面积深色块正好滑到底栏或弹层下面的瞬间（它们会被 16–20px 模糊抹开），以及 Glisse 自带的 `saturate(1.5)` 对背景的增饱和；实色回落下直接按 `--sidebar` / `--card` / `--popover` / `--porcelain-raised` 算，已在实色表里。

## 5. 对 Apple 规范的取舍

| Apple 规则 | 本皮肤 | 理由 |
|---|---|---|
| 「No decorative gradients」 | 只在**环境背景**用两团径向光晕 | 玻璃要背后有东西才看得出折射与磨砂；营销页靠摄影提供氛围，邮件应用没有照片可用，也不许下载 Apple 壁纸。光晕在正文实底之下，不进卡片、按钮、文字。 |
| 只有一档商品投影，卡片按钮零阴影 | 卡片零投影只留发丝线；浮层保留一档柔和投影 | 弹层要和下面的内容分开层级（Liquid Glass 本身也给浮起的玻璃投影）。 |
| 正文 17px / 行高 1.47 | 保持 14.5px / 1.6 | 邮件列表、三栏布局按 14.5px 排版，改字号会挤爆列表行与侧栏（不改布局）。 |
| 字重阶 300/400/600/700，没有 500 | 只把 display 标题提到 600；`font-medium` 等不动 | 组件里的字重是共享 Tailwind 类，皮肤不加专属类、不改共享组件。 |
| 主按钮是胶囊（rounded.pill） | 未做，主按钮仍 8px | 需要 `[data-slot="button"]` 钩子，而 `KiroweenSkinIsolation.test.tsx` 规定该钩子只许 kiroween.css 用；不改旧断言，记入 `docs/QUESTIONS.md`。 |
| Ink Muted 48 `#7a7a7a` 作弱文字 | `--faint` 改深为 #5e5e63（深色 #a1a1a6） | #7a7a7a 在白底只有 4.29:1，过不了 4.5:1；它留作 `--input` 边线（≥ 3:1）。 |
| 深色 Sky Blue `#2997ff` 只给深色面上的链接 | 深色 `--accent` 与 `--ring` 用它；主按钮仍是 Action Blue 家族 #0071e3 | 与规范一致；#0066cc 上白字在深色同样 5.57:1，但 #0071e3 在黑底更醒目，白字 4.70:1 仍达标。 |
| 无语义色 | 自定红/琥珀/绿三档 | 邮件应用要表达危险/提醒/正常；色相与 Action Blue 相距 ≥ 20°。 |
| 纯白 #fff 画布 / 纯黑 #000 | 浅色卡面纯白、画布 Parchment；深色画布纯黑 | 照 Apple；这与暖奶油皮肤的禁用清单相反，只在本皮肤生效（D-29）。 |

## 6. Glisse 接入备忘

- 只用 `Glass`（`variant="regular"`），经 `React.lazy(() => import('./glisseMaterial'))` 按需加载；构建产物里它单独成 `glisseMaterial-*.js`（GL-01 实测 168.45 kB，gzip 48.26 kB），`App-*.js` 里没有任何 glisse 代码。
- 加载后 Glisse 往 `<head>` 最前面插一张 `<style id="glisse-styles">`：全局只声明 `--lg-*` 变量（挂在 `:where(:root, [data-theme="light"])`、`:where([data-theme="dark"])` 等零特异性根选择器上）、`.lg-*` 类、`@keyframes lg-*`、`@property --lg-*`，守卫 `web/src/components/glass/glisseStyles.test.ts`。它在第一次渲染玻璃时还会往 `<body>` 末尾挂一个 0×0、`aria-hidden` 的 `<svg><defs>` 放滤镜。切回其他皮肤后这些仍在，但没有 `.lg-*` 元素，不影响外观。
- 深浅色：包装元素 `data-theme={dark ? 'dark' : 'light'}` 跟随 `<html>.dark`（`useDarkClass` 观察 class）。
- 面积大于 80000 px² 的玻璃（侧栏、登录卡）Glisse 不做背景折射透镜，只有磨砂与边缘高光；顶部栏与手机底栏有折射透镜。
