> This file is a mirror generated from docs/milestones. Implementation follows docs/milestones as the single source of truth; if the two conflict, docs/milestones wins.

# m3-remaining — High-Level Design

Source: the "Files to create/modify" and "What to do" sections of each card in `docs/milestones/M3.md`. Line-count baselines are given at the top of M3.md (checked at HEAD `edf19cc`).

## 1. Packages and Files Involved

### Frontend compose flow (M3-T08b / T08c / T08d)

| File | Card | Responsibility |
| :--- | :--- | :--- |
| `web/src/lib/composeInit.ts` (new, ~180 lines) | T08b | `buildComposeInitialState`, `pickFromIdentity` pure functions |
| `web/src/lib/composeInit.test.ts` | T08b | Cases for prefixes, quoting, recipient fill-in, identity fallback |
| `web/src/components/ComposeModal.tsx` (new, ~180 lines, ≤ 220 lines at end of T08c) | T08c / T08d | Compose modal skeleton, identity dropdown, send entry point |
| `web/src/components/ComposeModal.test.tsx` | T08c | Default identity, receive_only filtering, fallback notice |
| `web/src/components/useDraftAutosave.ts` (new, ~90 lines) | T08d | 2-second debounced save state machine, holding `draft_id`, flush on close |
| `web/src/pages/InboxPage.tsx` (modified, 227 → ~260 lines) | T08d | "Compose / Reply / Forward" entry points |
| `web/src/components/ComposeModalSend.test.tsx` | T08d | Debounce, send, keep draft on failure, entry points pass mode |

Constraints: do not modify `web/src/App.tsx` (142 lines) or `web/src/components/AddAccountModal.tsx` (237 lines). The `typecheck` script in `web/package.json` is currently a hand-written file list, so new test files that are not imported anywhere must also be added to that list (M4-T07a changes it to `tsc -p tsconfig.json`).

### Folder settings (M3-T09b1 / T09b2)

| File | Card | Responsibility |
| :--- | :--- | :--- |
| `web/src/pages/AccountFoldersModal.tsx` (new, ~150 lines, ≤ 230 lines at end of T09b1) | T09b1 / T09b2 | Folder list, role dropdown, sync toggle, sync now |
| `web/src/pages/AccountFoldersModal.test.tsx` | T09b1 | List rendering, Gmail default-disabled label, sync now, retry on failure |
| `web/src/pages/useFolderOptionsSave.ts` (new, ~70 lines) | T09b2 | PATCH call, optimistic update and rollback on failure |
| `web/src/pages/AccountsPage.tsx` (modified, 272 → ~290 lines) | T09b2 | "Folder settings" entry point and modal toggle |
| `web/src/pages/AccountFoldersSave.test.tsx` | T09b2 | PATCH trigger, rollback, confirmation, entry point opens modal |

Data sources: `GET /api/v1/accounts/:id/folders`, `POST /api/v1/accounts/:id/sync`, `PATCH /api/v1/accounts/:id/folders/:folder_id` (implemented in M3-T09a). The shared package method `updateAccountFolder(accountId, folderId, patch)` is already exposed in `packages/shared/src/api-client/m3-actions.ts`; reuse it directly.

### End-to-end tests (M3-T10a / T10b / T10c)

| File | Card | Responsibility |
| :--- | :--- | :--- |
| `backend/internal/api/e2e_m3_helpers_test.go` (new, ~140 lines) | T10a | Multi-account fakemail fixtures, wait helpers, SSE reading, command-count assertions |
| `backend/pkg/fakemail/recorder.go` (new, ~70 lines) | T10a | Counts for COPY / STORE `\Deleted` / EXPUNGE / UID EXPUNGE / MOVE |
| `backend/pkg/fakemail/imap_write_ext.go` (modified, net ≤ 10 lines added) | T10a | One counting call added to each command handler |
| `backend/pkg/fakemail/fake_server.go` (modified, net ≤ 5 lines added) | T10a | One counter field and its initialization added to the `Server` struct |
| `backend/internal/api/e2e_m3_test.go` (new, ~150 lines) | T10b | `TestMilestone3EndToEnd` |
| `backend/internal/api/e2e_m3_send_test.go` (new, ~150 lines) | T10c | `TestMilestone3SendFlow` |
| `backend/internal/api/handlers/send_handler.go` (modified, net ≤ 25 lines added) | T10c | Add a nilable `Events *events.Hub`; publish events after sending and after draft deletion |
| `backend/internal/api/routes_app.go` (modified, net ≤ 3 lines added) | T10c | Pass `opts.Events` to the send handler |

