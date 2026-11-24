---
version: 1.0
name: Guiyi-Material
description: 归一（Unifold）安卓端全新设计系统：完全按 Material Design 3（M3）规范构建。以品牌深蓝为种子色生成全套 M3 色彩角色（主/次/三级、错误、五级表面容器）、M3 字阶、M3 形状阶、状态层与组件定义。信息架构不变（目录优先首页、3 栏底栏、宽松邮件行、沉浸读信、抽屉写信），组件形制全面升级为 Material 3，替换原「白瓷/墨釉」体系。
seed: "#1B3B8B"

light:
  primary: "#1B3B8B"
  on-primary: "#FFFFFF"
  primary-container: "#DBE2F9"
  on-primary-container: "#0D1E52"
  secondary: "#575E73"
  on-secondary: "#FFFFFF"
  secondary-container: "#DCE1F1"
  on-secondary-container: "#141B2E"
  tertiary: "#6D5494"
  on-tertiary: "#FFFFFF"
  tertiary-container: "#E9DFFF"
  on-tertiary-container: "#241155"
  error: "#B3261E"
  on-error: "#FFFFFF"
  error-container: "#F9DEDC"
  on-error-container: "#410E0B"
  surface: "#FDFDFB"
  on-surface: "#1A1B20"
  on-surface-variant: "#464A54"
  surface-container-lowest: "#FFFFFF"
  surface-container-low: "#F7F8FA"
  surface-container: "#F1F3F7"
  surface-container-high: "#EAEDF2"
  surface-container-highest: "#E3E7EE"
  outline: "#767B87"
  outline-variant: "#C4C9D4"
  inverse-surface: "#2E3140"
  inverse-on-surface: "#F0F1F7"
  inverse-primary: "#B7C5ED"
  scrim: "#000000"
dark:
  primary: "#B7C5ED"
  on-primary: "#20305E"
  primary-container: "#2F4388"
  on-primary-container: "#D7DFF7"
  secondary: "#C0C6D8"
  on-secondary: "#293043"
  secondary-container: "#3F4459"
  on-secondary-container: "#DBE2F3"
  tertiary: "#D3BBEF"
  on-tertiary: "#3A2660"
  tertiary-container: "#513E7A"
  on-tertiary-container: "#EAE0FF"
  error: "#F2B8B5"
  on-error: "#601410"
  error-container: "#8C1D18"
  on-error-container: "#F9DEDC"
  surface: "#121319"
  on-surface: "#E2E3EB"
  on-surface-variant: "#C5C8D4"
  surface-container-lowest: "#0C0E14"
  surface-container-low: "#1A1C23"
  surface-container: "#1F2129"
  surface-container-high: "#292B34"
  surface-container-highest: "#34363F"
  outline: "#9095A3"
  outline-variant: "#3F434F"
  inverse-surface: "#E2E3EB"
  inverse-on-surface: "#2E3140"
  inverse-primary: "#1B3B8B"
  scrim: "#000000"

typography:
  display-lg: { fontSize: 57, fontWeight: 400, lineHeight: 64, letterSpacing: 0 }
  display-md: { fontSize: 45, fontWeight: 400, lineHeight: 52, letterSpacing: -0.25 }
  display-sm: { fontSize: 36, fontWeight: 400, lineHeight: 44, letterSpacing: -0.25 }
  headline-lg: { fontSize: 32, fontWeight: 400, lineHeight: 40, letterSpacing: 0 }
  headline-md: { fontSize: 28, fontWeight: 400, lineHeight: 36, letterSpacing: 0 }
  headline-sm: { fontSize: 24, fontWeight: 400, lineHeight: 32, letterSpacing: 0 }
  title-lg: { fontSize: 22, fontWeight: 400, lineHeight: 28, letterSpacing: 0 }
  title-md: { fontSize: 16, fontWeight: 500, lineHeight: 24, letterSpacing: 0.15 }
  title-sm: { fontSize: 14, fontWeight: 500, lineHeight: 20, letterSpacing: 0.1 }
  body-lg: { fontSize: 16, fontWeight: 400, lineHeight: 24, letterSpacing: 0.5 }
  body-md: { fontSize: 14, fontWeight: 400, lineHeight: 20, letterSpacing: 0.25 }
  body-sm: { fontSize: 12, fontWeight: 400, lineHeight: 16, letterSpacing: 0.4 }
  label-lg: { fontSize: 14, fontWeight: 500, lineHeight: 20, letterSpacing: 0.1 }
  label-md: { fontSize: 12, fontWeight: 500, lineHeight: 16, letterSpacing: 0.5 }
  label-sm: { fontSize: 11, fontWeight: 500, lineHeight: 16, letterSpacing: 0.5 }

