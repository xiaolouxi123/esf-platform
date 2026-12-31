-- 065 的回滚脚本（按 C2 的迁移可逆约定）
--
-- DESTRUCTIVE: 删除 launch_reports.claimed_address 列，里面是 065 之后记录的
-- **客户端声称的目标房间地址**（服务端不校验）。回滚后只剩 address 一列，
-- 而 address 从 065 起记的是服务端按票取的权威地址 —— 「客户端以为自己在连哪」
-- 这条证据就没了，连错房间（候选 ③）只能看客户端自己报的 reasonCode。
-- 只删这一列，其它列与数据行不被触碰；回滚后重新执行 migrate.js 会按幂等语义补回该列。
-- 幂等：列不存在则跳过。
-- 执行：node server/scripts/migrate-down.js 065_launch_reports_claimed_address --confirm-destructive
SET NAMES utf8mb4;

SET @has_lr_claimed := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'launch_reports'
    AND COLUMN_NAME = 'claimed_address'
);

SET @sql := IF(@has_lr_claimed = 0,
  'DO 0',
  'ALTER TABLE launch_reports DROP COLUMN claimed_address');

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
