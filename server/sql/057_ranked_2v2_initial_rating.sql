-- 057: 2v2 池漏修 —— 不再沿用 056 迁移时从旧 1v1 复制来的分数
--
-- 背景：056 上线时把旧 ranked_profiles 的快照同时写进了 1v1 / 2v2 两池，
-- 但 2v2 是本赛季新开池，没有历史对局，初始应为 1000 分 / 0 胜 0 负 0 场。
-- 本迁移只修 056 留下的那批复制行，不碰 1v1、旧表和任何真实 2v2 战绩。
-- 幂等：首次执行后这些行已回到默认值；已经打过 2v2 的用户永远被 NOT EXISTS 保护。
SET NAMES utf8mb4;

UPDATE ranked_mode_profiles p2
JOIN ranked_profiles legacy ON legacy.user_id = p2.user_id
SET p2.rating = 1000, p2.wins = 0, p2.losses = 0, p2.matches = 0
WHERE p2.mode = '2v2'
  AND p2.rating = legacy.rating
  AND p2.wins = legacy.wins
  AND p2.losses = legacy.losses
  AND p2.matches = legacy.matches
  AND (p2.rating <> 1000 OR p2.wins <> 0 OR p2.losses <> 0 OR p2.matches <> 0)
  AND NOT EXISTS (
    SELECT 1
      FROM ranked_match_players rmp
      JOIN ranked_matches rm ON rm.id = rmp.match_id
     WHERE rmp.user_id = p2.user_id AND rm.mode = '2v2'
  );
