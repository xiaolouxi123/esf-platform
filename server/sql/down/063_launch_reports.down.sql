-- 063 的回滚脚本（按 C2 的迁移可逆约定）
--
-- DESTRUCTIVE: 删除启动失败上报表 launch_reports，其中是 063 之后玩家上报的失败现场
-- （玩家点了「进入房间」但没进成的证据）。回滚后这批上报不再可查，无法追溯。
-- 只删这一张表，其它表与数据不被触碰；回滚后重新执行 migrate.js 会按幂等语义重建空表。
-- 幂等：表不存在则跳过。执行：node server/scripts/migrate-down.js 063_launch_reports --confirm-destructive
SET NAMES utf8mb4;
DROP TABLE IF EXISTS launch_reports;
