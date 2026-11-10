> 本文件由 docs/milestones 镜像生成，施工以 docs/milestones 为唯一依据，两者冲突时以 docs/milestones 为准。

# m4-agent-core —— 概要设计

来源：`docs/milestones/M4.md` 各卡的「要新建/修改的文件」与「具体要做什么」。行数基准见 M4.md 开头（HEAD `edf19cc` 核对）。

## 一、涉及包与文件

### Repository 与迁移（M4-T01d）

| 文件 | 卡号 | 职责 |
| :--- | :--- | :--- |
| `backend/internal/db/migrations/002_outbound_approvals_sent_at.sql`（新建） | T01d | 仅一句 `ALTER TABLE outbound_approvals ADD COLUMN sent_at INTEGER;`（铁律 4 只加不删） |
| `backend/internal/db/repository/approval_status.go`（新建，~90 行） | T01d | `UpdateApprovalStatus` 与流转规则表 |
| `backend/internal/db/repository/approval_repo.go`（修改，净增 ≤ 6 行） | T01d | 列清单与 scan 加 `sent_at` |
| `backend/internal/db/repository/approval_status_test.go`（新建） | T01d | 流转、并发防重、跨用户隔离 |
| `backend/internal/db/db_test.go`（修改，仅改断言 1 → 2） | T01d | 迁移计数断言 |

### 中间件（M4-T01e / T01f / T01g / T01h）

| 文件 | 卡号 | 职责 |
| :--- | :--- | :--- |
| `backend/internal/api/middleware/agent_auth.go`（新建，~100 行） | T01e | Bearer 校验、过期/吊销、身份注入、`AgentFromContext` / `AgentFromCtx` |
| `backend/internal/api/middleware/agent_either.go`（新建，~70 行） | T01f | `AuthenticateUserOrAgent`、`CurrentUserID`、`IsAgentCall` |
| `backend/internal/api/middleware/agent_scope.go`（新建 ~90 行，T01h 后 ~150 行） | T01g / T01h | 三档权限、白名单、`RejectAgentPermanentDelete`、`AgentFolderFilter` |
| `backend/internal/api/middleware/agent_audit.go`（新建，~80 行） | T01h | `AuditAgentCall`、`detail_json` 脱敏/截断 |
| `agent_auth_test.go` / `agent_either_test.go` / `agent_scope_test.go` / `agent_guard_test.go`（新建） | T01e–T01h | 各卡独立测试文件，不互相追加 |

### 审批与路由（M4-T03d / T03e）

| 文件 | 卡号 | 职责 |
| :--- | :--- | :--- |
| `backend/internal/api/handlers/approval_send.go`（新建，~110 行） | T03d | approve 全流程 |
| `backend/internal/api/handlers/approval_handler.go`（修改，净增 ≤ 5 行） | T03d | `RegisterProtected` 加 approve 路由 |
| `backend/internal/api/handlers/approval_send_test.go`（新建） | T03d | 批准全链路、自批 403、失败落库、并发 409 |
| `backend/internal/api/routes_agent.go`（新建，~40 行） | T03e | `mountAgentRoutes(mux, app *appRoutes)` |
| `backend/internal/api/routes_app.go`（修改，净增 ≤ 10 行） | T03e | 构造 Agent 鉴权器、注入 sendHandler、末尾调 `mountAgentRoutes` |
| `backend/internal/api/handlers/send_handler.go`（修改，净增 ≤ 8 行） | T03e | 只改 `RegisterProtected` 中间件链 |

### 令牌与审计接口（M4-T04a ~ T04d）

| 文件 | 卡号 | 职责 |
| :--- | :--- | :--- |
| `backend/internal/api/handlers/agent_token_handler.go`（新建，~110 行） | T04a | GET/POST 令牌接口 |
| `backend/internal/api/handlers/agent_token_update.go`（新建，~110 行） | T04b | PATCH/DELETE |
| `backend/internal/api/handlers/audit_handler.go`（新建，~90 行） | T04c | `GET /api/v1/audit-logs` |
| `backend/internal/api/handlers/message_agent_guard.go`（新建 ~50 行，T04d 后 ~130 行） | T04c / T04d | 正文包裹、白名单过滤、trash/junk 过滤、审计调用 |
| `backend/internal/api/handlers/message_handler.go`（修改，239 → ~260 行） | T04d | 中间件链与守卫函数调用 |
| `backend/internal/api/routes_app.go`（修改，净增 ≤ 4 + ≤ 5 行） | T04c / T04d | 注册审计路由、注入 Agent 鉴权器 |

