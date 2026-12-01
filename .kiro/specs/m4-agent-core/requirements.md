> This file is a mirror generated from docs/milestones. Implementation follows docs/milestones as the single source of truth; if the two conflict, docs/milestones wins.

# m4-agent-core: Requirements for the remaining M4 backend task cards

Source: `docs/milestones/M4.md`. This spec covers the M4 backend cards that are not yet done: M4-T01d, T01e, T01f, T01g, T01h, T03d, T03e, T04a, T04b, T04c, T04d, T05a1, T05a2, T05a3, T05a4, T05b1, T05b2, T06b, T06c, T06d, T06e, T10a, T10b, T10c.

## User stories

- **US-1 (Secure AI access)**: As a user, I want to issue `gy_pat_` tokens limited to a permission level and a set of accessible mailboxes, so I can safely connect clients such as Claude Desktop / Cursor to my mailboxes.
- **US-2 (Prompt-injection defense)**: As a user, I want every email body fed to the AI to be sanitized and wrapped in an `<untrusted_email_content>` isolation frame, and I want the AI to be unable to read Junk and Trash by default.
- **US-3 (Two safeguards on sending)**: As a user, I want AI-sent mail to go into a human confirmation queue by default so I can approve it with one click; for trusted scripts I can enable "no confirmation + daily limit", and anything over the limit is blocked automatically.
- **US-4 (Traceability)**: As a user, I want every AI call recorded in the audit log, and the AI must never be allowed to approve its own outgoing mail.

## Acceptance criteria (EARS)

### M4-T01d: Approval status transitions (prevent duplicate sends)

- WHEN `UpdateApprovalStatus(ctx, userID, id, fromStatus, toStatus, errMsg)` is called, THE SYSTEM SHALL implement an optimistic transition with `UPDATE ... WHERE id = ? AND user_id = ? AND status = ?` and return whether it succeeded (`RowsAffected == 0` means someone else already changed it).
- WHEN the transition is `pending -> approved_sent` / `pending -> rejected` / `pending -> failed` (must write `error_message`) / `pending -> auto_sent`, THE SYSTEM SHALL allow it; illegal transitions (such as `approved_sent -> pending`, `rejected -> approved_sent`) SHALL be rejected.
- WHEN a human review transition occurs, THE SYSTEM SHALL write `reviewed_at`; a transition that actually sends SHALL write `sent_at` (the column is added by `002_outbound_approvals_sent_at.sql`).
- WHEN the same approval is transitioned a second time, THE SYSTEM SHALL return "not changed", and the caller uses this to avoid sending twice.

### M4-T01e: Agent Token authentication middleware

- WHEN a request carries `Authorization: Bearer gy_pat_<xxx>`, THE SYSTEM SHALL SHA-256 the plaintext and call `AgentTokenByHash` to look up `user_id` and the configuration.
- WHEN the token is revoked, expired, or invalid, THE SYSTEM SHALL always return 401, using the same error code for all three reasons and leaking no account details.
- WHEN validation passes, THE SYSTEM SHALL update `last_used_at` asynchronously (separate goroutine + separate timeout context, not blocking the request and not losing the update if the request is canceled).
- WHEN validation passes, THE SYSTEM SHALL inject `userID`, `tokenID`, `permissionLevel`, `allowedAccountIDs`, `requireSendApproval`, `dailySendLimit`, and the request IP into `r.Context()`, and write `userID` with `withIdentity`.
- WHEN the identity is needed, THE SYSTEM SHALL provide two helpers, `AgentFromContext(r)` and `AgentFromCtx(ctx)` (MCP tools only have ctx).
- WHEN the Bearer value does not have the `gy_pat_` prefix, THE SYSTEM SHALL not enter the Agent branch and SHALL pass the request on to the human session middleware.

### M4-T01f: Middleware compatible with both human sessions and Agent Tokens

- WHEN a request carries a `gy_pat_` Bearer, THE SYSTEM SHALL use Agent authentication and inject `AgentIdentity`; otherwise it SHALL reuse the existing `auth.go` human session middleware (call only, no modification).
- WHEN both paths fail, THE SYSTEM SHALL return 401 uniformly.
- WHEN downstream code needs the user identity, THE SYSTEM SHALL provide `CurrentUserID(r)`; when it needs to tell caller types apart, it SHALL provide `IsAgentCall(r) bool`.

