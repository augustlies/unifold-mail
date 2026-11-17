-- Migration 012: track failed body fetch attempts for backoff and permanent-gone suppression.
-- Rollback:
--   DROP INDEX IF EXISTS idx_body_fetch_state_user;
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
