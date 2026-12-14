-- 055: ranked_profiles 增加排位名次与排行榜所需索引
--
-- ranked_profiles 的建表 DDL 唯一来源在 server/scripts/migrate.js（不在 sql/ 目录），
-- 除主键 user_id 外没有任何索引。两处热点：
--
--   1) 名次统计（/api/ranked/state，客户端 2.5s 拉一次）：
--        SELECT COUNT(*) AS higher
--          FROM ranked_profiles
--         WHERE matches > 0 AND rating >= ? AND (rating > ? OR wins > ?)
--      没有可用范围 → 全表扫，而且每 2.5 秒一次。
--   2) 排行榜：
--        ORDER BY p.rating DESC, p.wins DESC
--      → filesort。
--
-- idx_rp_rank (rating, wins)   名次统计的范围扫描 + 排行榜的排序
-- idx_rp_matches (matches)     matches > 0 的过滤（名次统计与排行榜都带这个条件）
--
-- 幂等：MySQL 8 的 ADD INDEX 没有 IF NOT EXISTS，
-- 所以先用 information_schema 判断，存在就跳过；
-- 表还没建（全新库由 migrate.js 建表）时同样跳过，等表建好再由 migrate.js 补索引。
--
-- 可逆：按 C2 的迁移可逆约定，回滚脚本见 server/sql/down/055_ranked_profiles_indexes.down.sql
-- （只删索引，不删数据）。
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

SET @sql := IF(@has_rp_table = 0 OR @has_idx_rp_rank > 0,
  'DO 0',
  'ALTER TABLE ranked_profiles ADD KEY idx_rp_rank (rating, wins)');

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has_idx_rp_matches := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'ranked_profiles'
    AND INDEX_NAME = 'idx_rp_matches'
);

SET @sql := IF(@has_rp_table = 0 OR @has_idx_rp_matches > 0,
  'DO 0',
  'ALTER TABLE ranked_profiles ADD KEY idx_rp_matches (matches)');

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
