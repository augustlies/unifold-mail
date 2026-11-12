# CODE_MAP —— 「归一」(Unifold) 代码地图

> 新增公共函数时在本文件对应位置补一行。

规矩以根目录 `AGENTS.md` 为准；架构细节见 `docs/BLUEPRINT.md`。以下条目均已 grep 核对（未列出的包，如 `mobile/`，当前仓库中尚不存在）。

## 一、目录职责

- `backend/cmd/unifold/` 唯一入口：`serve` 与 `rotate-master-key` 子命令、首个管理员引导
- `backend/internal/api/` 路由组装（`router.go`、`routes_app.go`、Agent 可达路由 `routes_agent.go`）、邮件运行时服务（`runtime_mail.go`）、SPA 嵌入与 PWA 静态文件头（`spa_embed.go`）、E2E 测试
- `backend/internal/api/handlers/` 各 REST 处理器：认证/TOTP、账号、文件夹/附件、消息/线程、草稿、批量动作、发信、SSE、健康检查
- `backend/internal/api/middleware/` 会话 JWT/Cookie 鉴权、Agent 令牌鉴权与权限范围、审计、限流、JSON 读写工具
- `backend/internal/mcpserver/` 原生 MCP 服务端：/mcp（Streamable HTTP）、/mcp/sse 与 /mcp/message，仅接受 gy_pat_ 令牌，工具调用审计钩子
- `backend/internal/autodiscover/` 三级自动发现：内置服务商表 + Thunderbird ISPDB + DNS MX
- `backend/internal/config/` 环境变量与主密钥（KEK）加载
- `backend/internal/mailoauth/` Gmail / Microsoft OAuth2 配置（环境变量）与令牌 JSON 读写、过期判断、刷新（叶子包，api 与 IMAP/SMTP 引擎可引用，它不反向依赖）
- `backend/internal/crypto/` AES-256-GCM 信封加密、Argon2id 密码哈希、TOTP 与恢复码
- `backend/internal/db/` SQLite 打开、WAL、迁移执行器（`db.go`、`migrate.go`）
- `backend/internal/db/migrations/` 只加不删的增量 SQL 迁移（`001_init.sql`、`002_...sql`）
- `backend/internal/db/repository/` 全部业务表的数据访问层（方法首参为 `ctx, userID`）
- `backend/internal/events/` SSE 用的进程内按用户分发事件中心
- `backend/internal/imapengine/` 双连接 IMAP（IDLE + Worker）、同步、CONDSTORE、MOVE 回落、MIME 解析、字符集解码、附件缓存、线程归并、连接探测
- `backend/internal/sanitizer/` 邮件 HTML 转纯文本、隐藏/欺骗性节点过滤（供 Agent 读取前清洗）
- `backend/internal/search/` 双引擎搜索：FTS5 trigram、1-2 字短查询扫描、远端 IMAP SEARCH
- `backend/internal/smtpengine/` SMTP 发信、限速、回复头、「已发送」副本按服务商去重
- `backend/pkg/fakemail/` 测试用内存假 IMAP/SMTP 服务器
- `packages/shared/src/api-client/` Web 与 Expo 共用的强类型 API 客户端与类型别名
- `packages/shared/src/i18n/` Web 与 Expo 共用的中英双语词典（`zh-CN.json`、`en-US.json`）与语言解析（无 `i18next` 运行时依赖）
- `packages/shared/src/types/` 由 `make gen-api` 从 `docs/openapi.yaml` 生成的 `openapi.d.ts`（已 gitignore，不提交）
- `web/src/`（根文件）`App.tsx` 路由壳、`auth.ts` 登录状态与全局 `api` 实例、`appI18n.ts` 翻译函数
- `web/src/components/` 界面组件：侧栏、邮件列表、线程阅读器、沙箱 iframe、工具栏、收件人输入、添加账号弹窗、搜索栏
- `web/src/hooks/` 实时事件订阅与 React Query 缓存的乐观更新/回滚
- `web/src/pages/` 页面：登录、收件箱、账号管理、安全设置、AI 令牌管理
- `docs/` 蓝图、决定、问题、OpenAPI 契约；`docs/milestones/` M1–M6 任务卡
- `docs/design/web/` 网页版界面定稿（截图、HTML、`shared.css`、`logo.svg`、`TOKENS.md` 设计令牌）；网页前端卡以此为准

## 二、公共函数/工具在哪

### 鉴权：会话（人类用户）
- 会话鉴权中间件 → backend/internal/api/middleware/auth.go : `Authenticator.Middleware`（构造 `NewAuthenticator`）
- 登录签发会话与 Cookie → backend/internal/api/middleware/auth.go : `Authenticator.StartSession` / `SessionTokens`
- 刷新令牌 / 清 Cookie → backend/internal/api/middleware/auth.go : `Authenticator.Refresh` / `Authenticator.ClearCookies`
- JWT 签发与校验 → backend/internal/api/middleware/token.go : `NewTokenIssuer`、`TokenIssuer.Issue`、`TokenIssuer.Verify`、`Claims`
- 取当前身份 → backend/internal/api/middleware/identity.go : `UserID`、`Role`、`SessionID`、`IsAdmin`
- 会话持久化 → backend/internal/db/repository/user_session_repo.go : `CreateSession`、`SessionByTokenHash`、`RevokeSession`、`RevokeAllSessions`
- 登录接口 → backend/internal/api/handlers/auth_handler.go : `AuthHandler.Login`、`AuthHandler.VerifyTOTP`；会话刷新/登出在 auth_handler_session.go : `Refresh`、`Logout`
- 改密码与登出所有设备接口（POST /api/v1/auth/password 与 /api/v1/auth/sessions/revoke-all，仅人类会话 `Auth.Middleware`、Agent 令牌 401；改密码外层套 `LoginLimiter.Middleware`，旧密码错记 `LoginLimiter.Failure` 并回 403 `INVALID_CREDENTIALS`，新密码按 rune 计 < 12 或与旧密码相同回 400 `PASSWORD_TOO_WEAK`，成功后更新 Argon2id 哈希、吊销该用户全部会话、清 Cookie 并写 `auth.password_changed` 审计；登出所有设备吊销全部会话、清 Cookie 并写 `auth.sessions_revoked_all` 审计）→ backend/internal/api/handlers/auth_handler_password.go : `AuthHandler.ChangePassword`、`AuthHandler.RevokeAllSessions`、`MinLoginPasswordLen`（12）

