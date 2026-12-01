> This file is a generated mirror of docs/milestones. Implementation follows docs/milestones as the single source of truth; if the two conflict, docs/milestones wins.

# m4-web-console — Requirements for the remaining M4 frontend task cards

Source: `docs/milestones/M4.md`. This spec covers the M4 frontend cards not yet completed: M4-T07a, T07b, T07c, T07d, T08a, T08b, T08c, T09a, T09b.

## User stories

- **US-1 (Manage AI keys)**: As a user, I want to see every AI token's permission, mailbox scope, approval status and last use on the web, revoke any of them in one click, and create new tokens that give me the one-time plaintext and a connection snippet.
- **US-2 (Approve AI sends)**: As a user, I want the web page to alert me immediately when the AI asks to send mail, let me approve or reject it in one click, and let me review the history of sent mail.
- **US-3 (Auditable)**: As a user, I want to browse every call made by humans and by the AI, newest first, in the security center, without the page ever showing token plaintext or full message bodies.

## Acceptance criteria (EARS)

### M4-T07a: Full typecheck coverage + AI token management page list and revoke

- WHEN `scripts.typecheck` in `web/package.json` is modified, THE SYSTEM SHALL keep the leading `pnpm --filter @unifold/shared gen-api &&` and change the following tsc call to `tsc -p tsconfig.json --noEmit`.
- WHEN `web/tsconfig.json` is created, THE SYSTEM SHALL move the existing command-line compiler options into `compilerOptions` unchanged and set `include` to `["src"]`.
- WHEN `AgentTokensPage.tsx` is rendered, THE SYSTEM SHALL show `token_prefix` (masked, e.g. `gy_pat_ab12…`), a permission badge (read 只读 (read only) / organize 允许整理 (may organize) / send 允许发信 (may send)), the allowed mailbox scope (`["*"]` shown as "全部邮箱" (All mailboxes), otherwise the list of mailboxes), the auto-approve / manual-approval status (including the daily limit in messages), the last-used time, the expiry time, and a revoked-state marker.
- WHEN one-click revoke is clicked, THE SYSTEM SHALL ask for confirmation, then call `revokeAgentToken(id)`; on success it SHALL refresh locally and show "该令牌立即失效" (This token is revoked immediately).
- WHEN this card renders the "创建 AI 令牌" (Create AI token) button at the top of the page, THE SYSTEM SHALL first render it as a disabled placeholder with a comment explaining that a later card enables it.
- WHEN loading fails, THE SYSTEM SHALL show an error message and a retry entry point.

### M4-T07b: CreateTokenModal form structure and validation

- WHEN the create dialog opens, THE SYSTEM SHALL provide a name (required), a three-level permission radio group (read / organize / send, with copy explaining what each level can do), allowed mailboxes ("全部邮箱 `["*"]`" (All mailboxes) or a multi-select of specific mailboxes, with at least one checked when multi-selecting), and an optional expiry (presets of 7/30/90 days or "永不过期" (Never expires)).
- WHEN the form is validated, THE SYSTEM SHALL require a non-empty name with leading and trailing whitespace trimmed, a selected permission level, at least one mailbox in scope, and an expiry that is not in the past, showing errors inline.
- WHEN validation passes and the form is submitted, THE SYSTEM SHALL call the `onSubmitDraft(values)` callback (this card sends no request).

### M4-T07c: Submit logic (auto-approve + daily limit) and the create entry point

