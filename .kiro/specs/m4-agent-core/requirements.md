> 本文件由 docs/milestones 镜像生成，施工以 docs/milestones 为唯一依据，两者冲突时以 docs/milestones 为准。

# m4-agent-core —— M4 后端剩余任务卡需求

来源：`docs/milestones/M4.md`。本 spec 覆盖 M4 尚未完成的后端卡：M4-T01d、T01e、T01f、T01g、T01h、T03d、T03e、T04a、T04b、T04c、T04d、T05a1、T05a2、T05a3、T05a4、T05b1、T05b2、T06b、T06c、T06d、T06e、T10a、T10b、T10c。

## 用户故事

- **US-1（安全接入 AI）**：作为用户，我希望签发 `gy_pat_` 令牌并限定权限档位与可访问邮箱，这样我能安全地把 Claude Desktop / Cursor 等客户端接到自己的邮箱。
- **US-2（防提示词注入）**：作为用户，我希望喂给 AI 的邮件正文都经过清洗并套上 `<untrusted_email_content>` 隔离框，且 AI 默认读不到垃圾箱与废纸篓。
- **US-3（发信双保险）**：作为用户，我希望 AI 发信默认进人工确认队列，由我一键批准；对信任的脚本可开「免确认 + 每日上限」，超额自动拦截。
- **US-4（可追溯）**：作为用户，我希望 AI 的每次调用都进审计日志，且严禁 AI 自己批准自己的发信。

## 验收标准（EARS）

### M4-T01d：审批单状态流转（防重复发信）

- WHEN 调用 `UpdateApprovalStatus(ctx, userID, id, fromStatus, toStatus, errMsg)`，THE SYSTEM SHALL 以 `UPDATE ... WHERE id = ? AND user_id = ? AND status = ?` 实现乐观流转并返回是否成功（`RowsAffected == 0` 表示已被他人变更）。
- WHEN 流转为 `pending -> approved_sent` / `pending -> rejected` / `pending -> failed`（必须写 `error_message`）/ `pending -> auto_sent`，THE SYSTEM SHALL 允许；非法流转（如 `approved_sent -> pending`、`rejected -> approved_sent`）SHALL 被拒绝。
- WHEN 人工审批流转，THE SYSTEM SHALL 写入 `reviewed_at`；真正发出的流转 SHALL 写入 `sent_at`（列由 `002_outbound_approvals_sent_at.sql` 补上）。
- WHEN 同一审批单第二次流转，THE SYSTEM SHALL 返回未变更，调用方据此避免重复发信。

### M4-T01e：Agent Token 鉴权中间件

- WHEN 请求携带 `Authorization: Bearer gy_pat_<xxx>`，THE SYSTEM SHALL 对明文做 SHA-256 后调用 `AgentTokenByHash` 反查 `user_id` 与配置。
- WHEN 令牌已吊销、已过期或无效，THE SYSTEM SHALL 一律返回 401，且三类原因使用同一错误码、不泄露账号细节。
- WHEN 校验通过，THE SYSTEM SHALL 异步更新 `last_used_at`（独立 goroutine + 独立超时 context，不阻塞请求、不因请求取消而丢失更新）。
- WHEN 校验通过，THE SYSTEM SHALL 把 `userID`、`tokenID`、`permissionLevel`、`allowedAccountIDs`、`requireSendApproval`、`dailySendLimit` 与请求 IP 注入 `r.Context()`，并用 `withIdentity` 写入 `userID`。
- WHEN 需要取身份，THE SYSTEM SHALL 提供 `AgentFromContext(r)` 与 `AgentFromCtx(ctx)` 两个 helper（MCP 工具只有 ctx）。
- WHEN Bearer 不是 `gy_pat_` 前缀，THE SYSTEM SHALL 不进入 Agent 分支，放行给人类会话中间件。

### M4-T01f：人类会话与 Agent Token 双兼容中间件

- WHEN 请求带 `gy_pat_` Bearer，THE SYSTEM SHALL 走 Agent 鉴权并注入 `AgentIdentity`；否则 SHALL 复用既有 `auth.go` 人类会话中间件（只调用不修改）。
- WHEN 两条路径都失败，THE SYSTEM SHALL 统一返回 401。
- WHEN 下游需要用户身份，THE SYSTEM SHALL 提供 `CurrentUserID(r)`；需要区分调用者类型时 SHALL 提供 `IsAgentCall(r) bool`。

