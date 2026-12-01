> This file is a mirror generated from docs/milestones. Implementation follows docs/milestones as the single source of truth; if the two conflict, docs/milestones wins.

# m4-agent-core: High-level design

Source: the "files to create/modify" and "what exactly to do" sections of each card in `docs/milestones/M4.md`. For line-count baselines see the top of M4.md (checked against HEAD `edf19cc`).

## 1. Packages and files involved

### Repository and migrations (M4-T01d)

| File | Card | Responsibility |
| :--- | :--- | :--- |
| `backend/internal/db/migrations/002_outbound_approvals_sent_at.sql` (new) | T01d | A single statement `ALTER TABLE outbound_approvals ADD COLUMN sent_at INTEGER;` (Iron Rule 4: additive only) |
| `backend/internal/db/repository/approval_status.go` (new, ~90 lines) | T01d | `UpdateApprovalStatus` and the transition rule table |
| `backend/internal/db/repository/approval_repo.go` (modified, net increase ≤ 6 lines) | T01d | Add `sent_at` to the column list and scan |
| `backend/internal/db/repository/approval_status_test.go` (new) | T01d | Transitions, concurrent duplicate prevention, cross-user isolation |
| `backend/internal/db/db_test.go` (modified, only change assertion 1 → 2) | T01d | Migration count assertion |

### Middleware (M4-T01e / T01f / T01g / T01h)

| File | Card | Responsibility |
| :--- | :--- | :--- |
| `backend/internal/api/middleware/agent_auth.go` (new, ~100 lines) | T01e | Bearer validation, expiry/revocation, identity injection, `AgentFromContext` / `AgentFromCtx` |
| `backend/internal/api/middleware/agent_either.go` (new, ~70 lines) | T01f | `AuthenticateUserOrAgent`, `CurrentUserID`, `IsAgentCall` |
| `backend/internal/api/middleware/agent_scope.go` (new ~90 lines, ~150 lines after T01h) | T01g / T01h | Three permission levels, allowlist, `RejectAgentPermanentDelete`, `AgentFolderFilter` |
| `backend/internal/api/middleware/agent_audit.go` (new, ~80 lines) | T01h | `AuditAgentCall`, `detail_json` redaction/truncation |
| `agent_auth_test.go` / `agent_either_test.go` / `agent_scope_test.go` / `agent_guard_test.go` (new) | T01e–T01h | A separate test file per card; cards do not append to each other's files |

### Approvals and routes (M4-T03d / T03e)

| File | Card | Responsibility |
| :--- | :--- | :--- |
| `backend/internal/api/handlers/approval_send.go` (new, ~110 lines) | T03d | Full approve flow |
| `backend/internal/api/handlers/approval_handler.go` (modified, net increase ≤ 5 lines) | T03d | Add the approve route to `RegisterProtected` |
| `backend/internal/api/handlers/approval_send_test.go` (new) | T03d | Full approval chain, self-approval 403, failure persisted, concurrent 409 |
| `backend/internal/api/routes_agent.go` (new, ~40 lines) | T03e | `mountAgentRoutes(mux, app *appRoutes)` |
| `backend/internal/api/routes_app.go` (modified, net increase ≤ 10 lines) | T03e | Construct the Agent authenticator, inject into sendHandler, call `mountAgentRoutes` at the end |
| `backend/internal/api/handlers/send_handler.go` (modified, net increase ≤ 8 lines) | T03e | Change only the `RegisterProtected` middleware chain |

### Token and audit endpoints (M4-T04a ~ T04d)

| File | Card | Responsibility |
| :--- | :--- | :--- |
| `backend/internal/api/handlers/agent_token_handler.go` (new, ~110 lines) | T04a | GET/POST token endpoints |
| `backend/internal/api/handlers/agent_token_update.go` (new, ~110 lines) | T04b | PATCH/DELETE |
| `backend/internal/api/handlers/audit_handler.go` (new, ~90 lines) | T04c | `GET /api/v1/audit-logs` |
| `backend/internal/api/handlers/message_agent_guard.go` (new ~50 lines, ~130 lines after T04d) | T04c / T04d | Body wrapping, allowlist filtering, trash/junk filtering, audit calls |
| `backend/internal/api/handlers/message_handler.go` (modified, 239 → ~260 lines) | T04d | Middleware chain and guard function calls |
| `backend/internal/api/routes_app.go` (modified, net increase ≤ 4 + ≤ 5 lines) | T04c / T04d | Register the audit route, inject the Agent authenticator |

