# 排位结算鉴权修复方案：POST /api/ranked/settle 客户端自报胜方

- 日期：2026-12-30
- 范围：只读核查 + 修复方案，**不改代码、不改配置、不发版**
- 执行目录：`C:\Users\Administrator\Desktop\esf-launcher`（main @ `76d1749`）
- 关联：值班台上线前独立代码二审发现的既有缺陷（早于值班台分支，已在线上版本）

---

## 0. 结论摘要

1. **114 插件的结算根本不走 HTTP。** 插件用 `esf_amxx` 数据库账号直连 MySQL，`CALL settle_ranked_match(matchId, winner)`；鉴权＝数据库账号 + 来源 IP 限制。`/api/ranked/settle` 与插件无关。
2. **`/api/ranked/settle` 只有一个真实调用方**：启动器 `submitPendingResult()` 读**本机** `esf_pending_result.json` 后带玩家 JWT 补交。插件把这个文件写在**游戏服**上、启动器读的是**本机模组目录**——生产（114 远程服）这条补交链本来就是断的，只有本机/自建服场景会触发。另有验收脚本 `server/scripts/acceptance-sim.cjs` 用它做断言。
3. **可以只改 217 服务端热修，不需要与 114 插件同版发布**，也不会破坏 114 现在的正常结算。
4. 修复形态：把该接口的结算能力去掉（`CALL settle_ranked_match` 从客户端路径彻底移除），客户端提交降级为「申请」或直接拒绝；权威结算只保留三条：插件 DB 直连、服务端推导（`cancelMatch` / `expireStaleLiveMatches`）、管理员 `POST /api/ranked/finish`。
5. **不做「插件带密钥的 HTTP 回调」**：amxx 侧没有任何 HTTP/socket 调用，`servers` 表也没有密钥列，为一条生产上未生效的补交通道付这个代价不划算。
6. `ranked.js:95` 的裸角色判断**不建议**换成 `ranks.manage`（语义是「配置格斗等级」，角色集与现在完全相同，main 上还没有 permissions 服务）。

---

## 1. 现状核查（代码位置证据）

### 1.1 缺陷本体

| 位置 | 内容 |
|---|---|
| `server/src/routes/ranked.js:105-115` | `POST /ranked/settle`，只有 `requireAuth`，胜方取 `req.body.winner` |
| `server/src/routes/ranked.js:111` | 调 `ranked.settleFromClient(matchId, winner, players, req.user.id)` |
| `server/src/services/ranked.js:768-825` | `settleFromClient()`：只校验调用者是本场参赛者（`:782-789`），随后按请求体结算 |
| `server/src/services/ranked.js:812` | `CALL settle_ranked_match(?, ?)` —— 胜方来自客户端 |
| `server/sql/procedures/settle_ranked_match.sql:11,37-42` | 过程形参 `p_winner`，只闸 `status IN ('waiting','live')`，**不校验胜方来源** |

**影响面比二审描述更宽（同一处代码带来）：**

- (a) 参赛者自报获胜 → 拿 Elo、胜场、竞猜派彩（已确认）。
- (b) 还能给**对手**打 AFK 标记：`players[].afk` 会被写库（`:794-811`），配合过程 `:95-99` → 对手 −30、自己 +10。
- (c) `waiting` 局也能结算（`:790` 门槛是 `['waiting','live']`）——比赛没开始就能自封胜者。
- (d) 不限 `match_type` → **擂台局（arena）同样中招**：arena 也写 `ranked_match_players`（`server/src/services/arena.js:210-213`），参赛者即可自报。
- (e) 该接口**无限流、无审计**（对比：`/ranked/state` 有 `rankedStateLimiter`；值班台 `roomOps.cancelMatch` 写审计）。

### 1.2 114 插件现在的结算上报路径与鉴权

