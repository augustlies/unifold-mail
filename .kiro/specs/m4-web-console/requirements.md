> 本文件由 docs/milestones 镜像生成，施工以 docs/milestones 为唯一依据，两者冲突时以 docs/milestones 为准。

# m4-web-console —— M4 前端剩余任务卡需求

来源：`docs/milestones/M4.md`。本 spec 覆盖 M4 尚未完成的前端卡：M4-T07a、T07b、T07c、T07d、T08a、T08b、T08c、T09a、T09b。

## 用户故事

- **US-1（管理 AI 钥匙）**：作为用户，我希望在网页上看到所有 AI 令牌的权限、邮箱范围、确认状态与最近使用，能一键吊销，也能新建令牌并拿到一次性明文与接入片段。
- **US-2（审批 AI 发信）**：作为用户，我希望 AI 请求发信时网页立刻弹出提醒，我能一键批准或驳回，并能回看历史发信记录。
- **US-3（审计可查）**：作为用户，我希望在安全中心里按时间倒序翻看人类与 AI 的每一次调用记录，且页面不出现令牌明文与完整正文。

## 验收标准（EARS）

### M4-T07a：typecheck 全量覆盖 + AI 令牌管理页列表与吊销

- WHEN 修改 `web/package.json` 的 `scripts.typecheck`，THE SYSTEM SHALL 保留开头的 `pnpm --filter @unifold/shared gen-api &&`，并把后续 tsc 调用改为 `tsc -p tsconfig.json --noEmit`。
- WHEN 新建 `web/tsconfig.json`，THE SYSTEM SHALL 把现有命令行编译选项原样搬进 `compilerOptions`，`include` 设为 `["src"]`。
- WHEN 渲染 `AgentTokensPage.tsx`，THE SYSTEM SHALL 展示 `token_prefix`（掩码样式，如 `gy_pat_ab12…`）、权限徽章（read 只读 / organize 允许整理 / send 允许发信）、允许邮箱范围（`["*"]` 显示为「全部邮箱」，否则显示邮箱列表）、免确认/人工确认状态（含每日上限封数）、最近使用时间、过期时间与已吊销态标识。
- WHEN 点击一键吊销，THE SYSTEM SHALL 二次确认后调用 `revokeAgentToken(id)`，成功后本地刷新并提示「该令牌立即失效」。
- WHEN 本卡渲染页面顶部「创建 AI 令牌」按钮，THE SYSTEM SHALL 先渲染为 disabled 占位并注释说明后续卡启用。
- WHEN 加载失败，THE SYSTEM SHALL 展示错误提示与重试入口。

### M4-T07b：CreateTokenModal 表单结构与校验

- WHEN 打开创建弹窗，THE SYSTEM SHALL 提供名称（必填）、三档权限单选（read / organize / send，并给出每档能做什么的说明文案）、允许访问邮箱（「全部邮箱 `["*"]`」或指定邮箱多选，多选时至少勾一个）、可选过期时间（预设 7/30/90 天或「永不过期」）。
- WHEN 表单校验，THE SYSTEM SHALL 要求名称非空且去首尾空白、档位必选、邮箱范围至少一项、过期时间不得为过去时间，错误就地提示。
- WHEN 校验通过并提交，THE SYSTEM SHALL 调用 `onSubmitDraft(values)` 回调（本卡不发请求）。

### M4-T07c：提交逻辑（免确认 + 每日上限）与创建入口

- WHEN 渲染 `SendApprovalFields.tsx`，THE SYSTEM SHALL 默认开启 `require_send_approval`（文案说明「AI 每次发信都会等你点批准」）。
- WHEN 关闭人工确认，THE SYSTEM SHALL 展示「每日上限封数」数字输入（`daily_send_limit` 默认 20，必须 > 0），并给出「超额自动拦截」说明与风险二次确认。
- WHEN 档位不是 send，THE SYSTEM SHALL 置灰该区块并说明原因。
- WHEN 提交，THE SYSTEM SHALL 调用 `createAgentToken(input)`，请求体含 `name`、`permission_level`、`allowed_account_ids`、`require_send_approval`、`daily_send_limit`、`expires_at`；提交中禁用按钮防重复。
- WHEN 创建成功，THE SYSTEM SHALL 通过 `onCreated(result)` 把一次性完整明文交给父组件；失败时展示后端错误并保留已填内容。
- WHEN 在 `AgentTokensPage.tsx` 点击「创建 AI 令牌」，THE SYSTEM SHALL 启用按钮并挂载 `CreateTokenModal`，创建成功后刷新列表。

### M4-T07d：一次性明文与 MCP 接入片段

- WHEN 创建成功，THE SYSTEM SHALL 打开 `McpConfigSnippetModal.tsx` 展示一次性明文 `gy_pat_...`，醒目警示「关闭后无法再次查看，请立即复制保存」，提供一键复制（含成功反馈）与关闭二次确认。
- WHEN 生成配置片段，THE SYSTEM SHALL 输出可直接粘贴到 Claude Desktop / Cursor / Hark 的 `mcpServers` JSON，含 `/mcp`（Streamable HTTP）与 `/mcp/sse` 两种端点写法、`Authorization: Bearer gy_pat_...` 头与三种客户端各自的配置外壳，每种一个 tab 与独立「复制」按钮。
- WHEN 生成 JSON，THE SYSTEM SHALL 保证是可直接粘贴的合法 JSON（弹窗内做一次 `JSON.parse` 自检或用常量模板拼接），禁止输出带注释的伪 JSON。

### M4-T08a：待确认队列与一键批准/驳回

