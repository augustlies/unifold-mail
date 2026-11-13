-- 007_ai_profiles.sql: saved AI configurations (several per group) and the
-- active pointer per group. Additive only: the active profile is copied into
-- the existing ai_settings group columns, which the classifier and translate
-- endpoints keep reading unchanged.

CREATE TABLE ai_profiles (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    grp TEXT NOT NULL,                         -- classify | translate
    name TEXT NOT NULL,
    provider TEXT NOT NULL,
    preset TEXT NOT NULL DEFAULT '',
    base_url TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    encrypted_key TEXT NOT NULL DEFAULT '',
    encrypted_dek TEXT NOT NULL DEFAULT '',
    key_version INTEGER NOT NULL DEFAULT 1,
    key_last4 TEXT NOT NULL DEFAULT '',        -- last 4 characters only (empty when the key is shorter than 8)
    last_test_ok INTEGER,                      -- NULL = never tested
    last_test_at INTEGER,
    last_test_message TEXT NOT NULL DEFAULT '',-- readable result only, never the upstream body
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX idx_ai_profiles_user_grp ON ai_profiles(user_id, grp, created_at);
ALTER TABLE ai_settings ADD COLUMN classify_profile_id TEXT NOT NULL DEFAULT '';
ALTER TABLE ai_settings ADD COLUMN translate_profile_id TEXT NOT NULL DEFAULT '';

-- Carry each already configured group over as one saved profile and make it
-- the active one. Ciphertext and wrapped DEK are copied as-is; key_last4 is
-- left empty and filled in later by the API on first read.
INSERT INTO ai_profiles (
    id, user_id, grp, name, provider, preset, base_url, model,
    encrypted_key, encrypted_dek, key_version, created_at, updated_at
)
SELECT lower(hex(randomblob(16))), user_id, 'classify',
       CASE WHEN classify_preset <> '' THEN classify_preset ELSE classify_provider END,
       classify_provider, classify_preset, classify_base_url, classify_model,
       classify_encrypted_key, classify_encrypted_dek, key_version, updated_at, updated_at
FROM ai_settings WHERE classify_configured = 1;

INSERT INTO ai_profiles (
    id, user_id, grp, name, provider, preset, base_url, model,
    encrypted_key, encrypted_dek, key_version, created_at, updated_at
)
SELECT lower(hex(randomblob(16))), user_id, 'translate',
       CASE WHEN translate_preset <> '' THEN translate_preset ELSE translate_provider END,
       translate_provider, translate_preset, translate_base_url, translate_model,
       translate_encrypted_key, translate_encrypted_dek, key_version, updated_at, updated_at
FROM ai_settings WHERE translate_configured = 1;

UPDATE ai_settings SET classify_profile_id = (
    SELECT p.id FROM ai_profiles p
    WHERE p.user_id = ai_settings.user_id AND p.grp = 'classify'
) WHERE classify_configured = 1;

UPDATE ai_settings SET translate_profile_id = (
    SELECT p.id FROM ai_profiles p
    WHERE p.user_id = ai_settings.user_id AND p.grp = 'translate'
) WHERE translate_configured = 1;