### MCP Server（M4-T05a1 ~ T05b2）

| 文件 | 卡号 | 职责 |
| :--- | :--- | :--- |
| `backend/internal/mcpserver/server.go`（新建，~130 行） | T05a1 | Server 构造、`/mcp` 与 `/mcp/sse` handler、鉴权与审计钩子、`Deps` 结构体 |
| `backend/internal/mcpserver/tools_read.go`（新建，~80 行） | T05a2 / T05a3 / T05a4 | `registerReadTools` 与工具注册 |
| `backend/internal/mcpserver/tools_search.go`（新建，~120 行） | T05a3 | `search_emails` |
| `backend/internal/mcpserver/tools_read_thread.go`（新建，~150 行） | T05a4 | `read_email_thread`、`list_pending_approvals` |
| `backend/internal/mcpserver/tools_write.go`（新建，~105 行） | T05b1 / T05b2 | `registerWriteTools`、`organize_emails` |
| `backend/internal/mcpserver/tools_send.go`（新建，~130 行） | T05b2 | `create_draft`、`send_email` |
| `backend/internal/api/routes_agent.go`（修改，净增 ~10 行） | T05a1 | 装配 `Deps` 并挂载 `/mcp`、`/mcp/sse` |

### 共享包与契约（M4-T06b ~ T06e）

| 文件 | 卡号 | 职责 |
| :--- | :--- | :--- |
| `docs/openapi.yaml`（修改，净增 ~120 行） | T06b | Agent 令牌 4 个方法 + schemas |
| `docs/openapi.yaml`（修改，再净增 ~120 行） | T06c | 审批与审计 4 个路径 + schemas + `EventFrame.type` enum |
| `packages/shared/src/api-client/agent.ts`（新建 ~75 行，T06e 后 ~135 行） | T06d / T06e | 令牌、审批、审计客户端方法与类型别名 |
| `packages/shared/src/api-client/index.ts`（修改，≤ 210 → ≤ 220 行） | T06d / T06e | 只加再导出与一行转发方法 |
| `agent.test.ts` / `agent-approvals.test.ts`（新建） | T06d / T06e | 请求构造与响应解析 |

### 端到端（M4-T10a ~ T10c）

| 文件 | 卡号 | 职责 |
| :--- | :--- | :--- |
| `backend/internal/api/e2e_m4_helpers_test.go`（新建，~120 行） | T10a | MCP JSON-RPC 调用、令牌签发、恶意邮件构造、审批事件等待、审计断言 |
| `backend/internal/api/e2e_m4_test.go`（新建，~145 行） | T10b | `TestMilestone4EndToEnd` |
| `backend/internal/api/e2e_m4_send_test.go`（新建，~150 行） | T10c | `TestMilestone4SendApproval` |

## 二、数据流

### 令牌鉴权链

1. 请求进入 → `AuthenticateUserOrAgent`：带 `gy_pat_` Bearer 走 `AgentAuthenticator.Middleware`（SHA-256 → `AgentTokenByHash` → 校验吊销/过期 → 注入 `AgentIdentity` + `withIdentity`），否则走人类会话中间件。
2. 下游 handler 第一步用 `IsAgentCall(r)` 判断调用者类型；Agent 调用再经 `RequireAgentPermission(level)`、`CheckAccountAllowed`、`RejectAgentPermanentDelete`、`AgentFolderFilter`。
3. 每次 Agent 调用经 `AuditAgentCall` 写 `audit_logs`（`actor_type='agent_token'`，明细脱敏）。

### AI 发信（人工确认 / 免确认）

1. Agent 调 `POST /api/v1/messages/send` 或 MCP `send_email` → 复用 `AgentSendService.DispatchAgentSend`（M4-T03b 已实现）。
2. `require_send_approval == true`：写 `outbound_approvals`（`pending`）→ `Hub.Publish` 广播 `approval.pending` → 返回 202 `{"status":"pending_approval","approval_id":...}`。
3. 人类调 `POST /api/v1/approvals/{id}/approve` → 守卫拦 Agent（403）→ `UpdateApprovalStatus(pending -> approved_sent)` → 复用发信核心真正发出 → 写 `reviewed_at`/`sent_at`/审计 → 广播 `approval.approved`。
4. `require_send_approval == false`：`CountTodaySentByToken` 校验 `daily_send_limit` → 未超限直发并记 `auto_sent`，超限返回 429。

