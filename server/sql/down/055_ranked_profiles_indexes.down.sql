-- 055 的回滚脚本（按 C2 的迁移可逆约定）
--
-- 范围：只回滚结构，不删数据。
-- ranked_profiles 的行数据（rating / wins / losses / matches）一律保留 ——
-- 删索引不会丢任何排位数据，回滚后名次统计退回全表扫，行为与加索引前一致。
--
-- 幂等：索引不存在就跳过，重复执行不报错。
-- 执行方式：node server/scripts/migrate-down.js 055_ranked_profiles_indexes
SET NAMES utf8mb4;

SET @has_rp_table := (
  SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'ranked_profiles'
);

SET @has_idx_rp_rank := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'ranked_profiles'
    AND INDEX_NAME = 'idx_rp_rank'
);

SET @sql := IF(@has_rp_table = 0 OR @has_idx_rp_rank = 0,
  'DO 0',
  'ALTER TABLE ranked_profiles DROP INDEX idx_rp_rank');

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has_idx_rp_matches := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'ranked_profiles'
    AND INDEX_NAME = 'idx_rp_matches'
);

SET @sql := IF(@has_rp_table = 0 OR @has_idx_rp_matches = 0,
  'DO 0',
  'ALTER TABLE ranked_profiles DROP INDEX idx_rp_matches');

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
