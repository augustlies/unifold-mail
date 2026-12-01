> This file is a generated mirror of docs/milestones. Implementation follows docs/milestones as the single source of truth; if the two conflict, docs/milestones wins.

# m4-web-console — High-level design

Source: the "Files to create/modify" and "What to do" sections of each card in `docs/milestones/M4.md`. Line-count baselines are at the top of M4.md (checked at HEAD `edf19cc`).

## 1. Packages and files involved

### Project config and the token management page (M4-T07a ~ T07d)

| File | Card | Responsibility |
| :--- | :--- | :--- |
| `web/package.json` (modified, only the `scripts.typecheck` line) | T07a | Change to `tsc -p tsconfig.json --noEmit`, keeping the `gen-api` prefix |
| `web/tsconfig.json` (new) | T07a | Move the existing command-line compiler options into `compilerOptions`, `include: ["src"]` |
| `web/src/pages/AgentTokensPage.tsx` (new, ~130 lines, ≤ 240 lines at the end of T07a) | T07a / T07c / T07d | Token list, revoke, create entry point, snippet dialog |
| `web/src/pages/AgentTokensPage.test.tsx` (new) | T07a | List rendering, `["*"]` copy, revoke confirmation, retry on failure |
| `web/src/components/CreateTokenModal.tsx` (new, ~120 lines, ≤ 220 lines at the end of T07b) | T07b / T07c | Create form, validation, submit |
| `web/src/components/CreateTokenModal.test.tsx` (new) | T07b | Permission-level radios, mailbox-scope switching, expiry presets, validation |
| `web/src/components/SendApprovalFields.tsx` (new, ~90 lines) | T07c | Manual approval / auto-approve + daily limit section and validation |
| `web/src/components/CreateTokenSubmit.test.tsx` (new) | T07c | Approval on by default, limit validation, request body, one-time plaintext |
| `web/src/components/McpConfigSnippetModal.tsx` (new, ~120 lines) | T07d | One-time plaintext display and snippets for three clients |
| `web/src/components/McpConfigSnippetModal.test.tsx` (new) | T07d | Plaintext copy, close confirmation, JSON validity |
| `web/src/pages/AgentTokensCreateFlow.test.tsx` (new) | T07d | Snippet dialog opens automatically after creation |

### Approvals (M4-T08a ~ T08c)

| File | Card | Responsibility |
| :--- | :--- | :--- |
| `web/src/pages/ApprovalsPage.tsx` (new, ~115 lines, T08b adds ~60 net lines) | T08a / T08b | Pending queue, approve/reject, history filtering and pagination |
| `web/src/pages/ApprovalsPage.test.tsx` (new) | T08a | Card rendering, approve/reject calls, 409 branch, button disabling |
| `web/src/pages/ApprovalStatusFilter.tsx` (new, ~60 lines) | T08b | Status filter bar and "加载更多" (Load more) |
| `web/src/pages/ApprovalsHistory.test.tsx` (new) | T08b | Five status filters, page concatenation, failed copy, cache refresh |
| `web/src/components/ApprovalToastBanner.tsx` (new, ~135 lines) | T08c | SSE subscription, banner stacking, one-click approve/reject |
| `web/src/components/ApprovalToastBanner.test.tsx` (new) | T08c | Banner copy, expanded preview, dedup, stack count, unmount cleanup |

### Audit and security center (M4-T09a / T09b)

| File | Card | Responsibility |
| :--- | :--- | :--- |
| `web/src/pages/AuditLogsPage.tsx` (new, ~135 lines) | T09a | Paginated audit log list, filters, `detail_json` expansion |
| `web/src/pages/AuditLogsPage.test.tsx` (new) | T09a | Field rendering, descending order, load more, empty/failure states, no-plaintext assertions |
| `web/src/components/SecuritySettingsTabs.tsx` (new, ~95 lines) | T09b | Four-tab sub-navigation, lazy rendering, `?tab=` sync |
| `web/src/pages/SecuritySettingsPage.tsx` (modified, 277 → ~300 lines) | T09b | Mount `ApprovalToastBanner` and `SecuritySettingsTabs` |
| `web/src/pages/SecuritySettingsPage.test.tsx` (new) | T09b | Tab switching, lazy rendering, `?tab=` direct link, TOTP regression |

