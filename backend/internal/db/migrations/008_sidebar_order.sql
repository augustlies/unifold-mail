-- 008_sidebar_order.sql: per-user sidebar order for aggregate views and accounts.
ALTER TABLE users ADD COLUMN sidebar_order TEXT NOT NULL DEFAULT '{}';
