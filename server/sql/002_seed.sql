-- =====================================================================
-- 初始数据（幂等）
-- =====================================================================

USE esf_platform;

-- 种子只负责「建行」：不存在时插入，已存在时一律不动。
-- 运营在管理台改过的名称 / IP / 排序不会被迁移重放（含 --force）覆盖。
INSERT INTO servers (server_key, name, ip, port, enabled, sort)
VALUES ('fcx-1v1-1', '[ESF-FCX]单挑房[1]', '114.132.84.150', 27016, 1, 10)
ON DUPLICATE KEY UPDATE server_key = server_key;
