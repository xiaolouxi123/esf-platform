-- 057: 2v2 池漏修 —— 不再沿用 056 迁移时从旧 1v1 复制来的分数
--
-- 背景：056 上线时把旧 ranked_profiles 的快照同时写进了 1v1 / 2v2 两池，
-- 但 2v2 是本赛季新开池，没有历史对局，初始应为 1000 分 / 0 胜 0 负 0 场。
-- 本迁移只修 056 留下的那批复制行，不碰 1v1、旧表和任何真实 2v2 战绩。
-- 幂等：首次执行后这些行已回到默认值；已经打过 2v2 的用户永远被 NOT EXISTS 保护。
--
-- 2026-12-22 修复：全新空库上 ranked_profiles 还不存在（它由 migrate.js 的「结构演进」阶段
-- 在跑完 sql/*.sql 之后才建），原来的 UPDATE 会报 1146，整条迁移链在全新库上中断。
-- 与 056 同一套写法：先查 information_schema，旧表在才执行，不在就 DO 0。
-- 全新库里旧表是空的，没有要修的行，跳过与「执行但匹配 0 行」结果一致；
-- 存量库已经执行过本文件（按登记跳过），不会因为这次改动重跑。
SET NAMES utf8mb4;

SET @has_legacy_rp := (
  SELECT COUNT(*) FROM information_schema.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ranked_profiles'
);

SET @sql := IF(@has_legacy_rp = 0, 'DO 0',
  'UPDATE ranked_mode_profiles p2
   JOIN ranked_profiles legacy ON legacy.user_id = p2.user_id
   SET p2.rating = 1000, p2.wins = 0, p2.losses = 0, p2.matches = 0
   WHERE p2.mode = ''2v2''
     AND p2.rating = legacy.rating
     AND p2.wins = legacy.wins
     AND p2.losses = legacy.losses
     AND p2.matches = legacy.matches
     AND (p2.rating <> 1000 OR p2.wins <> 0 OR p2.losses <> 0 OR p2.matches <> 0)
     AND NOT EXISTS (
       SELECT 1
         FROM ranked_match_players rmp
         JOIN ranked_matches rm ON rm.id = rmp.match_id
        WHERE rmp.user_id = p2.user_id AND rm.mode = ''2v2''
     )');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
