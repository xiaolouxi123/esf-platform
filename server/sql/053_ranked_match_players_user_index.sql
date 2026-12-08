-- 053: ranked_match_players 增加 (user_id, match_id) 索引
--
-- 成员栏 /api/members 与 /api/members/presence（800ms 轮询）会对每个用户行
-- 跑「按 user_id 过滤」的相关子查询：
--   SELECT rm.mode FROM ranked_match_players rmp
--     JOIN ranked_matches rm ON rm.id = rmp.match_id
--    WHERE rmp.user_id = u.id AND rm.status IN ('waiting','live')
--    ORDER BY rm.id DESC LIMIT 1
--
-- 本表现有的索引：
--   PRIMARY KEY (match_id, user_id)
--   UNIQUE KEY uk_ranked_seat (match_id, team, slot)
-- 外键 fk_rmp_user (user_id) 会让 MySQL 附带建一个以约束名命名的 user_id 单列索引，
-- 但它只覆盖 user_id：子查询还要 match_id 回表。idx_rmp_user (user_id, match_id) 把
-- match_id 一起带进索引，这条子查询就能走覆盖索引（EXPLAIN 显示 Using index）。
-- 另外，表早于该外键建出来时并没有 user_id 索引，索引不能只靠外键附带生成，
-- 所以这里显式建一个，索引存在与否不再取决于建表方式和外键历史。
--
-- 幂等：MySQL 8 的 ADD INDEX 没有 IF NOT EXISTS，
-- 所以先用 information_schema 判断，存在就直接跳过；
-- 表还没建（全新库由 migrate.js 建表）时同样跳过，等表建好再由 migrate.js 补索引。
SET NAMES utf8mb4;

SET @has_rmp_table := (
  SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'ranked_match_players'
);

SET @has_idx_rmp_user := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'ranked_match_players'
    AND INDEX_NAME = 'idx_rmp_user'
);

SET @sql := IF(@has_rmp_table = 0 OR @has_idx_rmp_user > 0,
  'DO 0',
  'ALTER TABLE ranked_match_players ADD KEY idx_rmp_user (user_id, match_id)');

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
