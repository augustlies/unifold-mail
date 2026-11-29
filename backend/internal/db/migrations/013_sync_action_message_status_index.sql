-- Keep flag reconciliation from scanning the entire action queue for each UID.
CREATE INDEX idx_sync_actions_user_message_status
    ON sync_actions(user_id, message_id, status);