- WHEN 渲染 `ApprovalsPage.tsx`，THE SYSTEM SHALL 展示 pending 列表，每条卡片显示发件邮箱、收件人、主题、正文摘要、发起令牌（前缀掩码）、提交时间。
- WHEN 点击「批准」，THE SYSTEM SHALL 调用 `POST /api/v1/approvals/{id}/approve`；点击「驳回」SHALL 调用 `POST /api/v1/approvals/{id}/reject`；操作中禁用按钮防重复提交。
- WHEN 操作成功，THE SYSTEM SHALL 刷新列表并给出明确反馈（「已批准，邮件正在发送」/「已驳回」）。
- WHEN 返回 409（该审批单已被处理），THE SYSTEM SHALL 提示并刷新列表；命中 403 `ERR_AGENT_FORBIDDEN_APPROVAL` 时 SHALL 提示重新登录。
- WHEN 列表为空，THE SYSTEM SHALL 渲染空态。

### M4-T08b：历史发信记录筛选与分页

- WHEN 渲染历史记录，THE SYSTEM SHALL 提供状态筛选（全部 / 待确认 / 已批准发出 / 免确认直发 / 已驳回 / 发送失败，组件放 `ApprovalStatusFilter.tsx`），按 `created_at` 倒序，`limit`/`offset` 分页与「加载更多」。
- WHEN 记录状态为 `failed`，THE SYSTEM SHALL 展示脱敏后的 `error_message`；状态为 `auto_sent` 时 SHALL 标注「免确认直发」并显示所属令牌前缀与当日额度使用情况（若接口已返回）。
- WHEN 批准或驳回操作完成，THE SYSTEM SHALL 重新拉取当前筛选条件下的列表与计数，避免陈旧状态。

### M4-T08c：SSE 实时审批横幅

- WHEN 收到 SSE `approval.pending` 事件，THE SYSTEM SHALL 在界面顶部/右上角弹出醒目提醒卡片，文案为「AI 助手请求使用 <发件邮箱> 向 <收件人> 发送邮件：《<主题>》」（尖括号处为实际取值）。
- WHEN 展开预览，THE SYSTEM SHALL 展示正文（按需从 `GET /api/v1/approvals` 或事件负载获取，多行截断 + 展开）。
- WHEN 点击「一键批准发送」或「驳回」，THE SYSTEM SHALL 分别调用 `/api/v1/approvals/:id/approve` 与 `/reject`，处理后自动移除该卡片。
- WHEN 多条待批请求并存，THE SYSTEM SHALL 按队列堆叠并显示未处理条数；同一 `approval_id` 不得重复弹卡。
- WHEN SSE 断线重连，THE SYSTEM SHALL 沿用既有重连机制，重连后重新拉取 pending 列表补齐错过的横幅。
- WHEN 组件卸载，THE SYSTEM SHALL 清理 SSE 监听与定时器。
- WHEN 挂载该组件，THE SYSTEM SHALL 自带 SSE 订阅与内部定位渲染，宿主页面只需一行挂载；SSE 订阅复用 `@unifold/shared` 的 `client.subscribeEvents`，不另开第二条 EventSource 实现。

### M4-T09a：审计日志分页列表

- WHEN 渲染 `AuditLogsPage.tsx`，THE SYSTEM SHALL 按时间倒序分页展示登录事件、主密钥备份确认与每个 AI 令牌的每次工具/API 调用，每条展示操作时间、执行者类型与令牌标识（`actor_type`：user / agent_token，Agent 显示令牌名与 `token_prefix` 掩码）、`action`、目标类型与 ID、IP 地址及脱敏参数摘要 `detail_json`（可展开查看格式化 JSON，超长截断）。
- WHEN 分页，THE SYSTEM SHALL 使用 `limit`/`offset` +「加载更多」，并提供按执行者类型（全部 / 人类 / AI 令牌）与动作关键词的轻量筛选（前端过滤或透传后端既有参数，二选一并注释说明）。
- WHEN 渲染页面，THE SYSTEM SHALL 严禁显示任何令牌明文、`token_hash` 或完整邮件正文；`detail_json` 按后端已脱敏内容原样展示，前端不得尝试还原。
- WHEN 列表为空或请求失败，THE SYSTEM SHALL 分别展示空态与失败态。

### M4-T09b：安全中心子导航与全局审批横幅挂载

- WHEN 渲染 `SecuritySettingsTabs.tsx`，THE SYSTEM SHALL 提供四个标签页：「两步验证 (TOTP)」（沿用既有 TOTP 区块，通过 children/props 注入，不得复制粘贴实现）、「AI 令牌管理 (AgentTokensPage)」、「发信待确认审批 (ApprovalsPage)」、「安全审计日志 (AuditLogsPage)」。
- WHEN 切换标签，THE SYSTEM SHALL 惰性渲染面板（切到才挂载，避免一次性发起四组请求），把当前标签写入 URL query（如 `?tab=tokens`）以支持直达与刷新保持，并保证可键盘访问（`role=tablist` / `tab` / `tabpanel`）。
- WHEN 渲染 `SecuritySettingsPage.tsx`，THE SYSTEM SHALL 在顶部挂载 `ApprovalToastBanner`（仅一行组件挂载）并挂载 `SecuritySettingsTabs`，把既有 TOTP UI 作为其中一个面板传入。
- WHEN 本卡完成，THE SYSTEM SHALL 保持既有 TOTP 功能可交互（回归）。

## 非目标

- 后端令牌、审批、审计、MCP 相关实现见 `m4-agent-core`。
- 不修改 `web/src/App.tsx`（142 行）与 `web/src/components/AddAccountModal.tsx`（237 行）。
