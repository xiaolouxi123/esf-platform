-- 054: users.game_name 唯一约束
--
-- 背景：注册与改昵称都是「先 SELECT 查重，再 INSERT/UPDATE」。两个并发请求可以同时通过检查，
--       写出两个同名玩家（大厅里出现两个同名的人，注释里写的情况真的会发生）。
--       应用层查重保留（用于友好提示），这里加唯一索引让数据库兜底。
--
-- 幂等：先查 information_schema.statistics，索引已存在就跳过。
--
-- 查重：migrate.js 在执行本文件之前会先查 users.game_name 的重复值；有重复时 migrate 会
--       **报错中止**并列出重复清单（game_name + id/username/created_at），既不静默跳过，
--       也不登记本次迁移 —— 静默跳过等于没修。
--       手工执行本文件时，有重复值会让 ALTER 直接失败（ERROR 1062），同样不留半成品。
--
-- 锁：users 表很小（生产几千行），ALGORITHM=INPLACE + LOCK=NONE 在线加唯一索引，允许并发 DML。
--
-- 回滚：ALTER TABLE `users` DROP INDEX `uk_game_name`;

SET @idx_exists := (
  SELECT COUNT(*) FROM information_schema.statistics
   WHERE table_schema = DATABASE()
     AND table_name = 'users'
     AND index_name = 'uk_game_name'
);

SET @sql := IF(@idx_exists > 0,
  'SELECT ''uk_game_name 已存在，跳过'' AS skipped',
  'ALTER TABLE `users` ADD UNIQUE KEY `uk_game_name` (`game_name`), ALGORITHM=INPLACE, LOCK=NONE');

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