### 鉴权：Agent 令牌
- Agent Bearer 令牌中间件 → backend/internal/api/middleware/agent_auth.go : `AgentAuthenticator.Middleware`（构造 `NewAgentAuthenticator`）
- Agent 身份与上下文 → backend/internal/api/middleware/agent_auth.go : `AgentIdentity`、`AgentFromContext`、`AgentFromCtx`、`WithAgentIdentity`
- 人类或 Agent 二选一鉴权 → backend/internal/api/middleware/agent_either.go : `NewEitherAuthenticator`、`EitherAuthenticator.Middleware`、`CurrentUserID`、`IsAgentCall`
- 权限等级检查 → backend/internal/api/middleware/agent_scope.go : `RequireAgentPermission`、`CheckAgentPermission`、`AgentPermissionAllows`
- 账号范围检查 → backend/internal/api/middleware/agent_scope.go : `CheckAccountAllowed(Ctx)`、`FilterAllowedAccountIDs(Ctx)`
- 禁止 Agent 永久删除 → backend/internal/api/middleware/agent_scope.go : `RejectAgentPermanentDelete`
- Agent 文件夹角色过滤 → backend/internal/api/middleware/agent_scope.go : `AgentFolderFilter` / `AgentFolderGuard`（`CheckRole`、`Clause`、`FilterSummaries`）
- 范围错误写回 → backend/internal/api/middleware/agent_scope.go : `WriteAgentScopeError`
- Agent 调用审计与脱敏 → backend/internal/api/middleware/agent_audit.go : `AgentAuditor.AuditAgentCall(Ctx)`、`SanitizeAuditDetail`
- 令牌持久化 → backend/internal/db/repository/agent_token_repo.go : `CreateAgentToken`、`AgentTokenByHash`、`TouchAgentTokenLastUsed`；管理在 agent_token_admin.go : `ListAgentTokens`、`UpdateAgentToken`、`RevokeAgentToken`；发信计数在 agent_token_stats.go : `CountTodaySentByToken`
- 发信审批接口与「严禁 Agent 自批」守卫 → backend/internal/api/handlers/approval_handler.go : `NewApprovalHandler`（第 4 参 `*middleware.AgentAuditor`，nil 不写拒绝审计）、`ApprovalHandler.RegisterProtected`（挂 GET 列表、GET 详情、approve 与 reject 路由，链为 `EitherAuthenticator.Middleware` + 通用限流 + 私有 `reviewerOnly`：先跑 `guardHumanReviewer`，拦下 Agent 时经 `ApprovalHandler.Auditor` 写 actor_type=agent_token、action=approval.list/get/approve/reject、detail 带 denied:true 与拒绝原因的审计）、`ApprovalHandler.List/Reject`、`guardHumanReviewer`（包内私有）、`ErrCodeAgentForbiddenApproval`、事件常量 `TypeApprovalRejected/Approved/Failed`；`ApprovalHandler.Sender`（`*AgentSendService`，nil 时 /approve 回 503）
- 发信审批单条详情（GET /api/v1/approvals/{id}，仅人类审阅者，返回列表项全部字段外加完整不截断的 `body_text`、`body_html`、HTML 可见文本 `body_html_text`、`display_body`（html/text）与 `body_mismatch`）→ backend/internal/api/handlers/approval_detail.go : `ApprovalHandler.Get`（私有 `approvalDetailView`）
- Agent 令牌管理接口（仅人类会话，Agent 调用 403 `ErrCodeAgentForbiddenTokenAdmin`）→ backend/internal/api/handlers/agent_token_handler.go : `NewAgentTokenHandler`、`AgentTokenHandler.RegisterProtected`（GET/POST /api/v1/agent-tokens，链为 `EitherAuthenticator.Middleware` + 通用限流）、`AgentTokenHandler.List/Create`（创建仅在 201 响应返回一次明文 `token`，未传 require_send_approval 按 true）、私有 `guardHumanTokenAdmin`、`agentTokenError`
- 语言偏好接口（GET/PATCH /api/v1/preferences，`authn.Middleware` + 通用限流，仅人类会话、Agent 令牌 401，不要求管理员；回 `{locale}`，非法值 400 `ERR_INVALID_LOCALE`；在 routes_app.go 注册）→ backend/internal/api/handlers/preferences_handler.go : `NewPreferencesHandler`、`PreferencesHandler.RegisterProtected`、`PreferencesHandler.Get/Update`、`ErrCodeInvalidLocale`
- 审计日志分页查询接口（GET /api/v1/audit-logs，仅人类会话，Agent 调用 403 `ErrCodeAgentForbiddenAuditLog`；在 routes_app.go 注册）→ backend/internal/api/handlers/audit_handler.go : `NewAuditHandler`、`AuditHandler.RegisterProtected`、`AuditHandler.List`（limit/offset，倒序，输出前用 `SanitizeAuditDetail` 再脱敏 detail_json）
- Agent 读信正文清洗包裹（人类原样返回；Agent 调用时正文换成 `sanitizer.WrapUntrustedEmail` 结果并清空 body_html，附件名逐个过 `sanitizer.WrapUntrustedField` 并复制切片；列表/搜索摘要的 `Subject`/`Snippet`/`FromName`/`FromAddress` 在 `filterSummaries` 里同样包裹）→ backend/internal/api/handlers/message_agent_guard.go : `WrapAgentMessageBody`、`WrapAgentThreadBody`、私有 `wrapAgentAttachments`
- 邮件读取路由的 Agent 范围守卫（`MessageHandler.Either` 非 nil 时 /api/v1/messages、/messages/{id}、/threads/{thread_id} 链为 `EitherAuthenticator.Middleware` + `RequireAgentPermission(read)` + 限流；白名单外邮箱 403 `ERR_AGENT_FORBIDDEN_ACCOUNT`，显式 trash/junk 或读其中邮件 403 `ERR_AGENT_FORBIDDEN_FOLDER`，列表与线程静默过滤；成功与被拒均经 `AuditAgentCall` 写 list_messages/read_message/read_thread 审计）→ backend/internal/api/handlers/message_agent_guard.go : 私有 `agentMailScope`（`checkListFilter`、`filterSummaries`、`checkMessage`、`filterThread`、`audit`）
- Agent 禁用远程搜索（`/api/v1/messages?q=…&remote=true` 由 Agent 调用时，搜索前经 `agentMailScope.deny` 回 403 `ERR_AGENT_REMOTE_SEARCH_FORBIDDEN` 并写 denied 的 list_messages 审计；人类会话不受影响）→ backend/internal/api/handlers/message_agent_guard.go : `ErrAgentRemoteSearchForbidden`、`ErrCodeAgentRemoteSearchForbidden`；判定在 message_handler.go : `MessageHandler.search`
- Agent 令牌更新与吊销接口（PATCH/DELETE /api/v1/agent-tokens/{id}，路由在 `AgentTokenHandler.RegisterProtected`）→ backend/internal/api/handlers/agent_token_update.go : `AgentTokenHandler.Update`（局部更新，空 `allowed_account_ids` 回 400）、`AgentTokenHandler.Revoke`（写 revoked_at，重复吊销幂等且不重复审计）
- 人类批准并真正发信 → backend/internal/api/handlers/approval_send.go : `ApprovalHandler.Approve`（CAS 前若 `bodiesDiffer` 为真回 409 `ErrCodeApprovalBodyMismatch` 并写审计、不发信；先 CAS pending→approved_sent，失败 409；再用发信核心的 Sender/SentCopy 发出；发信失败转 failed 并写 error_message、清 sent_at，回 502 `ErrCodeApprovalSendFailed`）
- 共享装配对象 → backend/internal/api/routes_app.go : `appRoutes.Either`（共享的 `EitherAuthenticator`）、`appRoutes.SendCore`（发信路由与 /approve 共用的 `AgentSendService`）
- Agent 可达路由的构造与挂载（在此构造 `ApprovalHandler` 并注入 `Either`/`SendCore`/`AgentAuditor`，挂审批三条路由，结果存入 `appRoutes.ApprovalHandler`；构造并注册 `AgentTokenHandler`；构造 MCP Server 并挂 /mcp、/mcp/sse、/mcp/message，外层先套按 IP 600 次/分钟 + 按令牌 120 次/分钟限流）→ backend/internal/api/routes_agent.go : `mountAgentRoutes`、`mcpDeps`（从 appRoutes 一次性装配 `mcpserver.Deps`）
- MCP 服务端骨架 → backend/internal/mcpserver/server.go : `New`、`Deps`（窄接口 `Repo`/`Reader`/`Searcher`/`AgentSender` + `Auth`/`Hub`/`Wake`）、`Server.MCP`（注册工具用）、`Server.StreamableHandler`/`SSEHandler`/`SSEMessageHandler`（均强制 gy_pat_，否则 401；SSE 会话只接受开它的令牌）；常量 `PathStreamable`/`PathSSE`/`PathSSEMessage`；tools/list 与每次 tools/call（含失败与被拒，工具提前返回也照写）经 `AgentAuditor.AuditAgentCallCtx` 写 audit_logs（私有 `audit`；被拒调用 detail 带 `is_error:true` 与拒绝原因，取自私有 `toolErrorText`）；工具里用 `middleware.AgentFromCtx(ctx)` 取身份
- MCP 只读工具注册与 list_accounts（白名单邮箱 + 文件夹概要，显式 DTO 不含凭据，trash/junk 不计入）→ backend/internal/mcpserver/tools_read.go : `registerReadTools`（私有，后续只读工具在此加注册）、`ToolListAccounts`
- MCP 只读工具 search_emails（经 `Deps.Searcher` 双引擎搜索，按邮箱/发件人/未读/时间筛选与 offset 分页；白名单外 account_id 拒绝、未指定时逐个白名单邮箱搜索；folder_role 为 trash/junk 拒绝；只回摘要 DTO 不含正文；`From`/`Subject`/`Snippet` 均过 `sanitizer.WrapUntrustedField`）→ backend/internal/mcpserver/tools_search.go : `ToolSearchEmails`、`newSearchHitView`；MCP 工具里 Agent 范围错误转「ERR_AGENT_FORBIDDEN_*: 说明」工具错误 → 同文件私有 `toolScopeError`
- MCP 只读工具 read_email_thread（message_id 读单封或 thread_id 读整串，经 `Deps.Reader` 按需拉正文；白名单外邮箱与 trash/junk 拒绝；正文先 `sanitizer.CleanEmailBody` 再按 rune 切 [offset, offset+max_chars) 段，每段 `sanitizer.WrapCleanText` 套边界框，带 truncated/next_offset）与 list_pending_approvals（只回本令牌 pending 审批单，无批准入口）→ backend/internal/mcpserver/tools_read_thread.go : `ToolReadEmailThread`、`ToolListPendingApprovals`、`ReadDefaultMaxChars`（8000）、`ReadMaxChars`（16000）
- MCP 写工具注册与 organize_emails（权限 ≥ organize；先 `RejectAgentPermanentDelete` 整批拒绝 delete_permanently，再整批预检：消息存在、白名单内、非 trash/junk，archive/trash 按角色找目标文件夹、move 目标不得为 trash/junk；全部通过后逐动作 `Repo.ApplyBatchAction` → `Wake` → `Hub` 广播 message.updated，负载同 action_handler）→ backend/internal/mcpserver/tools_write.go : `registerWriteTools`（私有，后续写工具在此加注册）、`ToolOrganizeEmails`
- MCP 草稿与发信工具（权限 == send）→ backend/internal/mcpserver/tools_send.go : `ToolCreateDraft`（白名单内且非 receive_only 邮箱；in_reply_to_message_id 或 thread_id（取串内最新可读邮件）关联原信并校验非 trash/junk；只新建，经 `Repo.CreateOrUpdateDraft`）、`ToolSendEmail`（经 `Deps.AgentSender.DispatchAgentSend` 复用发信核心：人工确认入队回 pending_approval + approval_id，免确认直发回 sent，超限回 ERR_DAILY_SEND_LIMIT_EXCEEDED）；私有 `sendToolError`（发信/草稿错误转「CODE: 说明」，SMTP 细节不回传）、`jsonToolResult`
- 发信路由鉴权链 → backend/internal/api/handlers/send_handler.go : `SendHandler.Either`（非 nil 时链为 `EitherAuthenticator.Middleware` + `RequireAgentPermission(send)` + 限流；nil 时仅人类会话）
- 令牌哈希/随机生成（包内私有）→ backend/internal/api/middleware/helpers.go : `hashToken`、`randomToken`、`bearerToken`

