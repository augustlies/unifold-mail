-- 004_users_totp_last_step.sql —— 记录最近一次成功使用的 TOTP 时间步。
--
-- ValidateTOTP 允许前后各 1 步时钟漂移（共 90 秒窗口）；不记录已用步数时，
-- 同一个 6 位码在窗口内可以重复登录。ConsumeTOTPStep 只接受大于该值的步数。
--
-- 铁律 4：只做加法（新增列），不改动任何已有表或列。

ALTER TABLE users ADD COLUMN totp_last_step INTEGER NOT NULL DEFAULT 0;
