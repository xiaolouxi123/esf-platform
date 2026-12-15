-- 056 的回滚脚本（按 C2 的迁移可逆约定）
--
-- DESTRUCTIVE: 删除拆池后的新表 ranked_mode_profiles，其中是 056 之后产生的两套独立积分/战绩。
-- 旧 ranked_profiles 原值与旧结算路径不被触碰；回滚后新结算路径已不再使用。
-- 幂等：表不存在则跳过。执行：node server/scripts/migrate-down.js 056_ranked_mode_profiles
SET NAMES utf8mb4;
DROP TABLE IF EXISTS ranked_mode_profiles;
