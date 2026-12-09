-- =====================================================================
-- 生产库发版前 / 后只读核查脚本
-- 目标库：esf_platform @ 119.29.82.217（本机 root 命令行执行）
-- 批次：发 1（baseline + 索引）、发 2（结算统一到存储过程）、发 3（昵称唯一索引）
-- 覆盖来源：docs/kb/decision/migration.md「发 1 上线前：生产库只读核查」
--           docs/FA2-ACCEPTANCE-RUNBOOK.md 第 1 节
--           发 3 上线后回看（uk_game_name 与 054 迁移登记）
-- =====================================================================
--
-- 【怎么执行】
--   1) 在 217 上打开命令行：
--        cd C:\esf\mysql\bin
--        mysql.exe -h 127.0.0.1 -P 3306 -u root -p esf_platform
--      密码由 mysql 客户端交互式提问，不要写进脚本、文件或聊天。
--   2) 下面每条语句请一条一条粘贴执行，每条都以分号结尾。
--   3) 输出很宽的语句（SHOW INDEX、SHOW CREATE PROCEDURE）请把命令行窗口
--      拉宽到 200 列以上；嫌挤也可以把该条末尾的分号换成 \G 竖排显示。
--
-- 【已确认的生产事实（本次不必再查，写在这里只为对齐口径）】
--   a) MySQL 版本 8.0.29。
--   b) users 上现有唯一索引只有 uk_username 与 uk_email，没有 uk_game_name。
--   c) schema_migrations 目前登记到 052。
--   d) 昵称查重结果只有一组重复：33 条历史注销账号共用「已注销账号」，
--      真人重名 0 条；这 33 行已由用户在生产上改名为「已注销账号_<id>」。
--   e) 临时表上「在线加唯一索引（ALGORITHM=INPLACE, LOCK=NONE）」在 8.0.29
--      已被接受，正式表上再加一次同规格索引不会遇到版本问题。
--
-- 【脚本性质】
--   全部只读：只有 SELECT / SHOW / EXPLAIN / information_schema 查询，
--   不含任何数据改动或结构改动语句，不改动任何一行数据或任何一张表。
-- =====================================================================
-- 下面这行只是切到目标库，不改任何数据；照抄即可（连接时已带库名的话，这行也无害）。
USE esf_platform;

-- =====================================================================
-- 第一部分：发 1 上线前的 6 条只读核查
-- 源：docs/kb/decision/migration.md「发 1 上线前：生产库只读核查」
-- 目的：发 1 的 migrate 会第一次真正核对库里已有对象，上线前必须确认
--       线上对象都在，否则 migrate 会报错中止。
-- =====================================================================

-- [发1-1] 查什么：线上迁移登记表里登记了哪些文件、checksum 与登记时间。
-- 怎么读：登记条数发 1 上线前为 34 条；发 1 上线后应变成 35 条（多出
--         053_ranked_match_players_user_index.sql）。如果线上条数比预期少，
--         说明线上库比仓库旧，发 1 前先确认清楚。
SELECT filename, checksum, applied_at FROM schema_migrations ORDER BY filename;

-- [发1-2] 查什么：排位成员表 ranked_match_players 现在有哪些索引。
-- 怎么读：发 1 要补 idx_rmp_user (user_id, match_id)。上线前这里看不到
--         idx_rmp_user 是正常的；上线后重跑这条，应该出现 seq_in_index=1
--         列名 user_id、seq_in_index=2 列名 match_id 的两行。
--         输出很宽，请把窗口拉宽到 200 列以上，或把末尾分号换成 \G。
SHOW INDEX FROM ranked_match_players;

-- [发1-3] 查什么：成员栏那条子查询的执行计划（发 1 前跑一次、发 1 后再跑
--         一次，对比 key 列）。
-- 怎么读：key 列应能命中索引（如 idx_rmp_user），type 最好是 ref/eq_ref；
--         如果发 1 前 key 为 NULL、发 1 后变成索引名，说明这次改动真的
--         生效了；如果发 1 后 key 仍然是 NULL，说明索引没被用上，要查原因。
EXPLAIN SELECT (SELECT rm.mode FROM ranked_match_players rmp
                 JOIN ranked_matches rm ON rm.id = rmp.match_id
                WHERE rmp.user_id = u.id AND rm.status IN ('waiting', 'live')
                ORDER BY rm.id DESC LIMIT 1) AS ranked_match_mode
  FROM users u;