| 环节 | 位置 | 说明 |
|---|---|---|
| 建库连接 | `amxx/test_ranked.sma:473-493` `RankedInit()` | `SQL_MakeDbTuple(host,user,pass,db,5)` |
| 配置项 | `amxx/test_ranked.sma:3820-3824` | `ranked_sql_host` / `ranked_sql_user`（默认 `esf_amxx`）/ `ranked_sql_pass` / `ranked_sql_db` / `ranked_server_key`；示例见 `amxx/README.md:88-94` |
| 正常结算 | `amxx/test_ranked.sma:1375-1408` `checkRankedFinish()` | 一方平台队员全灭 → `:1399-1400` `CALL settle_ranked_match(%d,'%s')` → `SQL_ThreadQuery(g_rankedTuple,"OnRankedSettled",query)` |
| AFK 判负 | `amxx/test_ranked.sma:3767-3782` | 先 `UPDATE ranked_match_players SET afk=1`，再 `CALL settle_ranked_match` |
| 失败兜底 | `amxx/test_ranked.sma:1441-1455` `OnRankedSettled()` | 失败时 `writePendingResult()`（`:1418-1439`）写 `addons/amxmodx/logs/esf_pending_result.json`（**游戏服本地路径**） |
| 认人/认局 | `amxx/test_ranked.sma:530-541` | 按 `launch_tokens.token` + `server_key` 关联 `ranked_match_players` / `ranked_matches`；插件**不建局**，只按 token 认人 |
| 鉴权方式 | `docs/SERVER_MYSQL_LOGIN.md:103`、`amxx/README.md:153-157`、`server/src/env.js:86-88` | **数据库账号 `esf_amxx` 最小权限**：相关表 SELECT、`play_sessions`/`challenge_player_stats` 读写、`settle_ranked_match`/`settle_challenge_match` EXECUTE；来源限定游戏服内网 IP |

**插件没有任何 HTTP 能力**：`amxx/` 全目录搜不到 `socket_` / `http` / `curl` / SteamTools 之类调用。设计文档 `design/2026-12-redesign/04-开工落地前规划与后端开发设计.md:331-334` 写 `esf_platform_auth.sma` 会 `POST /launch-token`、`GET /plugins/observability`，**与仓库现状不符，以代码为准**。

> 未连 114 核对线上实际插件版本。仓库侧期望 build（`server/src/env.js:91-96`）：platform_auth 0.72 / ranked_lock 0.72 / test_ranked 0.53。

### 1.3 `/api/ranked/finish` 谁在用

| 使用方 | 位置 |
|---|---|
| 服务端 | `server/src/routes/ranked.js:93-103`（`:95` 裸角色判断 `['admin','owner']`）→ `server/src/services/ranked.js:736-766` `finishMatch()` → `:752` `CALL` |
| 启动器 UI | `esf-launcher/src/components/RankedPage.jsx:874-883`；按钮在 `:156-161`，门禁 `:70` `['admin','owner']`（**与后端一致**，ops 看不到） |
| 启动器链路 | `esf-launcher/preload.js:89` → `esf-launcher/main.cjs:1650-1652` → `esf-launcher/api.cjs:717-718` |
| 测试 | `server/test/ranked.test.js:143`、`server/test/ranked-settle.test.js:233` 等 |
| 值班台前端 | **无**：`admin-web/` 全目录没有 `/ranked/finish` 或 `/ranked/settle` 调用 |

### 1.4 ops 通道是否参与结算

- `server/src/routes/ops.js` 是 pull 模式命令队列：`POST /ops` 排队需 `requireAtLeast('admin')`（`:129`），`/ops/claim`（`:53`）与 `/ops/:id/result`（`:106`）用 `x-ops-key`（`server/src/env.js:74` `OPS_AGENT_KEY`）。它能在 114 上跑命令，但**不参与排位结算**：`deploy/` 全目录无 `/api/ranked/finish` 或 `/api/ranked/settle` 调用。
- 值班台（分支 `feat/auto-20261221-ffad70e9` @ `975a5d5`）的对局处置只有「取消/作废」：`server/src/routes/admin.js` 的 `POST /admin/matches/:id/cancel`（能力 `rooms.match.cancel_waiting`，live 需 `rooms.match.void_live`）→ `server/src/services/roomOps.js` `cancelMatch()` → `voidMatchInTx()`：**只置 `cancelled` + 退竞猜 + 清队列/票据，不判胜方、不调结算过程**。所以值班台也**不参与结算**。

### 1.5 `/api/ranked/settle` 的真实调用方

