-- 001_init.sql —— 「归一」(Unifold) 核心表结构，逐字对应 docs/BLUEPRINT.md §5.1。
--
-- 连接级 PRAGMA（foreign_keys / journal_mode=WAL / synchronous=NORMAL /
-- busy_timeout / cache_size）由 internal/db/db.go 在每条连接上强制设置并校验；
-- 这里绝不重复声明，因为 journal_mode 与 synchronous 无法在事务内修改，
-- 而迁移器要求每个迁移文件整体在一个事务里执行（AGENTS.md 铁律 4）。
--
-- 铁律检查：
--   1. 所有业务表均含 user_id 外键。
--   2. messages 不存正文，正文压缩后存 message_bodies。
--   3. messages_fts 采用 content='' 的 trigram 模式，不重复存正文。
--   4. email_accounts 采用信封加密（encrypted_credential + encrypted_dek + key_version）。
--   5. 字段名称统一小写 snake_case（is_answered）。

-- 1. 用户表（内置 Argon2id 密码与 TOTP 两步验证，支持未来多用户扩展）
CREATE TABLE users (
    id TEXT PRIMARY KEY,                          -- UUID v7
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,                  -- Argon2id PHC 格式字符串
    role TEXT NOT NULL DEFAULT 'admin',           -- 'admin' | 'member'
    locale TEXT NOT NULL DEFAULT 'system',        -- 'system' | 'zh-CN' | 'en-US'
    totp_enabled INTEGER NOT NULL DEFAULT 0,      -- 1=已启用两步验证，0=未启用
    totp_secret_enc TEXT NOT NULL DEFAULT '',     -- AES-256-GCM 加密后的 TOTP Secret
    totp_recovery_hashes TEXT NOT NULL DEFAULT '[]', -- JSON 数组: 恢复码的 SHA-256 哈希列表
    created_at INTEGER NOT NULL,                  -- Unix Timestamp (ms)
    updated_at INTEGER NOT NULL
);

-- 2. 用户登录会话表（管理 Web Cookie Session 与 App Refresh Token）
CREATE TABLE user_sessions (
    id TEXT PRIMARY KEY,                          -- UUID v7
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,              -- SHA-256(session_token 或 refresh_token)
    client_type TEXT NOT NULL DEFAULT 'web',      -- 'web' | 'mobile' | 'cli'
    user_agent TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    expires_at INTEGER NOT NULL,                  -- Unix Timestamp (ms)
    created_at INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL
);
CREATE INDEX idx_user_sessions_user ON user_sessions(user_id, expires_at);

-- 3. 邮箱账号表（存储 IMAP/SMTP 配置与信封加密凭证）
CREATE TABLE email_accounts (
    id TEXT PRIMARY KEY,                          -- UUID v7
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email_address TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#3B82F6',        -- 前端区分邮箱的颜色标签 (Hex)
    provider_code TEXT NOT NULL DEFAULT 'custom', -- 'netease' | 'qq' | 'gmail' | 'outlook' | 'icloud' | 'aliyun' | 'tencent_exmail' | 'netease_qiye' | 'custom'
    auth_type TEXT NOT NULL DEFAULT 'password',   -- 'password' | 'oauth2'

    -- IMAP 收信配置（必填）
    imap_host TEXT NOT NULL,
    imap_port INTEGER NOT NULL DEFAULT 993,
    imap_security TEXT NOT NULL DEFAULT 'tls',    -- 'tls' | 'starttls' | 'none'
    imap_username TEXT NOT NULL,
    send_imap_id INTEGER NOT NULL DEFAULT 0,      -- 1=登录后发送 RFC 2971 IMAP ID（网易系必开）

    -- SMTP 发信配置（可选，receive_only=1 时忽略）
    receive_only INTEGER NOT NULL DEFAULT 0,      -- 1=只收不发，0=收发皆可
    smtp_host TEXT NOT NULL DEFAULT '',
    smtp_port INTEGER NOT NULL DEFAULT 465,
    smtp_security TEXT NOT NULL DEFAULT 'tls',    -- 'tls' | 'starttls' | 'none'
    smtp_username TEXT NOT NULL DEFAULT '',

    -- 信封加密凭据（DEK 加密密码/OAuth JSON，Master Key KEK 加密 DEK）
    encrypted_credential TEXT NOT NULL,           -- 格式: v1:<base64(nonce)>:<base64(ciphertext+tag)>
    encrypted_dek TEXT NOT NULL,                  -- 格式: v1:<base64(nonce)>:<base64(wrapped_dek+tag)>
    key_version INTEGER NOT NULL DEFAULT 1,       -- 主密钥(KEK)版本号，支持 rotate-master-key

    -- 同步策略与运行状态
    sync_days INTEGER NOT NULL DEFAULT 30,        -- 首次拉取天数：30 / 90 / 365 / 0(全部)
    sync_enabled INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'active',        -- 'active' | 'syncing' | 'auth_error' | 'network_error'
    last_error TEXT NOT NULL DEFAULT '',
    last_synced_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(user_id, email_address)
);
CREATE INDEX idx_email_accounts_user ON email_accounts(user_id);

