-- 052: 社区服接入（BYOS）——servers 补认领/审核/开放配置列
SET NAMES utf8mb4;

SET @has_byos := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'servers' AND COLUMN_NAME = 'host_type'
);
SET @sql := IF(@has_byos = 0,
  'ALTER TABLE servers
     ADD COLUMN owner_id BIGINT UNSIGNED NULL,
     ADD COLUMN host_type ENUM(''platform'',''community'',''byo'') NOT NULL DEFAULT ''platform'',
     ADD COLUMN claim_status ENUM(''unclaimed'',''pending'',''verified'',''revoked'') NOT NULL DEFAULT ''unclaimed'',
     ADD COLUMN claim_token_hash VARCHAR(255) NULL,
     ADD COLUMN allow_challenge TINYINT(1) NOT NULL DEFAULT 0,
     ADD COLUMN allow_ranked TINYINT(1) NOT NULL DEFAULT 0,
     ADD COLUMN max_concurrent_rooms TINYINT UNSIGNED NOT NULL DEFAULT 1,
     ADD COLUMN open_schedule VARCHAR(128) NULL,
     ADD COLUMN verified_at DATETIME NULL,
     ADD COLUMN last_seen_at DATETIME NULL',
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
