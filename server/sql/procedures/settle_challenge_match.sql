-- 权威副本：每次 migrate 都会重建（DROP + CREATE），不登记进 schema_migrations。
-- 修改这个文件 = 修改线上约战结算口径，不要在别处再放一份。
-- 来源：server/scripts/migrate.js 原来的内联定义（sql/ 目录里原本没有这一份）。
-- ⚠️ 发版前必须与生产 SHOW CREATE PROCEDURE esf_platform.settle_challenge_match 逐字比对。
DROP PROCEDURE IF EXISTS settle_challenge_match;
DELIMITER $$
CREATE PROCEDURE settle_challenge_match(
        IN p_room_id BIGINT UNSIGNED,
        IN p_winner VARCHAR(1),
        IN p_score_a INT,
        IN p_score_b INT,
        IN p_victory_type VARCHAR(8),
        IN p_limit INT
      )
      BEGIN
        -- 0:0 只可能来自「对手没来/掉线/开赛后才进服」的自动结算。
        -- 这种情况没有真正打过，不能记胜负，否则会白送一场胜利，直接作废房间。
        IF IFNULL(p_score_a, 0) = 0 AND IFNULL(p_score_b, 0) = 0 THEN
          UPDATE challenge_rooms
             SET status = 'cancelled', closed_at = NOW()
           WHERE id = p_room_id AND status IN ('waiting', 'live');
        ELSE
          INSERT INTO challenge_results
            (room_id, winner, score_a, score_b, victory_type, victory_limit, ended_at)
          VALUES (p_room_id, p_winner, p_score_a, p_score_b, p_victory_type, p_limit, NOW())
          ON DUPLICATE KEY UPDATE
            winner = VALUES(winner),
            score_a = VALUES(score_a),
            score_b = VALUES(score_b),
            victory_type = VALUES(victory_type),
            victory_limit = VALUES(victory_limit),
            ended_at = VALUES(ended_at);
          UPDATE challenge_rooms
             SET status = 'closed', closed_at = NOW()
           WHERE id = p_room_id AND status = 'live';
        END IF;
      END$$
DELIMITER ;