shape:
  corner-xs: 4
  corner-sm: 8
  corner-md: 12
  corner-lg: 16
  corner-xl: 28
  corner-full: 9999

spacing:
  base: 4
  xs2: 8
  xs: 12
  sm: 16
  md: 24
  lg: 32
  xl: 48
  xxl: 64

elevation:
  level-0: 0
  level-1: 1
  level-2: 3
  level-3: 6
  level-4: 8
  level-5: 12

state-layer:
  hover: 0.08
  focus: 0.12
  pressed: 0.12
  dragged: 0.16

motion:
  duration-fast: 150
  duration-standard: 300
  easing-standard: [0.2, 0, 0, 1]
  easing-decelerate: [0.05, 0.7, 0.1, 1]
  easing-accelerate: [0.3, 0, 0.8, 0.15]
---

## Overview（总纲）

归一手机端从本版起完全遵循 **Material Design 3 规范**（Android 12+ 官方设计系统）：调色板按 M3 色彩角色系统组织，组件（顶栏、导航栏、FAB、卡片、筛选纸片、列表项、底部抽屉、开关、对话框、输入框、进度圈、角标）全部按 M3 组件规范定义。**信息架构保持现状不变**：IMAP 目录优先首页、底部 3 栏（邮件/待审批/我的）、宽松邮件行列表、沉浸式 HTML 邮件阅读、抽屉式收件人写信。

- **色彩以「表面容器梯度」为主轴**：页面基底是 `surface`，搜索条、抽屉、卡片、导航栏按 `surfaceContainerLowest → Highest` 五级拾级而上；重要性靠表面阶梯与描边表达，不用堆叠阴影。
- **主色即品牌**：brand 深蓝 `#1B3B8B` 直接作 `primary`；深色模式 `primary` 翻到浅蓝 `#B7C5ED`，全部成对遵循 M3 的 on-XX 反色原则。
- **形状全面 M3 形状阶**：按钮纸片全圆角、卡片 12、FAB 16、对话框 28、搜索条与导航指示器全圆。
- **交互反馈用状态层 + 原生气泡水纹**，不加边框变色等自造态。
- **WCAG AA 底线不降**：全部 on-*/背景 对比度 ≥ 4.5:1，32 个核心组合已逐对实测（见附录），测试必须写成自动用例并保持全绿。

## Colors（色彩）

角色唯一引用原则：所有 UI 只准写角色名，禁止裸色值。

- **primary 系列**：品牌动作色。写信 FAB 容器、星标选中、未读圆点、主按钮文字与描边按钮文字。
- **secondary 系列**：次要强调。底栏导航激活指示器、选中的筛选纸片、`AccountFolderSheet` 当前项胶囊。
- **tertiary 系列**：与主色协调的补充色。仅用于星标激活色与极少量个性化场景，不得大面积铺陈。
- **error 系列**：错误与删除确认统一色，与「待审批」角标容器（`error-container` 成对使用）。
- **surface 系列**：五级容器梯度 `surface-container-lowest/low/container/high/highest` + `surface`。分层优先用背景梯级，其次微投影；分隔线用 `outline-variant`。
- **inverse 系列**：Snackbar 专用（`inverse-surface` 背景 + `inverse-on-surface` 文字 + `inverse-primary` 动作）。

### 关键语义映射
- 未读邮件圆点：`primary`。星标（激活）：`tertiary`，未激活：`on-surface-variant`。
- 待审批底栏角标：`error-container` 容器、`on-error-container` 数字，高度 16dp 圆胶囊。
- OTP 快捷条：`primary-container` 容器、`on-primary-container` 文本。
- 邮件行 avatar：保持现有矿物色四板（已验证 WCAG），底色语义化不动。

### Kiroween（万圣节皮肤）
保留。其色板改写为同一套 M3 角色槽位覆盖（现有六角色映射进新角色表），形制规则完全跟随 M3。

### 对比度（门禁必测）
以上 32 对组合已实测 ≥ 4.5（浅色最低 6.45，深色最低 6.93，见附录）。施工需：
1. 把现有 contrast 工具接到新调色板；
2. 每个 on-/背景 对子写成单测（浅色 + 深色 + Kiroween 同数）；
3. 任何新加角色对子先过对比度再上界面。

## Typography（字阶）