### 限流
- 限流器 → backend/internal/api/middleware/ratelimit.go : `NewLimiter`、`NewLoginLimiter`、`NewGeneralLimiter`、`Limiter.Allow/Failure/Success/Middleware`
- 自定义键限流与 Agent 令牌限流键（供 MCP 三端点在鉴权前做按令牌 120/min + 按 IP 600/min 双层限流；Bearer 令牌键为 `"tok:"` + `sha256` 前 16 位 hex、不存原文，无 Bearer 回落 `"ip:"+ClientIP`）→ backend/internal/api/middleware/ratelimit_keyed.go : `Limiter.KeyedMiddleware`、`AgentTokenRateKey`、`MCPIPRequestsPerMinute`（600）
- 客户端 IP 与可信反代 → backend/internal/api/middleware/client_ip.go : `ClientIP`（限流/审计/会话用；只有 RemoteAddr 在可信列表且 `CF-Connecting-IP` 是合法 IP 才认该头，`X-Forwarded-For` 永不读）、`ConfigureTrustedProxies`（包级 atomic，router.go 按 `Options.TrustedProxies` 设置，nil 不信任任何反代）、`IsHTTPSRequest`（TLS，或可信反代发来的 `X-Forwarded-Proto: https`；供 `Authenticator.SecureCookiesAuto` 判定 Cookie Secure）

### HTTP 错误返回 / JSON 响应
- 写 JSON 成功响应 → backend/internal/api/middleware/ratelimit.go : `WriteJSON`
- 写 JSON 错误信封 → backend/internal/api/middleware/ratelimit.go : `WriteError`
- 解析请求体 JSON → backend/internal/api/middleware/ratelimit.go : `DecodeJSON`
- 处理器错误类型与包装（handlers 包内私有）→ backend/internal/api/handlers/system_handler.go : `apiError`、`fail`、`handle`
- 匿名存活探针（`GET /api/v1/system/health`，只回 `{status:"ok"}`，数据库不通 503 `DATABASE_UNAVAILABLE`；不含内存/日志模式/主密钥状态）与登录后详细状态（`GET /api/v1/system/status`，`auth.Middleware` 人类会话、不要求管理员，Agent 令牌与匿名均 401；回 `status`/`database`/`alloc_mb`/`sys_mb`/`master_key_unbacked_up`）→ backend/internal/api/handlers/system_handler.go : `SystemHandler.Health`、`SystemHandler.Status`、`NewSystemHandler`、`SystemHandler.RegisterPublic`/`RegisterProtected`
- 各处理器的领域错误映射 → handlers/message_handler.go : `messageError`；draft_handler.go : `draftError`；action_handler.go : `actionError`；send_handler.go : `sendError`；approval_handler.go : `approvalError`、`queryInt`（可选整数查询参数）

### 数据库调用
- 打开 SQLite / 迁移 → backend/internal/db/db.go : `Open`、`DB.SQLDB`、`DB.Ping`；backend/internal/db/migrate.go : `DB.Migrate`
- 整库在线一致性快照 → backend/internal/db/snapshot.go : `DB.VacuumInto(ctx, dest)`（参数化 `VACUUM INTO ?`；内存库回 `ErrSnapshotUnsupported`；dest 已存在或目录不存在报错，失败删残留文件；整库运维语句，不带 user_id）
- 每小时维护清理器 → backend/internal/db/janitor.go : `Janitor`（字段 `Store`/`Cache`/`DB`/`Now`/`Interval` 默认 1h/`AuditRetention` 默认 90 天）、`Janitor.RunOnce`（逐用户删过期会话、超期审计、孤立正文，单用户出错 slog 警告后继续；调一次 `Cache.Trim`；本地周日 02:00–05:00 且距上次 ≥ 6 天跑 `PRAGMA wal_checkpoint(TRUNCATE)` + `PRAGMA optimize`；回 `JanitorReport` 只含计数）、`Janitor.Run`（先跑一次再按 Interval 定时，ctx 取消即返回）、窄接口 `MaintenanceStore`（`*repository.Repository` 满足）/`CacheTrimmer`、常量 `DefaultJanitorInterval`/`DefaultAuditRetention`
- 清理器生产装配 → backend/internal/api/janitor_wiring.go : 私有 `startJanitor(opts, runtime)`（`opts.Database` 为 `*db.DB` 才启动 `Janitor.Run`，`Cache` 复用 `runtime.cache`，返回的 stop 取消并等协程退出、可重复调用）；router.go 的 `Options.Janitor`（默认 false，main.go 设 true）/`Options.JanitorInterval`，`Close()` 先停清理器再关运行时
- repository 入口 → backend/internal/db/repository/user_repo.go : `New(sqlDB) *Repository`
- 用户 → user_repo.go : `CreateUser`、`GetUserByID`、`GetUserByUsername`、`UpdatePassword`、`EnableTOTP`、`DisableTOTP`、`EnsureAdmin`
- 用户界面语言偏好 → user_locale_repo.go : `UpdateUserLocale`（`WHERE id = ?`，非法值 `ErrInvalidArgument`，未知用户 `ErrNotFound`）、`IsValidLocale`、常量 `LocaleSystem`/`LocaleZhCN`/`LocaleEnUS`
- 邮箱账号 → account_repo.go : `CreateAccount`、`ListAccounts`、`GetAccount`、`UpdateAccount`、`UpdateAccountCredential`、`DeleteAccount`
- 文件夹 → folder_repo.go : `UpsertFolders`、`ListFoldersByAccount`、`UpdateFolderSyncState`、`UpdateFolderOptions`
- 消息 → message_repo.go : `InsertMessage`、`GetMessage`；message_query_repo.go : `ListMessages`；message_sync_repo.go : `UpdateMessageFlagsBatch`、`DeleteMessagesByFolder`
- 正文（zstd）→ body_repo.go : `SaveMessageBody`、`GetMessageBody`
- 线程 → message_thread_repo.go : `ListThreadCandidates`、`ListThreadCandidatesByMessageIDs`；thread_query_repo.go : `GetThreadMessages`
- 附件 → attachment_repo.go : `ReplaceMessageAttachments`、`ListAttachmentsByMessage`、`GetAttachment`、`GetInlineAttachmentByCID`、`UpdateAttachmentCache`、`TouchAttachmentAccess`、`ListCachedAttachmentsByLRU`、`ClearAttachmentCachePath`
- 同步动作队列 → sync_action_repo.go : `ClaimPendingActions`（同一事务先把 `updated_at` 早于 `SyncActionStaleAfter`（10 分钟）的滞留 `processing` 行回收为 `pending`，再领取 pending/failed）、`MarkActionDone`、`MarkActionFailed`（第 `SyncActionMaxRetries`（8）次失败转 `SyncActionDead`，`dead` 行留表不删、不再被领取，`ListSyncActions` 仍可见）、`ListSyncActions`；批量 → sync_action_batch.go : `ApplyBatchAction`（事务内私有 helper 在 sync_action_queue.go : `queueSyncActions`）
- 草稿 → draft_repo.go : `CreateOrUpdateDraft`、`GetDraft`、`ListDrafts`、`DeleteDraft`
- 发信审批 → approval_repo.go : `CreateApproval`、`GetApproval`、`ListApprovals`；approval_status.go : `UpdateApprovalStatus`（流转：pending→其余四态，approved_sent→failed 供批准后发信失败回写）
- 审计日志 → audit_repo.go : `InsertAuditLog`、`ListAuditLogs`
- 主密钥轮换（同一事务重包全部 DEK + 重封全部 TOTP 密钥，乐观锁、试解校验，任一失败整体回滚）→ master_key_rotation.go : `RotateMasterKey`、`MasterKeyRotation`（Accounts/TOTPSecrets 计数）；事务内 DEK 重包（私有）→ account_key_rotation.go : `rotateAccountDEKsTx`
- 定期维护清理（供清理协程用）→ maintenance_repo.go : `ListUserIDs`（系统级枚举用户 id，不带 userID，同 `HasUsers`）、`DeleteExpiredSessions`（expires_at < nowMs）、`DeleteAuditLogsBefore`（created_at < cutoffMs）、`DeleteOrphanMessageBodies`（message_id 不在同用户 messages 里的正文兜底删除）；均回删除行数，空 userID 回 `ErrInvalidArgument`
- 事务：无通用 helper，各方法内直接 `r.db.BeginTx`，示例见 `UpsertFolders`、`SaveMessageBody`、`ApplyBatchAction`、`ClaimPendingActions`、`ReplaceMessageAttachments`