- WHEN `SendApprovalFields.tsx` is rendered, THE SYSTEM SHALL enable `require_send_approval` by default (with copy explaining "AI 每次发信都会等你点批准" (Every AI send waits for you to click Approve)).
- WHEN manual approval is turned off, THE SYSTEM SHALL show a "每日上限封数" (Daily limit, messages) number input (`daily_send_limit` defaults to 20 and must be > 0), with an "超额自动拦截" (Sends over the limit are blocked automatically) explanation and a risk confirmation.
- WHEN the permission level is not send, THE SYSTEM SHALL gray out this section and explain why.
- WHEN submitting, THE SYSTEM SHALL call `createAgentToken(input)` with a request body containing `name`, `permission_level`, `allowed_account_ids`, `require_send_approval`, `daily_send_limit` and `expires_at`; the button SHALL be disabled while submitting to prevent duplicates.
- WHEN creation succeeds, THE SYSTEM SHALL hand the one-time full plaintext to the parent through `onCreated(result)`; on failure it SHALL show the backend error and keep the entered values.
- WHEN "创建 AI 令牌" (Create AI token) is clicked in `AgentTokensPage.tsx`, THE SYSTEM SHALL enable the button and mount `CreateTokenModal`, and refresh the list after a successful creation.

### M4-T07d: One-time plaintext and MCP connection snippet

- WHEN creation succeeds, THE SYSTEM SHALL open `McpConfigSnippetModal.tsx` showing the one-time plaintext `gy_pat_...` with a prominent warning "关闭后无法再次查看，请立即复制保存" (You cannot view this again after closing; copy and save it now), a one-click copy (with success feedback), and a confirmation on close.
- WHEN generating the config snippet, THE SYSTEM SHALL output `mcpServers` JSON that can be pasted directly into Claude Desktop / Cursor / Hark, including both the `/mcp` (Streamable HTTP) and `/mcp/sse` endpoint forms, the `Authorization: Bearer gy_pat_...` header, and the config wrapper for each of the three clients, each in its own tab with its own "复制" (Copy) button.
- WHEN generating the JSON, THE SYSTEM SHALL guarantee valid JSON that can be pasted directly (self-check with one `JSON.parse` inside the dialog, or build it from constant templates); pseudo-JSON with comments is forbidden.

### M4-T08a: Pending queue and one-click approve/reject

- WHEN `ApprovalsPage.tsx` is rendered, THE SYSTEM SHALL show the pending list, each card showing the sending mailbox, recipients, subject, body snippet, originating token (masked prefix) and submission time.
- WHEN "批准" (Approve) is clicked, THE SYSTEM SHALL call `POST /api/v1/approvals/{id}/approve`; clicking "驳回" (Reject) SHALL call `POST /api/v1/approvals/{id}/reject`; buttons SHALL be disabled during the operation to prevent duplicate submissions.
- WHEN the operation succeeds, THE SYSTEM SHALL refresh the list and give clear feedback ("已批准，邮件正在发送" (Approved, the mail is being sent) / "已驳回" (Rejected)).
- WHEN 409 is returned (the approval has already been handled), THE SYSTEM SHALL show a message and refresh the list; on 403 `ERR_AGENT_FORBIDDEN_APPROVAL` it SHALL prompt the user to sign in again.
- WHEN the list is empty, THE SYSTEM SHALL render an empty state.

### M4-T08b: Sent-mail history filtering and pagination

- WHEN rendering the history, THE SYSTEM SHALL provide a status filter (全部 / 待确认 / 已批准发出 / 免确认直发 / 已驳回 / 发送失败 (All / Pending / Approved and sent / Auto-sent without approval / Rejected / Send failed), component in `ApprovalStatusFilter.tsx`), order by `created_at` descending, and paginate with `limit`/`offset` and "加载更多" (Load more).
- WHEN a record's status is `failed`, THE SYSTEM SHALL show the redacted `error_message`; when the status is `auto_sent` it SHALL label it "免确认直发" (Auto-sent without approval) and show the owning token prefix and today's quota usage (if the API returns it).
- WHEN an approve or reject operation finishes, THE SYSTEM SHALL refetch the list and counts for the current filter to avoid stale state.

### M4-T08c: SSE real-time approval banner