-- [发1-4] 查什么：所有 server_key 列的排序规则是否一致。
-- 怎么读：每行 collation_name 应该完全相同（同一库同一套字符集）。
--         如果出现两种不同的排序规则，说明存在混用，/api/servers 会报 500
--         （见 docs/kb/debugging/known-issues.md 第 10 条）——先处理再发 1。
SELECT table_name, column_name, collation_name
  FROM information_schema.columns
 WHERE table_schema = DATABASE()
   AND column_name = 'server_key'
 ORDER BY table_name;

-- [发1-5] 查什么：baseline 会核对的私聊相关四张表在不在。
-- 怎么读：应返回 4 行（dm_conversations、dm_participants、dm_messages、
--         dm_reports）。缺哪张就先补那张表再发 1，否则 migrate 会中止。
SELECT table_name FROM information_schema.tables
 WHERE table_schema = DATABASE()
   AND table_name IN ('dm_conversations', 'dm_participants', 'dm_messages', 'dm_reports');

-- [发1-6] 查什么：线上已有哪些存储过程。
-- 怎么读：应能看到 036/037/039/042 建立的那几个过程（如 settle_ranked_match、
--         settle_challenge_match、report_challenge_round 等）。
--         少了哪个就先补哪个再发 1。
SELECT routine_name FROM information_schema.routines
 WHERE routine_schema = DATABASE() AND routine_type = 'PROCEDURE'
 ORDER BY routine_name;


-- =====================================================================
-- 第二部分：发 2 上线前的只读核查
-- 源：docs/FA2-ACCEPTANCE-RUNBOOK.md 第 1 节
-- 目的：核对线上三个存储过程的实际定义，并查有没有「结算到一半」的排位场次。
-- =====================================================================