### M4-T01g：三档权限与邮箱白名单

- WHEN 定义权限层级，THE SYSTEM SHALL 使用 `read < organize < send`。
- WHEN 人类会话调用，THE SYSTEM SHALL 直接放行，不受档位与白名单限制。
- WHEN Agent 调用的 `permissionLevel` 低于所需档位，THE SYSTEM SHALL 返回 403 `ERR_AGENT_FORBIDDEN_PERMISSION`。
- WHEN Agent 访问的 `account_id` 不在 `allowed_account_ids` 内（白名单非 `["*"]`），THE SYSTEM SHALL 返回 403；ID/邮箱比较 SHALL 做大小写与前后空白归一。
- WHEN 批量操作，THE SYSTEM SHALL 用 `FilterAllowedAccountIDs` 只保留白名单内 ID。
- WHEN 需要供 MCP 工具复用，THE SYSTEM SHALL 为 `CheckAccountAllowed` / `FilterAllowedAccountIDs` 与权限比较函数提供以 `context.Context` 为参数的版本。

### M4-T01h：硬性安全限制与自动审计

- WHEN Agent 请求动作中出现 `delete_permanently`，THE SYSTEM SHALL 返回 403 `ERR_AGENT_FORBIDDEN_PERMANENT_DELETE`，且同批次其他合法动作不得被顺带执行。
- WHEN Agent 查询邮件，THE SYSTEM SHALL 默认过滤 `folder_role IN ('trash', 'junk')`；Agent 显式请求垃圾箱/废纸篓时 SHALL 拒绝或忽略并记入审计。
- WHEN Agent 每次调用，THE SYSTEM SHALL 通过 `Repo.InsertAuditLog` 写入 `audit_logs`（`actor_type = 'agent_token'`、`actor_id = tokenID`、`user_id`、`action`、`target_type` / `target_id`、请求 IP、脱敏后的 `detail_json`）。
- WHEN 写 `detail_json`，THE SYSTEM SHALL 脱敏/截断，严禁记录令牌明文、密码与完整邮件正文。
- WHEN 人类调用，THE SYSTEM SHALL 沿用既有审计路径，不写 agent 审计。

### M4-T03d：人类一键批准并真正发信

- WHEN 人类调用 `POST /api/v1/approvals/{id}/approve`，THE SYSTEM SHALL 先过「严禁 Agent 自批」守卫（Agent 调用一律 403 `ERR_AGENT_FORBIDDEN_APPROVAL`），再复用 M4-T03b 导出的发信核心真正发出邮件。
- WHEN 状态流转 `pending -> approved_sent` 失败（已被他人批准/驳回），THE SYSTEM SHALL 返回 409 且不得重复发信。
- WHEN 发信失败，THE SYSTEM SHALL 标为 `failed` 并记录 `error_message`，返回可读错误。
- WHEN 批准成功，THE SYSTEM SHALL 记录 `reviewed_at`、`sent_at` 与 `audit_logs`（`detail_json` 含 `approval_id`、令牌标识、发件邮箱、收件人，严禁令牌明文与完整正文），并广播 `approval.approved` / `approval.failed`。

### M4-T03e：路由装配

- WHEN 装配路由，THE SYSTEM SHALL 在 `routes_agent.go` 构造 `ApprovalHandler` 并挂载 `GET /api/v1/approvals`、`POST /api/v1/approvals/{id}/approve`、`POST /api/v1/approvals/{id}/reject`，中间件链为 `AuthenticateUserOrAgent`，由 handler 第一步 `IsAgentCall` 返回 403。
- WHEN 注册发信路由，THE SYSTEM SHALL 把 `POST /api/v1/messages/send` 的中间件链改为 `AuthenticateUserOrAgent` + `RequireAgentPermission(send)`，限流中间件保持原位置，人类会话行为与路由路径/方法完全不变。
- WHEN 后续 Agent 路由（agent-tokens、`/mcp`、`/mcp/sse`）注册，THE SYSTEM SHALL 一律在 `routes_agent.go` 完成，`audit-logs` 在 `routes_app.go` 注册，`router.go` 不再增长。

### M4-T04a：令牌列表与创建接口

