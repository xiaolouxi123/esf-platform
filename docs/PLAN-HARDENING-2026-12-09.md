---
title: 下一批架构硬伤实施计划（读路径放大 / 写入一致性 / 发布运维）
category: plan
tags: [plan, hardening, perf, transaction, release]
updated: 2026-12-11T19:05:00+08:00
---

# 下一批架构硬伤实施计划

代码基线：`main` @ **8fd89fa**（工作树 `feat/auto-20261209-5b4c10b4`）。
本文件**只写计划，不含任何代码改动**。落地由后续独立分支按批执行。

## 0. 本计划的范围与不含

**包含**：架构评审中 P0/P1 尚未修复的 14 条 + 2 条重点场景，共 16 项，分 3 批。

> 条数口径（2026-12-10 用户决定统一为 16 条）：A 批 5 条 + B 批 4 条 + C 批 7 条 = 16 条，
> 其中 C6（场景 1 `.sma` 运行时行为验证）、C7（场景 3 版本闸门）属重点场景，其余 14 条为 P0/P1 未修复项。

**不包含**（及原因）：

| 项 | 不做的原因 |
|---|---|
| 第一批已完成的 5 条（P0-2 结算统一、P0-3 约战回合统一、P0-4 migrate baseline、P1-4 `game_name` 唯一索引、P1-5 `ranked_match_players` 索引） | 已合入 `main`（发 1/2/3），本批不重复 |
| T5：migrate 把 `GRANT` 移到存储过程重建之前 | 已拍板推迟到发版后单独一轮改，不并入本计划 |
| T2 密码轮换 | 已拍板切掉，本批只做"明文落 %TEMP%"的位置整改（C5），不做轮换动作 |
| P2 15 条（`main.cjs` 拆分、`App.css` 拆分、素材管线、硬编码 IP、备份异地、Node 版本等） | 不属硬伤，不在本轮 |
| 场景 2/4/5（UI 徽章、抽屉动画与宫格、进场过场进度条）与"正版盗版提示"的交互形态 | 属平台设计师事项（UI 侧），不是本架构计划范围；场景 3 只取"版本闸门"这一架构部分（C7） |

**验收口径的通用前提**（每条另加）：
- `server` 全量 `npm test` 必须绿（当前基线 177 项）。
- CI 必须跑通：`.github/workflows/ci.yml` 的 server job 已带 MySQL 8 service（`ci.yml:28-45`），执行 migrate + 全量 test。
- 新增行为测试一律进 `package.json` 的 `test` 脚本，不允许"写了但不跑"。
- 涉及写路径的条目，必须有**故障注入测试**（第二条语句失败 → 第一条不落库），不能只测正常路径。

---

## 1. 对评审原文的三处修正

评审结论在本轮已逐条回源核实，以下三条按现状改写，不照抄原文：

1. **P0-1 的"每请求约 27 条查询"不是定值。** 实际口径是公式
   `3 + R(活跃排位局数) + Σ_每台服务器(0 | 3 | 4 | 7)`，
   其中 `R` 来自 `server/src/services/ranked.js:751-756` 每局一次 `playerRows`，
   每台服务器贡献：有约战房 +3（`challengeAccess` 2 条 + `spectatorCount` 1 条）、是比赛服 +4（`getArenaState` 的 `activeMatch` + 2×`countTickets` + `ticket`）、两者都有则 +7。
   4 台服务器全部空闲时是 3 条；全部满负载时可到 `3 + R + 4×7` 量级。**结论不变（仍是 N+1 放大），但验收必须按公式而不是按"27"。**
2. **P1-2 只剩一半成立。** `finishMatch` 已修（`ranked.js:656-657` 先 `release` 再 `getMatch`）；仍成立的是 `settleFromClient`（`ranked.js:660-712`），在 `:684` / `:706` 持有事务连接期间调用走池连接的 `getMatch`。
3. **P1-8 的"榜单按 id 截断 500"定位有偏差。** 截断 500 的是**成员名册**不是排位榜：`server/src/routes/members.js:51` 与 `:185` 都是 `ORDER BY u.id ASC LIMIT 500` → **id 大于 500 的成员永远不会出现在名册里**。排位榜本身限 50（`ranked.js:719-731`）。按"成员名册"处理（见 A5）。

另有一处评审未点名但同源的问题，一并纳入：**场景 1（插件缺自动化验收）需修正**——存储过程级行为测试已存在（`server/test/challenge-settle.test.js:63/70/77`、`ranked-settle.test.js:217/288/292`、`challenge-rounds.test.js:150/212/216`），CI 也已跑 MySQL；真正的缺口只在 `.sma` 运行时行为验证（现有 `amxx-*.test.js` 只是源码正则断言）。范围因此大幅缩小（见 C6）。

---

## 2. 批次总览

| 批 | 主题 | 条目 | 优先级 | 规模 | 主要落点 |
|---|---|---|---|---|---|
| **A** | 读路径放大与查询健康 | A1 P0-1 `/api/servers` N+1、A2 P1-1 读接口触发写、A3 P1-7 `ranked_profiles` 无索引、A4 P1-6 轮询端点无限流、A5 P1-8 成员名册 500 截断 | P0 + P1 | L | `routes/servers.js`、`services/ranked.js`、`services/challenges.js`、`middleware/rateLimit.js`、新迁移 055 |
| **B** | 写入一致性与事务边界 | B1 P1-3 多语句写入未包事务、B2 P1-2 `settleFromClient` 嵌套连接、B3 moderation `token_version` 重复自增、B4 `/forgot/reset` 令牌可重放 | P1 | L | `services/moderation.js`、`routes/admin.js`、`services/economy.js`、`routes/me.js`、`routes/auth.js`、`db.js` |
| **C** | 发布与运维可控性、插件信任边界 | C1 P1-10 无维护模式、C2 P1-11 回滚不回滚数据库、C3 P1-9 运维队列无租约回收、C4 P1-12 插件 fail-open 默认放行、C5 P1-13 凭据明文落 `%TEMP%`、C6 场景 1 `.sma` 运行时行为验证、C7 场景 3 版本闸门 | P1 | XL | `scripts/release.ps1`、`routes/ops.js`、`amxx/*.sma`、启动器 `main.cjs` |

**排序理由**：A 直接决定连接池会不会被打爆（10 连接上限 vs. 每请求几十条查询），是唯一还带 P0 的批次，必须最先做；B 是数据正确性问题（提权窗口、零 owner、余额与流水不一致、令牌重放），影响面不可逆；C 依赖 A/B 产出的观测数据（例如 C4 要先有 A 批的限流与日志，才敢把 fail-open 默认翻转）。