-- 4. 邮箱文件夹表（归一化各服务商异构目录，支持 CONDSTORE/QRESYNC 与 Gmail 标签过滤）
CREATE TABLE folders (
    id TEXT PRIMARY KEY,                          -- UUID v7
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES email_accounts(id) ON DELETE CASCADE,
    remote_name TEXT NOT NULL,                    -- 远端原始名称，如 'INBOX', '已发送', '[Gmail]/All Mail'
    display_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'custom',          -- 'inbox' | 'sent' | 'drafts' | 'trash' | 'junk' | 'archive' | 'all' | 'important' | 'custom'
    sync_enabled INTEGER NOT NULL DEFAULT 1,      -- Gmail 的 [Gmail]/All Mail 和 [Gmail]/Important 默认设为 0
    uid_validity INTEGER NOT NULL DEFAULT 0,      -- IMAP UIDVALIDITY，变动时重建该文件夹缓存
    uid_next INTEGER NOT NULL DEFAULT 0,          -- IMAP UIDNEXT
    highest_modseq INTEGER NOT NULL DEFAULT 0,    -- IMAP CONDSTORE HIGHESTMODSEQ，用于增量拉取 Flags
    unread_count INTEGER NOT NULL DEFAULT 0,
    total_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(account_id, remote_name)
);
CREATE INDEX idx_folders_user_account ON folders(user_id, account_id);

-- 5. 邮件主表（仅存信封头、摘要与状态标志，不存大段正文）
CREATE TABLE messages (
    id TEXT PRIMARY KEY,                          -- UUID v7
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES email_accounts(id) ON DELETE CASCADE,
    folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
    remote_uid INTEGER NOT NULL,                  -- IMAP UID
    modseq INTEGER NOT NULL DEFAULT 0,            -- IMAP MODSEQ

    -- 邮件头、去重与线程归并标识
    message_id TEXT NOT NULL DEFAULT '',          -- 规范化后的 RFC 5322 Message-ID（用于跨文件夹/跨邮箱去重）
    x_gm_msgid TEXT NOT NULL DEFAULT '',          -- Gmail 专有唯一消息 ID (X-GM-MSGID)
    x_gm_thrid TEXT NOT NULL DEFAULT '',          -- Gmail 专有线程 ID (X-GM-THRID)
    thread_id TEXT NOT NULL,                      -- 归并计算后的会话 ID
    in_reply_to TEXT NOT NULL DEFAULT '',
    references_header TEXT NOT NULL DEFAULT '',

    subject TEXT NOT NULL DEFAULT '',
    from_name TEXT NOT NULL DEFAULT '',
    from_address TEXT NOT NULL DEFAULT '',
    to_json TEXT NOT NULL DEFAULT '[]',           -- JSON 数组: [{"name":"","address":""}]
    cc_json TEXT NOT NULL DEFAULT '[]',
    bcc_json TEXT NOT NULL DEFAULT '[]',
    reply_to_json TEXT NOT NULL DEFAULT '[]',

    snippet TEXT NOT NULL DEFAULT '',             -- 列表预览纯文本摘要（前 150 字）
    body_fetched INTEGER NOT NULL DEFAULT 0,      -- 0=仅拉取了信头/摘要，1=完整正文已存入 message_bodies

    -- 状态标志（注意统一小写 snake_case）
    is_read INTEGER NOT NULL DEFAULT 0,
    is_starred INTEGER NOT NULL DEFAULT 0,
    is_answered INTEGER NOT NULL DEFAULT 0,
    is_draft INTEGER NOT NULL DEFAULT 0,
    has_attachments INTEGER NOT NULL DEFAULT 0,
    attachment_names TEXT NOT NULL DEFAULT '',    -- 空格分隔的附件文件名冗余，方便搜索

    size_bytes INTEGER NOT NULL DEFAULT 0,
    sent_at INTEGER NOT NULL,                     -- 邮件发送时间戳 (ms)
    received_at INTEGER NOT NULL,                 -- 服务器接收时间戳 (ms)
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(folder_id, remote_uid)
);
CREATE INDEX idx_messages_user_received ON messages(user_id, received_at DESC);
CREATE INDEX idx_messages_account_folder ON messages(user_id, account_id, folder_id, received_at DESC);
CREATE INDEX idx_messages_thread ON messages(user_id, thread_id, received_at ASC);
CREATE INDEX idx_messages_dedup_msgid ON messages(user_id, message_id);
CREATE INDEX idx_messages_dedup_gm ON messages(user_id, x_gm_msgid);

