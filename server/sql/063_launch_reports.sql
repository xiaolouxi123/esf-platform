-- 063: 启动失败上报表 launch_reports（方案《点进服必须真的连到票指定的房间》§3.5 / §3.6）。
--
-- 为什么是 063：值班台分支 feat/auto-20261221-ffad70e9 已经占用了 060 / 061 / 062，
-- 本迁移排在它们后面，避免两边抢同一个迁移号造成合并冲突。
--
-- 这张表解决什么问题：
--   玩家在平台点「进入房间」之后，客户端启动游戏可能失败 —— 参数没送到真正的游戏进程、
--   连不上票指定的房间、服务端拒绝凭证。过去这些失败平台侧完全看不见：客户端不写日志、
--   服务器不记请求日志，值班台只能找玩家要日志和截图。
--   现在客户端把**已脱敏**的失败现场 POST 到 /api/launch-report 落在这张表里：
--   stage（失败阶段）/ reason_code（失败分类）/ args_delivered（参数是否投递到真进程）/
--   entry_exe / real_exe（启动入口与真实游戏进程的 exe 文件名）/ elapsed_ms（耗时）/
--   signals（引擎日志分类等信号）/ missing_args（缺了哪些启动参数）。
--   这批数据就是「玩家点了进服没成功」的现场证据，值班台据此定位是壳丢参还是连错房间。
--
-- 隐私边界（方案 §3.5「不上传 IP、昵称全文、token、引擎日志原文」）：
--   1. body 里出现 32 位 hex 凭证直接 400 拒绝（不落库）；
--   2. detail 里出现 IP 形态字符串也 400 拒绝；
--   3. 入参 schema 用 .strict() 挡掉未知字段，玩家 IP / 昵称根本进不来；
--   4. address 列由 064 迁移补上（见 sql/064_launch_reports_address.sql）：
--      记的是客户端上报的目标房间地址，服务端不校验（口径见 064 的注释）。
--
-- 幂等：CREATE TABLE IF NOT EXISTS，可重复执行。
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS launch_reports (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  server_key VARCHAR(32) NULL,
  purpose VARCHAR(16) NULL,
  stage VARCHAR(32) NOT NULL,
  reason_code VARCHAR(48) NOT NULL,
  detail TEXT NULL,
  launcher_version VARCHAR(32) NULL,
  entry_exe VARCHAR(128) NULL,
  real_exe VARCHAR(128) NULL,
  args_delivered TINYINT(1) NOT NULL DEFAULT 0,
  missing_args VARCHAR(2048) NULL,
  signals JSON NULL,
  elapsed_ms INT UNSIGNED NULL,
  client_os VARCHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_lr_user (user_id, created_at),
  KEY idx_lr_server (server_key, created_at),
  KEY idx_lr_reason (reason_code, created_at),
  CONSTRAINT fk_lr_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci;