## 2. Data Flow

### Compose and autosave (T08b → T08c → T08d)

1. Clicking "Compose / Reply / Forward" in InboxPage → opens ComposeModal with `mode` + the selected message.
2. ComposeModal calls `buildComposeInitialState(mode, message, accounts)` to get the subject, To/Cc/Bcc, and quoted body; it calls `pickFromIdentity` to get the default sending identity (possibly with a `fallbackReason`).
3. Content changes → `useDraftAutosave` debounces for 2 seconds → `POST /api/v1/drafts` (creates on first save, then updates with `draft_id`).
4. Clicking send → `POST /api/v1/messages/send` (with `draft_id`) → on success, closes the modal and refreshes the inbox list.

### Folder settings (T09b1 → T09b2)

1. Clicking "Folder settings" in AccountsPage → opens AccountFoldersModal (passing accountId).
2. The modal fetches `GET /api/v1/accounts/:id/folders` and renders the list; `all` / `important` folders that are not synced show the default-disabled reason label.
3. Changing the role/sync toggle → `useFolderOptionsSave` optimistically updates the cache → `PATCH /api/v1/accounts/:id/folders/:folder_id` → on failure, rolls back and notifies.
4. "Sync now" → `POST /api/v1/accounts/:id/sync`.

### End-to-end (T10a → T10b / T10c)

1. The fixture starts multiple fakemail accounts (including an instance without `MOVE`, qq.com, and NetEase 163), registers the accounts, and waits for folders and messages to arrive.
2. Open an SSE connection → call `POST /api/v1/messages/batch-action` → Worker consumes `sync_actions` → assert remote command counts → assert `message.updated` over SSE → read back via `GET /api/v1/messages/{id}` and check.
3. Send flow: create a draft → `POST /api/v1/messages/send` → assert the draft is deleted, SMTP received the message, the APPEND difference (qq does not APPEND / 163 does APPEND), and SSE received `message.new` and `message.updated`.

## 3. Interfaces and Reuse Points

- Reuse the public functions already listed in `CODE_MAP.md`; do not write duplicates:
  - Frontend API client: `UnifoldClient` in `packages/shared/src/api-client/index.ts` (`saveDraft`, `sendMessage`, `subscribeEvents`, etc.), and `batchAction` / `saveDraft` / `sendMessage` / `subscribeEvents` / `updateAccountFolder` in `m3-actions.ts`.
  - Frontend real-time events and cache: `useRealtimeEvents`, `snapshotBatchCache`, `restoreBatchCache` in `web/src/hooks/useRealtimeEvents.ts`; `handleRealtimeEvent` in `realtimeEvents.ts`; `applyBatchActionToCache` in `batchCache.ts`.
  - Frontend translation: `t` in `web/src/appI18n.ts`; global client and login state: `api`, `useAuthStore` in `web/src/auth.ts`.
  - Backend events: `Hub.Publish`, `TypeMessageNew`, `TypeMessageUpdated` in `backend/internal/events/hub.go`.
  - Backend sending: `Sender.SendEmail` in `backend/internal/smtpengine/sender.go`; `HandleSentCopy`, `ShouldSkipImapAppend` in `sent_copy.go`.
  - Backend batch organizing: `ApplyBatchAction` in `backend/internal/db/repository/sync_action_batch.go`; `BatchAction` in `action_handler.go`.
  - Test fixtures: `newM2Env`, `call`, `login`, `createAccount`, `syncAccount` in `backend/internal/api/e2e_m2_fixture_test.go`; `AppendCount` / `AppendedMessages` / `SentCount` / `SentMessages` in `backend/pkg/fakemail/smtp_data_ext.go`.

## 4. Risks and Constraints

- Each file ≤ 350 lines; `e2e_m1_test.go` (346 lines), `e2e_m2_test.go`, `e2e_m2_fixture_test.go`, and `fake_server.go` must not be modified (T10a may add one counter field to `fake_server.go`).
- Test function name prefixes must match the `-run` regex in each card's acceptance command.
- Before M4-T07a, new frontend test files must be added by hand to the `typecheck` list in `web/package.json`.
