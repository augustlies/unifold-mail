# Design Document: Instant Open (IO-01 Backend)

## 1. Data Flow

```text
  SyncWorker.SyncAccount (new messages stored, body_fetched = 0)
         │
         ├──► Queue new message IDs (newest first) ──► BodyBackfiller (B1)
         │
  Startup (delayed) / Idle-Free Periodic Pass ───────► BodyBackfiller (B2)
         │
         ▼
  Check Disk Budget (UNIFOLD_BODY_CACHE_MAX_MB, cached/refreshed periodically)
         │ (under cap)
         ▼
  Check Account State (enabled, not auth_error, no pending sync task)
         │
         ▼
  Query DB: body_fetched = 0, remote_uid > 0, not in backoff / not stopped ('gone')
         │ (newest first, small batch)
         ▼
  For each message:
    1. Yield if sync pending or ctx cancelled
    2. WithWorker(ctx) { Select folder -> Fetch BODYSTRUCTURE -> fetchMessageText(2MB cap) -> SaveMessageBody }
    3. On success: clear/reset failure state
    4. On failure: record attempt + error kind ('gone' vs 'transient') in message_body_fetch_state
    5. Rate-limit sleep (e.g. 1s/msg) + batch pause
```

On-demand read path (`EnsureMessageBody` / `EnsureThreadBodies`):
- Reads `messages` + `message_bodies` locally first.
- If `body_fetched == 1` and found in `message_bodies`, returns immediately.
- Otherwise calls `fetchAndStore` via `WithWorker`, stores via `SaveMessageBody` (even if `UNIFOLD_BODY_CACHE_MAX_MB=0`), and records any failure in `message_body_fetch_state` (or clears failure state on success).

## 2. Backfill Scheduling, Rate, and Yield Rules

- **Startup delay**: Background history backfill starts after a startup delay (e.g. 15s) so initial account watchers, IDLE connections, and startup syncs are not contended.
- **Rate limit**: At most 1 message per second per account (`1s` interval between messages), with a pause between batches (e.g. batch size 10, pause 5s between batches).
- **Worker slot**: Exactly 1 message per `WithWorker(ctx, ...)` call. This ensures on-demand opens and sync tasks can acquire the worker connection between any two backfill messages without starvation.
- **Yielding**: Before each message, check `ctx.Err()` and whether a sync task is currently running/pending for the account; if so, yield/stop the pass.
- **Account health**: Skip accounts with `sync_enabled = 0` or `status = 'auth_error'` (or transient error state).
- **Resumability**: Purely DB-driven (`body_fetched = 0` ordered by `received_at DESC`, filtered by `message_body_fetch_state`). No in-memory cursor is needed across restarts.
- **Dead code reuse**: Extend/refactor `backend/internal/imapengine/body_backfill.go` (`BackfillRecentBodies`) into the unified backfiller rather than duplicating it.

## 3. Disk Estimate and Cap (`UNIFOLD_BODY_CACHE_MAX_MB`)

- **Measured demo DB baseline**:
  - 2,545 total messages; 475 stored bodies = 0.82 MB plain + 2.70 MB html compressed = 3.52 MB total (~7.4 KB/message).
  - Extrapolated to all 2,545 messages: ~19 MB.
  - Extrapolated to 100,000 messages: ~0.75 GB.
- **Configuration**:
  - Env var: `UNIFOLD_BODY_CACHE_MAX_MB` (default `1024`, i.e. 1 GB).
  - `0` disables background caching (B1 + B2); on-demand opens still store bodies.
- **Enforcement**:
  - Computed via `SELECT COALESCE(SUM(length(body_plain_zstd) + length(body_html_zstd)), 0) FROM message_bodies`.
  - Cached in memory and refreshed periodically (e.g. every 60s or once per backfill pass), not per message.
  - When `usedBytes >= maxMB * 1024 * 1024`, background caching (B1 + B2) stops.

## 4. Migration & Rollback SQL (B3)

File: `backend/internal/db/migrations/012_message_body_fetch_state.sql`

```sql
-- Migration 012: track failed body fetch attempts for backoff and permanent-gone suppression.
-- Rollback:
--   DROP TABLE IF EXISTS message_body_fetch_state;
--   DELETE FROM schema_migrations WHERE version = '012_message_body_fetch_state.sql';

CREATE TABLE IF NOT EXISTS message_body_fetch_state (
    message_id      TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    user_id         TEXT NOT NULL,
    attempts        INTEGER NOT NULL DEFAULT 0,
    last_error_kind TEXT NOT NULL DEFAULT '',
    last_attempt_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_body_fetch_state_user
    ON message_body_fetch_state(user_id, last_error_kind, last_attempt_at);
```

- **Backoff & Stop**:
  - `gone` (e.g. `message <uid> is gone` / empty FETCH response): after `3` attempts (`MaxGoneAttempts = 3`), stop backfilling and exclude from `repairCodeSnippets`.
  - `transient` (network/timeout/select error): exponential backoff `min(1h, 1m * 2^(attempts-1))` before next background retry.

## 5. `sample-account` 12-Message Trash Finding (B6)

- **Observation**: Account `sample-account` has 12 messages in `[Gmail]/已删除邮件` (Trash), UIDs 1–12, received 2026-10-01..10-14, all with `body_fetched = 0`, and startup `repairCodeSnippets` logs `fetch_errors=12` every run.
- **Root Cause**:
  1. Gmail auto-purges Trash after 30 days, so UIDs 1–12 no longer exist on the server.
  2. `SyncWorker` only deletes local folder messages when `UIDVALIDITY` changes (`condstore.go:47`); it does not perform EXPUNGE/VANISHED reconciliation during normal incremental sync. Thus the 12 local rows remain with `body_fetched = 0` and `snippet = ''`.
  3. `repairCodeSnippets` queries `ListEmptySnippetMessages` (`snippet = '' AND body_fetched = 0 AND remote_uid > 0`) on every startup, calls `EnsureMessageBody`, receives `message <uid> is gone`, and logs `fetch_errors=12`.
- **Resolution**:
  - Per requirement, we do NOT add any new local message deletion path outside existing sync reconciliation.
  - Instead, `EnsureMessageBody` records `gone` in `message_body_fetch_state`, and after `MaxGoneAttempts` (3) `gone` failures, both `BodyBackfiller` and `ListEmptySnippetMessages` skip those messages, eliminating the repeated `fetch_errors=12` on startup.
