> This file is a mirror generated from docs/milestones. Implementation follows docs/milestones as the single source of truth; if the two conflict, docs/milestones wins.

# m3-remaining — Requirements for the Remaining M3 Task Cards

Source: `docs/milestones/M3.md`. This spec mirrors only the cards that are not yet finished: M3-T08b, M3-T08c, M3-T08d, M3-T09b1, M3-T09b2, M3-T10a, M3-T10b, M3-T10c.

## User Stories

- **US-1 (Compose and reply)**: As a user, when I compose, reply to, or forward mail on the web, I want the subject prefix, recipients, and quoted body filled in automatically, and the sending mailbox that received the original message selected by default, so I don't have to pick an identity by hand.
- **US-2 (Folder settings)**: As a user, I want to see each remote folder's role and sync toggle in account settings, adjust them manually, and have the change saved immediately, so I can control which folders take part in sync.
- **US-3 (End-to-end confidence)**: As a maintainer, I want M3's organizing, SSE, sending, and "Sent" deduplication covered by end-to-end tests, so upgrades don't silently break them.

## Acceptance Criteria (EARS)

### M3-T08b: Reply/forward initial state and default sending identity pure functions

- WHEN `buildComposeInitialState(mode, message, accounts)` is called with mode `reply` / `reply_all` / `forward`, THE SYSTEM SHALL generate a `Re:` / `Fwd:` subject prefix, and SHALL NOT add it again when the original subject already carries the same prefix.
- WHEN generating quoted content, THE SYSTEM SHALL output a quote header for the original message (sender display name and address, sent time, original recipients) and the formatted original body (HTML converted to plain text, then quote prefixes added per the existing convention).
- WHEN mode is `reply`, THE SYSTEM SHALL fill in only the original sender; when mode is `reply_all`, it SHALL also keep the other recipients (excluding the user's own addresses); when mode is `forward`, it SHALL clear all recipients and keep the original body and attachment reference information.
- WHEN `pickFromIdentity(mode, message, accounts)` is called, THE SYSTEM SHALL choose only from available sending mailboxes with `receive_only == false`.
- WHEN replying/forwarding and the original message's to/cc matches an account address (case-insensitive), THE SYSTEM SHALL select that mailbox by default.
- WHEN the mailbox that received the original is `receive_only == true` or does not belong to any available sending mailbox, THE SYSTEM SHALL fall back to the first available sending mailbox and return a `fallbackReason`.
- WHEN no sending mailbox is available, THE SYSTEM SHALL return an empty selection together with disabled-reason copy.
- WHEN either of the two functions above is called, THE SYSTEM SHALL remain side-effect free (no requests, no global state changes).

### M3-T08c: ComposeModal skeleton and sender identity dropdown

- WHEN ComposeModal opens, THE SYSTEM SHALL render a subject input, a body textarea, To/Cc/Bcc sections (reusing `RecipientInput`), an attachment area placeholder, a bottom "Send" button with a save-status placeholder area, and an error banner.
- WHEN rendering the sender identity dropdown, THE SYSTEM SHALL list only mailboxes with `receive_only == false` (with a color dot and display name).
- WHEN replying/forwarding, THE SYSTEM SHALL use `pickFromIdentity` to select by default the mailbox that received the original message.
- WHEN the mailbox that received the original is `receive_only == true` or unavailable, THE SYSTEM SHALL automatically fall back to the first available sending mailbox and show a gentle notice banner.
- WHEN no sending mailbox is available, THE SYSTEM SHALL disable the dropdown and show reason copy.
- WHEN recipients are empty, an invalid address is present, or no sending identity is selected, THE SYSTEM SHALL disable the "Send" button.
- WHEN "Send" is clicked, THE SYSTEM SHALL call an injectable `onSend` callback (default no-op); this card sends no real request.

### M3-T08d: Debounced draft autosave, send request, and InboxPage entry points

- WHEN compose content changes, THE SYSTEM SHALL call `POST /api/v1/drafts` to save the draft after a 2-second debounce, and show the save status (unsaved / saving / saved + time).
- WHEN the first save succeeds, THE SYSTEM SHALL hold the `draft_id` and use update semantics for later saves.
- WHEN the window is closed or collapsed with unsaved changes, THE SYSTEM SHALL flush the save immediately.
- WHEN "Send" is clicked, THE SYSTEM SHALL call `POST /api/v1/messages/send` with the current `draft_id`, and disable the button while sending to prevent duplicate submission.
- WHEN sending succeeds, THE SYSTEM SHALL close the modal and trigger an inbox list refresh; when sending fails, it SHALL show the backend error and keep the draft content.
- WHEN "Compose" is clicked in InboxPage, or "Reply / Forward" in the reader, THE SYSTEM SHALL open ComposeModal with the correct mode and original message.

### M3-T09b1: Account folders modal (list, default-disabled reason, sync now)

- WHEN the account folders modal opens, THE SYSTEM SHALL call `GET /api/v1/accounts/:id/folders` to list remote folders, showing `remote_name`, unread/total counts, a role dropdown, and a `sync_enabled` toggle.
- WHEN a folder's role is `all` / `important` and `sync_enabled == false`, THE SYSTEM SHALL show the reason label 「系统已默认关闭同步，避免与收件箱产生重复邮件」 ("Sync is turned off by default to avoid duplicating messages in the inbox").
- WHEN "Sync now" is clicked, THE SYSTEM SHALL call `POST /api/v1/accounts/:id/sync`, disable the button while syncing, and show progress/result feedback.
- WHEN loading, when there are no folders, or when the request fails, THE SYSTEM SHALL show a loading state, an empty state, and an error state respectively, with a retry entry point.
- WHEN this card renders the role dropdown and sync toggle, THE SYSTEM SHALL present them as controlled but in a "save not yet wired" state, without submitting PATCH.

### M3-T09b2: Live saving of folder role/sync toggle and AccountsPage entry point

- WHEN the role or sync toggle is changed, THE SYSTEM SHALL call `PATCH /api/v1/accounts/:id/folders/:folder_id`, using an optimistic update that rolls back and notifies on failure.
- WHEN the user manually enables sync on an `all` / `important` folder that the system turned off by default, THE SYSTEM SHALL first ask for confirmation (explaining that it may duplicate messages in the inbox), and send PATCH only after confirmation.
- WHEN "Folder settings" is clicked in the action area of an account card on AccountsPage, THE SYSTEM SHALL open AccountFoldersModal for that account.

### M3-T10a: M3 end-to-end test fixtures

- WHEN multiple fakemail account instances are needed, THE SYSTEM SHALL provide at least three fixtures: an instance whose IMAP capabilities exclude `MOVE`, a simulated qq.com account, and a simulated NetEase 163 account (which requires APPEND to the remote Sent folder), and SHALL document how to obtain each instance's SMTP/IMAP ports and account credentials.
- WHEN waiting for account registration, folder sync, or message delivery is needed, THE SYSTEM SHALL provide wait helpers with timeouts to avoid flakiness.
- WHEN SSE events need to be read, THE SYSTEM SHALL provide a helper that reads `GET /api/v1/events` with the auth cookie, waits by event name, parses the JSON, and returns the first matching event or a timeout error.
- WHEN remote IMAP commands need to be asserted, THE SYSTEM SHALL provide call-count helpers for COPY / `\Deleted` / EXPUNGE / MOVE / APPEND (APPEND reuses the existing `AppendCount` / `AppendedMessages`; the rest come from `recorder.go`).
- WHEN this card is delivered, THE SYSTEM SHALL provide only fixtures and helper functions, add no test cases, and keep all existing backend tests green.

### M3-T10b: End-to-end SSE real-time events and the "MOVE unsupported" fallback

- WHEN, after opening an SSE connection, `POST /api/v1/messages/batch-action` is called to mark as read and archive, THE SYSTEM SHALL complete the move on the remote side via `COPY + \Deleted + EXPUNGE` on a fakemail instance configured without `MOVE` support.
- WHEN asserting remote command counts, THE SYSTEM SHALL verify that the MOVE count is 0 and that COPY / `\Deleted` / EXPUNGE were all called.
- WHEN the operation completes, THE SYSTEM SHALL receive `message.updated` events over SSE with payload `{message_ids, action, target_folder_id}`, one for mark-read and one for archive, with action `mark_read` / `archive` respectively.
- WHEN read state and containing folder need to be checked, THE SYSTEM SHALL verify them by reading back via `GET /api/v1/messages/{id}` (the event payload contains no `is_read` / folder fields).

### M3-T10c: End-to-end draft-to-send flow and qq.com / NetEase 163 "Sent" deduplication

- WHEN a draft is created and then sent via `POST /api/v1/messages/send`, THE SYSTEM SHALL automatically delete the associated draft (`GET /api/v1/drafts` no longer returns it).
- WHEN sending from the simulated qq.com account, THE SYSTEM SHALL verify that fakemail SMTP received the message and that no IMAP APPEND was triggered.
- WHEN sending from the simulated NetEase 163 account, THE SYSTEM SHALL verify that SMTP received the message, that a copy was automatically APPENDed to the remote Sent folder and written to the local database, and that no duplicate record appears in the local "Sent" folder.
- WHEN sending succeeds and the local "Sent" copy is stored, THE SYSTEM SHALL publish `events.TypeMessageNew`; after the associated draft is deleted it SHALL publish `events.TypeMessageUpdated` (skipped when Hub is nil).
- WHEN the full flow runs, THE SYSTEM SHALL assert via the SSE helper that the corresponding events were received (event types follow the constants in `events/hub.go`; there is no `message.created`).

## Non-goals

- This spec does not cover finished M3 cards (M3-T01 ~ M3-T07, M3-T08a, M3-T09a; for finished items other than M3-T10a, the task list is authoritative).
- It does not cover M4's agent tokens, injection-defense cleaning, approval queue, or MCP (see `m4-agent-core`, `m4-web-console`).