### 邮件解析与清洗
- BODYSTRUCTURE 解析附件/正文分段 → backend/internal/imapengine/mime_parser.go : `ParseBodyStructure`、`ParseBodyParts`、`AttachmentMeta`、`BodyPart`
- RFC 2047 头与文件名解码 → backend/internal/imapengine/mime_filename.go : `DecodeRFC2047Header`、`DecodeMIMEFilename`
- 字符集（GBK 等）→ backend/internal/imapengine/charset.go : `CanonicalCharset`（包内私有 `charsetReader`、`decodeCharset`、`decodeCharsetString`）
- 传输解码（base64 / quoted-printable，先传输解码再字符集解码；正文、列表摘要、附件流式共用同一套）→ backend/internal/imapengine/transfer_decode.go : `DecodeTransferEncoding(encoding, raw, truncated)`（去空白/CRLF，截断时 base64 裁到 4 的整数倍、QP 去掉末尾不完整的 `=`/`=X`；出错保留已解前缀，一个字节没解出回原文）；包内私有 `transferDecodeReader`（附件 `copyDecoded` 用）、`decodeBodySection(part, raw, limit)`（`fetchMessageText`/`fetchTextParts`/`attachSnippets` 用，`len(raw) >= limit` 视为截断）；测试夹具 `fakemail.Message.BodyEncoding`/`BodyCharset` 让正文分段按该编码上线
- 摘要提取 → backend/internal/imapengine/mime_snippet.go : `ExtractSnippet`
- 线程归并 → backend/internal/imapengine/threading.go : `ResolveThreadID`、`NormalizeThreadSubject`、`NormalizeMessageID`、`ReferenceMessageIDs`
- 已发送副本 RFC822 解析（私有）→ backend/internal/smtpengine/sent_copy_parse.go : `parseSentRFC822`、`extractMIMEBodies`
- HTML 转安全纯文本 → backend/internal/sanitizer/html_to_text.go : `SanitizeHTMLToText`
- 隐藏/欺骗性节点判定 → backend/internal/sanitizer/style_filter.go : `IsHiddenOrDeceptiveNode`
- `<untrusted_email_content>` 包裹（正文）→ backend/internal/sanitizer/prompt_guard.go : `WrapUntrustedEmail`、`CleanEmailBody`、`WrapCleanText`、`EscapeUntrustedTags`
- `<untrusted_email_content>` 包裹（单个短字段：主题/发件人/摘要/附件名）→ backend/internal/sanitizer/prompt_guard.go : `WrapUntrustedField`（空串原样返回；否则 `singleLine` + `EscapeUntrustedTags` 后包成同一行的一对标签；幂等）
- 前端 HTML 消毒（DOMPurify）→ web/src/components/EmailSandboxFrame.tsx : `sanitizeEmailHtml`、`EmailSandboxFrame`、`SANDBOX_ATTRS`
- 左侧导航（聚合视图 + 每个邮箱的文件夹树；文案全部走 `t('mail.sidebar.*')`，`AGGREGATE_VIEWS` 只存 `labelKey`，渲染时取词）→ web/src/components/Sidebar.tsx : `Sidebar`、`SidebarProps`、`AGGREGATE_VIEWS`、`AggregateRole`、`MailSelection`
- 邮件/会话列表（去重摘要、颜色胶囊、会话封数、附件图标、游标分页；文案走 `t('mail.list.*')`，`ROLE_LABEL_KEYS` 存 key）→ web/src/components/MessageList.tsx : `MessageList`、`MessageListProps`、`relativeTime`（随语言取词）、`toEpochMs`
- 顶部搜索栏（关键词、只看未读、远端穿透；文案走 `t('mail.search.*')`）→ web/src/components/SearchBar.tsx : `SearchBar`、`SearchBarProps`
- 界面语言下拉框（主导航右侧；三个选项 `system`/`zh-CN`/`en-US` 取 `language.*`，「简体中文」「English」任何语言下显示原文；挂载后 `client.getPreferences()` 与本地偏好不同时以服务端为准调 `setLocalePreference`，用户切换先 `setLocalePreference` 立即生效再 `client.updatePreferences`，失败保留本地选择并就地提示 `language.saveFailed`）→ web/src/components/LanguageSwitcher.tsx : `LanguageSwitcher`、`LanguageSwitcherProps`、`OPTION_LABEL_KEYS`

### IMAP 引擎
- 双连接管理 → backend/internal/imapengine/conn_pool.go : `NewAccountConnManager`、`AccountConnManager.Start/Close/WithWorker/Do`；状态在 conn_pool_worker.go : `Status`、`AuthFailed`；IDLE 通知在 idle_watcher.go : `NewMail`；重连补同步 + 15 分钟兜底：IDLE 断线重连后（非首次连上）`SELECT INBOX` 成功即调一次 `notifyNewMail`，periodic_resync.go : `PeriodicResyncInterval`（15 分钟）、`ConnManagerOptions.ResyncInterval`（0 取默认、负数关闭），私有 `runPeriodicResync` 定时走同一条 `OnNewMail` 链路，Close 或 auth_error 后退出
- 同步 → sync_worker.go : `NewSyncWorker`、`SyncWorker.SyncAccount`、`SyncInitialFolder`；condstore.go : `SyncFolderIncremental`；body_backfill.go : `BackfillRecentBodies`
- 文件夹分类 → folders.go : `ClassifyFolder`、`ClassifyListData`
- 动作执行与 MOVE 回落 → action_executor.go : `NewActionExecutor`、`RunPendingActions`；move_fallback.go : `MoveMessagesWithFallback`
- 按需拉正文 → on_demand_body.go : `NewBodyService`、`EnsureMessageBody`、`EnsureThreadBodies`
- 附件流式与缓存 → attachment_stream.go : `NewAttachmentStreamer`、`StreamAttachment`、`StreamInlineByCID`；attachment_cache.go : `NewAttachmentCache`、`NewDefaultAttachmentCache`、`AttachmentCache.Reserve`（LRU 淘汰 + 孤儿 `.bin` 清理）；attachment_cache_trim.go : `AttachmentCache.Trim`（定时清理入口，`Reserve(ctx, 1)` 把占用压回上限以内，满足 `db.CacheTrimmer`）
- 附件下载断线重连重试（私有）→ attachment_fetch_retry.go : `fetchWithRetry`（连接坏掉且客户端尚未收到任何字节时，换新连接重试一次，并清空暂存缓存文件）
- 连接取消钩子与断线判定（包内私有）→ backoff.go : `closeOnCancel`（返回的 unhook 执行后保证不再关连接，返回 false 表示取消已先生效）、`isConnBroken`（含 EOF）；conn_pool_worker.go : `clientClosed`（Worker 复用前丢弃已被服务端断开的连接）
- 测试用服务端主动断线 → backend/pkg/fakemail/imap_hangup.go : `Server.DropIMAPConnections`（从服务端关闭全部 IMAP 连接，模拟空闲超时）、`Server.DropNextSelects`（接下来 n 次 SELECT/EXAMINE 直接断开连接）
- 真服务器集成测试（可选，需 docker；`make itest` 起 GreenMail 容器，CI job `integration`；默认 `make test` 不跑）→ backend/internal/imapengine/greenmail_integration_test.go（build tag `integration`，`TestGreenMail*`）
- 连接探测 → probe.go : `TestAccountConnection`；退避与鉴权错误 → backoff.go : `NewBackoff`、`IsAuthFailed`
- 运行时聚合（API 层调用入口）→ backend/internal/api/runtime_mail.go : `runtimeMailServices`（`SyncAccount`、`EnsureMessageBody`、`StreamAttachment`、`SearchRemote` 等）；IDLE 触发的后台同步成功后经私有 `publishNewMail` 发 `message.new`（`data: {"source":"idle"}`，不含邮件内容；`events` 字段由 router.go 设为 `opts.Events`，nil 不发，同步失败不发）
- 改授权码 / 改 IMAP 服务器 / 删邮箱后丢弃旧连接管理器 → backend/internal/api/runtime_mail_invalidate.go : `runtimeMailServices.InvalidateAccount(accountID)`（锁内从 `managers`、`syncLocks` 删掉该项，释放锁后 `AccountConnManager.Close()`；不在缓存里时空操作；下次 `managerFor` 按库里最新凭据重建，`authFail` 随之清掉）；挂钩 → backend/internal/api/handlers/account_handler.go : `AccountHandler.OnAccountChanged`（nil 不通知；`Update` 带非空 `credential` 或带 `imap` 时、`Delete` 删库成功后调用；只改显示名/SMTP/同步天数不调；routes_app.go 设为 `runtime.InvalidateAccount`）