## 2. Data flow

### Token management (T07a → T07d)

1. `AgentTokensPage` mounts → `listAgentTokens()` (`agent.ts` in `@unifold/shared`) → renders the list.
2. Click revoke → confirmation → `revokeAgentToken(id)` → refresh the list and show "该令牌立即失效" (This token is revoked immediately).
3. Click "创建 AI 令牌" (Create AI token) → `CreateTokenModal` (including `SendApprovalFields`) → validation passes → `createAgentToken(input)` → 201 returns the one-time plaintext → `onCreated(result)` → open `McpConfigSnippetModal` to show the plaintext and the snippets for three clients.

### Approvals (T08a → T08c)

1. `ApprovalsPage` fetches `listApprovals({ status, limit, offset })` → renders pending cards.
2. Click approve/reject → `approveApproval(id)` / `rejectApproval(id)` → on success refresh the list; on 409 show a message and refresh; on 403 prompt to sign in again.
3. `ApprovalToastBanner` subscribes to SSE with `client.subscribeEvents` → receives `approval.pending` → pops a card (deduplicated by `approval_id`, multiple cards stacked) → one-click approve/reject → removes the card; after a reconnect it refetches pending items to fill gaps.

### Audit and security center (T09a → T09b)

1. `AuditLogsPage` fetches `listAuditLogs({ limit, offset })` → renders newest first → "加载更多" (Load more) appends → `detail_json` expands for viewing.
2. `SecuritySettingsPage` mounts `ApprovalToastBanner` at the top and `SecuritySettingsTabs` in the body; tab switches lazily mount the matching page, and the current tab is written to `?tab=`.

## 3. Interfaces and reuse points

- Reuse the public functions already listed in `CODE_MAP.md`; do not write another copy:
  - Shared package client: `UnifoldClient` in `packages/shared/src/api-client/index.ts` (including `listAgentTokens` / `createAgentToken` / `updateAgentToken` / `revokeAgentToken` / `listApprovals` / `approveApproval` / `rejectApproval` / `listAuditLogs` added in M4-T06d/T06e), `UnifoldTransport` / `UnifoldApiError` in `core.ts`, `subscribeEvents` in `m3-actions.ts`.
  - Web global client and sign-in state: `api` and `useAuthStore` in `web/src/auth.ts`.
  - Real-time events and cache: `useRealtimeEvents` in `web/src/hooks/useRealtimeEvents.ts`, `handleRealtimeEvent` in `realtimeEvents.ts`.
  - Translation: `t` in `web/src/appI18n.ts`.
  - Existing TOTP section: `web/src/pages/SecuritySettingsPage.tsx` (injected as a panel, not copied).
- Type constraint: `web/` must not define its own API data types; always import them from `@unifold/shared` (see steering `web-shared-types.md`).

## 4. Risks and constraints

- Each file ≤ 350 lines; `web/src/App.tsx` (142 lines) and `web/src/components/AddAccountModal.tsx` (237 lines) are outside the modification scope of every card.
- `SecuritySettingsPage.tsx` is currently 277 lines; inlining the sub-navigation would push it close to the 350-line limit, so the sub-navigation is extracted into `SecuritySettingsTabs.tsx`.
- Before T07a, `typecheck` in `web/package.json` is a hand-written file list; after T07a changes it to `tsc -p tsconfig.json`, newly created test files are checked automatically.
- Test files are also subject to the 350-line limit; tests added over successive cards are already split into separate files per card (e.g. `CreateTokenSubmit.test.tsx`, `ApprovalsHistory.test.tsx`, `AgentTokensCreateFlow.test.tsx`).
