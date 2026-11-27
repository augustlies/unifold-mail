# Requirements Document: Instant Open (IO-01 Backend)

## Introduction

This specification defines the backend requirements for Card IO-01 ("邮件秒开" / Instant Open) in Unifold. Currently, only ~19% of messages have their bodies cached in `message_bodies`, causing most message opens to block on a live IMAP connection (`AccountConnManager.WithWorker`) with ~165ms+ RTT. The backend shall proactively cache message bodies for new and historical mail within strict resource, rate, disk, and failure-handling bounds.

## Requirements

### Requirement 1: Background Caching of New Mail Bodies (B1)
**User Story:** As a user, I want newly synced emails to have their bodies cached in the background automatically, so that opening recent emails is instantaneous.

#### Acceptance Criteria
1. WHEN a sync pass of an account stores new messages, THE System SHALL queue those messages' bodies (newest first) for background fetch through the account's existing worker connection.
2. WHEN fetching a message body in the background, THE System SHALL store it via `SaveMessageBody` with HTML kept intact (including `cid:` references) and SHALL enforce `BackfillBodyLimit` (2 MB).
3. THE System SHALL NOT download attachment content during background body caching.

### Requirement 2: Rate-Limited, Yielding History Backfill (B2)
**User Story:** As a user, I want historical emails to be gradually cached in the background from newest to oldest without degrading live opens, sync, or IDLE/poll responsiveness.

#### Acceptance Criteria
1. WHILE an enabled account is not in an error or auth-failed state, THE System SHALL walk messages with `body_fetched = 0` from newest to oldest across that account's folders in small batches.
2. THE System SHALL rate-limit history backfill per account (at most 1 message per second per account, with a pause between batches) and SHALL execute at most one message fetch per `WithWorker` call so on-demand opens and sync tasks interleave and are never starved.
3. WHEN a sync task is pending or active for an account, THE System SHALL yield and defer history backfill for that account.
4. WHEN the service starts, THE System SHALL delay starting history backfill by several seconds so startup sync and IDLE/poll listeners are not contended.
5. WHEN the context is cancelled or the server shuts down, THE System SHALL stop background backfill promptly.
6. THE System SHALL resume history backfill after a restart purely from database state without requiring an in-memory cursor.

### Requirement 3: Failure Memory & Additive Migration (B3)
**User Story:** As a system operator, I want unfetchable message bodies (such as purged Gmail Trash UIDs) to be remembered and backed off, so that the server does not retry them forever.

#### Acceptance Criteria
1. THE System SHALL provide an additive-only SQLite migration `012_message_body_fetch_state.sql` creating `message_body_fetch_state(message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, user_id TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, last_error_kind TEXT NOT NULL DEFAULT '', last_attempt_at INTEGER NOT NULL)` so that the previous binary runs unchanged on the new schema.
2. WHEN a background or on-demand body fetch fails, THE System SHALL record the attempt count, error kind (`gone`, `transient`, etc.), and timestamp in `message_body_fetch_state`.
3. WHILE a message has failed with a non-`gone` error, THE System SHALL apply exponential backoff before retrying it in background backfill.
4. WHEN a message has failed `N` times (e.g. 3) with error kind `gone` (UID no longer on server), THE System SHALL stop backfilling it and SHALL exclude it from startup snippet repair.
5. WHEN a user opens a message on-demand, THE System SHALL still attempt a live fetch once (if not locally cached) and record any failure.

### Requirement 4: Disk Budget & Configuration (B4)
**User Story:** As a system operator, I want a configurable disk cap for cached message bodies, so that a 1 vCPU / 1 GB RAM instance never runs out of disk.

#### Acceptance Criteria
1. THE System SHALL read `UNIFOLD_BODY_CACHE_MAX_MB` from the environment (default `1024`; `0` disables background caching while on-demand opens still store bodies).
2. WHEN the total compressed body size (`SUM(length(body_plain_zstd) + length(body_html_zstd))`, cached and refreshed periodically rather than per message) reaches `UNIFOLD_BODY_CACHE_MAX_MB`, THE System SHALL stop background caching (B1 and B2).

### Requirement 5: Read Path & `EnsureThreadBodies` (B5)
**User Story:** As a user, I want opening a thread to return locally cached bodies without unnecessary blocking and only fetch missing bodies live.

#### Acceptance Criteria
1. WHEN `EnsureThreadBodies` is called, THE System SHALL read locally cached bodies first and only go live to IMAP for messages with `body_fetched = 0`, preserving message order and `OnDemandThreadLimit` semantics.

### Requirement 6: `sample-account` 12-Message Trash Finding (B6)
**User Story:** As a maintainer, I want the `sample-account` 12-message Trash `fetch_errors=12` startup log explained and silenced without unsafe local deletions.

#### Acceptance Criteria
1. THE System SHALL NOT add any new code path that deletes local messages outside existing sync reconciliation.
2. WHEN `repairCodeSnippets` runs at startup, THE System SHALL skip messages that have reached the `gone` stop threshold in `message_body_fetch_state`.
