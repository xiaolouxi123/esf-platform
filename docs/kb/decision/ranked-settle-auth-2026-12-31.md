# 排位结算鉴权修复：客户端自报胜方（2026-12-31）

- 依据方案：`docs/PLAN-RANKED-SETTLE-AUTH-2026-12-30.md`（M4 出，已核对通过）
- 落点：主工作区 `C:\Users\Administrator\Desktop\esf-launcher`，main @ `76d1749`（**未提交、未推送、未打 tag、未合并、未部署**）
- 范围：只改服务端结算鉴权；不改客户端、不改插件、不改 217/114、不开游戏

## 结论

`POST /api/ranked/settle` 这条客户端路径**已彻底没有结算能力**：任何请求一律 4xx，不产生任何结算。
权威结算只剩三条，且三条都不受本次改动影响：插件 DB 直连 `CALL settle_ranked_match`、服务端推导（`cancelMatch` / `expireStaleLiveMatches`）、管理员 `POST /api/ranked/finish`。

## 原漏洞（改动前同一条路径带出四个）

| # | 漏洞 | 原位置 |
|---|---|---|
| a | 参赛者自报获胜（拿 Elo、胜场、竞猜派彩） | `server/src/routes/ranked.js` `/ranked/settle` → `server/src/services/ranked.js` `settleFromClient()` |
| b | 还能给**对手**打 AFK 标记（对手 −30、自己 +10） | 同上（写 `ranked_match_players.afk`） |
| c | `waiting` 局（没开赛）也能结算 | 同上（门槛 `['waiting','live']`） |
| d | 不限 `match_type`，**擂台局同样中招** | 同上（擂台也写 `ranked_match_players`，见 `server/src/services/arena.js`） |
| e | 该接口无限流、无审计 | 同上 |

## 改法（按方案 §2.2）

1. `server/src/services/ranked.js` `settleFromClient()`：**移除 `CALL settle_ranked_match` 与 afk 写入**，整体简化为只读（不再需要 `FOR UPDATE` 事务）；保留「对局存在」「调用者是参赛者」两条只读校验（不向非参赛者泄露对局详情，与改动前同语义）。
2. `server/src/routes/ranked.js` `/ranked/settle`：**必须回 4xx，不能回 200** —— 启动器 `esf-launcher/main.cjs` 的 `submitPendingResult()` 只要 HTTP 成功就删掉待补交文件（现场证据）；回 4xx 时它按 30s/2min/10min 重试 3 次后**把文件留在本机**。固定错误码 `SETTLE_BY_CLIENT_DISABLED`（403），便于将来启动器识别后停止重试。
3. 每次被拒写一条审计 `ranked.settle.rejected`（action/target/detail 记 matchId、声称的胜方、还想给谁打 AFK、拒绝原因）。
4. `/ranked/finish` 的裸角色判断换成仓库已有的 `requireAtLeast('admin')`（角色集与旧的 `['admin','owner']` 完全一致）；管理员结算补一条 `ranked.settle.finished` 审计（带操作者）。
5. `/ranked/settle`、`/ranked/finish` 补限流（`rankedSettleLimiter` 20 次/分、`rankedFinishLimiter` 30 次/分）。限流的用处是防止**每次被拒都写审计**被刷爆 `audit_logs`。

## 权威结算的审计落在存储过程里（关键取舍）

`server/sql/procedures/settle_ranked_match.sql` 在结算末尾补一条 `audit_logs`（action=`ranked.settled`）。
放在过程里而不是各调用点，有三个理由：

- 三条权威路径**最终都落到这一个过程**（插件直连、`cancelMatch`、`expireStaleLiveMatches`、`/ranked/finish` 都 `CALL` 它）→ 审计一处覆盖全部，不漏插件路径（插件直连根本不经过 Node 进程，App 层审计永远覆盖不到它）。
- 审计与结算**同事务**：结算回滚，审计一起回滚，不会留下「审计说结算了、库里没结算」的假账。
- 过程是 `SQL SECURITY DEFINER`（默认），插件的 `esf_amxx` 账号无需新增权限即可写入审计。

结算口径（段位/竞猜/派彩/AFK 规则）**逐字未改**，只多一行审计；审计写失败被单独吞掉（`DECLARE CONTINUE HANDLER FOR SQLEXCEPTION`），最坏情况是少一行审计，不会拖垮结算 —— 与 `server/src/services/audit.js`「审计写失败不能影响业务」同一原则。

> ⚠️ 部署影响：过程文件是每次 `migrate` 重建的权威副本，所以上线时**必须跑 migrate**（既有 bundle 流程本来就有），回滚也必须再跑一次 migrate 才能把过程恢复成旧版。

## 改动文件清单（main，未提交）

