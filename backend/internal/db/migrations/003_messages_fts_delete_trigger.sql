-- 003_messages_fts_delete_trigger.sql —— 删除邮件时同步清理全文索引。
--
-- messages_fts 是 content='' 的 FTS5 虚表，外键级联删除不会碰它，所以删信、
-- 删文件夹（UIDVALIDITY 变更后重建）与删账号（级联）都会把索引行留在表里：
-- 索引永久膨胀，且 messages.rowid 被复用时新邮件会命中旧邮件的文本。
-- 触发器挂在 messages 上，三条删除路径都会经过它。
--
-- 按 rowid 删除依赖 001_init.sql 建表时的 contentless_delete=1（SQLite ≥ 3.43，
-- 内嵌 modernc.org/sqlite 为 3.46）；不能去掉该选项。
--
-- 铁律 4：只做加法（新增触发器），不改动任何已有表或列。

CREATE TRIGGER trg_messages_fts_delete AFTER DELETE ON messages
BEGIN
    DELETE FROM messages_fts WHERE rowid = old.rowid;
END;