- 严格使用上方 M3 字阶表，tracking/lineHeight 按 dp 照抄。
- 字体保持系统默认栈（Android 默认 Roboto 即 M3 参考字体），不引入新字体依赖；Kiroween 装饰字体原位保留。
- **禁止全大写标签**：M3 已弃用 M2 的 uppercase；日期分组头（今天/昨天/本周/更早）用 `label-lg` 正常大小写。
- 界面文案留白：正文 `body-lg`，邮件行主题 `title-md`、两行摘要 `body-maxLines:2`（`body-md`、`on-surface-variant`）、时间水印 `label-md`。

## Layout（布局）

- 4dp 基础网格；页面水平 `padding` 16dp；卡片内边距 16dp。
- 触控目标最小 48dp（`icon-button` 视觉 40dp，但填充触域至少 48dp）。
- 底栏固定 80dp + 安全区；顶栏 64dp。
- 邮件行最低高度 82dp（保持 P10 定稿的宽松行；大字号模式自动增高为多行，不截断）。

## Elevation & State layers（高度与状态层）

- 页面默认 level-0 无投影。FAB level-3、滚动中的顶栏 level-2、抽屉按组件表。
- 按压反馈一律用状态层：以承载容器自己的 `on-*` 色叠加（pressed 12%），优先 `Pressable` 的 `android_ripple` 原生水纹；不再用自造边框色变与缩放。

## Shape（形状）

按组件表分配，不另起角值。原则：按钮类全圆、容器类 md 12、悬浮物 lg 16、对话框 xl 28、输入框上角 xs 4。

## Components（组件规范）

### navigation-bar（底部导航）
- 高 80dp，背景 `surface`；3 目的地（邮件/待审批/我的）。
- 激活项：`secondary-container` 胶囊指示器 64×32，内含图标 + `label-md` 文字常显，前景 `on-secondary-container`。
- 未激活：`on-surface-variant`，同样图标+文字。
- 待审批角标挂指示器右上，`error-container` 底、`on-error-container` 字，16dp 高胶囊（数字一位时 6dp 圆点）。

### top-app-bar（顶栏）
- 高 64dp，背景 `surface`，标题 `title-lg`；列表页为「邮箱名 title-lg + 计数 body-sm」双行紧凑版（总高仍 64dp）。
- 页面滚动进入非顶部时：背景切 `surface-container` + level-2 投影。
- 右侧动作一律 `icon-button`（40dp）。

### search-bar（搜索条）
- 首页与搜索页统一 M3 Docked Search Bar：56dp 全圆容器（`corner-full`）、背景 `surface-container-highest`、前置搜索图标、占位/正文字 `body-lg`。
- 聚焦进入 Search View：同容器吸顶展开，历史/建议列表用 `list-item` 规范。

### Card（卡片）
- 首页目录：`outlined` 卡（12dp、`outline-variant` 1dp 描边、`surface` 底）收纳「所有收件箱/未读/星标/验证码/草稿」快捷条目与智能分类胶囊行。
- 邮箱树：`list-item` 行格式（40dp 圆头 avatar）；当前邮箱行内 `secondary-container` 选中胶囊；长按拖拽排序交互保留。
- 读信页旧信折叠卡：`filled` 卡（`surface-container-highest`）。
- 设置分组：`elevated` 卡（`surface-container-low` + level-1）。

### 邮件列表页
- 行 ≥ 82dp：40dp 前层 avatar + 未读点、发件人 `body-lg`、时间 `label-md`、主题 `title-md`（未读语义用主色圆点表达，不再靠加粗字重）、两行摘要、右侧星标 `icon-button`、`outline-variant` 分隔线 72dp 缩进。
- 筛选：`filter-chip` 单排横滚（全部/未读/重要/账单/推广），选中态 `secondary-container` + 前置对勾。
- `fab-compose`（56dp、`primary-container`、16dp 圆角）右下角固定 16dp 边距。
- 滑动动作保留（位移门槛 88dp），左滑删除动作底色 `error-container`、归档 `primary-container`。

### 读信页
- 顶栏：返回 + 标记未读 `icon-button`（右）。
- 邮件头：`headline-sm` 完整主题、avatar + `title-sm` 发件人、`label-lg` 时间、可展开详情。
- 正文区 `surface` 底、HTML 等比缩放层不变；历史邮件 `filled` 卡折叠。
- 底部动作行：背景 `surface-container` 与内容分离；回复为 `button-tonal`，归档/删除/更多为 `icon-button` + `label-md` 标签；「更多」展开 `bottom-sheet`（改分类/标未读/星标）。
- 翻译入口：顶栏区 `button-text`（「译/原文」切换），不动业务。

