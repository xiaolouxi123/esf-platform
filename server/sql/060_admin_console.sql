-- 060: 管理台（值班台）新增的两张表
-- 只新增表，不改任何既有表结构：
--   114 插件直读 ranked_matches / ranked_match_players / challenge_rooms / arena_tickets，
--   这些表本轮一个列都没动；下面两张表插件不读，esf_amxx 账号也没有授权。
-- 幂等，可重复执行。

CREATE TABLE IF NOT EXISTS notice_history (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  notice TEXT NULL,
  maintenance TINYINT(1) NOT NULL DEFAULT 0,
  maintenance_text VARCHAR(200) NULL,
  note VARCHAR(200) NULL,
  actor_id BIGINT UNSIGNED NULL,
  actor_name VARCHAR(32) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_notice_history_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='公告与维护模式的历史快照';

CREATE TABLE IF NOT EXISTS releases (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  version VARCHAR(32) NOT NULL,
  released_at DATE NOT NULL,
  summary VARCHAR(300) NOT NULL DEFAULT '',
  notes TEXT NULL COMMENT '更新条目（JSON 数组）',
  download_url VARCHAR(400) NULL,
  sha512 VARCHAR(200) NULL,
  size_bytes BIGINT UNSIGNED NULL,
  status ENUM('draft','published') NOT NULL DEFAULT 'published',
  is_latest TINYINT(1) NOT NULL DEFAULT 0,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_release_version (version),
  KEY idx_release_date (released_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='客户端版本记录';