- WHEN an SSE `approval.pending` event arrives, THE SYSTEM SHALL pop up a prominent alert card at the top / top right of the interface with the copy "AI 助手请求使用 <发件邮箱> 向 <收件人> 发送邮件：《<主题>》" (The AI assistant asks to use <sending mailbox> to send mail to <recipients>: "<subject>") (the angle-bracket parts are the actual values).
- WHEN the preview is expanded, THE SYSTEM SHALL show the body (fetched on demand from `GET /api/v1/approvals` or the event payload, truncated to several lines + expandable).
- WHEN "一键批准发送" (Approve and send) or "驳回" (Reject) is clicked, THE SYSTEM SHALL call `/api/v1/approvals/:id/approve` and `/reject` respectively, and remove the card automatically once handled.
- WHEN several pending requests exist at once, THE SYSTEM SHALL stack them as a queue and show the number not yet handled; the same `approval_id` SHALL NOT pop up a card twice.
- WHEN SSE disconnects and reconnects, THE SYSTEM SHALL use the existing reconnect mechanism and, after reconnecting, refetch the pending list to fill in missed banners.
- WHEN the component unmounts, THE SYSTEM SHALL clean up SSE listeners and timers.
- WHEN the component is mounted, THE SYSTEM SHALL bring its own SSE subscription and its own positioned rendering, so the host page needs only one line to mount it; the SSE subscription SHALL reuse `client.subscribeEvents` from `@unifold/shared` and SHALL NOT open a second EventSource implementation.

### M4-T09a: Paginated audit log list

- WHEN `AuditLogsPage.tsx` is rendered, THE SYSTEM SHALL show, newest first and paginated, sign-in events, master-key backup confirmations, and every tool/API call by each AI token; each entry SHALL show the operation time, actor type and token identity (`actor_type`: user / agent_token; for an Agent, the token name and the masked `token_prefix`), `action`, target type and ID, IP address, and the redacted parameter summary `detail_json` (expandable as formatted JSON, truncated when very long).
- WHEN paginating, THE SYSTEM SHALL use `limit`/`offset` + "加载更多" (Load more), and provide a lightweight filter by actor type (全部 / 人类 / AI 令牌 (All / Human / AI token)) and action keyword (either filter on the frontend or pass through existing backend parameters; pick one and explain it in a comment).
- WHEN rendering the page, THE SYSTEM SHALL never show any token plaintext, `token_hash` or full message body; `detail_json` SHALL be shown exactly as the backend redacted it, and the frontend SHALL NOT try to restore it.
- WHEN the list is empty or the request fails, THE SYSTEM SHALL show an empty state or a failure state respectively.

### M4-T09b: Security center sub-navigation and global approval banner mount

- WHEN `SecuritySettingsTabs.tsx` is rendered, THE SYSTEM SHALL provide four tabs: "两步验证 (TOTP)" (Two-factor (TOTP)) (reusing the existing TOTP section, injected through children/props, not copy-pasted), "AI 令牌管理 (AgentTokensPage)" (AI token management), "发信待确认审批 (ApprovalsPage)" (Pending send approvals), and "安全审计日志 (AuditLogsPage)" (Security audit log).
- WHEN switching tabs, THE SYSTEM SHALL render panels lazily (mount only when switched to, to avoid firing four sets of requests at once), write the current tab to the URL query (e.g. `?tab=tokens`) so it can be linked directly and survives a refresh, and be keyboard accessible (`role=tablist` / `tab` / `tabpanel`).
- WHEN `SecuritySettingsPage.tsx` is rendered, THE SYSTEM SHALL mount `ApprovalToastBanner` at the top (a single-line component mount) and mount `SecuritySettingsTabs`, passing the existing TOTP UI in as one of its panels.
- WHEN this card is complete, THE SYSTEM SHALL keep the existing TOTP features interactive (regression).

## Non-goals

- The backend token, approval, audit and MCP implementation is in `m4-agent-core`.
- Do not modify `web/src/App.tsx` (142 lines) or `web/src/components/AddAccountModal.tsx` (237 lines).
