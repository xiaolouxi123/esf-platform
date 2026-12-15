-- 056: 排位积分拆成 1v1 / 2v2 两套独立池（ranked_mode_profiles）
--
-- 旧表 ranked_profiles 仅作为上一版存量快照原样保留，不修改其中任何值；
-- 新结算只读写 ranked_mode_profiles，按 ranked_matches.mode 隔离。
-- 存量用户的两个池都以迁移时的旧分为起点（INSERT IGNORE；新用户由 ensureProfile 各写 1000）。
-- 幂等：新表 IF NOT EXISTS；旧表存在才回填，已有行绝不覆盖。
-- 可逆：见 server/sql/down/056_ranked_mode_profiles.down.sql（旧 ranked_profiles 原值不受影响）。
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS ranked_mode_profiles (
  user_id BIGINT UNSIGNED NOT NULL,
  mode VARCHAR(8) NOT NULL,
  rating INT NOT NULL DEFAULT 1000,
  wins INT NOT NULL DEFAULT 0,
  losses INT NOT NULL DEFAULT 0,
  matches INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, mode),
  KEY idx_ranked_mode_rank (mode, rating, wins),
  KEY idx_ranked_mode_matches (mode, matches),
  CONSTRAINT fk_ranked_mode_profile_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci;

SET @has_legacy_rp := (
  SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ranked_profiles'
);

SET @sql := IF(@has_legacy_rp = 0, 'DO 0',
  'INSERT IGNORE INTO ranked_mode_profiles (user_id, mode, rating, wins, losses, matches, updated_at)
   SELECT user_id, ''1v1'', rating, wins, losses, matches, updated_at FROM ranked_profiles
   UNION ALL
   SELECT user_id, ''2v2'', rating, wins, losses, matches, updated_at FROM ranked_profiles');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