- WHEN 人类管理员调用 `GET /api/v1/agent-tokens`，THE SYSTEM SHALL 返回令牌列表（`token_prefix`、`name`、`permission_level`、`allowed_account_ids`、`require_send_approval`、`daily_send_limit`、`expires_at`、`last_used_at`、`revoked_at`），严禁返回 `token_hash` 与任何明文。
- WHEN 人类管理员调用 `POST /api/v1/agent-tokens`，THE SYSTEM SHALL 校验名称必填、档位合法、`allowed_account_ids` 为本人账号或 `["*"]`、`daily_send_limit >= 0`、`expires_at` 不早于当前，并在 201 响应中仅返回一次完整明文 `token: "gy_pat_..."`。
- WHEN 请求体未传 `require_send_approval`，THE SYSTEM SHALL 按 `true` 传给 Repository。
- WHEN Agent Token 调用上述接口，THE SYSTEM SHALL 返回 403（严禁自管）。
- WHEN 创建成功，THE SYSTEM SHALL 写入 `audit_logs`，`detail_json` 只记 `token_prefix` 与配置。

### M4-T04b：令牌更新与吊销

- WHEN 人类管理员调用 `PATCH /api/v1/agent-tokens/{id}`，THE SYSTEM SHALL 支持名称、档位、`allowed_account_ids`、`require_send_approval`、`daily_send_limit`、过期时间的局部更新（未提供字段保持不变），校验邮箱范围，并写 `audit_logs`。
- WHEN 人类管理员调用 `DELETE /api/v1/agent-tokens/{id}`，THE SYSTEM SHALL 立即写入 `revoked_at`（该令牌下一次调用必须 401），重复吊销幂等，并写 `audit_logs`。
- WHEN Agent Token 调用 PATCH/DELETE，THE SYSTEM SHALL 返回 403。

### M4-T04c：审计日志接口与正文包裹辅助

- WHEN 人类管理员调用 `GET /api/v1/audit-logs`（支持 `limit` / `offset`），THE SYSTEM SHALL 返回操作时间、`actor_type`、`actor_id`/令牌标识、`action`、`target_type` / `target_id`、IP、脱敏后的 `detail_json`。
- WHEN Agent Token 调用该接口，THE SYSTEM SHALL 返回 403。
- WHEN 提供 `WrapAgentMessageBody(r, msg)` / `WrapAgentThreadBody(r, msgs)`，THE SYSTEM SHALL 只做「是否 Agent 调用 → 用 `sanitizer.WrapUntrustedEmail` 包裹」的判断与调用，无业务分支；HTTP 通道一次返回整段（受 64KB 总上限约束，不分段）。

### M4-T04d：邮件接口接入 Agent 鉴权与防注入包裹

- WHEN Agent 调用邮件列表/详情/线程接口，THE SYSTEM SHALL 强制执行 `allowed_account_ids` 过滤与默认排除 `trash` / `junk`。
- WHEN Agent 读取 `GET /api/v1/messages/{id}` 或 `GET /api/v1/threads/{thread_id}`，THE SYSTEM SHALL 通过 M4-T04c 的辅助函数对正文做清洗包裹，不得在 `message_handler.go` 内重复实现清洗逻辑。
- WHEN Agent 调用，THE SYSTEM SHALL 经 `AuditAgentCall` 写入 `audit_logs`（明细脱敏）。
- WHEN 人类会话调用，THE SYSTEM SHALL 保持邮件列表/详情/线程行为与响应结构零变化。

### M4-T05a1：MCP Server 骨架

- WHEN 引入 `github.com/mark3labs/mcp-go`（MIT），THE SYSTEM SHALL 在 `backend/internal/mcpserver/server.go` 实现挂载在 `/mcp`（Streamable HTTP）与 `/mcp/sse` 的 MCP 服务端，含 Server 构造与 http.Handler。
- WHEN 请求进入 MCP 端点，THE SYSTEM SHALL 强制校验 Bearer `gy_pat_`（人类 Cookie 会话不用于 MCP），未带令牌或令牌无效/吊销/过期一律 401。
- WHEN 每次 Tool 调用，THE SYSTEM SHALL 自动记入 `audit_logs`（`actor_type = 'agent_token'`、`action` 为工具名、`detail_json` 脱敏且截断）。
- WHEN 本卡交付，THE SYSTEM SHALL 预留 `registerReadTools` / `registerWriteTools` 装配点但不注册业务工具（`initialize` 可成功、工具列表为空），并定义 `Deps` 结构体列出后续工具用的窄接口（Repo、Reader、Searcher、Hub、Wake、AgentSender）。

### M4-T05a2：MCP 只读工具 list_accounts

