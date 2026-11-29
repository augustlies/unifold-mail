-- Keep messages from the previous UIDVALIDITY visible while a new UID
-- generation is fetched. The staged payload is swapped into messages in one
-- transaction after the remote fetch succeeds.
CREATE TABLE folder_message_rebuilds (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES email_accounts(id) ON DELETE CASCADE,
    folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
    uid_validity INTEGER NOT NULL DEFAULT 0,
    uid_next INTEGER NOT NULL DEFAULT 0,
    highest_modseq INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE(user_id, folder_id)
);
CREATE INDEX idx_folder_message_rebuilds_created
    ON folder_message_rebuilds(created_at);

CREATE TABLE folder_message_rebuild_messages (
    rebuild_id TEXT NOT NULL REFERENCES folder_message_rebuilds(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    remote_uid INTEGER NOT NULL,
    message_json TEXT NOT NULL,
    attachments_json TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY(rebuild_id, remote_uid)
);
