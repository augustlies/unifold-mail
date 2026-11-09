-- 用户可在设置页手动微调文件夹角色（M3-T09a）。
-- 只做加法：新增一列标记「角色已被用户覆盖」，重新发现文件夹时不再用
-- 服务商分类结果覆盖用户的选择；sync_enabled 的保留逻辑已在 UpsertFolders 中。
ALTER TABLE folders ADD COLUMN role_overridden INTEGER NOT NULL DEFAULT 0;