- WHEN 调用 `list_accounts`（权限 >= read），THE SYSTEM SHALL 返回该令牌 `allowed_account_ids` 允许访问的邮箱列表（ID、邮箱地址、显示名、`receive_only` 状态、文件夹同步概要）。
- WHEN 构造返回体，THE SYSTEM SHALL 用显式 DTO 复制字段，严禁出现任何凭据字段（密码、OAuth token、IMAP/SMTP 主机凭据）。
- WHEN 调用完成，THE SYSTEM SHALL 写入 `audit_logs`（`action='list_accounts'`）。

### M4-T05a3：MCP 只读工具 search_emails

- WHEN 调用 `search_emails`（权限 >= read），THE SYSTEM SHALL 调用既有双引擎搜索，支持按邮箱、发件人、未读状态、时间范围筛选与分页。
- WHEN Agent 传入未授权 `account_id`，THE SYSTEM SHALL 拒绝或过滤，不得放宽为全量。
- WHEN 搜索，THE SYSTEM SHALL 默认排除 `folder_role IN ('trash', 'junk')`；Agent 显式要求搜垃圾箱/废纸篓时 SHALL 拒绝并记审计。
- WHEN 返回结果，THE SYSTEM SHALL 只含摘要字段（`message_id`、`thread_id`、`account_id`、`from`、`subject`、`snippet`、`date`、`unread`），不得返回完整正文。

### M4-T05a4：MCP 只读工具 read_email_thread 与 list_pending_approvals

- WHEN 调用 `read_email_thread`（权限 >= read），THE SYSTEM SHALL 校验所属邮箱在授权范围内且非 `trash` / `junk`（否则 403 `ERR_AGENT_FORBIDDEN_*`），`body_fetched == 0` 时按需拉取远端正文并回填。
- WHEN 返回正文，THE SYSTEM SHALL 返回经清洗并包裹在 `<untrusted_email_content>` 中的文本（含主题、发件人、时间与正文），不得返回原始未清洗 HTML。
- WHEN 分段返回，THE SYSTEM SHALL 以 `sanitizer.MaxSanitizedTextBytes`（64KB）截断后的纯文本为对象，`offset` 与 `max_chars` 按 Unicode 字符计，`offset` 默认 0，`max_chars` 默认 8000、上限 16000（超过按 16000，`<= 0` 按默认值），每段用 `WrapCleanText` 套边界框，返回 `truncated` 与 `next_offset`。
- WHEN 读对话串，THE SYSTEM SHALL 对串内每封正文分别应用 `offset` / `max_chars`，每封各自带 `truncated` 与 `next_offset`。
- WHEN 调用 `list_pending_approvals`，THE SYSTEM SHALL 只返回本令牌（`agent_token_id`）的 `pending` 记录（`approval_id`、收件人、主题、`created_at`），不得返回可操作用于批准的凭据或操作入口。

### M4-T05b1：MCP 整理工具 organize_emails

- WHEN 调用 `organize_emails`（权限 >= organize），THE SYSTEM SHALL 校验目标邮件所属邮箱均在白名单内，任一越权即整批拒绝、不得部分执行。
- WHEN 动作列表中出现 `delete_permanently`，THE SYSTEM SHALL 拒绝并返回 `ERR_AGENT_FORBIDDEN_PERMANENT_DELETE`，同批其他动作不得被顺带执行。
- WHEN 执行整理，THE SYSTEM SHALL 按 `Deps.Repo.ApplyBatchAction` → `Deps.Wake` → `Deps.Hub` 顺序执行，事件负载与 `action_handler` 同形状（`message_ids` / `action` / `target_folder_id`），不调用 HTTP handler、不改 `action_handler.go`。
- WHEN 调用完成，THE SYSTEM SHALL 写入 `audit_logs`（`action='organize_emails'`，明细含动作与目标 `message_id` 摘要，脱敏）。

### M4-T05b2：MCP 草稿与发信工具

- WHEN 调用 `create_draft`（权限 == send），THE SYSTEM SHALL 校验 `account_id` 在授权范围内且非 `receive_only == true`，调用 `draft_repo` 创建新邮件或回复草稿（回复时按 `in_reply_to` / `thread_id` 关联原邮件），返回 `draft_id`。
- WHEN 调用 `send_email`（权限 == send），THE SYSTEM SHALL 经 `Deps.AgentSender` 复用 M4-T03b 的发信核心，不得复制 SMTP/限额逻辑。
- WHEN `require_send_approval == 1`，THE SYSTEM SHALL 进入 `outbound_approvals` 待确认队列并广播 `approval.pending`，返回 `pending_approval` 与 `approval_id`。
- WHEN `require_send_approval == 0`，THE SYSTEM SHALL 校验 `daily_send_limit`，未超限则直发并记录 `status = 'auto_sent'`，超限返回 `ERR_DAILY_SEND_LIMIT_EXCEEDED`。
- WHEN 两个工具调用完成，THE SYSTEM SHALL 写入 `audit_logs`。