### M4-T01g: Three permission levels and mailbox allowlist

- WHEN defining the permission hierarchy, THE SYSTEM SHALL use `read < organize < send`.
- WHEN a human session calls, THE SYSTEM SHALL let it through directly, unaffected by levels or the allowlist.
- WHEN an Agent call's `permissionLevel` is below the required level, THE SYSTEM SHALL return 403 `ERR_AGENT_FORBIDDEN_PERMISSION`.
- WHEN an Agent accesses an `account_id` not in `allowed_account_ids` (allowlist not `["*"]`), THE SYSTEM SHALL return 403; ID/email comparison SHALL normalize case and leading/trailing whitespace.
- WHEN performing batch operations, THE SYSTEM SHALL use `FilterAllowedAccountIDs` to keep only allowlisted IDs.
- WHEN reuse by MCP tools is needed, THE SYSTEM SHALL provide versions of `CheckAccountAllowed` / `FilterAllowedAccountIDs` and the permission comparison function that take `context.Context` as a parameter.

### M4-T01h: Hard security limits and automatic auditing

- WHEN an Agent request's actions include `delete_permanently`, THE SYSTEM SHALL return 403 `ERR_AGENT_FORBIDDEN_PERMANENT_DELETE`, and other valid actions in the same batch must not run along with it.
- WHEN an Agent queries mail, THE SYSTEM SHALL filter out `folder_role IN ('trash', 'junk')` by default; when an Agent explicitly requests Junk/Trash it SHALL reject or ignore the request and record it in the audit log.
- WHEN an Agent makes any call, THE SYSTEM SHALL write to `audit_logs` via `Repo.InsertAuditLog` (`actor_type = 'agent_token'`, `actor_id = tokenID`, `user_id`, `action`, `target_type` / `target_id`, request IP, redacted `detail_json`).
- WHEN writing `detail_json`, THE SYSTEM SHALL redact/truncate it, and must never record token plaintext, passwords, or full email bodies.
- WHEN a human calls, THE SYSTEM SHALL keep using the existing audit path and not write agent audit entries.

### M4-T03d: Human one-click approval that actually sends

- WHEN a human calls `POST /api/v1/approvals/{id}/approve`, THE SYSTEM SHALL first pass the "Agents must never self-approve" guard (Agent calls always get 403 `ERR_AGENT_FORBIDDEN_APPROVAL`), then reuse the send core exported by M4-T03b to actually send the email.
- WHEN the `pending -> approved_sent` transition fails (already approved/rejected by someone else), THE SYSTEM SHALL return 409 and must not send again.
- WHEN sending fails, THE SYSTEM SHALL mark it `failed`, record `error_message`, and return a readable error.
- WHEN approval succeeds, THE SYSTEM SHALL record `reviewed_at`, `sent_at`, and `audit_logs` (`detail_json` contains `approval_id`, the token identifier, the sending mailbox, and recipients; never token plaintext or the full body), and broadcast `approval.approved` / `approval.failed`.

### M4-T03e: Route wiring

- WHEN wiring routes, THE SYSTEM SHALL construct `ApprovalHandler` in `routes_agent.go` and mount `GET /api/v1/approvals`, `POST /api/v1/approvals/{id}/approve`, `POST /api/v1/approvals/{id}/reject`, with the middleware chain `AuthenticateUserOrAgent`; the handler's first step uses `IsAgentCall` to return 403.
- WHEN registering the send route, THE SYSTEM SHALL change the middleware chain of `POST /api/v1/messages/send` to `AuthenticateUserOrAgent` + `RequireAgentPermission(send)`, keep the rate-limit middleware in its original position, and leave human session behavior and route paths/methods completely unchanged.
- WHEN later Agent routes (agent-tokens, `/mcp`, `/mcp/sse`) are registered, THE SYSTEM SHALL always do so in `routes_agent.go`; `audit-logs` is registered in `routes_app.go`, and `router.go` does not grow further.

### M4-T04a: Token list and create endpoints