### MCP 工具调用

1. `/mcp` 或 `/mcp/sse` 请求 → `agent_auth` 校验 Bearer → JSON-RPC `initialize` / `tools/list` / `tools/call`。
2. 工具从 `AgentFromCtx(ctx)` 取身份 → 权限/白名单/trash-junk 校验 → 调 `Deps`（Repo / Reader / Searcher / Hub / Wake / AgentSender）→ 写审计 → 返回 DTO。
3. 读信类工具返回经 `sanitizer.WrapUntrustedEmail` / `WrapCleanText` 包裹的文本，按 `offset` / `max_chars` 分段。

## 三、接口与复用点

- 复用 `CODE_MAP.md` 已列公共函数，不另写一份：
  - 鉴权：`middleware/auth.go` 的 `Authenticator.Middleware`、`middleware/agent_auth.go` 的 `AgentAuthenticator.Middleware` / `AgentFromCtx`、`middleware/agent_either.go` 的 `AuthenticateUserOrAgent` / `IsAgentCall`、`middleware/agent_scope.go` 的 `RequireAgentPermission` / `CheckAccountAllowed` / `FilterAllowedAccountIDs` / `RejectAgentPermanentDelete` / `AgentFolderFilter`、`middleware/agent_audit.go` 的 `AuditAgentCall`。
  - HTTP 工具：`middleware/ratelimit.go` 的 `WriteJSON` / `WriteError` / `DecodeJSON`；`handlers/system_handler.go` 的 `apiError` / `fail` / `handle`。
  - 数据访问：`repository/agent_token_repo.go` 的 `CreateAgentToken` / `AgentTokenByHash` / `TouchAgentTokenLastUsed`、`agent_token_admin.go` 的 `ListAgentTokens` / `UpdateAgentToken` / `RevokeAgentToken`、`agent_token_stats.go` 的 `CountTodaySentByToken`、`approval_repo.go` 的 `CreateApproval` / `GetApproval` / `ListApprovals`、`approval_status.go` 的 `UpdateApprovalStatus`、`audit_repo.go` 的 `InsertAuditLog` / `ListAuditLogs`。
  - 发信：`handlers/agent_send.go` 的 `AgentSendService.DispatchAgentSend` / `InterceptSend` / `DailySendLimitError`；`smtpengine/sender.go` 的 `Sender.SendEmail`；`smtpengine/sent_copy.go` 的 `HandleSentCopy`。
  - 清洗：`sanitizer/html_to_text.go` 的 `SanitizeHTMLToText`、`sanitizer/prompt_guard.go` 的 `WrapUntrustedEmail` / `WrapCleanText`、`sanitizer/style_filter.go` 的 `IsHiddenOrDeceptiveNode`。
  - 事件：`events/hub.go` 的 `Hub.Publish`、`TypeApprovalPending`、`TypeMessageNew`、`TypeMessageUpdated`；审批事件常量在 `handlers/approval_handler.go`（`TypeApprovalRejected/Approved/Failed`）。
  - 搜索与运行时：`search/engine.go` 的 `Engine.SearchMessages`、`api/runtime_mail.go` 的 `runtimeMailServices`。
  - 共享包：`packages/shared/src/api-client/core.ts` 的 `UnifoldTransport` / `UnifoldApiError`、`index.ts` 的 `UnifoldClient`、`m3-actions.ts` 的 `subscribeEvents`。
  - 测试夹具：`api/e2e_m2_fixture_test.go`、`api/e2e_m3_helpers_test.go`、`pkg/fakemail/recorder.go`。

## 四、风险与约束

- 单文件 ≤ 350 行；`middleware/auth.go`、`account_repo.go`、`user_repo.go`、`agent_token_repo.go`、`events/hub.go`、`action_handler.go` 等已接近上限的文件严禁追加。
- 审批与令牌接口的中间件链必须是 `AuthenticateUserOrAgent`（纯人类中间件会让 Agent 得到 401 而非要求的 403）。
- 测试函数名前缀必须匹配各卡验收命令里的 `-run` 正则（如 `TestAgentSend`、`TestApproval`、`TestAgent`、`TestAudit`、`TestMCPServer`、`TestMCPRead`、`TestMCPWrite`、`TestMilestone4EndToEnd`、`TestMilestone4SendApproval`）。
- `packages/shared/src/types/` 是 `make gen-api` 生成物，严禁提交。
