-- 036: 约战三局两胜 —— 每局上报，2 胜结算
ALTER TABLE challenge_results MODIFY victory_type ENUM('kills','deaths','series') NOT NULL;

-- 过程定义 report_challenge_round 已移至 sql/procedures/report_challenge_round.sql
-- （唯一权威副本，每次 migrate 都会重建）。本文件只剩上面这条列类型变更。