| 文件 | 改动 |
|---|---|
| `server/src/services/ranked.js` | `settleFromClient()` 去结算能力（只读）；新增 `ApiError` import |
| `server/src/routes/ranked.js` | `/ranked/settle` 回 4xx + 写审计；`/ranked/finish` 换 `requireAtLeast('admin')` + 写审计 |
| `server/src/middleware/rateLimit.js` | 新增 `rankedSettleLimiter` / `rankedFinishLimiter` |
| `server/sql/procedures/settle_ranked_match.sql` | 结算末尾补 `ranked.settled` 审计 |
| `server/test/ranked-settle-auth.test.js`（新增） | 13 项专项测试 |
| `server/scripts/acceptance-sim.cjs` | 原 4 个「结算补交」用例作废，改为验证新契约 + 权威路径照常 |

## 测试与验证

- 新增 `server/test/ranked-settle-auth.test.js`：13 项，覆盖四条漏洞路径被拒、非参赛者不泄露、重复提交无副作用、被拒审计、三条权威路径照常且有审计。
- **单独运行**（本轮不登记进 `server/package.json` 的测试清单，避免与另一条任务的改动清单冲突）：
  `cd server && node --test test/ranked-settle-auth.test.js`
- 全量：`node --test --test-concurrency=1 <package.json 里的 33 个文件> test/ranked-settle-auth.test.js` → **250/250 通过**（33 个既有文件单独跑是 237/237）。
- 区分度验证：把 `services/ranked.js` 与 `routes/ranked.js` 临时换回改动前版本重跑，新测试 **13 项里 7 项失败**（四条漏洞路径 + 被拒审计 + 管理员结算审计），换回修复版后 13/13 通过。
- `server/scripts/acceptance-sim.cjs`：9 PASS / 2 FAIL。两个失败是**既有问题**（脚本的临时服没设 `is_challenge`，约战队列现在要求约战服），用 HEAD 版脚本跑同样失败，与本次改动无关；未越界修它。

## 移植到值班台分支（`feat/auto-20261221-ffad70e9`）

值班台分支的服务端代码比 main 旧，**不能整文件覆盖**，只能按 hunk 移植。逐文件核对（忽略行尾）：

| 文件 | main 与值班台分支 | 移植方式 |
|---|---|---|
| `server/sql/procedures/settle_ranked_match.sql` | **完全一致** | 直接拷贝本仓库改后版本 ✅ |
| `server/src/routes/ranked.js` | **完全一致** | 直接拷贝本仓库改后版本 ✅ |
| `server/scripts/acceptance-sim.cjs` | **完全一致** | 直接拷贝本仓库改后版本 ✅ |
| `server/src/services/ranked.js` | 不同（main 多 230 行：`expireStaleLiveMatches` / `expireStaleRankedMatches` / `matchPolicy` 回收逻辑） | **只取两处 hunk**：`settleFromClient()` 函数体 + 顶部 `ApiError` import。**绝不能整文件覆盖**，否则会把 main 的回收逻辑带回退 |
| `server/src/middleware/rateLimit.js` | 不同（值班台分支多 `twoFactorLimiter` / `adminWriteLimiter`） | 只加两个 limiter 定义 + 导出 |
| `server/src/services/audit.js` | 不同，但 `logAction(req, { action, targetType, targetId, detail })` 签名与 `audit_logs` 表一致 | 不用改，直接调用 ✅ |
| `server/src/middleware/roles.js` | 不同，但 `requireAtLeast` 存在 | 不用改 ✅ |
| `server/src/lib/errors.js` | 完全一致（`ApiError` 可用） | 不用改 ✅ |
| `server/test/ranked-settle-auth.test.js` | 新文件 | 直接拷贝；**不要登记进值班台分支的 `server/package.json`** |

`settleFromClient()` 函数体在两边**逐字一致**（58 行），所以移植是干净的一对一替换。
值班台分支没有 `expireStaleLiveMatches`，权威路径只有插件直连、`cancelMatch`、`/ranked/finish` 三条 —— 审计仍全覆盖（都走同一个过程）。

预计工作量：4 个文件、约 120 行改动；风险低（过程改动不碰结算口径，路由改动行为已在 main 验证过）。**本轮没有改值班台工作树，也没有重建部署包。**

## 遗留与边界（本轮未做，需协调侧决定）

- `docs/kb/log.md` 与 `docs/kb/index.md` 未改：这两个文件被另一条工作线（启动器进服链路）未提交地改着，本轮不碰以免互相干扰；本条决定已单独落在 `docs/kb/decision/ranked-settle-auth-2026-12-31.md`。
- 启动器侧未改（不在本轮范围，也未提交）：建议后续版本识别 `SETTLE_BY_CLIENT_DISABLED` 后停止重试、把文案改成「请联系管理员结算」。生产上插件结算写库失败后不再能自动补交（本机/自建服场景受影响，114 生产不受影响），pending 文件会留在本机。
- 方案 §8 的未决项：**历史数据核查**（找「没有插件痕迹却已 finished」的场次）本轮只给思路，不连库、不改任何数据。
- 本轮未连 217/114 核对线上代码与插件版本；上线前仍需按过程文件的既有提醒，与生产 `SHOW CREATE PROCEDURE esf_platform.settle_ranked_match` 逐字比对。