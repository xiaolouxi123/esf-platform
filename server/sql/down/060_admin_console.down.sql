-- 060 down: 删掉管理台新增的两张表（只删本迁移建的表）
-- DESTRUCTIVE: DROP TABLE releases and notice_history; deletes release records and notice history rows created by 060, run only after explicit confirmation
DROP TABLE IF EXISTS releases;
DROP TABLE IF EXISTS notice_history;