**批次间的硬顺序约束**：
1. **C2 的迁移可逆约定必须在 A 批迁移（055）上线前定稿** —— A3 的 055 必须按 C2 的约定写（幂等、可重复执行、带对应 down 脚本），否则 A 批上线后回滚仍然不安全。
2. **C4 依赖 C6** —— 先有 `.sma` 行为测试，才敢把 `fail_open` 默认从 1 翻成 0。
3. **C7 依赖 C1** —— 维护模式与版本闸门共用同一套"客户端提示"通道。

---

## 批次 A：读路径放大与查询健康

> 主题：把"每次轮询都把连接池打满"这条链拆掉。客户端 `Lobby.jsx:448` 每 15s 拉 `/api/servers`、`Lobby.jsx:205` 每 5s 拉挑战房间、`Lobby.jsx:849` 每 2.5s 拉 `/api/ranked/state`，三者叠加常驻。

### A1（P0）`/api/servers` 查询放大

**问题与证据**

- `server/src/routes/servers.js:31-135`：`Promise.all` 逐行取数。
  - `:33` 服务器基础查询（1 条）
  - `:48` `activeMatchesByServer()`（1 条 + 每局 1 条 `playerRows`，`ranked.js:751-756`）
  - `:49` `activeChallengesByServer()`（1 条）
  - `:56` `challengeAccess()`（2 条：`services/challenges.js:576-593`）
  - `:57` `spectatorCount()`（1 条：`services/challenges.js:298-301`）
  - `:67` `getArenaState()`（4 条：`services/arena.js:131-138`）
- `server/src/db.js:17-19`：`waitForConnections: true, connectionLimit: 10, queueLimit: 0` → **池满后请求无限排队，没有拒绝上限**。

**改动范围**

| 文件 | 改动 |
|---|---|
| `server/src/routes/servers.js` | 基础查询与行级查询合并为**每类一次批量查询**：约战访问态一次性取回该用户在各 live 房的 team；观战人数一次性 `GROUP BY room_id`；擂台态一次性取回该用户票据 + 各服计数（`arena.js` 增加 `getArenaStatesForUser(userId, serverKeys)`）。行内 `Promise.all` 内的 `await` 全部换成预取 Map 查表 |
| `server/src/routes/servers.js`（新增） | **5s 短缓存**（服务端内存，key = `userId` + 房态版本），`/api/servers` 命中缓存直接返回；缓存随任何写操作（对局/约战状态变化）失效。设计参考 `design/2026-12-redesign/04-开工落地前规划与后端开发设计.md:362-412` |
| `server/src/db.js` | 补 `connectTimeout` / `acquireTimeout` / `queueLimit: 50`；池满时返回 **503 + `code: 'DB_BUSY'`** 而不是无限排队（同上设计文档） |
| `server/src/routes/members.js` | 无（限流在 A4） |

**验收口径**

1. 新增 `server/test/servers-query-count.test.js`：注入查询计数器，断言单次 `GET /api/servers` 的 DB 查询数 **≤ 8**（当前公式值在有对局时 ≥ 11）。
2. 4 台服务器全部处于"有约战 + 是比赛服 + 有对局"的最坏态，查询数仍 ≤ 8。
3. 同一用户 15s 内二次请求命中缓存 → 查询数 ≤ 1。
4. 缓存 TTL 5s；对局状态变更后**立即**失效（不出现"锁服了还能进"的陈旧窗口）。
5. 池打满时返回 503 `DB_BUSY`，客户端 `api.cjs:33-75` 抛 `ApiError` → 现有 catch 保留旧数据，不白屏。
6. 响应结构**逐字段不变**（现有 `canSpectate` / `lockType` / `roomSpectators` 语义见 `servers.js:60-125`），前端零改动可用。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 缓存导致状态陈旧（玩家看到"可加入"但实际已锁） | 写侧显式失效；TTL 上限 5s；A4 的限流日志可观测命中率 | 短缓存加环境开关 `SERVERS_CACHE_MS=0` 即时关闭，无需发版 |
| 批量查询合并改变行级语义（`challengeAccess` 取"该服最新 live 房"） | 合并查询必须按 `server_key` 分组并保持"每服取最新 live 房"的排序规则 | 单条 revert；批量函数保留原行级函数作为回退实现 |
| 池参数收紧导致并发下误报 503 | `queueLimit` 与 `acquireTimeout` 依据 A 批压测基线定值 | 三个参数均可单点回退 |

---

### A2（P1）读接口触发写

**问题与证据**

- `server/src/services/challenges.js:259-296` `expireStaleRooms()` 内含 **3 条 UPDATE**（`:262` / `:272` / `:282`）。
- 调用点：`challenges.js:379`（`listRooms`）、`:407`（`listLiveRooms`）、`:753` → 一次 GET 最多 **6 条 UPDATE**。
- 客户端 `Lobby.jsx:205` 每 5s 触发一次；`GET /api/challenges` 属读接口却持续写库 → 读扩到写、写锁竞争、binlog 膨胀。

**改动范围**

| 文件 | 改动 |
|---|---|
| `server/src/services/challenges.js` | `listRooms` / `listLiveRooms` **不再调用** `expireStaleRooms()`；改为在查询里用状态谓词（`status='live' AND started_at + time_limit < NOW()`）直接过滤过期房，即"读时判定过期"，零写入 |
| `server/src/services/serverPoller.js` | 新增导出 `expireChallenges()`，由**已有的** 15s 定时器（`serverPoller.js:12` `POLL_INTERVAL_MS = 15_000`，`startPoller` 已在跑）驱动执行过期回收。这是现成的唯一 `setTimeout` 链，不新增第二套定时器 |
| `server/src/routes/challenges.js` | 显式"结束房间"接口仍走原写路径，不受影响 |

**验收口径**

1. MySQL general log 或查询计数器：`GET /api/challenges` 前后 `challenge_rooms` 无任何 UPDATE（当前每次 6 条）。
2. 房到时后**最长 15s 内**被真正回收为终态（定时器驱动），不再是"下次有人 GET 才回收"。
3. 读接口在无人访问时也能回收（起一个定时器窗口，无客户端轮询，验证房状态仍被推进）。
4. 新增 `server/test/challenge-expiry-no-write.test.js`：调用读接口断言 `challenge_rooms` 行内容与 `updated_at` 均未变。
5. 复用现有 `challenge-rounds.test.js` / `challenge-settle.test.js` 的存储过程测试全绿。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 回收延迟从"访问触发"变成"最长 15s" | 15s 窗口对排位/约战业务可接受；房态在读接口里已按谓词过滤，**用户侧不感知延迟** | 恢复 `expireStaleRooms()` 调用点即可（单条 revert） |
| 定时器与请求并发回收同一房 | 过期 UPDATE 本身幂等（按状态谓词），允许双跑 | — |
| `serverPoller` 单点挂掉连带过期回收停摆 | `startPoller` 已有 `inFlight` 保护；过期回收失败只 `console.warn` 不影响主链路 | 拆成独立定时器（次选，成本 +1 个 timer） |