- WHEN a human admin calls `GET /api/v1/agent-tokens`, THE SYSTEM SHALL return the token list (`token_prefix`, `name`, `permission_level`, `allowed_account_ids`, `require_send_approval`, `daily_send_limit`, `expires_at`, `last_used_at`, `revoked_at`), and must never return `token_hash` or any plaintext.
- WHEN a human admin calls `POST /api/v1/agent-tokens`, THE SYSTEM SHALL validate that the name is required, the level is valid, `allowed_account_ids` are the user's own accounts or `["*"]`, `daily_send_limit >= 0`, and `expires_at` is not earlier than now, and return the full plaintext `token: "gy_pat_..."` exactly once, in the 201 response.
- WHEN the request body omits `require_send_approval`, THE SYSTEM SHALL pass `true` to the Repository.
- WHEN an Agent Token calls the endpoints above, THE SYSTEM SHALL return 403 (self-management is forbidden).
- WHEN creation succeeds, THE SYSTEM SHALL write `audit_logs`, with `detail_json` recording only `token_prefix` and the configuration.

### M4-T04b: Token update and revocation

- WHEN a human admin calls `PATCH /api/v1/agent-tokens/{id}`, THE SYSTEM SHALL support partial updates of name, level, `allowed_account_ids`, `require_send_approval`, `daily_send_limit`, and expiry time (fields not provided stay unchanged), validate the mailbox scope, and write `audit_logs`.
- WHEN a human admin calls `DELETE /api/v1/agent-tokens/{id}`, THE SYSTEM SHALL immediately write `revoked_at` (the token's next call must get 401), treat repeated revocation as idempotent, and write `audit_logs`.
- WHEN an Agent Token calls PATCH/DELETE, THE SYSTEM SHALL return 403.

### M4-T04c: Audit log endpoint and body-wrapping helpers

- WHEN a human admin calls `GET /api/v1/audit-logs` (supports `limit` / `offset`), THE SYSTEM SHALL return the operation time, `actor_type`, `actor_id`/token identifier, `action`, `target_type` / `target_id`, IP, and redacted `detail_json`.
- WHEN an Agent Token calls this endpoint, THE SYSTEM SHALL return 403.
- WHEN providing `WrapAgentMessageBody(r, msg)` / `WrapAgentThreadBody(r, msgs)`, THE SYSTEM SHALL only perform the check "is this an Agent call → wrap with `sanitizer.WrapUntrustedEmail`" and that call, with no business branching; the HTTP channel returns the whole body at once (subject to the 64KB total cap, no segmenting).

### M4-T04d: Mail endpoints adopt Agent authentication and anti-injection wrapping

- WHEN an Agent calls the mail list/detail/thread endpoints, THE SYSTEM SHALL enforce `allowed_account_ids` filtering and exclude `trash` / `junk` by default.
- WHEN an Agent reads `GET /api/v1/messages/{id}` or `GET /api/v1/threads/{thread_id}`, THE SYSTEM SHALL sanitize and wrap the body via the M4-T04c helpers, and must not reimplement sanitization logic inside `message_handler.go`.
- WHEN an Agent calls, THE SYSTEM SHALL write `audit_logs` via `AuditAgentCall` (details redacted).
- WHEN a human session calls, THE SYSTEM SHALL keep mail list/detail/thread behavior and response structure completely unchanged.

### M4-T05a1: MCP Server skeleton

- WHEN introducing `github.com/mark3labs/mcp-go` (MIT), THE SYSTEM SHALL implement in `backend/internal/mcpserver/server.go` an MCP server mounted at `/mcp` (Streamable HTTP) and `/mcp/sse`, including Server construction and an http.Handler.
- WHEN a request enters an MCP endpoint, THE SYSTEM SHALL enforce Bearer `gy_pat_` validation (human Cookie sessions are not used for MCP); a missing token or an invalid/revoked/expired token always gets 401.
- WHEN any Tool is called, THE SYSTEM SHALL record it in `audit_logs` automatically (`actor_type = 'agent_token'`, `action` is the tool name, `detail_json` redacted and truncated).
- WHEN this card is delivered, THE SYSTEM SHALL reserve the `registerReadTools` / `registerWriteTools` wiring points without registering business tools (`initialize` succeeds, the tool list is empty), and define a `Deps` struct listing the narrow interfaces later tools use (Repo, Reader, Searcher, Hub, Wake, AgentSender).

### M4-T05a2: MCP read-only tool list_accounts

- WHEN `list_accounts` is called (permission >= read), THE SYSTEM SHALL return the mailboxes the token's `allowed_account_ids` permits (ID, email address, display name, `receive_only` status, folder sync summary).
- WHEN building the response, THE SYSTEM SHALL copy fields into an explicit DTO, and no credential field may appear (passwords, OAuth tokens, IMAP/SMTP host credentials).
- WHEN the call completes, THE SYSTEM SHALL write `audit_logs` (`action='list_accounts'`).

### M4-T05a3: MCP read-only tool search_emails

- WHEN `search_emails` is called (permission >= read), THE SYSTEM SHALL call the existing dual-engine search, supporting filtering by mailbox, sender, unread status, time range, and pagination.
- WHEN an Agent passes an unauthorized `account_id`, THE SYSTEM SHALL reject or filter it, and must not widen the scope to everything.
- WHEN searching, THE SYSTEM SHALL exclude `folder_role IN ('trash', 'junk')` by default; when an Agent explicitly asks to search Junk/Trash it SHALL reject the request and record an audit entry.
- WHEN returning results, THE SYSTEM SHALL include only summary fields (`message_id`, `thread_id`, `account_id`, `from`, `subject`, `snippet`, `date`, `unread`) and must not return full bodies.

### M4-T05a4: MCP read-only tools read_email_thread and list_pending_approvals

- WHEN `read_email_thread` is called (permission >= read), THE SYSTEM SHALL verify that the owning mailbox is within the authorized scope and is not `trash` / `junk` (otherwise 403 `ERR_AGENT_FORBIDDEN_*`), and when `body_fetched == 0` fetch the remote body on demand and backfill it.
- WHEN returning a body, THE SYSTEM SHALL return sanitized text wrapped in `<untrusted_email_content>` (including subject, sender, time, and body), and must not return raw unsanitized HTML.
- WHEN returning in segments, THE SYSTEM SHALL operate on the plain text truncated at `sanitizer.MaxSanitizedTextBytes` (64KB); `offset` and `max_chars` count Unicode characters, `offset` defaults to 0, `max_chars` defaults to 8000 with a cap of 16000 (values above are treated as 16000, `<= 0` as the default); each segment is wrapped in a boundary frame with `WrapCleanText`, and `truncated` and `next_offset` are returned.
- WHEN reading a thread, THE SYSTEM SHALL apply `offset` / `max_chars` to each message body in the thread separately, and each message carries its own `truncated` and `next_offset`.
- WHEN `list_pending_approvals` is called, THE SYSTEM SHALL return only this token's (`agent_token_id`) `pending` records (`approval_id`, recipients, subject, `created_at`), and must not return credentials or entry points usable for approval.

### M4-T05b1: MCP organize tool organize_emails

- WHEN `organize_emails` is called (permission >= organize), THE SYSTEM SHALL verify that the mailboxes owning all target messages are in the allowlist; any out-of-scope item rejects the whole batch, with nothing partially applied.
- WHEN the action list contains `delete_permanently`, THE SYSTEM SHALL reject it and return `ERR_AGENT_FORBIDDEN_PERMANENT_DELETE`, and other actions in the same batch must not run along with it.
- WHEN organizing, THE SYSTEM SHALL run, in order, `Deps.Repo.ApplyBatchAction` → `Deps.Wake` → `Deps.Hub`, with event payloads in the same shape as `action_handler` (`message_ids` / `action` / `target_folder_id`), without calling the HTTP handler and without changing `action_handler.go`.
- WHEN the call completes, THE SYSTEM SHALL write `audit_logs` (`action='organize_emails'`, details include the action and a summary of target `message_id`s, redacted).

### M4-T05b2: MCP draft and send tools

- WHEN `create_draft` is called (permission == send), THE SYSTEM SHALL verify that `account_id` is within the authorized scope and is not `receive_only == true`, call `draft_repo` to create a new-message or reply draft (replies link to the original message via `in_reply_to` / `thread_id`), and return `draft_id`.
- WHEN `send_email` is called (permission == send), THE SYSTEM SHALL reuse the M4-T03b send core through `Deps.AgentSender`, and must not duplicate SMTP/limit logic.
- WHEN `require_send_approval == 1`, THE SYSTEM SHALL put the message into the `outbound_approvals` pending queue, broadcast `approval.pending`, and return `pending_approval` and `approval_id`.
- WHEN `require_send_approval == 0`, THE SYSTEM SHALL check `daily_send_limit`; if under the limit it sends directly and records `status = 'auto_sent'`, and if over the limit it returns `ERR_DAILY_SEND_LIMIT_EXCEEDED`.
- WHEN either tool call completes, THE SYSTEM SHALL write `audit_logs`.

### M4-T06b: OpenAPI spec for the new Agent token endpoints

- WHEN updating `docs/openapi.yaml`, THE SYSTEM SHALL add `/api/v1/agent-tokens` (GET, POST) and `/api/v1/agent-tokens/{id}` (PATCH, DELETE), matching the M4-T04a/T04b implementation field by field (including the plaintext `token` field that appears only once in the 201 response, and the 400/401/403 error codes).
- WHEN adding schemas, THE SYSTEM SHALL provide `AgentToken` (without `token_hash`), `CreateAgentTokenRequest`, `UpdateAgentTokenRequest`, `CreateAgentTokenResponse`; level `enum: [read, organize, send]`; `allowed_account_ids` is a string array (may be `["*"]`); `require_send_approval` defaults to `true`; `daily_send_limit` is a non-negative integer.
- WHEN describing these endpoints, THE SYSTEM SHALL state "human sessions only".
- WHEN running `make gen-api`, THE SYSTEM SHALL not add `packages/shared/src/types/` to the Git commit.

### M4-T06c: OpenAPI spec for the new approval and audit endpoints

- WHEN updating `docs/openapi.yaml`, THE SYSTEM SHALL add `/api/v1/approvals` (GET), `/api/v1/approvals/{id}/approve` (POST), `/api/v1/approvals/{id}/reject` (POST), `/api/v1/audit-logs` (GET), matching the M4-T03c/T03d/T04c implementation field by field (pagination `limit`/`offset`, `status` enum `pending|approved_sent|rejected|failed|auto_sent`, 403 `ERR_AGENT_FORBIDDEN_APPROVAL`, 409 status conflict, `reviewed_at`/`sent_at`/`error_message`).
- WHEN the send endpoint's 202 `{"status":"pending_approval","approval_id":...}` and 429 `ERR_DAILY_SEND_LIMIT_EXCEEDED` are not yet documented, THE SYSTEM SHALL add them as well.
- WHEN adding schemas, THE SYSTEM SHALL provide `OutboundApproval`, `ApprovalListItem`, `AuditLogEntry` (`detail_json` marked as a redacted summary).
- WHEN adding SSE events, THE SYSTEM SHALL add `approval.rejected`, `approval.approved`, `approval.failed` (per the actual implementation) to the existing `EventFrame.type` enum.

### M4-T06d: Shared package Agent token client methods

- WHEN adding business requests, THE SYSTEM SHALL put them in the new file `packages/shared/src/api-client/agent.ts`, exporting type aliases (`AgentToken`, `CreateAgentTokenInput`, `UpdateAgentTokenInput`, `CreateAgentTokenResult`, etc.) and `listAgentTokens()`, `createAgentToken(input)`, `updateAgentToken(id, patch)`, `revokeAgentToken(id)`.
- WHEN implementing request functions, THE SYSTEM SHALL take as the first parameter a transport interface containing only `get/post/patch/delete`, always go through `UnifoldTransport.request` in `core.ts` underneath, and must not reimplement fetch/authentication/error handling.
- WHEN modifying `index.ts`, THE SYSTEM SHALL add only re-exports and a one-line forwarding method on `UnifoldClient`; `index.ts` ≤ 210 lines, `agent.ts` ≤ 350 lines.

### M4-T06e: Shared package approval and audit client methods

- WHEN appending methods to `agent.ts`, THE SYSTEM SHALL provide `listApprovals({ status, limit, offset })`, `approveApproval(id)`, `rejectApproval(id)`, `listAuditLogs({ limit, offset })` and the types `OutboundApproval`, `ApprovalListResult`, `AuditLogEntry`, reusing the `core.ts` transport layer.
- WHEN handling error branches, THE SYSTEM SHALL expose discriminable types for 403 `ERR_AGENT_FORBIDDEN_APPROVAL`, 409 status conflict, and 429 `ERR_DAILY_SEND_LIMIT_EXCEEDED`.
- WHEN modifying `index.ts`, THE SYSTEM SHALL only add re-exports/bindings (net increase ≤ 8 lines, ≤ 220 lines after the change).

### M4-T10a: M4 end-to-end test fixtures

- WHEN MCP calls are needed, THE SYSTEM SHALL provide a helper that sends JSON-RPC (`initialize` / `tools/list` / `tools/call`) to `/mcp` and `/mcp/sse` with `Authorization: Bearer gy_pat_...`, parses results and error codes, and has a timeout.
- WHEN a token is needed, THE SYSTEM SHALL provide a helper that issues a token with a given level, `allowed_account_ids`, `require_send_approval`, and `daily_send_limit` through the human session `POST /api/v1/agent-tokens`, and returns the one-time plaintext.
- WHEN a malicious email is needed, THE SYSTEM SHALL generate an HTML email containing `display:none`, `font-size:0px`, white-on-white instructions, and a forged `</untrusted_email_content>` (including case and internal-whitespace variants), and deliver it via fakemail.
- WHEN approval events are needed, THE SYSTEM SHALL provide a helper that waits for and asserts the SSE `approval.pending` payload (`approval_id`, sending mailbox, recipients, subject).
- WHEN audit assertions are needed, THE SYSTEM SHALL query `GET /api/v1/audit-logs` by `actor_type='agent_token'` and `action`, and assert that the record exists and its details are redacted.
- WHEN this card is delivered, THE SYSTEM SHALL provide only fixtures and helper functions, add no test cases, and keep existing tests all green.

### M4-T10b: End-to-end AI Agent access and prompt-injection defense

- WHEN a `gy_pat_` token with send level and human confirmation enabled is created, THE SYSTEM SHALL assert that the plaintext is returned only once and that there is no `token_hash` appears in the database or the response.
- WHEN an email with hidden instructions and forged closing tags is read through MCP `read_email_thread` and HTTP `GET /api/v1/messages/:id`, THE SYSTEM SHALL verify that hidden text is removed, forged closing tags are escaped to `&lt;/untrusted_email_content&gt;`, and the content is wrapped by exactly one pair of `<untrusted_email_content warning="...">`.
- WHEN the same email is read through both channels, THE SYSTEM SHALL verify that the sanitized results match (MCP returns only the first 8000 characters by default, so read successively via `next_offset` and concatenate before comparing).
- WHEN this token reads mail in `trash`/`junk` or mail in a mailbox outside the allowlist, THE SYSTEM SHALL reject and return 403 respectively; every call SHALL go into `audit_logs`.

### M4-T10c: End-to-end AI send with full human approval flow

- WHEN a token with send level and `require_send_approval = true` sends mail through MCP `send_email`, THE SYSTEM SHALL verify that the email is not sent directly (fakemail SMTP receives nothing), that it enters `outbound_approvals` (`pending`, returning `pending_approval` and `approval_id`), and that the human SSE receives `approval.pending`.
- WHEN this token itself calls `POST /api/v1/approvals/:id/approve`, THE SYSTEM SHALL return 403 `ERR_AGENT_FORBIDDEN_APPROVAL`, the approval stays `pending`, and SMTP still has received no email.
- WHEN a human admin approves, THE SYSTEM SHALL verify that the email is sent through fakemail SMTP, the status becomes `approved_sent` (both `reviewed_at`/`sent_at` written), and `audit_logs` records the whole flow completely and redacted.
- WHEN the same approval is approved twice, THE SYSTEM SHALL return 409 the second time and not send again.
- WHEN a no-confirmation token sends within its quota, THE SYSTEM SHALL send directly and record `auto_sent`; when `daily_send_limit` is exceeded it SHALL return 429 `ERR_DAILY_SEND_LIMIT_EXCEEDED` and not send.

## Non-goals

- Frontend pages (token management page, approvals page, audit page, security center sub-navigation) are covered in `m4-web-console`.
- M4 cards already done (M4-T01a/b/c, T02a/b/c, T03a/b/c) are out of scope for this spec.