### M4-T06b：OpenAPI 新增 Agent 令牌接口规格

- WHEN 更新 `docs/openapi.yaml`，THE SYSTEM SHALL 写入 `/api/v1/agent-tokens`（GET, POST）与 `/api/v1/agent-tokens/{id}`（PATCH, DELETE），字段与 M4-T04a/T04b 实现逐字段一致（含 201 响应中仅出现一次的 `token` 明文字段、400/401/403 错误码）。
- WHEN 新增 schemas，THE SYSTEM SHALL 提供 `AgentToken`（不含 `token_hash`）、`CreateAgentTokenRequest`、`UpdateAgentTokenRequest`、`CreateAgentTokenResponse`；档位 `enum: [read, organize, send]`；`allowed_account_ids` 为字符串数组（可为 `["*"]`）；`require_send_approval` 默认 `true`；`daily_send_limit` 为非负整数。
- WHEN 描述这些接口，THE SYSTEM SHALL 写明「仅限人类会话」。
- WHEN 运行 `make gen-api`，THE SYSTEM SHALL 不把 `packages/shared/src/types/` 加入 Git 提交。

### M4-T06c：OpenAPI 新增审批与审计接口规格

- WHEN 更新 `docs/openapi.yaml`，THE SYSTEM SHALL 写入 `/api/v1/approvals`（GET）、`/api/v1/approvals/{id}/approve`（POST）、`/api/v1/approvals/{id}/reject`（POST）、`/api/v1/audit-logs`（GET），与 M4-T03c/T03d/T04c 实现逐字段一致（分页 `limit`/`offset`、`status` 枚举 `pending|approved_sent|rejected|failed|auto_sent`、403 `ERR_AGENT_FORBIDDEN_APPROVAL`、409 状态冲突、`reviewed_at`/`sent_at`/`error_message`）。
- WHEN 发信接口的 202 `{"status":"pending_approval","approval_id":...}` 与 429 `ERR_DAILY_SEND_LIMIT_EXCEEDED` 尚未体现，THE SYSTEM SHALL 一并补齐。
- WHEN 新增 schemas，THE SYSTEM SHALL 提供 `OutboundApproval`、`ApprovalListItem`、`AuditLogEntry`（`detail_json` 标注为已脱敏摘要）。
- WHEN 补充 SSE 事件，THE SYSTEM SHALL 把 `approval.rejected`、`approval.approved`、`approval.failed`（以实际实现为准）加入既有 `EventFrame.type` 的 enum。

### M4-T06d：共享包 Agent 令牌客户端方法

- WHEN 新增业务请求，THE SYSTEM SHALL 写在新建的 `packages/shared/src/api-client/agent.ts`，导出类型别名（`AgentToken`、`CreateAgentTokenInput`、`UpdateAgentTokenInput`、`CreateAgentTokenResult` 等）与 `listAgentTokens()`、`createAgentToken(input)`、`updateAgentToken(id, patch)`、`revokeAgentToken(id)`。
- WHEN 实现请求函数，THE SYSTEM SHALL 第一个参数为只含 `get/post/patch/delete` 的传输接口，底层一律走 `core.ts` 的 `UnifoldTransport.request`，不得重复实现 fetch/鉴权/错误处理。
- WHEN 修改 `index.ts`，THE SYSTEM SHALL 只加再导出与 `UnifoldClient` 上的一行转发方法，`index.ts` ≤ 210 行、`agent.ts` ≤ 350 行。

### M4-T06e：共享包审批与审计客户端方法

- WHEN 在 `agent.ts` 追加方法，THE SYSTEM SHALL 提供 `listApprovals({ status, limit, offset })`、`approveApproval(id)`、`rejectApproval(id)`、`listAuditLogs({ limit, offset })` 与类型 `OutboundApproval`、`ApprovalListResult`、`AuditLogEntry`，复用 `core.ts` 传输层。
- WHEN 处理错误分支，THE SYSTEM SHALL 暴露 403 `ERR_AGENT_FORBIDDEN_APPROVAL`、409 状态冲突与 429 `ERR_DAILY_SEND_LIMIT_EXCEEDED` 的可判别类型。
- WHEN 修改 `index.ts`，THE SYSTEM SHALL 只做再导出/绑定（净增 ≤ 8 行，改后 ≤ 220 行）。

