-- 058: 在线成员的头像状态（online / focus / dnd）。
-- 旧客户端心跳不带 presenceMode 时，路由不会覆盖这个字段；已有在线成员默认 online。
SET NAMES utf8mb4;

SET @has_presence_mode := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'presence' AND COLUMN_NAME = 'presence_mode'
);
SET @sql := IF(@has_presence_mode = 0,
  'ALTER TABLE presence ADD COLUMN presence_mode ENUM(''online'',''focus'',''dnd'') NOT NULL DEFAULT ''online'' AFTER server_key',
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
