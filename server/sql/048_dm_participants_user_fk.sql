-- 删号时清理私聊参与行：dm_participants 原本只挂了会话外键，
-- 用户被删除后会留下孤儿参与行（曾导致测试账号删掉后仍有残留）。
DELETE p FROM dm_participants p LEFT JOIN users u ON u.id = p.user_id WHERE u.id IS NULL;

SET @has_fk := (
  SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND TABLE_NAME = 'dm_participants'
    AND CONSTRAINT_NAME = 'fk_dm_part_user'
);

SET @ddl := IF(@has_fk = 0,
  'ALTER TABLE dm_participants ADD CONSTRAINT fk_dm_part_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE',
  'DO 0');

PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