-- 6. 邮件正文压缩存储表（与 messages 1:1 关联，使用 zstd 压缩节省磁盘与内存）
CREATE TABLE message_bodies (
    message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    compression TEXT NOT NULL DEFAULT 'zstd',     -- 'zstd' | 'none'
    body_plain_zstd BLOB,                         -- zstd 压缩后的 UTF-8 纯文本正文
    body_html_zstd BLOB,                          -- zstd 压缩后的 UTF-8 原始 HTML 正文
    fetched_at INTEGER NOT NULL
);
CREATE INDEX idx_message_bodies_user ON message_bodies(user_id);

-- 7. 全文搜索虚拟表 (FTS5 + Trigram + External Content 模式，不重复存正文副本)
CREATE VIRTUAL TABLE messages_fts USING fts5(
    message_id UNINDEXED,
    user_id UNINDEXED,
    subject,
    from_text,
    to_text,
    body_plain,
    attachment_names,
    content='',
    contentless_delete=1,
    tokenize='trigram'
);

-- 8. 附件元数据表（按需流式拉取，不存二进制 Blob）
CREATE TABLE attachments (
    id TEXT PRIMARY KEY,                          -- UUID v7
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    imap_part_id TEXT NOT NULL,                   -- IMAP BODYSTRUCTURE Part 路径，如 "2" 或 "1.2"
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    encoding TEXT NOT NULL DEFAULT '',            -- 'base64' | 'quoted-printable' | '7bit' | '8bit' | 'binary'
    size_bytes INTEGER NOT NULL DEFAULT 0,
    content_id TEXT NOT NULL DEFAULT '',          -- 用于 cid: 内嵌图片替换
    is_inline INTEGER NOT NULL DEFAULT 0,
    local_cache_path TEXT NOT NULL DEFAULT '',    -- 若已缓存到本地磁盘则记录相对路径
    last_accessed_at INTEGER,                     -- 用于 LRU 缓存淘汰
    created_at INTEGER NOT NULL
);
CREATE INDEX idx_attachments_user_msg ON attachments(user_id, message_id);

-- 9. 双向状态同步离线队列（保证乐观更新最终一致性，强制带 user_id）
CREATE TABLE sync_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES email_accounts(id) ON DELETE CASCADE,
    message_id TEXT NOT NULL,
    remote_folder TEXT NOT NULL,
    target_remote_folder TEXT NOT NULL DEFAULT '',-- MOVE/ARCHIVE/TRASH 时的目标远端文件夹名
    remote_uid INTEGER NOT NULL,
    action_type TEXT NOT NULL,                    -- 'MARK_READ' | 'MARK_UNREAD' | 'STAR' | 'UNSTAR' | 'ARCHIVE' | 'TRASH' | 'MOVE' | 'DELETE_PERMANENTLY'
    status TEXT NOT NULL DEFAULT 'pending',       -- 'pending' | 'processing' | 'failed'
    retry_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX idx_sync_actions_user_account ON sync_actions(user_id, account_id, status, id ASC);