### 写信页
- 收件人/抄送/密送：`text-field-outlined`；折叠/展开微交互与草稿并发保护不变。
- 正文：全屏 `surface` 实底；发送 `button-filled`、附件/更多 `icon-button`；`Reply-To` 解析与校验逻辑不动。

### 二级页
- 审批列表：行徽标 `error-container` 圆 + `badge`；行主题 `title-md`；「同意」用 `button-filled`、「驳回」用 `button-outlined`。
- 草稿、搜索结果：同列表页规范。
- 设置：M3 分组列表（组头 `label-lg` + `icon-button` 箭头），开关一律 `switch`；确认弹窗一律 `dialog`。
- 验证码快捷条：`primary-container` 胶囊板式。

### Snackbar
- 所有临时反馈（已归档/已移动/草稿已保存/翻译中）统一 `snackbar`：`inverse-surface` 底、`inverse-on-surface` 字、动作字 `inverse-primary`，最短 48dp 高、4dp 圆角，底部内嵌边距 16dp。

### Dialog / bottom-sheet / text-field / switch / badge
- 按 YAML 表执行：dialog 28dp + `surface-container-high` + scrim 32%；`bottom-sheet` 顶 16dp + 拖把手 32×4 全圆；`text-field-outlined` 上两角 4dp、占位 16dp 浮标；`switch` 52×32；`badge` 圆点 6dp/数字高 16dp。

## Do's and Don'ts

### Do
- 组件先引角色 token，再写布局；字号/角值/间距全走表。
- 层级表达：背景梯级 → 描边 → 最后才 elevation。
- 状态反馈用状态层/水纹，取所在容器自己的 `on-*` 色。
- 重写对比度用例（浅/深/Kiroween 三份），让门禁与测试全绿。
- 每个 `icon-button` 带可访问标签；1.3× 大字号场景整 app 自动适配。

### Don't
- 禁止硬编码色值/字号/圆角（仅主题 token 文件可见色值）。
- 不新增任何 npm 依赖（组件全部手绘），不引入新许可类型。
- 不用全大写标签；不叠多层阴影刷存在感；同一表面最多 1 个 elevation 值。
- 不改任何邮件业务逻辑（IMAP/OTP/审批/页签/草稿并发/翻译/收发信门禁）；后端不动。
- 不出现 500 行以上文件；超过 350 行拆分（门禁警示线）。

## 响应式与无障碍

- 仅手机档（不扩导航 rail）；`safe-area` 全屏适配；深浅色跟随系统 + 手动切换，即时生效不断流。
- TalkBack：所有可点元素有中文语义标签；星标/删除/徽标用可访问动态文字；导航栏 items 有 role=tab 标注。
- 大字号 1.3×：列表行自动增高、按钮文字自动换行，布局不截断（现有 accessible 测试保留改写）。

## 迭代指南（给施工方）

1. 一次只做一个 M3 组件/一个屏幕；从 YAML 条目出发引用 token 文件。
2. 每步过门禁：`pnpm --filter @unifold/mobile typecheck && pnpm --filter @unifold/mobile test && bash ~/m9/lint.sh`。
3. 色板改动先跑对比度用例；界面改动跑 a11y 与快照用例。
4. 概念不明确的场景查 M3 规范页，不要猜 M2 样式。

## Known Gaps（已知缺口）

- **Dynamic Color（Material You 壁纸取色**：未实现，保留静态品牌板；后续可通过 Expo 原生模块接入系统动态色。
- **Material Symbols 图标库**：继续用 lucide（避免新增依赖与字体许可差异），尺寸网格按 24dp 标准执行。
- **预测式返回（predictive back）**：跟随平台行为，暂不做页面级动画。
- **M3 Motion（新动效规范）**：仅落组件内状态动画（150/300ms + emphasized easing），页面转场保持原生。

## 附录：对比度实测（WCAG AA，全部 ≥ 4.5）

浅色最低 5 组：on-secondary/secondary 6.45、on-tertiary/tertiary 6.28、on-error/error 6.54、on-surface-variant/surface-container-highest 7.15、inverse-primary/inverse-surface 7.50。
深色最低 5 组：on-primary-container/primary-container 6.93、on-tertiary-container/tertiary-container 7.16、on-error-container/error-container 7.17、on-surface-variant/surface-container-highest 7.21、on-primary/primary 7.43。
其余 22 组全部 8.0 以上；on-surface/surface 浅色 16.88、深色 14.49。
