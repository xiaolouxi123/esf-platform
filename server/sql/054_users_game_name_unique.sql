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
--     官方依据（MySQL 8.0 Reference Manual）：
--       §15.1.9 ALTER TABLE Statement —— "LOCK = NONE: If supported, permit concurrent reads and writes.
--         Otherwise, an error occurs."（不支持时**直接报错**，不会静默降级成更强的锁）
--       §17.12.1 Online DDL Operations，Table "Online DDL Support for Index Operations" ——
--         "Creating or adding a secondary index: In Place=Yes, Rebuilds Table=No, Permits Concurrent DML=Yes"
--         （唯一索引属于 secondary index，同样适用）
--       §17.12.8 Online DDL Limitations —— in-place DDL 期间回放并发 DML 时可能撞 ERROR 1062，
--         即使那个重复值随后会被撤销；这正是上面必须先查重的原因。
--     生产是 MySQL 8.0.29，本地是 8.0.40：上面的官方结论覆盖整个 8.0 系列，但**上线前仍要**
--     在生产同版本手工执行一次带同样子句的 ALTER 验证（见 docs/kb/decision/migration.md）。
--
-- 注意：注销账号的 game_name 必须每条唯一。注销流程（server/src/routes/admin.js）写的是
--       CONCAT('已注销账号_', id, '_', 随机后缀)，不能写常量 —— 常量会让第二个注销账号
--       撞 ER_DUP_ENTRY，管理台注销功能对第二个及以后的账号直接不可用。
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