---

### A3（P1）`ranked_profiles` 无索引 + 广播式统计

**问题与证据**

- 表 `ranked_profiles` 的**唯一 DDL 源**在 `server/scripts/migrate.js:1077-1087`（不在 `server/sql/` 目录），除主键 `user_id` 外**无任何索引**。
- 名次统计 `server/src/services/ranked.js:30-33`：`SELECT COUNT(*) ... WHERE matches > 0 AND (rating > ? OR (rating = ? AND wins > ?))` —— 无谓词可用索引 → 全表扫。
- 排行榜 `ranked.js:719-731`：`ORDER BY p.rating DESC, p.wins DESC` → filesort。
- 触发频率：`/api/ranked/state` 每 **2.5s** 随客户端 `Lobby.jsx:849` 拉一次；名次统计挂在 `getProfile()`（`ranked.js:24`）上。

**改动范围**

| 文件 | 改动 |
|---|---|
| `server/sql/055_ranked_profiles_indexes.sql`（新建） | `ranked_profiles` 增加 `KEY idx_rp_rank (rating, wins)`、`KEY idx_rp_matches (matches)`；**必须按 C2 约定写幂等**（`information_schema.statistics` 判断后再 ADD，参照 `sql/053_ranked_match_players_user_index.sql` 的既有做法），并附 down 脚本 |
| `server/scripts/migrate.js:1077-1087` | 建表 DDL 与 055 保持一致（两处都要有索引），否则"全新建库"与"存量库升级"结构不一致 |
| `server/src/services/ranked.js:24-46` | 名次统计改为走索引的范围扫描；必要时引入 **短 TTL 缓存**（名次变化频率低，可缓存 5s） |
| `server/src/services/ranked.js:719-731` | 排行榜确认走 `idx_rp_rank` 消除 filesort |

**验收口径**

1. `EXPLAIN` 两条查询均命中新索引，**无 `Using filesort`**、无全表扫。
2. 造 1 万行 `ranked_profiles` 压测：名次统计 P95 < 20ms。
3. 全新建库（`migrate.js` 从零）与存量库升级（只跑 055）**最终 schema 完全一致**（`SHOW CREATE TABLE` 逐字比对）。
4. 055 可**重复执行不报错**（幂等），中断后重跑能补齐。
5. `npm test` 全绿。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 加索引锁表 | MySQL 8.0.29 加 secondary index 可 `ALGORITHM=INPLACE, LOCK=NONE`（依据见 `docs/kb/evidence/`） | down 脚本 `DROP INDEX` |
| `migrate.js` 建表 DDL 与 055 双写漂移 | CI server job 已有"全新建库"路径，比对两者结构 | 以 055 为准改 `migrate.js` |
| 名次缓存导致名次显示滞后 | TTL 5s，名次本质不实时 | 关缓存开关 |

---

### A4（P1）轮询端点无限流

**问题与证据**

- `server/src/middleware/rateLimit.js` 只导出 7 个限流器：login / register / chat / dm / typing / forgot / emailCode。
- `server/src/app.js:52-72` 挂载的 **`/api/servers`、`/api/members`、`/api/members/presence`、`/api/ranked/state`、`/api/presence`、`/api/config` 全部无限制**。
- `rateLimit.js:13` `skip: () => env.nodeEnv === 'test'` → 测试环境不触发限流，**限流逻辑本身没有 CI 覆盖**。

**改动范围**

| 文件 | 改动 |
|---|---|
| `server/src/middleware/rateLimit.js` | 新增 `serversLimiter` / `membersLimiter` / `rankedStateLimiter` / `presenceLimiter`（`/api/config` 是启动器必拉的低频接口，可只加宽松阈值或不加）。`keyGenerator` 改 `userId \|\| ip`（同设计文档建议），避免同一 NAT 出口互相影响 |
| `server/src/app.js:52-72` | 挂载到对应路由（插在 `:51` 的中间件之后） |
| `esf-launcher/src/components/Lobby.jsx` | 429 已有兜底（`api.cjs:33-75` 对非 2xx 抛 `ApiError`，catch 保留旧数据），**原则上零改动**；只需确认多端点 429 时不出现白屏 |

**验收口径**

1. 新增 `server/test/rate-limit-polling.test.js`：**显式把 `NODE_ENV` 从 `test` 改开**（或给限流器加测试专用开关）验证超限返回 **429 + `code: 'RATE_LIMITED'`**——这是当前 CI 的盲区，必须补上。
2. 阈值必须高于真实轮询频率：`/api/servers` 15s 一次、`/api/ranked/state` 2.5s 一次 → 阈值按 60s 窗口、留 3~5 倍余量取值。
3. 模拟 10 个客户端 × 正常轮询频率 → **0 次 429**（不误伤真实玩家）。
4. 模拟单用户高频刷 → 429，且响应体结构与现有 `RATE_LIMITED` 约定一致。
5. 客户端在 429 时保留旧数据，界面不白屏、不清空大厅列表。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 阈值定太低误伤正常玩家（尤其多设备同账号） | 按 `userId` 计数而非 IP；阈值取轮询频率 5 倍 | 每条限流器独立阈值 + 环境变量覆盖 |
| 多 NAT 出口玩家互相影响 | `keyGenerator: userId \|\| ip` | — |
| 客户端未处理 429 导致功能退化 | `api.cjs` 已有 `ApiError` 路径；验收第 5 条覆盖 | 客户端侧补 catch（若验收暴露问题） |

---

### A5（P1）成员名册按 id 截断 500

**问题与证据**

- `server/src/routes/members.js:51` 与 `:185`：`ORDER BY u.id ASC LIMIT 500`。
- 后果：**id 大于 500 的成员在成员名册与在线状态里永久缺席**（不是"只显示前 500 个"，而是"只有最早注册的 500 人能看到"）。`MemberSidebar.jsx:330-370` 的 800ms presence 轮询同样受影响。

**改动范围**

| 文件 | 改动 |
|---|---|
| `server/src/routes/members.js` | 改为游标分页（`?cursor=<lastId>&limit=`）或按 `updated_at DESC` 排序 + 总量返回；`/members/presence` 同步改（它目前也是 `LIMIT 500`，且是 800ms 高频轮询） |
| `esf-launcher/src/components/MemberSidebar.jsx` | 对接分页（滚动加载或"显示更多"），保留现有 UI 形态 |

**验收口径**

