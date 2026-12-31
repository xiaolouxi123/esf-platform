-- 064: launch_reports 补 address 列（2026-12-31 用户拍板 P17：加 address 列）。
--
-- 为什么单独一个迁移，不直接改 063：
--   063 建表时按当时的隐私口径没留 address 列（表里不落 IP 形态信息）。
--   063 已经在本地 dev 库执行过，DDL 一旦改就与已建出来的表对不上，
--   所以这里用新迁移补列，两边都能对得上。
--
-- 这次为什么要加：
--   值班台看到 WRONG_TARGET（连错房间）时，原来只能按 server_key + reason_code 猜，
--   查不出「客户端当时连的是哪个地址」。有了 address 才能把上报的地址和票对一遍。
--
-- 记的是什么地址（口径要说准）：
--   2026-12-31 建这列时，address 记的是**客户端上报值、服务端不校验**（只限 64 字符）。
--   2027-01-01 用户拍板后口径改为：**address 只装服务端按票取的权威地址**
--   （与签票返回的 servers.ip:servers.port 同一来源；客户端上报的值改存 065 补的
--   claimed_address 列，两列并排才能看出「客户端以为自己在连哪」与「票绑定的是哪」
--   是否一致）。客户端上报值本身仍不校验：上报 schema 的 .strict() 只挡未知字段名，
--   挡不住内容；玩家 IP 不由平台采集，但客户端可以往这两个字段写任意不超过 64 字符的文本。
--   历史行不回填：065 之前写入的行 address 里仍是老的客户端上报值，保持原样。
--
-- 幂等：MySQL 8 的 ADD COLUMN 没有 IF NOT EXISTS，
-- 先用 information_schema 判断，列已存在就跳过；表还不存在时同样跳过
-- （全新库由 migrate.js 按 001..063 建表，列由本迁移补上）。
--
-- 可逆：按 C2 的迁移可逆约定，回滚脚本见 server/sql/down/064_launch_reports_address.down.sql
-- （只删这一列，不删数据行）。
SET NAMES utf8mb4;

SET @has_lr_table := (
  SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'launch_reports'
);

SET @has_lr_address := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'launch_reports'
    AND COLUMN_NAME = 'address'
);

SET @sql := IF(@has_lr_table = 0 OR @has_lr_address > 0,
  'DO 0',
  'ALTER TABLE launch_reports ADD COLUMN address VARCHAR(64) NULL AFTER server_key');

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