| 调用方 | 位置 | 说明 |
|---|---|---|
| 启动器（唯一运行时调用方） | `esf-launcher/main.cjs:658-682` `submitPendingResult()` | 读 `settings.esfModDir/addons/amxmodx/logs/esf_pending_result.json`（`:649-652`，**本机模组目录**）；触发点 `:733`（检测到 `esf_match_end.flag`）与 `:2926`（启动 6 秒后）；请求 `esf-launcher/api.cjs:724-725`，带**玩家自己的 JWT**；成功即 `fs.rmSync(file)`（`:670`），失败按 30s/2min/10min 重试（`:655`）后保留文件 |
| 验收脚本 | `server/scripts/acceptance-sim.cjs:210-273` | 4 个用例：非参赛者拒绝、AFK −30/+25/−20、幂等、已结算不泄露 |
| 文档记载 | `docs/kb/decision/ranked-challenge.md:46-47`、`docs/ARCHITECTURE.md:26`、`CHANGELOG.md:397-398`、`docs/archive/design/PLAN-0.6.1-challenge-polish.md:108-111` | KB 把「插件补交结算」列为三条结算路之一 |

**关键判断：生产上这条补交链是断的。** 插件把 pending 文件写在**游戏服**的 `addons/amxmodx/logs/`（相对游戏服工作目录），启动器只读**本机** `esfModDir`。114 是远程游戏服 → 启动器永远看不到这个文件 → 生产环境不存在自动补交。只有「游戏服与启动器在同一台机器」（本机 listen server、三开验收共享 junction 模组目录）才会触发。旁证：`design/2026-12-redesign/03-落地前工程审计.md:18,262` 记载多开共享模组目录时「A 补交成功后删掉 B 的 pending 文件」，说明这条链只在共享本机目录的场景被设计与观察到。

---

## 2. 修复方案

### 2.1 原则：结算只接受服务端权威来源

| 来源 | 现状位置 | 胜方从哪来 | 处置 |
|---|---|---|---|
| 插件 DB 直连 `CALL settle_ranked_match` | `amxx/test_ranked.sma:1399-1400`、`:3778` | 游戏服判定（一方全灭 / AFK） | ✅ 保持不变（线上正常结算） |
| `cancelMatch`（玩家退出 live 局） | `server/src/services/ranked.js:626-677` | **服务端推导**：`:640` `winner = active.team === 'a' ? 'b' : 'a'` | ✅ 可参照的正确做法 |
| `expireStaleLiveMatches`（进游戏 3 分钟弃权） | `server/src/services/ranked.js:1061-1163` | **服务端推导**：`:1130-1146` 按在场队伍算 winner | ✅ 保持（默认关闭，需插件信号） |
| 管理员 `POST /api/ranked/finish` | `server/src/routes/ranked.js:93-103` | 管理员人工判定（admin/owner） | ✅ 保持 |
| 客户端 `POST /api/ranked/settle` | `server/src/routes/ranked.js:105-115` | ❌ 客户端声明 | 🔧 去掉结算能力 |

### 2.2 P0 热修（只改 217 服务端）

目标：客户端路径**不再有任何结算能力**。

1. `server/src/services/ranked.js` `settleFromClient()`（`:768-825`）
   - 删除 `:812` 的 `CALL settle_ranked_match(?, ?)`；
   - 删除 `:794-811` 写 `ranked_match_players.afk` 的分支（客户端不能给任何人打 AFK）；
   - 保留 `:782-789` 参赛者校验（防信息泄露）；`:790-793` 的已结算短路可保留只读返回，或一并去掉；
   - 去掉写操作后不再需要 `FOR UPDATE` 事务，可整体简化为只读。
2. `server/src/routes/ranked.js:105-115`
   - **必须返回 4xx，不能返回 200。** 理由：启动器 `main.cjs:669-671` 只要 HTTP 成功就 `fs.rmSync` 删掉 pending 文件；返回 200 会把待复核的现场证据删掉。返回 4xx（走现有 `fail()` → 400/403）时，启动器会记日志、按 30s/2min/10min 重试 3 次后**保留文件**（`:672-681`），不崩、不丢数据。
   - 建议固定错误码（如 `SETTLE_BY_CLIENT_DISABLED`），便于将来启动器识别后停止重试。
   - 建议写一条 `audit_logs`（`server/src/services/audit.js:19-38` `logAction`），action 如 `ranked.settle.rejected`，detail 记 matchId / 声明的 winner / players，作为「有人试图自报」的取证。
3. 可选（同一批内、风险低）：给 `/ranked/finish` 与 `/ranked/settle` 加限流（现在只有 `/ranked/state` 有 `rankedStateLimiter`）；`finishMatch` 补审计（值班台 `roomOps.cancelMatch` 已写审计，管理员结算目前不写）。