-- [发2-1] 查什么：三个存储过程在线上的实际定义。
-- 怎么读：与仓库 server/sql/procedures/*.sql 逐字比对（仓库里的是「应该长
--         的样子」，用文本编辑器打开逐行对照）。输出很宽，请把窗口拉宽到
--         200 列以上，或把末尾分号换成 \G 竖排显示。
--         （1a）重点看 settle_ranked_match 里写 'ranked_win' 金币流水的
--              那条语句：线上若是「WHERE b.match_id = p_match_id ...」
--              这种带表别名 b 的写法，说明线上确实带着这个缺陷（有人押中
--              就整场结算失败）→ 发 2 会顺带修掉，发版说明要写这一条。
--              线上若是不带 b. 的正确写法 → 说明线上比仓库新或不同，
--              以线上为准：先把线上定义抄回仓库，再发。
SHOW CREATE PROCEDURE esf_platform.settle_ranked_match;

-- [发2-1b] 同上，看约战结算过程的线上定义。
SHOW CREATE PROCEDURE esf_platform.settle_challenge_match;

-- [发2-1c] 同上，看约战回合上报过程的线上定义（发 2 要改「单局重新计时」）。
SHOW CREATE PROCEDURE esf_platform.report_challenge_round;

-- [发2-2] 查什么：线上迁移登记清单。
-- 怎么读：发 2 不新增迁移文件，所以这份清单应与发 1 核查时看到的完全
--         一致（发 1 上线后为 35 条）。若这里多了/少了文件，说明有别人
--         在线上动过迁移记录，先查清楚。
SELECT filename, applied_at FROM esf_platform.schema_migrations ORDER BY filename;

-- [发2-3] 查什么：线上现在有多少张业务表。
-- 怎么读：与仓库迁移脚本建出的表数对得上（本地全新建库是 57 张）。
--         生产若偏少，说明线上库比仓库旧。这个数只用来对比，
--         不要在这里做任何改动。
SELECT COUNT(*) AS tables FROM information_schema.tables
 WHERE table_schema = 'esf_platform' AND table_type = 'BASE TABLE';

-- [发2-4] 查什么：有没有「结算到一半」的排位场次——比赛已是 finished，
--         但还有没结算的下注（就是「有人押中就结算失败」缺陷的受害者）。
-- 怎么读：返回几行就有几个受害场次。有结果 → 这些场次发 2 之后可以补
--         结算（过程有 status IN ('waiting','live') 的闸门，已 finished 的
--         场次需要人工处理；先看清单再决定，不要自己动生产数据）。
SELECT m.id, m.status, m.winner, m.finished_at,
       (SELECT COUNT(*) FROM esf_platform.ranked_bets b WHERE b.match_id = m.id) AS bets,
       (SELECT COUNT(*) FROM esf_platform.ranked_bets b WHERE b.match_id = m.id AND b.settled = 1) AS settled_bets
  FROM esf_platform.ranked_matches m
 WHERE m.status = 'finished'
   AND EXISTS (SELECT 1 FROM esf_platform.ranked_bets b WHERE b.match_id = m.id AND b.settled = 0);

-- [发2-5] 查什么：有没有「下注了但整场没结算」的场次（比赛卡在 waiting/live）。
-- 怎么读：返回几行就有几个卡住的场次，同样是缺陷受害者，发 2 之后可补
--         结算；先看清单再决定。
SELECT m.id, m.status, m.mode, m.created_at,
       (SELECT COUNT(*) FROM esf_platform.ranked_bets b WHERE b.match_id = m.id) AS bets
  FROM esf_platform.ranked_matches m
 WHERE m.status IN ('waiting', 'live')
   AND EXISTS (SELECT 1 FROM esf_platform.ranked_bets b WHERE b.match_id = m.id AND b.settled = 0);

-- [发2-6] 查什么：live 但已经超时的约战房。
-- 怎么读：返回几行就有几个「超时未清理」的存量房间（发 2 之后新开的房会
--         按单局重新计时，这批存量房要另行处理）。
SELECT id, status, round_no, best_of, started_at, time_limit_sec,
       TIMESTAMPDIFF(SECOND, started_at, NOW()) AS elapsed
  FROM esf_platform.challenge_rooms
 WHERE status = 'live' AND started_at IS NOT NULL
   AND started_at < DATE_SUB(NOW(), INTERVAL time_limit_sec + 180 SECOND);

-- [发2-7] 查什么：钱包的 total_earned 现状（发 2 之后管理员手动结算不再
--         累计这个展示数字）。
-- 怎么读：记下 wallets 个数与 sum_total_earned 的当前值，作为发 2 之后的
--         对比基线；sum 为 NULL 表示现在没有行。
SELECT COUNT(*) AS wallets, SUM(total_earned) AS sum_total_earned FROM esf_platform.wallets;


-- =====================================================================
-- 第三部分：发 3 上线后回看的 2 条
-- 说明：发 3 上线前的核查已于 2026-12-09 完成并处理（查重只有 33 条历史
--       注销行重复、真人重名 0 条，这 33 行已由用户在生产上改名）。
--       下面是发 3 上线之后回看，确认唯一索引建上了、迁移也登记了。
-- =====================================================================

-- [发3-1] 查什么：users 上 uk_game_name 是否存在，且是否为唯一索引。
-- 怎么读：应返回 1 行，Key_name='uk_game_name'、Column_name='game_name'、
--         Non_unique=0（0 表示唯一）。
--         返回 0 行 → 索引没建上；Non_unique=1 → 建成了普通索引，要查明原因。
--         输出很宽，请把窗口拉宽到 200 列以上，或把末尾分号换成 \G。
SHOW INDEX FROM esf_platform.users WHERE Key_name = 'uk_game_name';

-- [发3-2] 查什么：schema_migrations 里是否登记了发 3 的迁移文件。
-- 怎么读：应返回 1 行，filename='054_users_game_name_unique.sql'。
--         返回 0 行 → migrate 没走到 054，或登记没写成功，需要排查。
SELECT filename, applied_at FROM esf_platform.schema_migrations
 WHERE filename = '054_users_game_name_unique.sql';

-- =====================================================================
-- 脚本结束。以上语句全部只读，执行完不会对生产库产生任何改动。
-- 若要把输出存档，可在 mysql 客户端里先执行：tee C:\esf\pre-release-check.txt
-- =====================================================================
