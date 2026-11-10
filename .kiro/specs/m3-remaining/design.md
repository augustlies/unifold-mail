> 本文件由 docs/milestones 镜像生成，施工以 docs/milestones 为唯一依据，两者冲突时以 docs/milestones 为准。

# m3-remaining —— 概要设计

来源：`docs/milestones/M3.md` 各卡的「要新建/修改的文件」与「具体要做什么」。行数基准见 M3.md 开头（HEAD `edf19cc` 核对）。

## 一、涉及包与文件

### 前端写信链路（M3-T08b / T08c / T08d）

| 文件 | 卡号 | 职责 |
| :--- | :--- | :--- |
| `web/src/lib/composeInit.ts`（新建，~180 行） | T08b | `buildComposeInitialState`、`pickFromIdentity` 纯函数 |
| `web/src/lib/composeInit.test.ts` | T08b | 前缀、引用、收件人回填、身份回退用例 |
| `web/src/components/ComposeModal.tsx`（新建，~180 行，T08c 结束 ≤ 220 行） | T08c / T08d | 写信弹窗骨架、身份下拉、发送入口 |
| `web/src/components/ComposeModal.test.tsx` | T08c | 默认身份、receive_only 过滤、回退提示 |
| `web/src/components/useDraftAutosave.ts`（新建，~90 行） | T08d | 2 秒防抖保存状态机、`draft_id` 持有、关闭 flush |
| `web/src/pages/InboxPage.tsx`（修改，227 → ~260 行） | T08d | 「写信 / 回复 / 转发」入口 |
| `web/src/components/ComposeModalSend.test.tsx` | T08d | 防抖、发送、失败保留草稿、入口带入模式 |

约束：不修改 `web/src/App.tsx`（142 行）与 `web/src/components/AddAccountModal.tsx`（237 行）；`web/package.json` 的 `typecheck` 目前是手写文件清单，新建且未被 import 的测试文件要同时加进清单（M4-T07a 才改为 `tsc -p tsconfig.json`）。

### 文件夹设置（M3-T09b1 / T09b2）

| 文件 | 卡号 | 职责 |
| :--- | :--- | :--- |
| `web/src/pages/AccountFoldersModal.tsx`（新建，~150 行，T09b1 结束 ≤ 230 行） | T09b1 / T09b2 | 文件夹列表、角色下拉、同步开关、立即同步 |
| `web/src/pages/AccountFoldersModal.test.tsx` | T09b1 | 列表渲染、Gmail 默认禁用标签、立即同步、失败重试 |
| `web/src/pages/useFolderOptionsSave.ts`（新建，~70 行） | T09b2 | PATCH 调用、乐观更新与失败回滚 |
| `web/src/pages/AccountsPage.tsx`（修改，272 → ~290 行） | T09b2 | 「文件夹设置」入口与弹窗开关 |
| `web/src/pages/AccountFoldersSave.test.tsx` | T09b2 | PATCH 触发、回滚、二次确认、入口打开 |

数据来源：`GET /api/v1/accounts/:id/folders`、`POST /api/v1/accounts/:id/sync`、`PATCH /api/v1/accounts/:id/folders/:folder_id`（M3-T09a 已实现）。共享包方法 `updateAccountFolder(accountId, folderId, patch)` 已在 `packages/shared/src/api-client/m3-actions.ts` 暴露，直接复用。

### 端到端测试（M3-T10a / T10b / T10c）

| 文件 | 卡号 | 职责 |
| :--- | :--- | :--- |
| `backend/internal/api/e2e_m3_helpers_test.go`（新建，~140 行） | T10a | 多账号 fakemail 夹具、等待辅助、SSE 读取、命令计数断言 |
| `backend/pkg/fakemail/recorder.go`（新建，~70 行） | T10a | COPY / STORE `\Deleted` / EXPUNGE / UID EXPUNGE / MOVE 计数 |
| `backend/pkg/fakemail/imap_write_ext.go`（修改，净增 ≤ 10 行） | T10a | 各命令处理函数加一行计数调用 |
| `backend/pkg/fakemail/fake_server.go`（修改，净增 ≤ 5 行） | T10a | `Server` 结构体加一个计数字段及初始化 |
| `backend/internal/api/e2e_m3_test.go`（新建，~150 行） | T10b | `TestMilestone3EndToEnd` |
| `backend/internal/api/e2e_m3_send_test.go`（新建，~150 行） | T10c | `TestMilestone3SendFlow` |
| `backend/internal/api/handlers/send_handler.go`（修改，净增 ≤ 25 行） | T10c | 加可为 nil 的 `Events *events.Hub`，发信与草稿删除后发布事件 |
| `backend/internal/api/routes_app.go`（修改，净增 ≤ 3 行） | T10c | 把 `opts.Events` 传给发信 handler |

