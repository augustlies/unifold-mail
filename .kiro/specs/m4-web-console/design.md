> 本文件由 docs/milestones 镜像生成，施工以 docs/milestones 为唯一依据，两者冲突时以 docs/milestones 为准。

# m4-web-console —— 概要设计

来源：`docs/milestones/M4.md` 各卡的「要新建/修改的文件」与「具体要做什么」。行数基准见 M4.md 开头（HEAD `edf19cc` 核对）。

## 一、涉及包与文件

### 工程配置与令牌管理页（M4-T07a ~ T07d）

| 文件 | 卡号 | 职责 |
| :--- | :--- | :--- |
| `web/package.json`（修改，仅 `scripts.typecheck` 一行） | T07a | 改为 `tsc -p tsconfig.json --noEmit`，保留 `gen-api` 前缀 |
| `web/tsconfig.json`（新建） | T07a | 现有命令行编译选项搬进 `compilerOptions`，`include: ["src"]` |
| `web/src/pages/AgentTokensPage.tsx`（新建 ~130 行，T07a 结束 ≤ 240 行） | T07a / T07c / T07d | 令牌列表、吊销、创建入口、片段弹窗 |
| `web/src/pages/AgentTokensPage.test.tsx`（新建） | T07a | 列表渲染、`["*"]` 文案、吊销二次确认、失败重试 |
| `web/src/components/CreateTokenModal.tsx`（新建 ~120 行，T07b 结束 ≤ 220 行） | T07b / T07c | 创建表单、校验、提交 |
| `web/src/components/CreateTokenModal.test.tsx`（新建） | T07b | 档位单选、邮箱范围切换、过期预设、校验 |
| `web/src/components/SendApprovalFields.tsx`（新建，~90 行） | T07c | 人工确认 / 免确认 + 每日上限区块与校验 |
| `web/src/components/CreateTokenSubmit.test.tsx`（新建） | T07c | 默认开启确认、上限校验、请求体、一次性明文 |
| `web/src/components/McpConfigSnippetModal.tsx`（新建，~120 行） | T07d | 一次性明文展示与三种客户端片段 |
| `web/src/components/McpConfigSnippetModal.test.tsx`（新建） | T07d | 明文复制、关闭确认、JSON 合法性 |
| `web/src/pages/AgentTokensCreateFlow.test.tsx`（新建） | T07d | 创建后自动弹出片段弹窗 |

### 审批（M4-T08a ~ T08c）

| 文件 | 卡号 | 职责 |
| :--- | :--- | :--- |
| `web/src/pages/ApprovalsPage.tsx`（新建 ~115 行，T08b 净增 ~60 行） | T08a / T08b | pending 队列、批准/驳回、历史筛选与分页 |
| `web/src/pages/ApprovalsPage.test.tsx`（新建） | T08a | 卡片渲染、批准/驳回调用、409 分支、按钮禁用 |
| `web/src/pages/ApprovalStatusFilter.tsx`（新建，~60 行） | T08b | 状态筛选栏与「加载更多」 |
| `web/src/pages/ApprovalsHistory.test.tsx`（新建） | T08b | 五种状态筛选、分页拼接、failed 文案、缓存刷新 |
| `web/src/components/ApprovalToastBanner.tsx`（新建，~135 行） | T08c | SSE 订阅、横幅堆叠、一键批准/驳回 |
| `web/src/components/ApprovalToastBanner.test.tsx`（新建） | T08c | 横幅文案、展开预览、去重、堆叠计数、卸载清理 |

### 审计与安全中心（M4-T09a / T09b）

| 文件 | 卡号 | 职责 |
| :--- | :--- | :--- |
| `web/src/pages/AuditLogsPage.tsx`（新建，~135 行） | T09a | 审计日志分页列表、筛选、`detail_json` 展开 |
| `web/src/pages/AuditLogsPage.test.tsx`（新建） | T09a | 字段渲染、倒序、加载更多、空态/失败态、无明文断言 |
| `web/src/components/SecuritySettingsTabs.tsx`（新建，~95 行） | T09b | 四标签子导航、惰性渲染、`?tab=` 同步 |
| `web/src/pages/SecuritySettingsPage.tsx`（修改，277 → ~300 行） | T09b | 挂载 `ApprovalToastBanner` 与 `SecuritySettingsTabs` |
| `web/src/pages/SecuritySettingsPage.test.tsx`（新建） | T09b | 标签切换、惰性渲染、`?tab=` 直达、TOTP 回归 |