1. 造 501+ 个账号，第 501 号账号**能出现在名册里**（当前必然缺席）。
2. `/api/members` 与 `/api/members/presence` 的返回契约变化有文档与测试覆盖；`/members/presence` 的响应体积不因分页而暴涨。
3. 客户端滚动加载到底部不卡顿（800ms 轮询与分页不互相打架）。
4. `npm test` 全绿。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 客户端改造引入 UI 回归 | 保留 `limit=500` 的旧行为作为默认参数，服务端先兼容上线 | 服务端回退 + 客户端回退（两端分开发） |
| 名册体积随人数增长 | presence 接口继续只返状态字段（`members.js:185` 已经是这个形态） | — |

---

## 批次 B：写入一致性与事务边界

> 主题：当前通用事务只以局部函数形式存在于 `challenges.js`（未导出），其他服务各自手写 `q()` 多语句，**多条写之间没有原子性**。

### B1（P1）多语句写入未包事务（覆盖面最大）

**问题与证据（逐点）**

| 位置 | 问题 |
|---|---|
| `server/src/routes/admin.js:443-448` | `UPDATE users SET role/status` 与 `UPDATE users SET token_version` **分两条写** → 中间窗口里旧 JWT 仍有效（**提权窗口**：已降级/封禁的账号在两条语句之间仍可继续调接口） |
| `server/src/routes/admin.js:666/669` | owner 转移两条独立写（自己降 admin + 对方升 owner）→ 中途失败产生**零 owner 或双 owner** |
| `server/src/services/economy.js:42-56` | 余额 `UPDATE wallets` 与流水 `INSERT coin_transactions` 分开 → 中途失败出现**余额到账但无流水**（或反之） |
| `server/src/services/moderation.js:135-166` | `sanctionUser` 三段写（处罚记录 `:144` + 用户状态与 token_version `:157` + 审计 `:162`）→ 中途失败留下**已封禁但无处罚记录**（审计缺失） |
| `server/src/routes/me.js:115` | `PATCH /me` 多段写（昵称 → 头像 → 密码）→ 中途失败**部分生效** |
| `server/src/routes/auth.js:571-608` | 见 B4 |

**改动范围**

| 文件 | 改动 |
|---|---|
| `server/src/db.js` | 导出**公共** `withTransaction(fn)`（从 `services/challenges.js` 现有局部实现提升、迁到 `db.js`），统一 `conn` 获取/提交/回滚/release；`challenges.js` 改为引用公共实现（行为不变） |
| `server/src/routes/admin.js:443-448` | 角色/状态与 `token_version` **合并进一条 UPDATE**（单语句原子），或包进事务 |
| `server/src/routes/admin.js:666-669` | owner 转移包进一个事务 + 行锁（`SELECT ... FOR UPDATE` 锁住相关账号），保证"恰好一个 owner" |
| `server/src/services/economy.js:42-56` | 余额与流水放进同一事务 |
| `server/src/services/moderation.js:135-166` | 三段写放进同一事务 |
| `server/src/routes/me.js:115` | 多段写放进同一事务（注意与 `duplicateConflict` 唯一索引兜底的交互，`:161-170`） |

**验收口径**

1. 每处都补**故障注入测试**：在第二条语句处注入异常 → 断言第一条**未落库**（回滚生效）。
2. admin 提权窗口：并发请求在降级提交前后压测，断言**降级后旧 JWT 立即失效**（token_version 与 role 同事务生效）。
3. owner 转移：故障注入下断言线上**始终恰好 1 个 owner**；并发转移请求下同样恰好 1 个。
4. economy：故障注入下断言**余额与流水同时变或同时不变**。
5. 现有全部结算 / 排位 / 约战测试（`ranked-settle` / `challenge-rounds` / `challenge-settle`）全绿。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 事务持有时间变长 → 行锁更久 | 事务内**只放写操作**，不塞外部调用（不发 HTTP、不做慢查询） | 单点 revert |
| 公共 `withTransaction` 改动波及面大 | 保留 `challenges.js` 现有行为等价，逐个调用方迁移，每迁一个跑一次全量测试 | 逐点 revert |
| 唯一索引冲突与事务交互（`me.js` 昵称） | 保持 `duplicateConflict` 在事务内抛错 → 整体回滚，语义不变 | — |

---

### B2（P1）`settleFromClient` 持事务连接再取池连接

**问题与证据**

- `server/src/services/ranked.js:660-712` `settleFromClient`：`pool.getConnection()` → `beginTransaction` → `:684`（已结算分支）与 `:706`（正常分支）调用 `getMatch(matchId, ...)`，而 `getMatch` 走池连接 `q()`。
- 结果：**同一时刻占用 2 个池连接**（1 个事务连接 + 1 个新取的池连接），而 `db.js:18` 池上限 10 → 并发补交结算时连接被成倍放大，可能自锁。
- 对照：`finishMatch`（`:656-657`）已修好，先 `release` 再 `getMatch`。

**改动范围**

| 文件 | 改动 |
|---|---|
| `server/src/services/ranked.js:660-712` | 把 `getMatch` 移到**事务提交并 release 之后**再调用（与 `finishMatch` 对齐）；`:684` 的 `alreadySettled` 分支改为 rollback/release 后再取详情 |

**验收口径**

1. 新增测试：并发 10 路 `settleFromClient` → 断言**池内同时在用连接数 ≤ 结算并发数**（不翻倍），无 `ER_LOCK_DEADLOCK` / 排队超时。
2. 结算结果与现有 `ranked-settle.test.js` 期望一致（评分、金币、elo 口径不变）。
3. 幂等语义不变：重复补交返回 `alreadySettled: true` 且不重复扣加。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 提交后再取详情，详情可能已是终态之外的中间态 | 结算过程本身在事务内已完成，提交后取到的就是终态 | 单点 revert |
| 移动后 `getMatch` 读到的数据与事务内不同 | 结算过程是单事务原子完成的，不存在中间态 | — |

---

### B3（P1）moderation 撤销处罚时 `token_version` 重复自增

**问题与证据**

- `server/src/services/moderation.js:261-262`：
  ```
  await q('UPDATE users SET status = ?, token_version = token_version + 1 WHERE id = ?', ['active', row.user_id]);
  await q('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [row.user_id]);
  ```
  → `token_version` **一次自增 2**，而 `moderation.js:157`（封禁路径）只自增 1。语义不一致：撤销封禁时旧 JWT 多失效一轮，且版本号跳跃。

**改动范围**

| 文件 | 改动 |
|---|---|
| `server/src/services/moderation.js:255-265` | 删掉 `:262` 的重复自增；同时把 `:261` 与处罚记录更新（`:256-259`）放进**同一事务**（与 B1 的事务约定一致） |

**验收口径**

1. 断言：撤销一次 ban 后 `token_version` **恰好 +1**（当前是 +2）。
2. 撤销后旧 JWT 立即失效、新 JWT 有效。
3. 与 `moderation.js:157` 的封禁路径行为对齐（封禁 +1 / 撤销 +1）。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 已发出去的多失效一轮 JWT 无影响（本来就该失效） | 多失效一轮只会更严格，不会更松 | 单条 revert |

