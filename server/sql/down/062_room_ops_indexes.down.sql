-- 062 回滚：去掉房间运维加的两个索引。
-- 只有确认没有在跑的值班台操作（复位 / 取消对局会用到这两个索引）时才执行。

SET @has_idx := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'arena_tickets' AND INDEX_NAME = 'idx_arena_ticket_match'
);
SET @sql := IF(@has_idx > 0, 'ALTER TABLE arena_tickets DROP INDEX idx_arena_ticket_match', 'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has_idx := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'challenge_rooms' AND INDEX_NAME = 'idx_challenge_server_status'
);
SET @sql := IF(@has_idx > 0, 'ALTER TABLE challenge_rooms DROP INDEX idx_challenge_server_status', 'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
