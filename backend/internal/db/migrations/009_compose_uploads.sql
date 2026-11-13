-- M6-H08b: files uploaded in the compose window before the message is sent.
-- The bytes live on disk under the compose-uploads directory; this table only
-- keeps the bookkeeping. Additive only (AGENTS.md 铁律 4).
CREATE TABLE compose_uploads (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    filename     TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes   INTEGER NOT NULL,
    path         TEXT NOT NULL,
    created_at   INTEGER NOT NULL
);
CREATE INDEX idx_compose_uploads_user ON compose_uploads(user_id, created_at);