---

### B4（P1）`/forgot/reset` 令牌可重放

**问题与证据**

- `server/src/routes/auth.js:571-608`：校验 token 存在且 `used_at IS NULL`（`:585-588`）→ 更新密码（`:594-600`）→ 再把 token 标记已用（`:601`、`:603`）。
- 竞态：两个并发 `/forgot/reset` 请求可**同时通过 `used_at IS NULL` 的校验**（校验与标记之间没有原子性）→ 令牌被使用两次。虽然 `:603` 的兜底 UPDATE 会把该用户所有未用 token 置为已用，但**两次密码改写都已发生**，后写覆盖前写。
- 另注：`forgotLimiter`（`rateLimit.js:53`）限的是"忘记密码三步共 5 次/10 分钟"，不解决并发重放。

**改动范围**

| 文件 | 改动 |
|---|---|
| `server/src/routes/auth.js:571-608` | 用**原子消费**替代"先查后改"：单条 `UPDATE password_reset_tokens SET used_at = NOW() WHERE id = ? AND used_at IS NULL` + `affectedRows === 1` 判定，或在事务内 `SELECT ... FOR UPDATE`；通过后才改密码 |
| `server/src/db.js` | 复用 B1 的公共 `withTransaction` |

**验收口径**

1. 新增测试：同一 token **并发**提交 2 次 → **恰好 1 次 200、1 次 400/409**；最终密码等于成功那次的值。
2. 单次重放（同 token 第二次）→ 400（当前也返回 400，但靠 `:603` 兜底而非原子消费，需确保语义由新机制保证）。
3. 过期 token、已用 token 行为不变。
4. 忘记密码三步的既有流程（`auth.js` 全流程）不退化。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| `affectedRows` 语义在 MySQL 与 CI 版本不一致 | 用 `UPDATE ... WHERE used_at IS NULL` 的 `affectedRows` + 显式断言在 CI MySQL 8 上验证 | 退回 `SELECT ... FOR UPDATE` 事务方案 |

---

## 批次 C：发布与运维可控性、插件信任边界

> 主题：把"发版 = 全停 + 不可回滚 + 凭据裸奔"改成可控流程；把插件从"默认放行"改成"默认拒绝但可观测"。

### C1（P1）发版全停、无维护模式

**问题与证据**

- `scripts/release.ps1:392-425`：备份源码 zip → `:405` `Stop-Process` 停 API → 覆盖文件 → `npm install` → `:425` 跑 `migrate.js` → 重启。**全程无服务**，停机窗口 = install + migrate 的实际耗时。
- `server/src/env.js:50` 有 `maintenance` 开关，`server/src/routes/config.js:49-51` 只把它**下发给客户端**（提示语），**服务端没有任何拦截**；`server/src/routes/admin.js:698-699` 有维护开关的管理接口，但同样只影响下发。
- 客户端 `Lobby.jsx` 会看到维护提示，但**接口照常可用**（旧连接仍能读写数据）。

**改动范围**

| 文件 | 改动 |
|---|---|
| `server/src/middleware/`（新建 `maintenance.js`） | 维护模式下对写接口与重查询接口返回 **503 + `code: 'MAINTENANCE'`**；`/api/health` 与 `/api/config` 放行（客户端需要拿到维护文案） |
| `server/src/app.js:52-72` | 挂载维护中间件 |
| `scripts/release.ps1:392-425` | 停服前**先开维护模式**（写平台配置 / 或置环境），迁移与 install 完成后再关；停机窗口只保留"真正需要停的部分" |
| `docs/kb/decision/maintenance-channel.md` | 区分"114 运维通道"与"平台维护模式"两者语义，并更新操作手册 |

**验收口径**

1. 开启维护后：`/api/servers`、`/api/ranked/state` 等返回 503 `MAINTENANCE`；`/api/health`、`/api/config` 返回 200。
2. 客户端在维护期显示维护文案且**不发写请求**（`Lobby.jsx` 现有提示路径可复用）。
3. 发版演练：迁移耗时 X 秒时，**对客户端可见的停机窗口 < X/2**（维护模式覆盖了 install+migrate 段）。
4. 维护开关失效/忘记关闭时**有兜底**（TTL 自动过期，如 30 分钟未关自动放行）——防止"开维护开忘了"导致线上永久 503。
5. `docs/kb/decision/maintenance-channel.md` 已同步（KB 与实现不打架）。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 维护模式误开导致玩家进不去 | TTL 自动过期 + 明确开关位置 + 回滚即关 | 关开关立即恢复（有 TTL 兜底） |
| 维护中仍有客户端写入 | 中间件对写接口强制 503 | — |
| 与 114 运维通道混淆 | KB 页面明确区分；代码里维护模式是**平台 API 层**，运维队列是**游戏服层** | — |

---

### C2（P1）回滚不回滚数据库

**问题与证据**

- `scripts/release.ps1:435-442`：回滚只 `Expand-Archive $backupPath` **还原源码 zip**（`:440`），**不含数据库/迁移回滚**。
- `server/scripts/migrate.js:758-769`：每次 migrate 都对存储过程做 **DROP + CREATE** → 回滚后**旧代码跑新过程**，行为可能已被改写（发 2 已经踩过同类坑：`sql/042` 的 `b.` 别名错误是 migrate 内联副本最后生效）。
- `server/sql/procedures/*.sql` 每次 migrate 重建，不进 `schema_migrations` → 没有版本可回滚。

**改动范围**

| 文件 | 改动 |
|---|---|
| `server/scripts/migrate.js` | 迁移登记表扩展：存储过程也登记**内容哈希**；内容未变则**不重建**（消除"每次 migrate 都 DROP+CREATE"）；内容变了则重建并记录版本 |
| `server/sql/*.sql` | 每个新迁移配套 **down 脚本**（`server/sql/down/0XX_*.down.sql`），并在 C2 的发版脚本里串联 |
| `scripts/release.ps1:435-442` | 回滚增加数据库分支：① 有 down 脚本则按序回滚；② 无 down 脚本但有变更则**从发版前 DB 备份恢复**；③ 恢复前**必须先确认恢复点**并留二次备份 |
| `scripts/release.ps1`（发版前） | 新增**发版前 DB 备份**步骤（`mysqldump`），备份路径与源码备份同级，写明保留期 |
| `server/sql/055_*.sql`（A3 产出） | 必须按本约定写幂等 + 带 down 脚本 —— **这是 A 批上线的硬前置** |

**验收口径**

