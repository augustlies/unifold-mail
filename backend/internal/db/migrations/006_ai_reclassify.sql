CREATE TABLE ai_reclassify_jobs (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    since_ms INTEGER NOT NULL,
    cursor_received_at INTEGER NOT NULL DEFAULT 9223372036854775807,
    cursor_id TEXT NOT NULL DEFAULT '',
    total INTEGER NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    last_error TEXT NOT NULL DEFAULT '',
    started_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
