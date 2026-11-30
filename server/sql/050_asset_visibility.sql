-- 050: 资源下架状态（不影响审核状态，隐藏后不出现在公开列表）
SET NAMES utf8mb4;

SET @has_hidden := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assets' AND COLUMN_NAME = 'hidden_at'
);
SET @sql := IF(@has_hidden = 0,
  'ALTER TABLE assets ADD COLUMN hidden_at DATETIME NULL, ADD COLUMN hidden_by BIGINT UNSIGNED NULL',
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