1. **回滚演练**（本地或预发）：发版 → 制造迁移后故障 → 回滚 → `SHOW CREATE TABLE` 与发版前**逐字一致**；`schema_migrations` 与 `schema_procedures` 状态一致。
2. 存储过程内容未变时，重复 migrate **不发生 DROP+CREATE**（用 `SHOW CREATE PROCEDURE` 的创建时间/`information_schema` 佐证）。
3. 回滚脚本在"源码回滚成功但 DB 回滚失败"时**明确报错并停止**，不吞掉。
4. DB 备份文件存在、可校验（记录 sha256），且恢复步骤在 runbook 里写死命令。
5. `docs/kb/decision/migration.md` 同步（KB 与实现一致，AGENTS.md 要求）。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 存储过程"不重建"策略让热修不生效 | 登记**内容哈希**，内容变必重建 | 手动 `--force` 路径保留 |
| DB 恢复耗时远超预期 | 只在有 DB 变更时恢复；平时走 down 脚本 | 保留源码回滚为第一手段 |
| 备份占磁盘 | 保留期与清理策略写入脚本 | — |
| down 脚本写错导致数据丢失 | down 脚本默认**只回滚结构、不删数据**；删数据的迁移单独标注并人工确认 | 保留发版前备份兜底 |

---

### C3（P1）远程运维队列无租约回收

**问题与证据**

- `server/src/routes/ops.js:71-83`：claim 只 `WHERE status = 'pending'`（`:73`），置 `running` 后（`:81`）**没有超时复位机制**。
- `server/sql/013_ops_jobs.sql:9`：`status ENUM('pending','running','done','failed')` —— **没有 `timeout` 态**。
- 后果：agent 领到任务后崩溃/断网 → 该任务永远 `running`，队列被"吃掉"，后续任务被这条卡住（`ORDER BY id LIMIT 1` 只取 pending，但运维侧看到的队列是坏的）。

**改动范围**

| 文件 | 改动 |
|---|---|
| `server/sql/056_ops_jobs_timeout.sql`（新建，编号随 A/B 占用情况定） | `ops_jobs.status` ENUM 增加 `timeout`；加 `claimed_at` 超时判定用的索引（`KEY idx_ops_claimed (status, claimed_at)`） |
| `server/src/routes/ops.js:71-83` | claim 前先把"超时的 running"回收为 `pending`（或标记 `timeout` 并允许重新入队）；用**租约**语义：`claimed_at + timeout_sec < NOW()` 即视为过期 |
| `server/src/routes/ops.js`（回传侧） | 明确"回传结果时若任务已被回收"如何处理（拒绝过期 agent 的回传，避免双写） |
| `docs/kb/decision/maintenance-channel.md` / `docs/kb/pattern/remote-ops.md` | 补租约语义与超时口径 |

**验收口径**

1. 造一个 `running` 且 `claimed_at` 超时的任务 → agent 再次 claim 时该任务**被回收并可重新执行**。
2. `status` 出现 `timeout` 值，且 `ops` 列表接口（`ops.js:155`）能展示。
3. 未超时的 `running` 任务**不会**被误回收（租约未到期）。
4. 过期 agent 回传结果被拒绝，不会把已重跑的任务状态覆盖。
5. ENUM 变更在 MySQL 8.0.29 上可在线执行（`ALGORITHM=INPLACE`），且有 down 脚本。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 误回收正在执行的长任务 | 租约时长必须 > 任务 `timeout_sec`（`ops_jobs.timeout_sec` 默认 120），回收阈值按 `claimed_at + timeout_sec * 2` 取 | down 脚本删 `timeout` 枚举值与索引 |
| 双写（回收后原 agent 又回来回传） | 回传侧校验任务当前状态与 claim 代次 | — |

---

### C4（P1）插件锁服 fail-open 默认放行

**问题与证据**

- `amxx/esf_ranked_lock.sma:66`：`g_pcFailOpen = register_cvar("ranked_fail_open", "1")` → **默认放行**（DB 不可用时排位服不拦人）。
- `amxx/esf_platform_auth.sma:72`：`g_pcFailOpen = register_cvar("platform_fail_open", "1")` → 同上，且注释写明"避免锁死服务器"。
- 触发点：`esf_ranked_lock.sma:169/218/241/298/323` —— DB 不可用即 `log_amx` 后放行，**平台身份校验失效**（未认证/封禁用户可进入）。
- 插件自己**已有**"该服是否有进行中对局"的数据（`esf_ranked_lock.sma:182-190` 的 `has_match` 子查询同时查 `ranked_matches` 与 `challenge_rooms`），说明失败时并非完全无信息可用。

**改动范围**

| 文件 | 改动 |
|---|---|
| `amxx/esf_ranked_lock.sma:66` | 默认改为 `ranked_fail_open "0"`（默认拒绝），并**保留 cvar 应急覆盖**（运维可临时改回 1） |
| `amxx/esf_platform_auth.sma:72` | 同上（默认拒绝） |
| `amxx/esf_ranked_lock.sma`（失败分支） | 失败时**降级但不放行**：用已有的"是否有进行中对局"数据决定"允许无平台身份进普通服、但拒绝进排位/约战房"；错误码沿用 `LOCK_DB_UNAVAILABLE` |
| `amxx/esf_platform_auth.sma`（失败分支） | 失败时明确区分"平台不可用"与"身份不合法"，日志与心跳体现 |
| `amxx/*.sma` + `scripts/publish-amxx.ps1` | 插件版本号 +1；`env.js` 的 `AMXX_EXPECTED_*` 期望值同步；发布走 AMXX 独立管线（与 server bundle **不同步发**） |
| `docs/kb/decision/amxx-plugins.md` | 记录默认翻转的决定与应急开关 |

**验收口径**

1. 断开平台 API → 排位服**拒绝**进入（默认配置下），错误码 `LOCK_DB_UNAVAILABLE`；显式设 `ranked_fail_open 1` 时恢复放行（应急通道可用）。
2. 普通公开服（非排位/约战）在平台不可用时**仍可进入**（不因为平台故障锁死整台服）。
3. 插件心跳上报到 `amxx_builds`，`AMXX_EXPECTED_*` 不 drift（`docs/kb/current-state.md` 现有机制）。
4. **依赖 C6**：`.sma` 行为测试覆盖"DB 不可用 → 拒绝"与"DB 不可用 → 公开服放行"两条路径。
5. 灰度：先在 114 一台（`fcx-1v1-1`）发布观察，再推另一台。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 平台 API 故障期间玩家进不去（体感变差） | 降级分级（公开服放行、排位房拒绝）；公告与 runbook | cvar 改回 1（改完无需重编，AMXX cvar 运行时可改）；或回滚插件版本 |
| 平台 API 抖动被误判为"故障" | 加"最近 N 秒成功心跳"作为健康判定，避免瞬时抖动误伤 | 阈值调大 |
| 插件与服务端版本期望不同步 | `AMXX_EXPECTED_*` + 心跳 drift 检测（现成） | — |

---

### C5（P1）凭据明文落 `%TEMP%`

**问题与证据**