### MCP Server (M4-T05a1 ~ T05b2)

| File | Card | Responsibility |
| :--- | :--- | :--- |
| `backend/internal/mcpserver/server.go` (new, ~130 lines) | T05a1 | Server construction, `/mcp` and `/mcp/sse` handlers, auth and audit hooks, `Deps` struct |
| `backend/internal/mcpserver/tools_read.go` (new, ~80 lines) | T05a2 / T05a3 / T05a4 | `registerReadTools` and tool registration |
| `backend/internal/mcpserver/tools_search.go` (new, ~120 lines) | T05a3 | `search_emails` |
| `backend/internal/mcpserver/tools_read_thread.go` (new, ~150 lines) | T05a4 | `read_email_thread`, `list_pending_approvals` |
| `backend/internal/mcpserver/tools_write.go` (new, ~105 lines) | T05b1 / T05b2 | `registerWriteTools`, `organize_emails` |
| `backend/internal/mcpserver/tools_send.go` (new, ~130 lines) | T05b2 | `create_draft`, `send_email` |
| `backend/internal/api/routes_agent.go` (modified, net increase ~10 lines) | T05a1 | Assemble `Deps` and mount `/mcp`, `/mcp/sse` |

### Shared package and contract (M4-T06b ~ T06e)

| File | Card | Responsibility |
| :--- | :--- | :--- |
| `docs/openapi.yaml` (modified, net increase ~120 lines) | T06b | 4 Agent token methods + schemas |
| `docs/openapi.yaml` (modified, another net increase ~120 lines) | T06c | 4 approval and audit paths + schemas + `EventFrame.type` enum |
| `packages/shared/src/api-client/agent.ts` (new ~75 lines, ~135 lines after T06e) | T06d / T06e | Token, approval, and audit client methods and type aliases |
| `packages/shared/src/api-client/index.ts` (modified, ≤ 210 → ≤ 220 lines) | T06d / T06e | Only add re-exports and one-line forwarding methods |
| `agent.test.ts` / `agent-approvals.test.ts` (new) | T06d / T06e | Request construction and response parsing |

### End-to-end (M4-T10a ~ T10c)

| File | Card | Responsibility |
| :--- | :--- | :--- |
| `backend/internal/api/e2e_m4_helpers_test.go` (new, ~120 lines) | T10a | MCP JSON-RPC calls, token issuance, malicious email construction, approval event waiting, audit assertions |
| `backend/internal/api/e2e_m4_test.go` (new, ~145 lines) | T10b | `TestMilestone4EndToEnd` |
| `backend/internal/api/e2e_m4_send_test.go` (new, ~150 lines) | T10c | `TestMilestone4SendApproval` |

## 2. Data flow

### Token authentication chain

1. Request arrives → `AuthenticateUserOrAgent`: with a `gy_pat_` Bearer it goes through `AgentAuthenticator.Middleware` (SHA-256 → `AgentTokenByHash` → check revocation/expiry → inject `AgentIdentity` + `withIdentity`); otherwise it goes through the human session middleware.
2. The downstream handler's first step uses `IsAgentCall(r)` to determine the caller type; Agent calls then pass through `RequireAgentPermission(level)`, `CheckAccountAllowed`, `RejectAgentPermanentDelete`, `AgentFolderFilter`.
3. Every Agent call writes `audit_logs` via `AuditAgentCall` (`actor_type='agent_token'`, details redacted).

### AI sending (human confirmation / no confirmation)

1. The Agent calls `POST /api/v1/messages/send` or MCP `send_email` → reuses `AgentSendService.DispatchAgentSend` (already implemented in M4-T03b).
2. `require_send_approval == true`: write `outbound_approvals` (`pending`) → `Hub.Publish` broadcasts `approval.pending` → return 202 `{"status":"pending_approval","approval_id":...}`.
3. A human calls `POST /api/v1/approvals/{id}/approve` → the guard blocks Agents (403) → `UpdateApprovalStatus(pending -> approved_sent)` → reuse the send core to actually send → write `reviewed_at`/`sent_at`/audit → broadcast `approval.approved`.
4. `require_send_approval == false`: `CountTodaySentByToken` checks `daily_send_limit` → under the limit send directly and record `auto_sent`; over the limit return 429.

