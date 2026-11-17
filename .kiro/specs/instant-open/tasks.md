# Tasks: Instant Open (IO-01 Backend)

- [x] 1. Config & Migration (B3, B4)
  - [x] 1.1 Add `EnvBodyCacheMaxMB = "UNIFOLD_BODY_CACHE_MAX_MB"` (default 1024, 0 disables background caching) in `backend/internal/config/body_cache.go` and document it in `README.md` and `.env.example`.
  - [x] 1.2 Add `backend/internal/db/migrations/012_message_body_fetch_state.sql` with rollback comment, and add migration + old-schema compatibility test.
- [x] 2. Repository & Failure Memory (B2, B3, B4, B6)
  - [x] 2.1 Add `backend/internal/db/repository/body_fetch_state_repo.go` (`RecordBodyFetchFailure`, `ClearBodyFetchState`, `GetBodyCacheBytes`, `ListBackfillCandidates`) with `user_id` isolation.
  - [x] 2.2 Update `ListEmptySnippetMessages` in `maintenance_repo.go` to exclude messages stopped due to `gone` (`attempts >= 3`).
- [x] 3. BodyService Failure Recording & Read Path (B3, B5)
  - [x] 3.1 Update `BodyService` (`on_demand_body.go`) to optionally record `gone` / `transient` failures and clear state on success.
  - [x] 3.2 Verify `EnsureThreadBodies` reads local bodies first without unnecessary blocking.
- [x] 4. Background Backfill & New Mail Queueing (B1, B2, B4)
  - [x] 4.1 Extend `backend/internal/imapengine/body_backfill.go` (and helper if needed for ≤350 line limit) to support new-mail queueing (newest first), history backfill (newest to oldest, rate-limited, yielding, resumable from DB, disk cap, failure backoff/`gone` stop, ctx cancel, no attachment fetch).
  - [x] 4.2 Wire `BodyBackfiller` into `runtimeMailServices` (`runtime_mail.go` / `runtime_mail_autostart.go`), queueing new mail after sync and running delayed history backfill.
- [x] 5. Tests, CODE_MAP & Verification
  - [x] 5.1 Add unit tests for queueing new mail newest-first, rate limit / yield (fake clock/sleeper), ctx cancel, cap stop, failure backoff + `gone` stop, no attachment fetch, migration up + old-schema compatibility.
  - [x] 5.2 Update `CODE_MAP.md` for new public functions.
  - [x] 5.3 Run `go vet ./...` and `go test ./...` with `GOCACHE=/tmp/iogocache GOFLAGS=-mod=mod CI=true`.