## 二、数据流

### 令牌管理（T07a → T07d）

1. `AgentTokensPage` 挂载 → `listAgentTokens()`（`@unifold/shared` 的 `agent.ts`）→ 渲染列表。
2. 点击吊销 → 二次确认 → `revokeAgentToken(id)` → 刷新列表并提示「该令牌立即失效」。
3. 点击「创建 AI 令牌」→ `CreateTokenModal`（含 `SendApprovalFields`）→ 校验通过 → `createAgentToken(input)` → 201 返回一次性明文 → `onCreated(result)` → 打开 `McpConfigSnippetModal` 展示明文与三种客户端片段。

### 审批（T08a → T08c）

1. `ApprovalsPage` 拉 `listApprovals({ status, limit, offset })` → 渲染 pending 卡片。
2. 点击批准/驳回 → `approveApproval(id)` / `rejectApproval(id)` → 成功刷新列表；409 提示并刷新；403 提示重新登录。
3. `ApprovalToastBanner` 用 `client.subscribeEvents` 订阅 SSE → 收到 `approval.pending` → 弹卡（按 `approval_id` 去重、多条堆叠）→ 一键批准/驳回 → 移除卡片；重连后重新拉 pending 补齐。

### 审计与安全中心（T09a → T09b）

1. `AuditLogsPage` 拉 `listAuditLogs({ limit, offset })` → 倒序渲染 → 「加载更多」拼接 → `detail_json` 展开查看。
2. `SecuritySettingsPage` 顶部挂 `ApprovalToastBanner`，主体挂 `SecuritySettingsTabs`；标签切换惰性挂载对应页面，当前标签写入 `?tab=`。

## 三、接口与复用点

- 复用 `CODE_MAP.md` 已列公共函数，不另写一份：
  - 共享包客户端：`packages/shared/src/api-client/index.ts` 的 `UnifoldClient`（含 M4-T06d/T06e 新增的 `listAgentTokens` / `createAgentToken` / `updateAgentToken` / `revokeAgentToken` / `listApprovals` / `approveApproval` / `rejectApproval` / `listAuditLogs`）、`core.ts` 的 `UnifoldTransport` / `UnifoldApiError`、`m3-actions.ts` 的 `subscribeEvents`。
  - Web 全局客户端与登录态：`web/src/auth.ts` 的 `api`、`useAuthStore`。
  - 实时事件与缓存：`web/src/hooks/useRealtimeEvents.ts` 的 `useRealtimeEvents`、`realtimeEvents.ts` 的 `handleRealtimeEvent`。
  - 翻译：`web/src/appI18n.ts` 的 `t`。
  - 既有 TOTP 区块：`web/src/pages/SecuritySettingsPage.tsx`（作为面板注入，不复制实现）。
- 类型约束：`web/` 内禁止自定义 API 数据类型，一律从 `@unifold/shared` 引用（见 steering `web-shared-types.md`）。

## 四、风险与约束

- 单文件 ≤ 350 行；`web/src/App.tsx`（142 行）与 `web/src/components/AddAccountModal.tsx`（237 行）不在任何卡的修改范围内。
- `SecuritySettingsPage.tsx` 现 277 行，直接内联子导航会逼近 350 行上限，故子导航抽成 `SecuritySettingsTabs.tsx`。
- T07a 之前 `web/package.json` 的 `typecheck` 是手写文件清单；T07a 改为 `tsc -p tsconfig.json` 后，新建测试文件自动纳入检查。
- 测试文件同样受 350 行限制，连续追加的测试已按卡拆成独立文件（如 `CreateTokenSubmit.test.tsx`、`ApprovalsHistory.test.tsx`、`AgentTokensCreateFlow.test.tsx`）。