### SMTP 引擎与搜索
- 发信 → backend/internal/smtpengine/sender.go : `NewSender`、`Sender.SendEmail`、`SendRequest`、`SendResult`（投递成功后标已回复失败为非致命，见 `SendResult.AnsweredMarkFailed`）
- Agent 发信核心（人工确认入队 / 免确认每日上限，HTTP 与 MCP 共用）→ backend/internal/api/handlers/agent_send.go : `NewAgentSendService`、`AgentSendService.DispatchAgentSend`、`AgentSendService.InterceptSend`、`AgentSendParams`、`AgentSendResult`、`DailySendLimitError`、`ErrDailySendLimitExceeded`
- Agent 发信正文一致性校验与纯文本派生（仅传 HTML 时用 `SanitizeHTMLToText` 派生 `BodyText`，双正文按 `strings.Fields` 比较可见文本不一致拒发并记 `rejected_body_mismatch` 审计）→ backend/internal/api/handlers/agent_send_body.go : `ErrBodyMismatch`、`ErrCodeBodyMismatch`（包内私有 `approvalVisibleText`、`bodiesDiffer`、`normalizeAgentBody`）
- 发信请求转换与已发送副本（handlers 包内私有）→ backend/internal/api/handlers/send_handler.go : `toEngineRequest`、`storeSentCopy`、`writeDailyLimitError`
- 已发送去重 → backend/internal/smtpengine/sent_copy.go : `ShouldSkipImapAppend`、`NewSentCopyHandler`、`HandleSentCopy`；sent_copy_store.go : `WorkerAppender`、`RepoSentStore`
- 本地搜索 → backend/internal/search/engine.go : `NewEngine`、`Engine.SearchMessages`；远端 → remote_search.go : `WorkerRemoteSearcher.SearchRemote/FetchRemoteHeaders`；远程一遍跳过 trash/junk 文件夹（除非请求的 `FolderRole` 正是该角色或指定了该 `FolderID`），命中位置用真实文件夹角色 → remote_search.go 私有 `remoteFolderHidden`、`remoteHit`
- 自动发现 → backend/internal/autodiscover/autodiscover.go : `New`、`Service.Discover`、`SplitEmail`；providers.go : `LookupProvider`

### 事件发布
- 事件中心 → backend/internal/events/hub.go : `NewHub`、`Hub.Publish`、`Hub.Subscribe`、`Hub.SubscriberCount`、`Hub.Close`
- 事件类型与序列化 → backend/internal/events/hub.go : `Event`、`Event.Marshal`、`TypeMessageNew`、`TypeMessageUpdated`、`TypeAccountStatus`、`TypeApprovalPending`、`TypeResyncRequired`
- SSE 端点 → backend/internal/api/handlers/events_handler.go : `NewEventsHandler`、`EventsHandler.Stream`；现有发布点 → action_handler.go : `BatchAction`；send_handler.go : `SendHandler.Events`（可为 nil，发信副本入库后发 `message.new`，草稿删除后发 `message.updated`，私有 `publish`）

### 加密
- 信封加密 → backend/internal/crypto/envelope.go : `SealCredential`、`OpenCredential`、`RewrapDEK`、`GenerateDEK`、`SealWithKey`、`OpenWithKey`
- 密码哈希 → backend/internal/crypto/password.go : `HashPassword`、`VerifyPassword`
- 备份包加解密（备份密码 Argon2id 派生 + AES-256-GCM，format 作附加数据）→ backend/internal/crypto/backup_cipher.go : `EncryptBackupPayload`、`DecryptBackupPayload`、`BackupPackage`、`BackupFormatV1`、`BackupKDFArgon2id`、`BackupPasswordMinLen`（8，按 rune 计）、错误 `ErrBackupPasswordTooShort`/`ErrBackupFormat`/`ErrBackupDecrypt`
- 备份载荷组装与跨 KEK 恢复（handlers 包内私有，供备份接口用）→ backend/internal/api/handlers/backup_payload.go : `buildBackupPayload`（本机 KEK 解出明文凭据 + 文件夹 + 令牌元数据，不含 token_hash/encrypted_*，返回 JSON 与账号数）、`restoreBackupPayload`（新 KEK 逐账号 `SealCredential` 新 DEK → `CreateAccount` → `UpsertFolders`；同邮箱已存在跳过记入 Skipped，令牌只计数 `AgentTokensNotRestored`；载荷坏返回 `errBackupPayload`）、`backupPayload`、`backupRestoreResult`
- 备份导出/导入接口（POST /api/v1/system/backup/export 与 /import，仅人类会话 `authn.Middleware` + 通用限流，非管理员 403 `FORBIDDEN`；export 校验当前密码后回 `{filename, package}`；import 限 1MB（超限 413 `PAYLOAD_TOO_LARGE`），三种解密错误映射 400 `ERR_BACKUP_PASSWORD_TOO_SHORT`/`ERR_BACKUP_DECRYPT_FAILED`/`ERR_BACKUP_FORMAT_INVALID`，用本机 KEK 恢复并回 `{imported, skipped, agent_tokens_not_restored}`；容量 1 的信号量串行化 Argon2id，忙时 429 `ERR_BACKUP_BUSY`；审计 backup.export/backup.import 只记计数）→ backend/internal/api/handlers/backup_handler.go : `NewBackupHandler`、`BackupHandler.RegisterProtected`、`BackupHandler.Export`、`BackupHandler.Import`（在 routes_app.go 注册）
- 整库快照流式下载（**POST** /api/v1/system/backup/snapshot，链同 export：`authn.Middleware` + 通用限流，非管理员 403 `FORBIDDEN`，Agent 令牌 401，GET 该路径 405；请求体 `{current_password}` 经 `middleware.DecodeJSON` 读入，用 `Repo.GetUserByID` + `crypto.VerifyPassword` 复核登录密码，错/缺 401 `INVALID_CREDENTIALS` 且不产生快照文件、不写审计；`BackupHandler.Snapshot` 为 nil 或内存库回 503 `ERR_SNAPSHOT_UNAVAILABLE`；与导出/导入共用信号量，忙时 429 `ERR_BACKUP_BUSY`；`VacuumInto` 写到库同目录 `.snapshot-<随机>.db.tmp` 后 `io.Copy` 流式回传并 defer 删除；审计 backup.snapshot 只记 bytes；routes_app.go 在 `opts.Database` 为 `*db.DB` 时注入）→ backend/internal/api/handlers/backup_snapshot.go : `BackupHandler.DownloadSnapshot`、`SnapshotDB`（窄接口 `VacuumInto`/`Path`/`InMemory`）、私有 `backupSnapshotRequest`
- TOTP → backend/internal/crypto/totp.go : `GenerateTOTPSecret`、`TOTPURI`、`ValidateTOTP`、`GenerateRecoveryCodes`、`HashRecoveryCode`、`VerifyRecoveryCode`

### 配置
- 加载配置与主密钥 → backend/internal/config/config.go : `Load`、`NewLoader`、`Loader.Load`、`Config`、`MasterKeySource`
- 主密钥解析与默认文件路径 → backend/internal/config/config.go : `ParseMasterKey`、`DefaultMasterKeyFilePaths`
- 主密钥文件读写与原子替换（供 rotate-master-key 用）→ backend/internal/config/master_key_file.go : `ReadMasterKeyFile`、`StageMasterKeyFile`（写同目录 `path.new`，0600 + fsync，已存在则拒绝）、`CommitMasterKeyFile`（原文件先复制为 `.old-<UTC 时间戳>` 再 rename 原子替换并 fsync 目录，回备份路径）、`DiscardStagedMasterKey`
- rotate-master-key 子命令（`--key-file` 缺省取 `UNIFOLD_MASTER_KEY_FILE`、再 `/etc/unifold/master.key`；先核对文件密钥等于 --old-key，暂存 → 事务轮换 → 原子替换）→ backend/cmd/unifold/rotate_master_key.go : `runRotateMasterKey`
- 网络设置（Secure Cookie 模式 + 可信反代列表）→ backend/internal/config/network_settings.go : `LoadNetworkSettings(getenv)`、`NetworkSettings`、`CookieSecureMode`（`CookieSecureAlways`/`CookieSecureAuto`/`CookieSecureOff`）、常量 `EnvCookieSecure`/`EnvTrustedProxies`、错误 `ErrInvalidNetworkSetting`（错误信息只带变量名不回显值；`0.0.0.0/0`、`::/0` 拒绝）