**「申请」形态怎么落（若要保留客户端上报能力）：**

- **不要复用 `/api/ranked/settle` 路径**（见上面「200 会删文件」的理由）。
- 新增 `POST /api/ranked/settle-claim`：只记录、不结算，落 `audit_logs`（或新表 `ranked_settle_claims`），返回 `{ claimed: true, settled: false }`；由管理员/ops 复核后走 `/api/ranked/finish` 结算。
- 建议**先不建新表**：审计表已存在，够用；真要「双方确认」再单独排期（见 2.4）。

### 2.3 为什么不做「插件带密钥的 HTTP 回调」

- 插件侧没有任何 HTTP/socket 能力（1.2）：要做回调得在 114 引入 AMXX HTTP 模块 + 改插件 + 服务端验签。
- `servers` 表没有密钥列（`server/sql/001_schema.sql:49-58` 只有 `server_key`，且 `server_key` 已随 `launch_tokens` 在客户端可见，**不构成秘密**）；新增每服密钥 = DDL + 分发到 114 两台房 + 轮换方案。
- 收益：这条补交通道在生产上本来就没生效（1.5）。为一个未生效的通道付「插件同版 + 新密钥体系」的代价，不划算。
- 结论：**权威通道保持现状（插件 DB 直连）**，不去动它，最省事也最安全。

### 2.4 客户端降级形态对比

| 形态 | 安全性 | 代价 | 建议 |
|---|---|---|---|
| A 直接拒绝（4xx + 审计） | 最高：客户端零结算能力 | 本机/自建服场景失去自动补交（本来就只在本机生效） | ✅ P0 采用 |
| B 降级为「申请」+ 人工复核 | 高：不结算，只留证据 | 需要复核入口（值班台目前只有作废，没有判胜方） | P1 可选，且用新路径 |
| C 双方确认（两人都提交同一 winner 才结算） | 中：仍可两号同局互认秒结算刷分 | 需新表存申请 + 状态机 + 超时清理 | ❌ 不建议 |

### 2.5 114 插件要不要改

- **P0 不需要改插件**（插件不碰这个接口）。
- 可选 P1（不阻塞、独立排期）：给排位结算加 DB 重试。现状 ranked 只有一次 `SQL_ThreadQuery` + 失败写 pending 文件（`amxx/test_ranked.sma:1399-1400,1441-1455`），而约战已有 3 次重试（`:1338-1372` `taskRetryChallengeSettle`）。加 retry 能降低「结算写库失败」概率，从根上减少对补交的依赖。
- 可选 P1：把「结算失败」上报得更显眼（现在只有写文件 + `log_amx`），便于 ops 发现需要人工结算的场次。

### 2.6 上线先后与兼容期

- **顺序无关**：插件与该接口无耦合，服务端先升或插件先升都不影响 114 正常结算。推荐**只升 217 服务端**。
- **不需要双写 / 双读 / 特性开关**：旧启动器打新服务端 → 收到 4xx → 记日志 + 重试 3 次 + 保留 pending 文件；旧插件完全不受影响。
- **兼容期唯一风险点**：本机/自建服场景（用户本机服务器测试、三开验收）里，插件结算写库失败后不再能自动补交 → 需要管理员用 `/api/ranked/finish` 手动结算。缓解：错误文案写清「请联系管理员结算」；pending 文件保留在本地。
- 若将来要恢复自动补交，走**服务端可信通道**（插件在游戏服侧重试 DB，或 114 agent 用 `x-ops-key` 提交），不要回到玩家客户端。

### 2.7 值班台缺口（可选后续）

修复后人工复核入口只有启动器里的「管理员结算」按钮（`RankedPage.jsx:156-161`）或直接调 API；值班台只有「取消等待中的对局 / 作废进行中的对局」（`rooms.match.cancel_waiting` / `rooms.match.void_live`），**没有「判定胜方」**。若采用 2.2 的「申请」形态，值班台需要新增复核动作——属值班台范围，需单独决定。

---

## 3. 要补的测试

**新增（建议 `server/test/ranked-settle-auth.test.js`）：**