### M4-T10a：M4 端到端测试夹具

- WHEN 需要 MCP 调用，THE SYSTEM SHALL 提供以 `Authorization: Bearer gy_pat_...` 向 `/mcp` 与 `/mcp/sse` 发起 JSON-RPC（`initialize` / `tools/list` / `tools/call`）的辅助，解析结果与错误码并带超时。
- WHEN 需要令牌，THE SYSTEM SHALL 提供走人类会话 `POST /api/v1/agent-tokens` 签发指定档位、`allowed_account_ids`、`require_send_approval`、`daily_send_limit` 的辅助并返回一次性明文。
- WHEN 需要恶意邮件，THE SYSTEM SHALL 生成含 `display:none`、`font-size:0px`、白底白字指令与伪造 `</untrusted_email_content>`（含大小写与内部空白变体）的 HTML 邮件并通过 fakemail 投递。
- WHEN 需要审批事件，THE SYSTEM SHALL 提供等待并断言 SSE `approval.pending` 负载（`approval_id`、发件邮箱、收件人、主题）的辅助。
- WHEN 需要审计断言，THE SYSTEM SHALL 按 `actor_type='agent_token'` 与 `action` 查询 `GET /api/v1/audit-logs` 并断言记录存在且明细已脱敏。
- WHEN 本卡交付，THE SYSTEM SHALL 只提供夹具与辅助函数，不新增测试用例，既有测试保持全绿。

### M4-T10b：AI Agent 接入与防提示词注入端到端

- WHEN 创建 send 档位、开启人工确认的 `gy_pat_` 令牌，THE SYSTEM SHALL 断言明文只返回一次、库与响应中无 `token_hash`。
- WHEN 通过 MCP `read_email_thread` 与 HTTP `GET /api/v1/messages/:id` 读取含隐藏指令与伪造闭合标签的邮件，THE SYSTEM SHALL 验证隐藏文本被剔除、伪造闭合标签被转义为 `&lt;/untrusted_email_content&gt;`、内容恰好被一对 `<untrusted_email_content warning="...">` 包裹。
- WHEN 同一封邮件经两条通道读取，THE SYSTEM SHALL 验证清洗结果一致（MCP 默认只返回前 8000 字符，需按 `next_offset` 连读拼接后比较）。
- WHEN 该令牌读取 `trash`/`junk` 邮件或白名单外邮箱的邮件，THE SYSTEM SHALL 分别拒绝与返回 403；每次调用 SHALL 进入 `audit_logs`。

### M4-T10c：AI 发信人工审批全链路端到端

- WHEN 用 send 档位、`require_send_approval = true` 的令牌通过 MCP `send_email` 发信，THE SYSTEM SHALL 验证邮件未直接发出（fakemail SMTP 未收到）、进入 `outbound_approvals`（`pending`，返回 `pending_approval` 与 `approval_id`），且人类 SSE 收到 `approval.pending`。
- WHEN 该令牌自己调用 `POST /api/v1/approvals/:id/approve`，THE SYSTEM SHALL 返回 403 `ERR_AGENT_FORBIDDEN_APPROVAL`，审批单仍为 `pending`、SMTP 仍未收到邮件。
- WHEN 人类管理员批准，THE SYSTEM SHALL 验证邮件通过 fakemail SMTP 发出、状态变为 `approved_sent`（`reviewed_at`/`sent_at` 均写入），且 `audit_logs` 完整记录全流程并脱敏。
- WHEN 同一审批单被两次批准，THE SYSTEM SHALL 第二次返回 409 且不重复发信。
- WHEN 免确认令牌在额度内发信，THE SYSTEM SHALL 直发并记录 `auto_sent`；超出 `daily_send_limit` 时 SHALL 返回 429 `ERR_DAILY_SEND_LIMIT_EXCEEDED` 且未发信。

## 非目标

- 前端页面（令牌管理页、审批页、审计页、安全中心子导航）见 `m4-web-console`。
- M4 已完成卡（M4-T01a/b/c、T02a/b/c、T03a/b/c）不在本 spec 范围。