### 邮箱 OAuth2（mailoauth）
- 提供方配置 → backend/internal/mailoauth/config.go : `Provider`（`ProviderGoogle`/`ProviderMicrosoft`）、`Providers`、`ClientCredentials`、`LoadProvidersFromEnv(getenv)`（读 `UNIFOLD_PUBLIC_URL` 与 `UNIFOLD_OAUTH_{GOOGLE,MICROSOFT}_CLIENT_{ID,SECRET}`、`UNIFOLD_OAUTH_MICROSOFT_TENANT`（缺省 `common`），常量 `Env*`）、`Providers.Enabled()`（ClientID 与 PublicURL 都非空才启用，nil 不启用）、`Providers.OAuth2Config(p)`（Scope `GoogleScopes`/`MicrosoftScopes`，RedirectURL = PublicURL + `CallbackPath`；未启用回 `ErrProviderDisabled`）、`ProviderForEmail(email)`（gmail/googlemail → google，outlook/hotmail/live/msn → microsoft）、`MailServers(p)`（回 IMAP/SMTP `ServerEndpoint`，Security 为 `tls`/`starttls`，取 `autodiscover.SecurityTLS`/`SecurityStartTLS`）
- 令牌 → backend/internal/mailoauth/token.go : `Token`（provider/access_token/refresh_token/token_type/expiry，含密钥，不得打印或回传）、`ParseToken`、`Token.Marshal`、`Token.NeedsRefresh(now)`（距过期 < `RefreshLeeway`（5 分钟）或 Expiry 为零值）、`Refresh(ctx, cfg, tok)`（HTTP 客户端经 ctx 的 `oauth2.HTTPClient` 注入；新响应无 refresh_token 时保留旧的；invalid_grant 回 `ErrInvalidGrant`，其余回 `ErrRefreshFailed`，不带上游响应内容）、`ErrInvalidToken`

### SPA 静态资源与 PWA 文件
- 嵌入前端与 PWA 静态文件响应头 → backend/internal/api/spa_embed.go : `NewSPAHandler`、`spaHandler.ServeHTTP`（`/api`、`/mcp` 原样转后端，其余 GET/HEAD 走嵌入产物，未知无扩展名路由回 `index.html`）、`spaHandler.serveFile`（`assets/` 下 immutable 缓存；`sw.js` 额外 `Cache-Control: no-cache` + `Service-Worker-Allowed: /`；按扩展名查 `spaContentTypes` 显式设 `Content-Type`，`.webmanifest` → `application/manifest+json`，不依赖容器里的 `mime.types`）、`isBackendPath`、`serveEmbedded`（`X-Content-Type-Options: nosniff` + `http.ServeContent`）、常量 `spaSWFile`、`spaContentTypes`

