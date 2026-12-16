-- 059: 对齐 ranked_mode_profiles.mode 与 ranked_matches.mode 的 collation。
--
-- 现象：线上点击「退出对局（判负）」或管理员结算只得到通用失败提示，比赛永远 live。
-- 根因：线上 ranked_matches.mode 等旧表是 utf8mb4_0900_ai_ci，而 056 新建的
-- ranked_mode_profiles.mode 显式写了 utf8mb4_unicode_ci。结算存储过程的局部变量
-- v_mode 继承数据库默认 collation (0900)，比较/更新两列时 MySQL 报 1267
-- ER_CANT_AGGREGATE_2COLLATIONS。本地 dev 库两列同为 unicode_ci，所以旧测试没发现。
--
-- 修法：只把新表的 mode 列对齐到权威的 ranked_matches.mode 的 collation。
-- 不复制、不清空、不改任何积分或历史；已是相同 collation 时是安全的 DO 0。
-- 幂等，可重复执行；改动列定义保留 VARCHAR(8) NOT NULL 与所有索引/外键。
SET NAMES utf8mb4;

SET @ranked_mode_target_collation := (
  SELECT COLLATION_NAME FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ranked_matches' AND COLUMN_NAME = 'mode'
   LIMIT 1
);
SET @ranked_profile_mode_collation := (
  SELECT COLLATION_NAME FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ranked_mode_profiles' AND COLUMN_NAME = 'mode'
   LIMIT 1
);
SET @ranked_profile_collation_fix := IF(
  @ranked_mode_target_collation IS NOT NULL
  AND @ranked_profile_mode_collation IS NOT NULL
  AND @ranked_mode_target_collation <> @ranked_profile_mode_collation
  AND @ranked_mode_target_collation REGEXP '^utf8mb4_[a-z0-9_]+$',
  CONCAT('ALTER TABLE ranked_mode_profiles MODIFY COLUMN mode VARCHAR(8) CHARACTER SET utf8mb4 COLLATE ', @ranked_mode_target_collation, ' NOT NULL'),
  'DO 0'
);
PREPARE stmt FROM @ranked_profile_collation_fix;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