## 二、数据流

### 写信与自动保存（T08b → T08c → T08d）

1. InboxPage 点击「写信 / 回复 / 转发」→ 以 `mode` + 选中邮件打开 ComposeModal。
2. ComposeModal 调 `buildComposeInitialState(mode, message, accounts)` 得到标题、To/Cc/Bcc、引用正文；调 `pickFromIdentity` 得到默认发件身份（可能带 `fallbackReason`）。
3. 内容变动 → `useDraftAutosave` 防抖 2 秒 → `POST /api/v1/drafts`（首次新建，之后带 `draft_id` 更新）。
4. 点击发送 → `POST /api/v1/messages/send`（带 `draft_id`）→ 成功后关闭弹窗并刷新收件箱列表。

### 文件夹设置（T09b1 → T09b2）

1. AccountsPage 点击「文件夹设置」→ 打开 AccountFoldersModal（传 accountId）。
2. 弹窗拉 `GET /api/v1/accounts/:id/folders` 渲染列表；`all` / `important` 且未同步的文件夹展示默认禁用原因标签。
3. 切换角色/同步开关 → `useFolderOptionsSave` 乐观更新缓存 → `PATCH /api/v1/accounts/:id/folders/:folder_id` → 失败回滚并提示。
4. 「立即同步」→ `POST /api/v1/accounts/:id/sync`。

### 端到端（T10a → T10b / T10c）

1. 夹具启动多账号 fakemail（含无 `MOVE` 实例、qq.com、163.com），注册账号并等待文件夹与邮件到位。
2. 建立 SSE 连接 → 调 `POST /api/v1/messages/batch-action` → Worker 消费 `sync_actions` → 远端命令计数断言 → SSE 断言 `message.updated` → `GET /api/v1/messages/{id}` 读回核对。
3. 发信流程：建草稿 → `POST /api/v1/messages/send` → 断言草稿被删、SMTP 收到、APPEND 差异（qq 不 APPEND / 163 APPEND）、SSE 收到 `message.new` 与 `message.updated`。

## 三、接口与复用点

- 复用 `CODE_MAP.md` 已列公共函数，不另写一份：
  - 前端 API 客户端：`packages/shared/src/api-client/index.ts` 的 `UnifoldClient`（`saveDraft`、`sendMessage`、`subscribeEvents` 等）、`m3-actions.ts` 的 `batchAction` / `saveDraft` / `sendMessage` / `subscribeEvents` / `updateAccountFolder`。
  - 前端实时事件与缓存：`web/src/hooks/useRealtimeEvents.ts` 的 `useRealtimeEvents`、`snapshotBatchCache`、`restoreBatchCache`；`realtimeEvents.ts` 的 `handleRealtimeEvent`；`batchCache.ts` 的 `applyBatchActionToCache`。
  - 前端翻译：`web/src/appI18n.ts` 的 `t`；全局客户端与登录态：`web/src/auth.ts` 的 `api`、`useAuthStore`。
  - 后端事件：`backend/internal/events/hub.go` 的 `Hub.Publish`、`TypeMessageNew`、`TypeMessageUpdated`。
  - 后端发信：`backend/internal/smtpengine/sender.go` 的 `Sender.SendEmail`；`sent_copy.go` 的 `HandleSentCopy`、`ShouldSkipImapAppend`。
  - 后端批量整理：`backend/internal/db/repository/sync_action_batch.go` 的 `ApplyBatchAction`；`action_handler.go` 的 `BatchAction`。
  - 测试夹具：`backend/internal/api/e2e_m2_fixture_test.go` 的 `newM2Env`、`call`、`login`、`createAccount`、`syncAccount`；`backend/pkg/fakemail/smtp_data_ext.go` 的 `AppendCount` / `AppendedMessages` / `SentCount` / `SentMessages`。

## 四、风险与约束

- 单文件 ≤ 350 行；`e2e_m1_test.go`（346 行）、`e2e_m2_test.go`、`e2e_m2_fixture_test.go`、`fake_server.go` 严禁修改（T10a 允许在 `fake_server.go` 加一个计数字段）。
- 测试函数名前缀必须匹配各卡验收命令里的 `-run` 正则。
- 前端新建测试文件在 M4-T07a 之前要手动加进 `web/package.json` 的 `typecheck` 清单。
