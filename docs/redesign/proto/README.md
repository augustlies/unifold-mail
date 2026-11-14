# 归一改版原型（M8）

三个单文件 HTML，双击用浏览器打开即可，不需要构建、不联网：样式（Astryx 预编译 CSS + `unifold` 主题令牌 + 原型布局/动效）、品牌标（data URI）和演示脚本都内联在文件里。按 1440×900 设计，深浅色跟随系统。数据全部是虚构的演示数据。

| 文件 | 页面 | 能点什么 | 截图 |
|---|---|---|---|
| `inbox.html` | 统一收件箱 + 读信（桌面主界面） | 点邮件行：选中块滑过去、阅读区换信（上升 + 去模糊）；点汇流条上的邮箱：列表按邮箱过滤并补位；工具条第一个按钮或按 `e`：当前信左滑归档；`j`/`k` 上下换信；打开 3 秒后 IDLE 推来一封新信（展开 + 淡蓝一闪，未读数 +1）；右上「写信」或按 `c`：写信窗从右下长出 | `shots/inbox.png`、深色 `shots/inbox-dark.png` |
| `approval.html` | 待审批：原信与 Agent 草稿左右镜像 + 决策栏 | 点「批准并发送」或 ⌘/Ctrl+Enter：草稿正文封缄收起、对勾描出，状态「待批准 → 发送中 → 已发送」，顶部数字上翻；「驳回…」需二次确认 | `shots/approval.png` |
| `mobile.html` | 手机网页版三屏：收件箱 / 审批抽屉 / 邮箱管理 | 第一屏点邮件：读信页从右推入，左上「收件箱」返回；第二屏点遮罩收起抽屉、点第一张审批单再打开，「批准并发送」播封缄后自动收起 | `shots/mobile.png` |

系统设置了「减少动态效果」时，所有位移、缩放、模糊、描线都关掉，只留 ≤150ms 的淡入淡出（见 `src/proto.css` 最后一段）。

## 它们是怎么做出来的

页面用**真实的 Astryx 组件**（`@astryxdesign/core@0.7.16`：`Card`、`List`/`ListItem`、`TabList`、`SegmentedControl`、`Banner`、`Token`、`Avatar`、`IconButton`、`MetadataList`、`Switch`、`StatusDot`、`Kbd`、`TextInput` 等）和 `unifold` 主题写成 TSX，再用 Astryx CLI 的 `experimental render` 渲染成一个静态 HTML；`finish.py` 把原型自己的布局/动效 CSS 和演示脚本插进去（render 只内联页面渲染时用到的样式，运行时才加的类会被裁掉，所以这部分单独插入）。

`src/` 里是全部源码：

- `unifoldTheme.ts`、`unifoldTheme.doc.mjs`：主题源（M8-R01 原样落到 `web/src/themes/unifold/`）
- `shared.tsx`：服务商小标、带服务商小标的发件人头像、钴蓝导航轨、页面根
- `inbox.tsx`、`approval.tsx`、`mobile.tsx`：三个页面
- `inbox.js`、`approval.js`、`mobile.js`：演示交互（只为看动效，不是产品代码）
- `proto.css`：原型布局与动效（M8-R03 的 `motion.css` 从这里取动效段）
- `finish.py`：插入 CSS 与脚本
- `mark-ondark.svg`：品牌标深底版（复制自 `web/public/brand/`）

## 重新生成

在仓库外建一个临时目录（不要在 `web/` 里装 CLI，原因见改版稿 7.1）：

```bash
mkdir -p /tmp/uf-proto && cd /tmp/uf-proto && npm init -y
npm i @astryxdesign/core@0.7.16 @astryxdesign/theme-neutral@0.7.16 @stylexjs/stylex@0.19 react@19 react-dom@19 @astryxdesign/cli@0.7.16
mkdir -p src/themes/unifold proto
cp <仓库>/docs/redesign/proto/src/unifoldTheme.* src/themes/unifold/
cp <仓库>/docs/redesign/proto/src/{*.tsx,*.js,proto.css,finish.py,mark-ondark.svg} proto/
npx astryx theme build src/themes/unifold/unifoldTheme.ts
cd proto && for f in inbox approval mobile; do npx astryx experimental render $f.tsx --out $f.raw.html && python3 finish.py $f.raw.html $f.js $f.html; done
```

渲染出的 HTML 里嵌着页面源码，也可以 `npx astryx experimental render --reverse inbox.html` 取回。
