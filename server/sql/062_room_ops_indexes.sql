-- 062: 房间运维要用到的两个索引
--
-- 1) challenge_rooms(server_key, status)
--    复位房间要按服务器锁「进行中的约战房」，原来 server_key 上没有索引：
--    全表扫描 + FOR UPDATE 会锁住整张约战房表，和开房 / 结算并发时互相等锁。
-- 2) arena_tickets(match_id)
--    作废对局时按 match_id 关票据，原来 match_id 上没有索引：
--    全表扫描的 UPDATE 会锁住整张票据表，和玩家签票 / 竞技场开局并发时互相等锁。
--
-- 只加索引，不改任何列；114 插件读这两张表不受影响。
-- 幂等，可重复执行。回滚见 server/sql/down/062_room_ops_indexes.down.sql。

SET @has_idx := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'challenge_rooms' AND INDEX_NAME = 'idx_challenge_server_status'
);
SET @sql := IF(@has_idx = 0,
  'ALTER TABLE challenge_rooms ADD KEY idx_challenge_server_status (server_key, status)',
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has_idx := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'arena_tickets' AND INDEX_NAME = 'idx_arena_ticket_match'
);
SET @sql := IF(@has_idx = 0,
  'ALTER TABLE arena_tickets ADD KEY idx_arena_ticket_match (match_id)',
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