-- 10. 本地草稿表（支持网页端与 Agent 保存草稿）
CREATE TABLE drafts (
    id TEXT PRIMARY KEY,                          -- UUID v7
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES email_accounts(id) ON DELETE CASCADE,
    in_reply_to_message_id TEXT,                  -- 关联本地 messages.id（若为回复/转发）
    to_json TEXT NOT NULL DEFAULT '[]',
    cc_json TEXT NOT NULL DEFAULT '[]',
    bcc_json TEXT NOT NULL DEFAULT '[]',
    subject TEXT NOT NULL DEFAULT '',
    body_text TEXT NOT NULL DEFAULT '',
    body_html TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX idx_drafts_user ON drafts(user_id, updated_at DESC);

-- 11. AI Agent 访问令牌表（支持三档权限、邮箱范围限制、人工确认锁与每日发信上限）
CREATE TABLE agent_tokens (
    id TEXT PRIMARY KEY,                          -- UUID v7
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,                           -- 例如 "Claude Desktop 助手"
    token_prefix TEXT NOT NULL,                   -- 明文前 12 位用于展示，如 "gy_pat_8f92a"
    token_hash TEXT NOT NULL UNIQUE,              -- SHA-256(完整 Token)
    permission_level TEXT NOT NULL,               -- 'read' | 'organize' | 'send'
    allowed_account_ids TEXT NOT NULL DEFAULT '["*"]', -- JSON 数组，["*"] 代表全部邮箱，或指定 account_id 列表
    require_send_approval INTEGER NOT NULL DEFAULT 1,  -- 1=AI 发信必须人工批准，0=免确认直接发（受 daily_send_limit 约束）
    daily_send_limit INTEGER NOT NULL DEFAULT 50,      -- 免确认模式下的每日最大发信封数
    expires_at INTEGER,                           -- 可选过期时间戳 (ms)，NULL 表示长期有效
    last_used_at INTEGER,
    revoked_at INTEGER,                           -- 非 NULL 即代表已吊销
    created_at INTEGER NOT NULL
);
CREATE INDEX idx_agent_tokens_user ON agent_tokens(user_id);

-- 12. 待审批发信队列与发信记录表（用于 AI 发信确认锁与网页/App 一键批准）
CREATE TABLE outbound_approvals (
    id TEXT PRIMARY KEY,                          -- UUID v7
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    agent_token_id TEXT REFERENCES agent_tokens(id) ON DELETE SET NULL,
    from_account_id TEXT NOT NULL REFERENCES email_accounts(id) ON DELETE CASCADE,
    to_json TEXT NOT NULL,
    cc_json TEXT NOT NULL DEFAULT '[]',
    bcc_json TEXT NOT NULL DEFAULT '[]',
    subject TEXT NOT NULL,
    body_text TEXT NOT NULL,
    body_html TEXT NOT NULL DEFAULT '',
    in_reply_to_message_id TEXT,
    status TEXT NOT NULL DEFAULT 'pending',       -- 'pending' | 'approved_sent' | 'auto_sent' | 'rejected' | 'failed'
    error_message TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    reviewed_at INTEGER
);
CREATE INDEX idx_outbound_approvals_user_status ON outbound_approvals(user_id, status, created_at DESC);

-- 13. 安全与 Agent 审计日志表（记录登录、密钥操作与每次 Agent 调用）
CREATE TABLE audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    actor_type TEXT NOT NULL,                     -- 'user' | 'agent_token' | 'system'
    actor_id TEXT NOT NULL,                       -- user_id 或 agent_token_id
    action TEXT NOT NULL,                         -- 如 'auth.login', 'agent.search_emails', 'agent.send_email', 'backup.export'
    target_type TEXT NOT NULL DEFAULT '',         -- 'account' | 'message' | 'approval' | 'system'
    target_id TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    detail_json TEXT NOT NULL DEFAULT '{}',       -- 脱敏后的调用参数摘要（严禁含密码/正文敏感内容）
    created_at INTEGER NOT NULL
);
CREATE INDEX idx_audit_logs_user_time ON audit_logs(user_id, created_at DESC);