- `scripts/release.ps1:18-20`（脚本头注释）：明文规定密码放在 `%TEMP%\esf-newbox.pwd`、`%TEMP%\esf-jump\esfops.pwd`；`:492` 附近读取这些文件。
- `docs/kb/environment/accounts-secrets.md:27` **仍把 `%TEMP%` 明文文件列为规定存放位置**（KB 与现实一致，但这条规则本身就是要整改的对象）。
- 风险：`%TEMP%` 明文文件会被其它进程/其它人读取，且没有生命周期管理。

**改动范围**

| 文件 | 改动 |
|---|---|
| `scripts/release.ps1` | 密码来源改为**受控读取**：优先 Windows 凭据/受 ACL 保护的文件；临时文件用完**立即删除**（`finally` 里 `Remove-Item`）；不再把路径写死在脚本头注释 |
| `scripts/publish-amxx.ps1:8/73-77` | 同样检查明文凭据路径（若涉及） |
| `docs/kb/environment/accounts-secrets.md:27` | **删除**"%TEMP% 明文文件是规定存放位置"的表述，改为指向受控位置（AGENTS.md：被取代的内容直接删掉，不留过期数字） |
| `docs/kb/log.md` | 追加一行（KB 规则：实质变更要记 log） |

**验收口径**

1. 全仓 grep `%TEMP%` 下不再有明文凭据文件路径的硬编码规定（脚本注释与 KB 均清）。
2. 发布脚本执行完毕后 `%TEMP%` 下不残留凭据文件（`finally` 清理有测试/演练证明）。
3. KB `accounts-secrets.md` 不再出现明文路径规定，且**未写入任何密码明文**（AGENTS.md 硬规则）。
4. **本条只做位置整改，不做密码轮换**（T2 已拍板切掉）。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 凭据路径变更导致发版脚本读不到密码 | 提供"显式传参"与"受控文件"两条路径；失败时报清晰错误而非静默 | 保留旧路径作为 fallback（带 deprecation 警告） |
| 清理逻辑误删用户文件 | 只删脚本自己创建的、路径在 `%TEMP%` 下的具体文件名 | — |

---

### C6（场景 1）`.sma` 运行时行为验证

**问题与证据（需修正评审原文）**

- **已具备**：存储过程级行为测试齐全（`server/test/challenge-settle.test.js:63/70/77`、`ranked-settle.test.js:217/288/292`、`challenge-rounds.test.js:150/212/216`），CI server job 跑 MySQL 8 service + migrate + 全量 test（`ci.yml:28-45`）。
- **缺口**：现有 `server/test/amxx-*.test.js` 只是对 `.sma` 源码做**正则断言**（"某行存在/某 cvar 默认值是 X"），**不验证运行时行为**。C4 把 fail-open 默认翻转会直接改运行时行为，正则断言**挡不住**逻辑回归。

**改动范围**

| 文件 | 改动 |
|---|---|
| `server/test/amxx-*.test.js` | 保留现有正则断言作为"结构守门"，**新增行为级测试**：把 `.sma` 里可抽出的**纯判定逻辑**（如"DB 不可用时的放行/拒绝决策"）抽成可被 Node 执行的等价逻辑表，断言各输入组合下的决策与错误码 |
| `amxx/esf_ranked_lock.sma` / `esf_platform_auth.sma` | 把失败分支的决策逻辑**收敛成单一可测试的判定函数**（便于两侧对齐断言） |
| `.github/workflows/ci.yml` | 新增/扩展 job 跑 `.sma` 行为测试（与现有 server job 并行） |

**验收口径**

1. `.sma` 行为测试覆盖：DB 不可用 / DB 可用但无对局 / DB 可用且有排位对局 / DB 可用且有约战房 —— 四类输入下的**放行与拒绝决策 + 错误码**全部被断言。
2. 测试**真的会因为逻辑写错而失败**（用"故意改错判定"的方式反证，不是只跑绿）。
3. CI 新 job 必跑。
4. 覆盖 C4 的两条关键路径（平台故障时排位房拒绝、公开服放行）。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 抽逻辑改 `.sma` 主体 → 引入 Pawn 侧缺陷 | 抽取范围限定在**纯判定分支**，不碰协议与数据库交互；改完必须在 114 实机验证（插件编译 + 心跳 + 行为） | revert `.sma` 改动，测试保留为"待实现" |
| 行为测试与 `.sma` 实现漂移（测的是副本不是真代码） | 测试数据表**由 `.sma` 源码生成或同源**，避免两份手抄 | 在测试里标注来源行号，review 时核对 |

---

### C7（场景 3）版本闸门

**问题与证据**

- `server/src/env.js:51` `minLauncherVersion` → `server/src/routes/config.js:51` 下发给客户端，但**客户端从未读取**（`esf-launcher/main.cjs` 与 `api.cjs` 中无该字段的使用）→ 该配置是**死配置**。
- 启动器**无游戏构建指纹**：`esf-launcher/main.cjs` 的 `detectEngineCfg` 只做**存在性判断**，不读游戏构建版本 → 无法判断玩家手上的游戏文件是否与平台兼容。
- 后果：平台升级后旧启动器/旧游戏文件不会被拦下，问题以"进不去/表现异常"的形式暴露。

**改动范围**

| 文件 | 改动 |
|---|---|
| `esf-launcher/main.cjs`（启动器版本号来源） | 暴露启动器自身版本（与 `package.json` 版本一致） |
| `esf-launcher/api.cjs` / `main.cjs` | 读取 `/api/config` 的 `minLauncherVersion`，与自身版本比较；**低于门槛时**给出明确"请升级启动器"提示并阻断进入游戏（不阻断浏览大厅） |
| `esf-launcher/main.cjs`（`detectEngineCfg` 附近） | 生成**游戏构建指纹**：读游戏目录内引擎/游戏版本标识（如 `engine.cfg` 旁的版本文件或资源版本字段），计算短哈希，与平台下发的期望值比对 |
| `server/src/routes/config.js` | 下发期望的游戏构建指纹（与 C1 的维护文案复用同一提示通道） |
| `docs/kb/decision/launch-compat.md` | 记录闸门口径与提示文案 |

**验收口径**

1. 客户端版本低于 `minLauncherVersion` → 明确升级提示，且**无法进入游戏**（大厅浏览不受影响）。
2. 游戏构建指纹不匹配 → 明确"游戏文件版本不匹配，请更新游戏文件"提示。
3. 两者都匹配 → 正常进入，无额外等待（不引入明显启动延迟）。
4. 指纹不匹配时的**降级路径**明确：不能把玩家卡死在无法进任何服务器的状态（至少给出可复制的诊断信息）。

