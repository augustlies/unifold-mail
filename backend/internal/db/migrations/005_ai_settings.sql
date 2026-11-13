-- 005_ai_settings.sql: AI settings, daily usage tracking, and message AI category.

CREATE TABLE ai_settings (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    classify_provider TEXT NOT NULL DEFAULT 'jev',
    classify_preset TEXT NOT NULL DEFAULT '',
    classify_base_url TEXT NOT NULL DEFAULT '',
    classify_model TEXT NOT NULL DEFAULT '',
    classify_encrypted_key TEXT NOT NULL DEFAULT '',
    classify_encrypted_dek TEXT NOT NULL DEFAULT '',
    classify_configured INTEGER NOT NULL DEFAULT 0,
    translate_provider TEXT NOT NULL DEFAULT 'openai',
    translate_preset TEXT NOT NULL DEFAULT '',
    translate_base_url TEXT NOT NULL DEFAULT '',
    translate_model TEXT NOT NULL DEFAULT '',
    translate_encrypted_key TEXT NOT NULL DEFAULT '',
    translate_encrypted_dek TEXT NOT NULL DEFAULT '',
    translate_configured INTEGER NOT NULL DEFAULT 0,
    key_version INTEGER NOT NULL DEFAULT 1,
    classify_enabled INTEGER NOT NULL DEFAULT 0,
    daily_limit INTEGER NOT NULL DEFAULT 500,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE ai_usage (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    calls INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
);

ALTER TABLE messages ADD COLUMN ai_category TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_messages_ai_category ON messages(user_id, ai_category, received_at);