1. 参赛者自报获胜 → 不结算：断言 HTTP 4xx；`ranked_matches.status` 仍 waiting/live、`winner` 仍 NULL；`ranked_mode_profiles` 的 rating/wins/losses/matches 不变；`ranked_bets.settled` 不变；`coin_transactions` 无新增。
2. 客户端不能写 AFK：提交 `players:[{userId: 对手, afk:true}]` → `ranked_match_players.afk` 仍为 0。
3. `waiting` 局不可被结算（现状可）。
4. 擂台局（`match_type='arena'`）同样不可被客户端结算。
5. 非参赛者 → 仍拒绝且不返回比赛详情（保留现有语义，对应 `acceptance-sim.cjs:263-273`）。
6. 重复提交无副作用；已结算对局的短路分支不向非参赛者泄露详情。
7. 审计：拒绝/申请是否落 `audit_logs`（若采用 2.2 的审计建议）。

**回归（必须仍然通过）：**

8. 插件路径：直接 `CALL settle_ranked_match` 仍能结算（`server/test/ranked-settle.test.js` 已覆盖：管理员 HTTP 与直接 CALL 逐字段一致、幂等、派彩金额、拆池）。
9. `cancelMatch` live 判负仍按服务端推导（对手胜、退出者 `afk=1`）。
10. `POST /api/ranked/finish` 行为不变；非管理员仍 403（`server/test/ranked-settle.test.js:327-338`）。
11. `expireStaleLiveMatches` / `expireStaleRankedMatches` 不受影响。

**需要同步修改的既有测试/脚本：**

12. `server/scripts/acceptance-sim.cjs:210-273` 的 4 个 settle 用例会全部失败，必须重写或移除；顺带注意它断言的还是**旧固定 Elo**（+25 / −20 / AFK −30，`:234-236`），与发 2 之后的动态 Elo 不一致，属于既有失真。
13. `server/test/ranked-settle.test.js` 无需改（不覆盖 `/api/ranked/settle`）；`server/test/ranked.test.js:143` 走 `/ranked/finish`，不受影响。

---

## 4. 风险与回滚

**风险**

- R1 本机/自建服场景失去自动补交（见 2.6）——影响面＝本机测试与三开验收，不影响 114 生产。
- R2 历史数据：已通过该口子结算过的对局，无法从数据上区分「自报」与「正常」。建议修复后做一次**只读核查**（本次不连库执行，仅给思路）：比对 `ranked_matches` 中 `status='finished'` 的对局与 `audit_logs` / `coin_transactions` 时间线，找「没有插件痕迹却已 finished」的场次；发现异常再由用户决定是否人工改分。**本次不做任何数据修正。**
- R3 分支基线：值班台分支 `feat/auto-20261221-ffad70e9` 的 `server/src/services/ranked.js` **落后 main**（缺 `expireStaleRankedMatches` / `expireStaleLiveMatches` / `validRankedMatchWhere` / `matchPolicy`），而 `server/src/routes/ranked.js` 与 main 逐字相同。修复应落在 main（或先把值班台分支 rebase 到 main），否则合并时会把 main 的回收逻辑带回退。
- R4 未连 217/114 核对：仓库 main @ `76d1749` 与值班台分支 @ `975a5d5` 都含该实现；线上是否与仓库一致、114 实际插件版本本次未验证（按约束不连）。

**回滚**

- P0 只改 217 服务端 bundle：**无 DDL、无新迁移、无插件改动** → 回滚＝按既有 bundle 流程恢复上一版 `C:\esf\server`（备份覆盖 + `npm install` + 起 API），不需要动 114、不需要动数据库。
- 若采用审计写入，回滚后遗留的 `audit_logs` 行无害。
- 若将来加了新表（2.2 的「申请」形态），那次回滚才需要考虑迁移，务必单独评估。

---

## 5. 能否只改 217 服务端热修

**能，且这是推荐做法。** 三条依据：

1. 插件结算走 MySQL 直连（1.2），完全不经过 `/api/ranked/settle` → 改接口不影响 114 现在的正常结算。
2. 生产上补交链本身是断的（1.5）→ 关掉它不会让任何线上功能退化。
3. 权威路径（插件 DB / `cancelMatch` / `expireStaleLiveMatches` / 管理员 `finish`）都不依赖该接口。

唯一需要一起考虑的是**启动器**：不必同版，但建议在后续启动器版本里识别固定错误码后停止重试、并把文案改成「请联系管理员结算」（可选，不阻塞热修）。

---