**风险与回滚**

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 指纹算法随游戏更新频繁变化 → 误拦正常玩家 | 指纹取稳定标识；支持"平台侧未下发期望值 → 不校验" | 平台侧不下发期望指纹即关闭该校验 |
| 闸门误伤全部玩家（版本口径错） | 灰度：先只提示不阻断，观察命中率再开阻断 | 开关关闭阻断 |
| 客户端改动引入启动流程回归 | 客户端有既有测试与验收清单（`docs/FA2-ACCEPTANCE-RUNBOOK.md`、`docs/GAME-ACCEPTANCE-RUNBOOK.md`） | revert |

---

## 3. 发版节奏与迁移编号约定

**当前事实**：发 1 / 发 2 / 发 3 已合入 `main`（`8fd89fa`），**2026-12-10 00:03 已上线，2026-12-11 随 main 推送 origin 并打 tag `v0.6.67`**。本计划的 A/B/C 三批因此**排在发 1/2/3 之后**，理由：

1. **迁移编号不能撞车**：发 1/2/3 占用 `053`（`ranked_match_players` 索引）与 `054`（`users.game_name` 唯一索引）。本计划新增迁移从 **`055` 起**（A3 = 055；C3 = 056；B 批若确需迁移则 057）。迁移编号一旦与线上登记错位，`migrate.js` 的核对式 baseline（发 1 的成果）会直接报错中止。
2. **回滚路径不能叠加**：发 1/2/3 已于 2026-12-10 上线，而本计划的 C2（回滚含数据库）还没做。若把本批改动与发 1/2/3 的上线混在同一窗口，一旦出问题需要同时回滚"已上线的老变更"与"新变更"，数据库侧没有可逆依据。
3. **存储过程重建的耦合**：发 2 把三个存储过程搬到了 `server/sql/procedures/` 并改为每次 migrate 重建。C2 要把"内容未变则不重建"落地，**必须等发 2 的过程定义先上线**，否则改的是一份还没部署过的副本。

**建议窗口顺序**：

| 顺序 | 内容 | 说明 |
|---|---|---|
| 1 | 发 1 / 2 / 3 | **已于 2026-12-10 上线**（2026-12-11 打 tag `v0.6.67`）；已有验收清单：`docs/FA2-ACCEPTANCE-RUNBOOK.md` |
| 2 | **A 批**（055 + 代码） | 纯性能与稳定性，行为不变，可与发 1/2/3 后的下一个窗口同发；**055 必须先按 C2 约定写好幂等 + down 脚本** |
| 3 | **B 批** | 涉及资金与权限，建议独立窗口 + 故障注入测试全绿后再发；发版前检查 `owner` 唯一性、`token_version` 一致性 |
| 4 | **C 批** | C1/C2/C5 改发版脚本本身 → **先用现有脚本发 A/B，再改脚本**，避免"用未验证的脚本发自己"；C4/C6 走 AMXX 独立管线（`scripts/publish-amxx.ps1`），与服务端 bundle **不同步发**，且 114 上先单机灰度 |

**迁移与回滚的通用约定（C2 确立，A/B/C 共用）**：

- 新迁移编号顺延，**不得复用**已登记编号。
- 每个迁移必须**幂等**（重复执行不报错、中断后重跑能补齐）。
- 每个迁移必须配 **down 脚本**，down 默认只回滚结构不删数据；删数据的迁移单独标注。
- 存储过程纳入版本登记（内容哈希），内容未变不重建。

---

## 4. 全局风险与回滚策略

| 维度 | 策略 |
|---|---|
| **代码回滚** | 每批一个独立分支 + 独立 PR；批次内条目尽量**可单独 revert**（A 批 5 条互相独立；B 批 B3/B4 可独立；C 批 C1/C2/C5 动发版脚本，须一起回滚） |
| **数据库回滚** | 见 C2：down 脚本优先，无 down 则用发版前 `mysqldump` 备份恢复；恢复前必须确认恢复点并留二次备份 |
| **功能开关** | 优先用环境变量开关实现"不发版关闭"：A1 缓存 `SERVERS_CACHE_MS`、A4 限流阈值、A3 名次缓存、C7 指纹校验（平台侧不下发期望值即关闭） |
| **灰度** | 服务端：先单机 / 先小流量；AMXX：先 114 的 `fcx-1v1-1`，观察心跳与行为再推另一台 |
| **观测** | A 批落地后必须能在日志/指标里看到：单请求查询数、缓存命中率、429 次数、DB_BUSY 次数 —— C 批的决策（尤其 C4 翻转 fail-open）依赖这些数据 |
| **KB 同步** | 每批落地后按 AGENTS.md 更新对应 KB 页面（`current-state.md` / `migration.md` / `decision/*`）并追加 `log.md`；被取代的旧数字**直接删**，不留过期值 |

## 5. 验收清单（勾选式，跨批汇总）

**通用**
- [ ] `server` 全量 `npm test` 绿（基线 177 项 → 新增后逐批递增）
- [ ] CI 全绿（server job 含 MySQL 8 + migrate + test；C6 新增 `.sma` 行为 job）
- [ ] 新增测试均已进 `package.json` 的 `test` 脚本
- [ ] 写路径条目均有**故障注入测试**
- [ ] KB 页面与 `log.md` 已同步，无过期数字残留

**A 批**
- [ ] `GET /api/servers` 单请求查询数 ≤ 8（最坏态）
- [ ] `GET /api/challenges` 零写入
- [ ] 过期房回收 ≤ 15s，且无人访问时也回收
- [ ] `ranked_profiles` 名次/排行榜 `EXPLAIN` 无 filesort、全表扫
- [ ] 新建库与存量升级后 `ranked_profiles` 结构逐字一致
- [ ] 轮询端点超限返回 429 `RATE_LIMITED`（CI 有覆盖）
- [ ] 第 501 号成员出现在名册中

**B 批**
- [ ] 提权窗口消失（降级后旧 JWT 立即失效）
- [ ] 任意时刻恰好 1 个 owner
- [ ] 余额与流水同生共死
- [ ] `settleFromClient` 不再同时占用 2 个池连接
- [ ] 撤销 ban 时 `token_version` 恰好 +1
- [ ] 重置令牌并发提交只有 1 次成功

**C 批**
- [ ] 维护模式：写接口 503 `MAINTENANCE`，health/config 200，TTL 自动兜底
- [ ] 回滚演练后 schema 与发版前逐字一致
- [ ] 存储过程内容未变时不再 DROP+CREATE
- [ ] 超时的 `running` 任务可被回收重跑，过期 agent 回传被拒
- [ ] 插件默认 fail-closed，公开服仍可进，cvar 应急通道可用
- [ ] `.sma` 行为测试覆盖四类输入决策，且"故意写错"能被抓到
- [ ] `%TEMP%` 无凭据残留，KB 不再规定明文路径
- [ ] 客户端版本/游戏指纹不匹配时给出明确提示且可恢复