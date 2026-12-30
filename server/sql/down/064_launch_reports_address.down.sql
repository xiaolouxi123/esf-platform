-- 064 的回滚脚本（按 C2 的迁移可逆约定）
--
-- DESTRUCTIVE: 删除 launch_reports.address 列，里面是 064 之后记录的**客户端上报的
-- 目标房间地址**（服务端不校验）。回滚后 WRONG_TARGET 又查不出客户端当时连的是哪个地址。
-- 只删这一列，其它列与数据行不被触碰；回滚后重新执行 migrate.js 会按幂等语义补回该列。
-- 幂等：列不存在则跳过。
-- 执行：node server/scripts/migrate-down.js 064_launch_reports_address --confirm-destructive
SET NAMES utf8mb4;

SET @has_lr_address := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'launch_reports'
    AND COLUMN_NAME = 'address'
);

SET @sql := IF(@has_lr_address = 0,
  'DO 0',
  'ALTER TABLE launch_reports DROP COLUMN address');

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
