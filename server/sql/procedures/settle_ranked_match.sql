-- 权威副本：每次 migrate 都会重建（DROP + CREATE），不登记进 schema_migrations。
-- 修改这个文件 = 修改线上结算口径，不要在别处再放一份。
-- 来源：server/scripts/migrate.js 原来的内联定义（线上实际生效的版本，动态 Elo）。
-- 发 2 修掉一处真实缺陷：原内联版本在 'ranked_win' 流水那条 INSERT 里写了不存在的别名 b.
--   （FROM ranked_bets WHERE b.match_id ...），只要赢家池 > 0（有人押中）就报
--   ER_BAD_FIELD_ERROR，整个结算回滚 —— 也就是说线上「有下注且押中」的排位赛根本结算不掉。
--   这里只删掉那三个多余的别名，其余与原内联版本逐字一致（写法与 sql/039 的正确版一致）。
-- 2026-12-31 排位结算鉴权修复：在结算末尾补一条 audit_logs（action=ranked.settled）。
--   **结算口径（段位/竞猜/派彩）逐字未改**，只多写一行审计；审计写失败不影响结算。
--   之所以放在过程里：三条权威路径（插件直连、服务端推导、管理员结算）都走这个过程，
--   审计与结算同事务，结算回滚审计也回滚。
-- ⚠️ 发版前必须与生产 SHOW CREATE PROCEDURE esf_platform.settle_ranked_match 逐字比对。
DROP PROCEDURE IF EXISTS settle_ranked_match;
DELIMITER $$
CREATE PROCEDURE settle_ranked_match(IN p_match_id BIGINT UNSIGNED, IN p_winner VARCHAR(1))
BEGIN
  DECLARE done INT DEFAULT 0;
  DECLARE v_user BIGINT UNSIGNED;
  DECLARE v_team VARCHAR(1);
  DECLARE v_rating INT;
  DECLARE v_after INT;
  DECLARE v_afk TINYINT DEFAULT 0;
  DECLARE v_status VARCHAR(16) DEFAULT '';
  DECLARE v_mode VARCHAR(8) DEFAULT '1v1';
  DECLARE v_opponent INT;
  DECLARE v_opponent_rating INT;
  DECLARE v_opponent_afk TINYINT DEFAULT 0;
  DECLARE v_own_matches INT DEFAULT 0;
  DECLARE v_pair_count INT DEFAULT 0;
  DECLARE v_expected DECIMAL(8,6) DEFAULT 0.5;
  DECLARE v_mult DECIMAL(4,2) DEFAULT 1.00;
  DECLARE v_k INT DEFAULT 24;
  DECLARE v_win TINYINT DEFAULT 0;
  DECLARE v_delta INT DEFAULT 0;
  DECLARE total_pool INT DEFAULT 0;
  DECLARE winning_pool INT DEFAULT 0;
  DECLARE cur CURSOR FOR
    SELECT user_id, team, rating_before, afk FROM ranked_match_players WHERE match_id = p_match_id;
  DECLARE CONTINUE HANDLER FOR NOT FOUND SET done = 1;

  SELECT status, mode INTO v_status, v_mode FROM ranked_matches WHERE id = p_match_id FOR UPDATE;
  SET v_mode = COALESCE(NULLIF(v_mode, ''), '1v1');
  IF v_status IN ('waiting','live') THEN
    UPDATE ranked_matches
       SET status = 'finished', winner = p_winner, finished_at = NOW()
     WHERE id = p_match_id AND status IN ('waiting','live');

    OPEN cur;
    player_loop: LOOP
      FETCH cur INTO v_user, v_team, v_rating, v_afk;
      IF done THEN LEAVE player_loop; END IF;

      SET v_win = IF(v_team = p_winner, 1, 0);
      SET v_opponent = 0;
      SET v_opponent_rating = v_rating;
      SET v_opponent_afk = 0;
      SELECT user_id, rating_before, afk INTO v_opponent, v_opponent_rating, v_opponent_afk
        FROM ranked_match_players
       WHERE match_id = p_match_id AND user_id <> v_user
       LIMIT 1;

      INSERT IGNORE INTO ranked_mode_profiles (user_id, mode, rating)
      VALUES (v_user, v_mode, v_rating);
      SELECT COALESCE(matches, 0) INTO v_own_matches
        FROM ranked_mode_profiles WHERE user_id = v_user AND mode = v_mode LIMIT 1;

      SELECT COUNT(*) INTO v_pair_count
        FROM ranked_matches m
        JOIN ranked_match_players p2 ON p2.match_id = m.id AND p2.user_id = v_opponent
       WHERE m.id <> p_match_id AND m.status = 'finished' AND m.winner IS NOT NULL
         AND m.mode = v_mode
         AND m.finished_at > (NOW() - INTERVAL 24 HOUR)
         AND EXISTS (
           SELECT 1 FROM ranked_match_players p1
            WHERE p1.match_id = m.id AND p1.user_id = v_user
         );

      SET v_k = CASE
        WHEN v_own_matches < 10 THEN 40
        WHEN v_rating >= 2200 THEN 8
        WHEN v_rating >= 1800 THEN 16
        ELSE 24
      END;
      SET v_mult = CASE
        WHEN v_pair_count = 0 THEN 1.00
        WHEN v_pair_count = 1 THEN 0.60
        WHEN v_pair_count = 2 THEN 0.30
        ELSE 0.00
      END;
      SET v_expected = 1 / (1 + POW(10, (v_opponent_rating - v_rating) / 400));
      SET v_delta = ROUND(v_k * (v_win - v_expected) * v_mult);

      IF v_win = 1 THEN
        SET v_delta = GREATEST(1, LEAST(40, v_delta));
      ELSE
        SET v_delta = LEAST(-1, GREATEST(-40, v_delta));
      END IF;

      IF v_afk = 1 AND v_win = 0 THEN
        SET v_delta = -30;
      ELSEIF v_opponent_afk = 1 AND v_win = 1 THEN
        SET v_delta = 10;
      END IF;

      IF v_mult = 0 AND v_afk = 0 AND v_opponent_afk = 0 THEN
        SET v_delta = 0;
      END IF;

      SET v_after = GREATEST(0, v_rating + v_delta);
      UPDATE ranked_match_players SET rating_after = v_after
       WHERE match_id = p_match_id AND user_id = v_user;
      UPDATE ranked_mode_profiles
         SET rating = v_after,
             wins = wins + v_win,
             losses = losses + (1 - v_win),
             matches = matches + 1
       WHERE user_id = v_user AND mode = v_mode;
    END LOOP;
    CLOSE cur;

    SELECT COALESCE(SUM(amount), 0) INTO total_pool
      FROM ranked_bets WHERE match_id = p_match_id AND settled = 0;
    SELECT COALESCE(SUM(CASE WHEN team = p_winner THEN amount ELSE 0 END), 0) INTO winning_pool
      FROM ranked_bets WHERE match_id = p_match_id AND settled = 0;

    IF winning_pool = 0 THEN
      INSERT IGNORE INTO wallets (user_id)
        SELECT user_id FROM ranked_bets WHERE match_id = p_match_id AND settled = 0;
      UPDATE wallets w JOIN ranked_bets b ON b.user_id = w.user_id
         SET w.coins = w.coins + b.amount
       WHERE b.match_id = p_match_id AND b.settled = 0;
      INSERT INTO coin_transactions (user_id, amount, reason)
        SELECT user_id, amount, 'ranked_refund'
          FROM ranked_bets WHERE match_id = p_match_id AND settled = 0;
      UPDATE ranked_bets SET settled = 1, payout = amount
       WHERE match_id = p_match_id AND settled = 0;
    ELSE
      INSERT IGNORE INTO wallets (user_id)
        SELECT user_id FROM ranked_bets WHERE match_id = p_match_id AND settled = 0;
      UPDATE wallets w JOIN ranked_bets b ON b.user_id = w.user_id
         SET w.coins = w.coins + FLOOR(b.amount * total_pool * 0.95 / winning_pool)
       WHERE b.match_id = p_match_id AND b.settled = 0 AND b.team = p_winner;
      INSERT INTO coin_transactions (user_id, amount, reason)
        SELECT user_id, FLOOR(amount * total_pool * 0.95 / winning_pool), 'ranked_win'
          FROM ranked_bets WHERE match_id = p_match_id AND settled = 0 AND team = p_winner;
      UPDATE ranked_bets
         SET settled = 1,
             payout = IF(team = p_winner, FLOOR(amount * total_pool * 0.95 / winning_pool), 0)
       WHERE match_id = p_match_id AND settled = 0;
    END IF;

    -- 权威结算审计（2026-12-31，排位结算鉴权修复，方案 §2.2 / 完成标准）
    --
    -- 三条权威结算路径最终都落到这一个过程：插件 DB 直连 CALL、服务端推导
    -- （cancelMatch / expireStaleLiveMatches）、管理员 POST /api/ranked/finish。
    -- 审计写在这里，而不是散在各调用点：只要结算真的发生就一定有一行；
    -- 结算回滚时审计也一起回滚（同一个事务），不会留下「审计说结算了、库里没结算」的假账。
    -- **本段不改动任何结算口径**：段位、竞猜、派彩的算法与改前逐字一致。
    --
    -- 审计写失败不能拖垮结算（与 server/src/services/audit.js 同一原则），
    -- 所以这里单独吞掉异常：最坏情况是少一行审计，而不是这场排位结算不了。
    BEGIN
      DECLARE CONTINUE HANDLER FOR SQLEXCEPTION BEGIN END;
      INSERT INTO audit_logs (actor_id, actor_name, action, target_type, target_id, detail)
      VALUES (NULL, 'system', 'ranked.settled', 'ranked_match', p_match_id,
              JSON_OBJECT('winner', p_winner, 'mode', v_mode, 'status', 'finished'));
    END;
  END IF;
END$$
DELIMITER ;