## 6. 附带核查：`ranked.js:95` 裸角色判断该不该换成 `ranks.manage`

**结论：不建议换成 `ranks.manage`；建议只做写法对齐，能力化留到值班台下一版。**

证据：

- `ranks.manage` 只存在于值班台分支 `feat/auto-20261221-ffad70e9`（commit `27a7ef7`「值班台生产化整改」）的 `server/src/services/permissions.js:79`，角色集 `['admin','owner']`；中文标签在 `:126` 是**「配置格斗等级」**；使用者是 `server/src/routes/admin.js:490`（`GET /admin/ranks`）与 `:511`（`PUT /admin/ranks`）。
- main 上**没有** `server/src/services/permissions.js`（`server/src/**/*.js` 全量清单里不存在）→ 在 main 上写 `requireCapability('ranks.manage')` 会直接启动失败。
- **语义错配**：结算对局 ≠ 配置格斗等级。今天两者角色集完全相同（admin/owner），替换后**权限边界零变化**，却把「结算权」绑到「等级配置权」上——将来谁调整等级配置的角色，结算权会跟着变。
- 值班台能力矩阵已按现状定稿（44 项，ops 28 / admin 41 / owner 44；2027-01-01 已按同一思路补 `ranked.settle` 一项，只给 admin 与 owner，ops 仍 28 项；本次按 `permissions.js` 逐条数过，与定稿一致，不再调整）。真要能力化，应新增 `matches.settle` 之类；但 `permissions.js` 有 `CAPABILITIES_VERSION` 与 `capabilitiesDigest()`，值班台前端 bundle 带 digest 校验（`admin-web/scripts/check-capabilities.mjs`、`gen-capabilities.mjs`），新增能力必须与值班台前端同版发版——不属于这次热修范围。
- 建议这次只把裸判断换成仓库已有的一致写法 `requireAtLeast('admin')`（与 `server/src/routes/ops.js:129` 一致），行为不变、风险为零。
- 顺带（可选、非本次范围）：`/ranked/finish` 目前不写审计、无限流；值班台 `roomOps.cancelMatch` 是写审计的。做能力化那一版时建议一并补齐。

---

## 7. 落地清单（供实施时逐条对照）

**服务端（217，main）**

- [ ] `server/src/services/ranked.js` `settleFromClient()`：移除 `CALL settle_ranked_match` 与 afk 写入
- [ ] `server/src/routes/ranked.js` `/ranked/settle`：返回 4xx + 固定错误码 +（建议）审计
- [ ] （可选）`/ranked/finish` 补审计与限流；`/ranked/settle` 补限流
- [ ] （可选）`:95` 改 `requireAtLeast('admin')`

**测试**

- [ ] 新增 `server/test/ranked-settle-auth.test.js`（第 3 节 1–7）
- [ ] 回归 `ranked-settle.test.js` / `ranked.test.js`（第 3 节 8–11）
- [ ] 重写或移除 `server/scripts/acceptance-sim.cjs:210-273`（第 3 节 12）

**插件（114，可选 P1，不阻塞）**

- [ ] 排位结算加 DB 重试（对齐约战的 3 次重试）
- [ ] 结算失败的可观测性（便于 ops 发现需人工结算的场次）

---

## 8. 未决问题（需用户 / 协调侧决定）

1. 采用「直接拒绝」还是「申请 + 人工复核」？（建议：先拒绝；申请形态等值班台有复核入口再做）
2. 是否要审计记录被拒绝的自报尝试？（建议要，成本极低）
3. 是否顺手把 `:95` 换成 `requireAtLeast('admin')`？（建议要，零风险）
4. 是否需要排查历史「自报」结算并修正分数？（建议先只读核查，再由用户决定；本次不动数据）
5. 值班台是否要新增「判定胜方」入口？（属值班台范围，需单独决定）

---

## 9. 核查方法与只读声明

- 全程只读：**未修改任何代码与配置，未连接 217、未连接 114、未启动游戏**；仅新增本方案文档（未跟踪、未提交）。
- 证据来源：仓库 main @ `76d1749`（`git status` 里既有的改动来自其他工作线，本轮未触碰）；值班台分支 `feat/auto-20261221-ffad70e9` @ `975a5d5`（commit `27a7ef7`）。
- 未验证项：线上 217 实际代码与插件版本、114 实际插件版本与配置、线上是否存在历史自报结算。