### MCP tool calls

1. `/mcp` or `/mcp/sse` request → `agent_auth` validates the Bearer → JSON-RPC `initialize` / `tools/list` / `tools/call`.
2. The tool gets the identity from `AgentFromCtx(ctx)` → permission/allowlist/trash-junk checks → call `Deps` (Repo / Reader / Searcher / Hub / Wake / AgentSender) → write audit → return a DTO.
3. Mail-reading tools return text wrapped by `sanitizer.WrapUntrustedEmail` / `WrapCleanText`, segmented by `offset` / `max_chars`.

## 3. Interfaces and reuse points

- Reuse the public functions already listed in `CODE_MAP.md`; do not write a second copy:
  - Authentication: `Authenticator.Middleware` in `middleware/auth.go`; `AgentAuthenticator.Middleware` / `AgentFromCtx` in `middleware/agent_auth.go`; `AuthenticateUserOrAgent` / `IsAgentCall` in `middleware/agent_either.go`; `RequireAgentPermission` / `CheckAccountAllowed` / `FilterAllowedAccountIDs` / `RejectAgentPermanentDelete` / `AgentFolderFilter` in `middleware/agent_scope.go`; `AuditAgentCall` in `middleware/agent_audit.go`.
  - HTTP utilities: `WriteJSON` / `WriteError` / `DecodeJSON` in `middleware/ratelimit.go`; `apiError` / `fail` / `handle` in `handlers/system_handler.go`.
  - Data access: `CreateAgentToken` / `AgentTokenByHash` / `TouchAgentTokenLastUsed` in `repository/agent_token_repo.go`; `ListAgentTokens` / `UpdateAgentToken` / `RevokeAgentToken` in `agent_token_admin.go`; `CountTodaySentByToken` in `agent_token_stats.go`; `CreateApproval` / `GetApproval` / `ListApprovals` in `approval_repo.go`; `UpdateApprovalStatus` in `approval_status.go`; `InsertAuditLog` / `ListAuditLogs` in `audit_repo.go`.
  - Sending: `AgentSendService.DispatchAgentSend` / `InterceptSend` / `DailySendLimitError` in `handlers/agent_send.go`; `Sender.SendEmail` in `smtpengine/sender.go`; `HandleSentCopy` in `smtpengine/sent_copy.go`.
  - Sanitization: `SanitizeHTMLToText` in `sanitizer/html_to_text.go`; `WrapUntrustedEmail` / `WrapCleanText` in `sanitizer/prompt_guard.go`; `IsHiddenOrDeceptiveNode` in `sanitizer/style_filter.go`.
  - Events: `Hub.Publish`, `TypeApprovalPending`, `TypeMessageNew`, `TypeMessageUpdated` in `events/hub.go`; approval event constants are in `handlers/approval_handler.go` (`TypeApprovalRejected/Approved/Failed`).
  - Search and runtime: `Engine.SearchMessages` in `search/engine.go`; `runtimeMailServices` in `api/runtime_mail.go`.
  - Shared package: `UnifoldTransport` / `UnifoldApiError` in `packages/shared/src/api-client/core.ts`; `UnifoldClient` in `index.ts`; `subscribeEvents` in `m3-actions.ts`.
  - Test fixtures: `api/e2e_m2_fixture_test.go`, `api/e2e_m3_helpers_test.go`, `pkg/fakemail/recorder.go`.

## 4. Risks and constraints

- Each file ≤ 350 lines; files already close to the limit, such as `middleware/auth.go`, `account_repo.go`, `user_repo.go`, `agent_token_repo.go`, `events/hub.go`, `action_handler.go`, must not be appended to.
- The middleware chain for approval and token endpoints must be `AuthenticateUserOrAgent` (a human-only middleware would give Agents 401 instead of the required 403).
- Test function name prefixes must match the `-run` regex in each card's acceptance command (such as `TestAgentSend`, `TestApproval`, `TestAgent`, `TestAudit`, `TestMCPServer`, `TestMCPRead`, `TestMCPWrite`, `TestMilestone4EndToEnd`, `TestMilestone4SendApproval`).
- `packages/shared/src/types/` is generated by `make gen-api` and must never be committed.
