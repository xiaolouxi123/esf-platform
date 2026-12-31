-- 065: launch_reports 补 claimed_address 列（2027-01-01 用户拍板：address 改服务端按票取权威地址）。
--
-- 为什么加这一列：
--   2026-12-31 的 064 建了 address 列，记的是**客户端上报的目标房间地址、服务端不校验**。
--   2027-01-01 用户拍板后口径改为：address 列只装**服务端按票取到的权威地址**
--   （与签票返回的 servers.ip:servers.port 同一个来源），客户端上报的值不再进 address。
--   但 064 建立这列的原始目的就是「把上报的地址和票对一遍」，直接把上报值丢掉就毁掉了
--   这个用途 —— 所以另开一列把客户端**声称**的地址原样留着：两列并排就能看出
--   「客户端以为自己在连哪」与「票绑定的是哪」是否一致（候选 ③ 连错房间的取证）。
--
-- 两列的口径：
--   address         —— 服务端按票解析出的权威地址；查不到票、票上的房间没有可用 ip:port
--                      时落 NULL（不猜、不拿客户端的值顶替）
--   claimed_address —— 客户端上报的原值（未校验，≤64 字符）；老版本启动器照报不误，不做 400
--
-- 历史行不回填：065 之前写入的行，address 里是老的客户端上报值，保持原样不动
-- （同一个列里两种口径并存，排查时以 created_at 是否晚于本迁移为准）。
--
-- 幂等：MySQL 8 的 ADD COLUMN 没有 IF NOT EXISTS，
-- 先用 information_schema 判断，列已存在就跳过；表还不存在时同样跳过
-- （全新库由 migrate.js 按 001..064 建表，列由本迁移补上）。
--
-- 发版顺序：服务端 bundle 的 launch-report INSERT 会写这一列 → 必须先跑 migrate 再上 bundle，
-- 否则上报接口会因缺列报错（217 尚未应用 063/064/065，发版时一次跑完）。
-- 可逆：按 C2 的迁移可逆约定，回滚脚本见 server/sql/down/065_launch_reports_claimed_address.down.sql
-- （只删这一列，不删数据行）。
SET NAMES utf8mb4;

SET @has_lr_table := (
  SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'launch_reports'
);

SET @has_lr_claimed := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'launch_reports'
    AND COLUMN_NAME = 'claimed_address'
);

SET @sql := IF(@has_lr_table = 0 OR @has_lr_claimed > 0,
  'DO 0',
  'ALTER TABLE launch_reports ADD COLUMN claimed_address VARCHAR(64) NULL AFTER address');

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