### 前端 API 客户端与共享类型
- 底层传输（会话、CSRF、自动刷新）→ packages/shared/src/api-client/core.ts : `UnifoldTransport`（`request`、`requestBlob`（二进制响应，回 `{blob, headers}`，失败与 `request` 共用私有 `failure` 构造 `UnifoldApiError`、401 触发 `onUnauthorized`）、`setSession`）、`UnifoldApiError`、`readEnvelope`、`readCookie`、`CSRF_COOKIE`
- 完整客户端 → packages/shared/src/api-client/index.ts : `UnifoldClient`（`login`、`listAccounts`、`listMessages`、`getThread`、`sendMessage`、`subscribeEvents` 等）
- 邮件读取函数 → packages/shared/src/api-client/mail.ts : `listMessagesPath`、`attachmentDownloadPath`、`listFolders`、`getMessage`、`getThread`
- 动作/草稿/发信/SSE 解析 → packages/shared/src/api-client/m3-actions.ts : `batchAction`、`saveDraft`、`sendMessage`、`subscribeEvents`、`parseEventBlock`、`reconnectDelay`
- Agent 令牌管理（仅人类会话）→ packages/shared/src/api-client/agent.ts : `listAgentTokens`、`createAgentToken`（响应含一次性明文 `token`）、`updateAgentToken`（未定义字段不发送）、`revokeAgentToken`；类型 `AgentToken`、`CreateAgentTokenInput`、`UpdateAgentTokenInput`、`CreateAgentTokenResult`、`AgentTransport`；`UnifoldClient` 上有同名转发方法
- 审批队列与审计日志（仅人类会话）→ packages/shared/src/api-client/agent.ts : `listApprovals`（status/limit/offset，未传不进 query）、`getApproval`（GET /api/v1/approvals/{id}，回含完整正文的 `ApprovalDetail`）、`approveApproval`、`rejectApproval`、`listAuditLogs`（limit/offset）；类型 `OutboundApproval`、`ApprovalListItem`、`ApprovalDetail`、`ApprovalListResult`、`ApprovalStatus`、`AuditLogEntry`、`AuditLogListResult`、`ListApprovalsParams`、`ListAuditLogsParams`；错误判别 `AGENT_ERROR_CODES`、`agentErrorKind`（403 ERR_AGENT_FORBIDDEN_APPROVAL/AUDIT_LOG、409 ERR_APPROVAL_ALREADY_DECIDED、409 ERR_APPROVAL_BODY_MISMATCH（`bodyMismatch`）、502 ERR_APPROVAL_SEND_FAILED、429 ERR_DAILY_SEND_LIMIT_EXCEEDED → `AgentErrorKind`，供前端选文案）；`UnifoldClient` 上有同名转发方法
- 备份与恢复（仅人类管理员会话）→ packages/shared/src/api-client/system.ts : `exportBackup`（POST /api/v1/system/backup/export，回 `{filename, package}`）、`importBackup`（POST /import，回 `{imported, skipped, agent_tokens_not_restored}`）、`BACKUP_SNAPSHOT_PATH`（POST 整库快照路径）；类型 `BackupPackage`、`BackupExportRequest`、`BackupExportPayload`、`BackupImportRequest`、`BackupImportPayload`、`BackupSnapshotRequest`、`SystemTransport`；错误判别 `BACKUP_ERROR_CODES`、`backupErrorKind`（ERR_BACKUP_PASSWORD_TOO_SHORT/DECRYPT_FAILED/FORMAT_INVALID/BUSY、INVALID_CREDENTIALS、FORBIDDEN → `BackupErrorKind`）；`UnifoldClient` 上有同名转发方法，另有 `downloadBackupSnapshot(currentPassword)`（POST 快照 + CSRF，回 `{blob, filename}`，文件名取自 `Content-Disposition`，取不到用 `unifold-snapshot.db`，经 `requestBlob` 发送，非 2xx 由其抛 `UnifoldApiError`）
- 用户界面语言偏好（仅人类会话，GET/PATCH /api/v1/preferences，取值 `system`/`zh-CN`/`en-US` 与 `@unifold/shared/i18n` 的 `LocalePreference` 一致）→ packages/shared/src/api-client/system.ts : `getPreferences`、`updatePreferences`、类型 `Preferences`、`UpdatePreferencesRequest`；`UnifoldClient` 上有同名转发方法
- 共享类型 → core.ts / mail.ts / m3-actions.ts 中 `export type X = S['X']` 别名（来源：生成的 `src/types/openapi.d.ts`）
- 改登录密码与登出所有设备（仅人类会话，POST + CSRF；成功后服务端吊销全部会话含本机）→ packages/shared/src/api-client/index.ts : `UnifoldClient.changePassword(body)`（POST /api/v1/auth/password）、`UnifoldClient.revokeAllSessions()`（POST /api/v1/auth/sessions/revoke-all）、类型别名 `ChangePasswordRequest`、`ChangePasswordPayload`、`RevokeSessionsPayload`（定义在 index.ts）
- 登录后系统详细状态（`GET /api/v1/system/status`，人类会话专用）→ packages/shared/src/api-client/index.ts : `UnifoldClient.systemStatus()`、`SystemStatusPayload`（别名定义在 index.ts，不改 core.ts）
- 共享中英词典与语言解析（`@unifold/shared/i18n` 子路径导出，不依赖 `i18next`）→ packages/shared/src/i18n/index.ts : `resources`（`{'zh-CN':{translation},'en-US':{translation}}`，可直接传给 `i18next.init`）、`zhCN`、`enUS`、`SUPPORTED_LOCALES`、`LOCALE_PREFERENCES`、`resolveLocale`、`isLocalePreference`；类型 `Locale`、`LocalePreference`、`TranslationCatalog`
- Web 全局客户端与登录状态 → web/src/auth.ts : `api`、`useAuthStore`、`AuthPhase`
- Web 实时事件与缓存 → web/src/hooks/useRealtimeEvents.ts : `useRealtimeEvents`、`snapshotBatchCache`、`restoreBatchCache`；realtimeEvents.ts : `handleRealtimeEvent`；batchCache.ts : `applyBatchActionToCache`
- Web 翻译与语言偏好（资源来自 `@unifold/shared/i18n`，web 内不再内联词典）→ web/src/appI18n.ts : `t(key, options?)`（第二参插值）、`getLocalePreference`、`setLocalePreference(pref)`（写 localStorage 键 `LOCALE_STORAGE_KEY`=`unifold.locale`，存储不可用只改内存；调 `i18n.changeLanguage` 并同步 `<html lang>`，回解析后的 `Locale`）、`useLocale()`（`useSyncExternalStore` 订阅 `languageChanged`，App.tsx 用它作 `AppShell` 的 key 让切换后整棵界面重新取词）；初始语言＝本地偏好经 `resolveLocale(pref, navigator.languages)`，vitest 下固定 zh-CN
- PWA Service Worker 注册与系统通知 → web/src/pwa/registerServiceWorker.ts : `registerServiceWorker`（仅生产构建且支持时以 `/` 作用域注册 `/sw.js`，App.tsx 启动时调用）、`showSystemNotification({title, body, url, tag})`（仅 `Notification.permission === 'granted'` 时经 `navigator.serviceWorker.ready` 调 `showNotification`，`data.url` 供点击直达）、`SystemNotificationInput`、`SERVICE_WORKER_URL`；SW 本体 web/public/sw.js（手写 JS：预缓存外壳与图标，`/assets/*` 缓存优先，导航网络优先断网回退 `/`，`/api/`、`/mcp` 不缓存；notificationclick 聚焦已开窗口并 navigate 到同源 `data.url`，否则 openWindow）；外壳链接（manifest、图标、apple-touch-icon、iOS/移动端 Web App meta、`viewport-fit=cover`）在 web/vite.config.ts 的 `shell()`，图标在 `web/public/icons/`（`icon.svg`、`icon-192.png`、`icon-512.png`（maskable 满铺）、`apple-touch-icon.png`（180，不透明）），由 web/src/pwa/pwaAssets.test.ts 核对存在性与 PNG 尺寸
- 新邮件 / 待审批系统通知（`client.subscribeEvents` 订阅；`message.new` 且 `data.source === 'idle'` → `pwa.newMailTitle`，url `/?view=inbox`（带 thread_id 追加 `&thread=`），正文只放缓存里的邮箱地址；`approval.pending` → `pwa.approvalTitle`，url `/?view=security&tab=approvals`，正文只放主题/发件地址；仅 `document.visibilityState === 'hidden'` 时经 `showSystemNotification` 发出，同一 tag 只弹一次；第二参 `enabled` 为 false 不订阅，卸载关订阅；返回 `permission` 与点击时才调用的 `requestPermission()`，App.tsx 在 `permission === 'default'` 时显示「开启新邮件通知」按钮）→ web/src/hooks/useNewMailNotifications.ts : `useNewMailNotifications`、`NewMailNotifications`、`NotificationPermissionState`；点击直达：App.tsx 私有 `initialView` 读 `?view=inbox|accounts|security`（非法回退 inbox），InboxPage 挂载时读一次 `?thread=` 打开该会话
- PWA「安装到桌面」能力探测与入口按钮 → web/src/hooks/usePWAInstall.ts : `usePWAInstall()`（捕获 `beforeinstallprompt` 并 `preventDefault` 后返回 `canInstall`、`promptInstall()`（弹一次即丢弃事件）、`isStandalone`（`matchMedia('(display-mode: standalone)')` 或 iOS `navigator.standalone`）、`isIOS`；`appinstalled` 后清空事件）、`isIOSSafari(userAgent)`、`BeforeInstallPromptEvent`（浏览器事件最小接口，非 API 类型）；按钮 → web/src/components/InstallAppButton.tsx : `InstallAppButton`（可安装时显示「安装到桌面」按钮，iOS Safari 未安装时显示 `pwa.iosInstallHint` 提示，独立窗口下不渲染；App.tsx 主导航挂载，样式沿用导航按钮）
- AI 令牌管理页（列表：前缀掩码/权限徽章/邮箱范围/确认策略/最近使用/过期/已吊销；一键吊销经 `window.confirm` 二次确认后调 `client.revokeAgentToken` 并刷新列表；「创建 AI 令牌」按钮打开 `CreateTokenModal`，创建成功后把一次性明文交给 `McpConfigSnippetModal` 展示并刷新列表；文案全部走 `t('tokens.*')` / `t('errors.*')`，`PERMISSION_LABEL_KEYS`、`PERMISSION_HINT_KEYS` 存 key，`formatTime` 的「从未使用/永不过期」传 key）→ web/src/pages/AgentTokensPage.tsx : `AgentTokensPage`、`AgentTokensPageProps`、`PERMISSION_LABEL_KEYS`、`PERMISSION_HINT_KEYS`
- 发信待确认队列页（只拉 status=pending；卡片含发件邮箱/收件人/主题/正文摘要/令牌前缀掩码/提交时间；pending 卡片「查看全文」展开 `ApprovalFullBody`，勾选已读且内容一致前「批准」禁用（驳回不受限，收起即撤销已读）；「批准」「驳回」调 `client.approveApproval` / `client.rejectApproval`，处理中锁住全部按钮，成功提示并刷新列表；409 与 502 提示并刷新，409 ERR_APPROVAL_BODY_MISMATCH 提示内容不一致并把该项记为「内容不一致」、批准按钮此后一直禁用，403 ERR_AGENT_FORBIDDEN_APPROVAL 提示重新登录；错误判别用 `agentErrorKind`；文案全部走 `t('approvals.*')` / `t('errors.*')`）→ web/src/pages/ApprovalsPage.tsx : `ApprovalsPage`、`ApprovalsPageProps`、`APPROVALS_PAGE_SIZE`（20）；历史记录筛选（默认「待确认」，另有全部/已批准发出/免确认直发/已驳回/发送失败）、limit/offset「加载更多」（一页不满即无下一页）、只有 pending 卡片有批准/驳回按钮、failed 展示 error_message、auto_sent 标注免确认直发与令牌前缀；批准/驳回后按前缀 `['approvals','list']` 失效，重拉当前筛选的全部已加载页
- 全局「AI 发信待确认」SSE 横幅（自带 `client.subscribeEvents` 订阅与右上角 fixed 定位，宿主一行挂载；approval.pending 入队，按 approval_id 已见集合去重，多条堆叠显示「共 N 条待处理」；approval.approved/rejected/failed 事件移出队列；每次 onOpen（含重连）补拉 pending 列表（limit 200）补齐错过的请求与正文摘要；横幅不能批准：「查看并审批」切到安全中心「发信待确认审批」标签（调 `openSecurityTab('approvals')`，不点 DOM、不自己写 URL），「驳回」调 `client.rejectApproval`，409 视为已在别处处理并移除；处理后失效 `['approvals','list']`；卸载时关订阅、清提示定时器；文案全部走 `t('approvals.banner.*')` / `t('errors.*')`）→ web/src/components/ApprovalToastBanner.tsx : `ApprovalToastBanner`、`ApprovalToastBannerProps`、`BANNER_NOTICE_MS`（4000）
- 审批单完整正文（按 id 用 react-query 拉 `client.getApproval`；`display_body === 'html'` 时经 `EmailSandboxFrame` 渲染 `body_html`，纯文本折叠在下方，否则 `<pre>` 不截断显示 `body_text`；`body_mismatch` 红框「纯文本与 HTML 内容不一致，已禁止批准」；复选框「我已阅读将要发出的全文」经 `onReadChange(checked && !body_mismatch)` 通知父组件，加载失败、后台刷新失败（同时撤销勾选）或卸载时报 false）→ web/src/components/ApprovalFullBody.tsx : `ApprovalFullBody`、`ApprovalFullBodyProps`
- 发信记录状态筛选栏与「加载更多」→ web/src/pages/ApprovalStatusFilter.tsx : `ApprovalStatusFilter`（role=tablist/tab）、`LoadMoreButton`（含「已加载 N 条」计数）、`APPROVAL_STATUS_LABEL_KEYS`（五种状态的词典 key，卡片徽章共用）、`approvalStatusLabel`（按当前语言取状态名）、`APPROVAL_FILTERS`（`{value, labelKey}`）、`ApprovalFilter`（`ApprovalStatus | 'all'`）；文案全部走 `t('approvals.*')`
- 安全审计日志页（按时间倒序 limit/offset 分页 +「加载更多」，复用 `LoadMoreButton`；每条展示时间、执行者类型徽章、Agent 令牌名与 `token_prefix` 掩码（取自脱敏 detail_json 的 `name`/`token_prefix`，取不到回退 actor_id）、动作名 + 原始 action、目标类型/ID、IP、可展开的格式化 detail_json（超 `AUDIT_DETAIL_MAX_CHARS` 截断）；执行者类型与动作关键词为**前端过滤**（后端只支持 limit/offset），故「加载更多」始终按未过滤页大小推进；detail_json 原样展示不还原；文案全部走 `t('audit.*')` / `t('errors.*')`，`AUDIT_ACTOR_FILTERS` 只存 `labelKey`，私有 `ACTOR_LABEL_KEYS`/`ACTION_LABEL_KEYS` 存 key、渲染时经 `actorLabel`/`actionLabel` 取词，错误判别用 `agentErrorKind`）→ web/src/pages/AuditLogsPage.tsx : `AuditLogsPage`、`AuditLogsPageProps`、`AUDIT_PAGE_SIZE`（20）、`AUDIT_DETAIL_MAX_CHARS`（1200）、`AuditActorFilter`、`AUDIT_ACTOR_FILTERS`
- 安全中心子导航容器（五个标签：两步验证 (TOTP) / AI 令牌管理 / 发信待确认审批 / 安全审计日志 / 备份与恢复；`SECURITY_TABS` 只存 `labelKey`（`securityTabs.*`），标签与 `aria-label` 渲染时取词；`role=tablist/tab/tabpanel`，左右方向键与 Home/End 切换；面板惰性渲染——切到才挂载，已访问的保留不重拉；当前标签写入 URL query `?tab=` 支持直达与刷新保持，非法值回退默认 `totp`；TOTP 面板由宿主以 `totpPanel` 注入，不复制实现）→ web/src/components/SecuritySettingsTabs.tsx : `SecuritySettingsTabs`、`SecuritySettingsTabsProps`、`SecurityTabId`、`SECURITY_TABS`、`SECURITY_TAB_QUERY_KEY`、`DEFAULT_SECURITY_TAB`、`readSecurityTab`、`writeSecurityTab`
- 「修改登录密码」表单与「登出所有设备」按钮（挂在安全中心「两步验证」标签 `totpPanel` 末尾；新密码按字符计 < `MIN_LOGIN_PASSWORD_LENGTH`（12）或两次不一致时就地提示且不发请求，提交中禁用按钮；登出所有设备先 `window.confirm` 二次确认；用 `useMutation` 调 `client.changePassword` / `client.revokeAllSessions`，成功后提示「所有设备已登出」并调 `useAuthStore.getState().reset()` 回登录页；403 INVALID_CREDENTIALS / 400 PASSWORD_TOO_WEAK / 429 各有提示且不 reset；文案全部走 `t('security.password.*')`，样式复用 `AddAccountModalServerFields` 的 `input`/`label`/`primary`/`secondary`）→ web/src/components/PasswordSessionPanel.tsx : `PasswordSessionPanel`、`PasswordSessionPanelProps`、`MIN_LOGIN_PASSWORD_LENGTH`
- 从任意位置切到安全中心某标签（`writeSecurityTab(tab)` 后派发 `popstate`；`SecuritySettingsTabs` 的 popstate 监听切换标签并把它加入已访问集合，未打开过的面板也会挂载；横幅「查看并审批」用它切到 `approvals`）→ web/src/components/SecuritySettingsTabs.tsx : `openSecurityTab`
- 创建成功后的接入弹窗（一次性 gy_pat_ 明文 + 醒目警示 + 一键复制与成功反馈 + 关闭二次确认；Claude Desktop / Cursor / Hark 三个 tab 各带独立「复制」，片段由对象序列化生成并做 `JSON.parse` 自检，含 /mcp 与 /mcp/sse 两种端点与 `Authorization: Bearer` 头；文案全部走 `t('tokens.mcp.*')`，片段 JSON 不随语言变化）→ web/src/components/McpConfigSnippetModal.tsx : `McpConfigSnippetModal`、`McpConfigSnippetModalProps`、`buildMcpConfig`、`isParsableJson`、`mcpBaseUrl`、`MCP_CLIENT_TABS`、`MCP_STREAMABLE_PATH`、`MCP_SSE_PATH`、`McpClientId`
- 创建 AI 钥匙弹窗（名称/三档权限/邮箱范围/过期时间 + 发信确认区块；校验通过后把完整请求体交给 `onSubmit`，由父组件调 `client.createAgentToken`，提交中禁用按钮、失败展示后端错误并保留已填内容；文案走 `t('tokens.create.*')` / `t('tokens.permission.*')`，`PERMISSION_CHOICES` 存 `[档位, 标题 key, 说明 key]`、`EXPIRY_CHOICES` 存 `[天数, 标签 key]`，渲染时取词）→ web/src/components/CreateTokenModal.tsx : `CreateTokenModal`、`CreateTokenModalProps`（`submitting`、`submitError`、`onSubmit`）、`PERMISSION_CHOICES`、`EXPIRY_CHOICES`
- 「AI 发信需人工确认 / 免确认直发 + 每日上限封数」区块（默认开启人工确认，关闭时弹风险二次确认；仅 send 档位可编辑，其余置灰并说明；文案走 `t('tokens.sendApproval.*')`，每日上限提示的封数经 `dailyLimitHintCount` 转成数字喂 `{{count}}`）→ web/src/components/SendApprovalFields.tsx : `SendApprovalFields`、`SendApprovalValue`、`parseDailySendLimit`（正整数校验，0/负数/空/小数返回 null）、`dailyLimitHintCount`、`DEFAULT_DAILY_SEND_LIMIT`（20）
- 跨机器配置迁移包导出/导入表单（导出区：当前登录密码 + 备份密码 + 确认，密码 < 8 位或两次不一致就地提示并禁用按钮，成功后把 `package` 序列化成 JSON 经 `Blob` + `URL.createObjectURL` 按返回的 `filename` 下载并清空三个密码框；导入区：`.enc`/`.json` 文件 + 备份密码，`FileReader` 读文本后 `JSON.parse` 并校验五个字段，失败提示「文件不是有效的备份包」，成功显示恢复/跳过计数与「AI 令牌需在新机器重新签发」并失效 `['accounts']`；错误文案统一走 `backupErrorKind` 再按 `BACKUP_ERROR_KEYS` 取 `backup.error.*`，未知码回退状态码对应 key 或 `backup.error.network`；文案全部走 `t('backup.transfer.*')` / `t('backup.error.*')`）→ web/src/components/BackupConfigTransfer.tsx : `BackupConfigTransfer`、`BackupConfigTransferProps`、`BACKUP_PASSWORD_MIN_LENGTH`（8）、`BACKUP_FILE_ACCEPT`
- 备份与恢复页（安全中心第五个标签 `backup`「备份与恢复」；卡片一「跨机器配置迁移包（推荐）」嵌入 `BackupConfigTransfer`；卡片二「整库快照与主密钥分离备份说明」用醒目样式写明整库备份与主密钥必须分开保管、恢复时缺一不可，并提供「登录密码（再次确认）」密码框 + 「下载整库快照」按钮的小表单：提交调 `client.downloadBackupSnapshot`，成功后 `URL.createObjectURL` + 临时 `<a download>` 保存并 `revokeObjectURL`，密码只放组件 state 且提交后清空，失败按 `backupErrorKind` 提示「当前登录密码不正确」/「正在备份，请稍后再试」/通用失败；文案全部走 `t('backup.page.*')` / `t('backup.error.*')`）→ web/src/pages/BackupRestorePage.tsx : `BackupRestorePage`、`BackupRestorePageProps`、`BACKUP_SEPARATION_GUIDE_KEY`（指引词典 key `backup.page.separationGuide`，渲染时取词）
- 邮箱账号管理页（列表卡片：颜色圆点、服务商徽章、状态徽章、只收不发标记、`imap_host:port · 同步 <范围>`、行内编辑面板与删除二次确认；文案全部走 `t('accounts.*')` / `t('errors.*')`，`PROVIDERS` 存 `[词典 key, 图标字符]`、`STATUS_LABEL_KEYS` 存 key，渲染时取词）→ web/src/pages/AccountsPage.tsx : `AccountsPage`、`AccountsPageProps`、`PROVIDERS`、`STATUS_LABEL_KEYS`、`STATUS_STYLES`
- 三步式添加邮箱向导（自动发现 → 校对服务器 → 测试并加密保存；文案走 `t('accounts.wizard.*')` / `t('accounts.probe.*')`，`STEP_KEYS` 存步骤 key；授权码指南按 `useLocale()` 取 `guide.title_en`/`steps_en`，英文为空时回退中文）→ web/src/components/AddAccountModal.tsx : `AddAccountModal`、`AddAccountModalProps`、`STEP_KEYS`、`guideText`
- 向导表单模型与选项表（`SECURITY_CHOICES` 存 `[值, 词典 key]`、`SOURCE_LABEL_KEYS` 存来源 key，渲染时取词；`describeError` 按 `INVALID_EMAIL`/`DISCOVERY_FAILED`/401/429 取 `accounts.error.*`，未知错误回退后端消息，非 API 错误取 `accounts.error.network`）→ web/src/components/AddAccountModalForm.ts : `Security`、`ServerWire`、`ServerForm`、`WizardForm`、`ACCOUNT_COLORS`、`SYNC_CHOICES`、`SECURITY_CHOICES`、`SOURCE_LABEL_KEYS`、`blankServer`、`fromServerInput`、`toServerInput`、`describeError`
- 高级设置里一组 IMAP/SMTP 字段（标签走 `t('accounts.serverField.*', {name})`，加密方式选项取 `SECURITY_CHOICES` 的 key；同时导出 `input`/`label`/`primary`/`secondary` 样式常量供其它表单复用）→ web/src/components/AddAccountModalServerFields.tsx : `ServerFields`、`input`、`label`、`primary`、`secondary`
- 向导第三步（授权码输入、连接测试结果与诊断文案；诊断按界面语言取 `diagnosis.message_en`，为空回退 `message_zh`）→ web/src/components/AddAccountModalStep3.tsx : `AddAccountModalStep3`、`Step3Props`
- Web 类型检查配置（`tsc -p tsconfig.json --noEmit`，`include: ["src"]` 覆盖整个 src）→ web/tsconfig.json

DONE
