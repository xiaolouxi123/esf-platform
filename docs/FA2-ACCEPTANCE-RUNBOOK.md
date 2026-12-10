# 发 2 真人验收清单（排位结算统一 + 约战回合统一）

> 批次：**发 2**（架构评审第一批 5 条里的方案 B + 方案 C）
> 状态：**发 2 已于 2026-12-10 上线**（与发 1、发 3 同批，服务端 bundle 部署，migrate 退出码 0，跑后核对通过）；**下文的真人验收部分仍待用户本人操作**（排位押中一次、约战 BO3 打到第 2/3 局）
> 依据：`docs/kb/decision/ranked-challenge.md`（结算口径）、`docs/kb/debugging/known-issues.md` 第 12/13 条
> 配套测试：`server/test/ranked-settle.test.js`（7 项）、`server/test/challenge-rounds.test.js`（8 项）

本文件是**给人照做的**验收清单：每一步都写明「看什么」「期望什么」。
本地能自动验的都写进 `server/test/` 了；真人才能验的（真实对局、真实下注、真实计时）在这里。

---

## 0. 这一批到底改了什么

### 0.1 两条行为变更（必须写进发版说明）

| # | 变更 | 影响面 |
|---|---|---|
| **B** | **排位结算统一到存储过程 `settle_ranked_match`**。管理员手动结算（`POST /api/ranked/finish`）以前走 JS 里写死的 `+25 / -20`，现在和插件结算走同一个过程：动态 Elo（K=40/24/16/8）、24 小时内重复对手惩罚（倍率 1.00/0.60/0.30/0.00）、AFK 规则（掉线判负 -30、被掉线方战胜 +10）。 | 所有**由管理员手动结算**的排位赛，分数与胜率都会变；插件结算的**打分公式不变**（一直就是这个过程），但插件路径的实际结果因为 0.2 那处缺陷修复，从「报错 / 半结算」变成**正常结算**。历史数据不动。 |
| **C** | **约战每局重新计时**。`report_challenge_round` 在「本局没打满 BO3」时，除了 `round_no + 1`，还会把 `started_at` 重置为当前时间。`time_limit_sec`（默认 900 = 15 分钟）是**单局**上限；以前每局结束后 `started_at` 被置空/不刷新，BO3 的第 2、3 局可能还在打就被超时清理误关房间。 | 约战 BO3 的房间超时清理行为；插件路径同样生效（插件在 `amxx/test_ranked.sma:911` 调的就是这个过程）。**只有「本局没打满、还要继续下一局」时才重置**；打满收房的那一局不重置（见 C-7）。 |

### 0.2 一条已确认的线上缺陷（本次顺带修掉）

`settle_ranked_match` 里写 `ranked_win` 金币流水的那条 INSERT，用了**不存在的别名**：

```sql
-- 错的（发 2 前的仓库版本，也是 migrate.js 内联版本）
INSERT INTO coin_transactions (user_id, amount, reason)
  SELECT user_id, FLOOR(amount * total_pool * 0.95 / winning_pool), 'ranked_win'
    FROM ranked_bets WHERE b.match_id = p_match_id AND b.settled = 0 AND b.team = p_winner;
--                                                        ↑ FROM ranked_bets 没有别名 b
```

只要**有人押中**（赢家池 > 0）就报 `ER_BAD_FIELD_ERROR: Unknown column 'b.match_id'`，整场结算回滚。
插件调这个过程时是 autocommit，**前面的语句可能已经落库**（比赛已置 finished、分数已改），流水却没写。

`sql/procedures/settle_ranked_match.sql` 里只删掉了这三个多余别名，其余与原内联版本逐字一致
（写法与 `sql/039_ranked_settle_idempotent.sql` 的正确版相同）。**发 2 上线后这个过程每次 migrate 都会重建**，所以修复随之生效。

> 这条缺陷线上到底存不存在，要用第 1 节的核查语句确认（`SHOW CREATE PROCEDURE` 里看有没有 `b.`）。
> 如果线上也带 `b.`，那就是一次真实的线上缺陷修复，必须写进发版说明。

### 0.3 结构性改动（不影响玩家）

- 三个存储过程的**唯一权威副本**挪到 `server/sql/procedures/`，每次 `migrate` 都重建（DROP + CREATE），
  **不登记进 `schema_migrations`**。改结算口径只改这个目录；线上手工改过程会被下次 migrate 冲掉（刻意设计）。
- `sql/036` / `037` / `039` / `042` 里的过程定义删除：`037` / `039` / `042` **只剩注释**，
  而 **`036` 还留着必须执行的 `ALTER TABLE challenge_results MODIFY victory_type ENUM('kills','deaths','series')`**
  （它改的是列类型，不能删）→ 这 4 个文件的 checksum 都变了，
  migrate 日志会出现「内容有变化，但已执行过，跳过」，**属预期噪音，不是迁移失败**。

---

## 1. 上线前：生产库只读核查（发 2 专属）

> 在 217 上用 `esf_app`（或 root）连 `esf_platform` 库执行。**全部只读**，不改任何数据。
> 本机没有生产库只读凭据（凭据按 KB 规则不落库不进仓库），所以这几条要请你在 217 上跑。

```sql
-- (1) 三个存储过程的线上实际定义 —— 与仓库 server/sql/procedures/*.sql 逐字比对
--     仓库文件在本地，用文本编辑器打开逐行对照即可（仓库里的是「应该长的样子」）。
SHOW CREATE PROCEDURE esf_platform.settle_ranked_match;
SHOW CREATE PROCEDURE esf_platform.settle_challenge_match;
SHOW CREATE PROCEDURE esf_platform.report_challenge_round;

-- (1a) 重点看 settle_ranked_match 里写 'ranked_win' 流水的那条 INSERT：
--      线上若是 ... WHERE b.match_id = p_match_id ...（带别名 b），
--      说明线上确实带这个缺陷 → 发 2 会顺带修掉（0.2 节），发版说明要写。
--      线上若是不带 b. 的正确写法 → 说明线上比仓库新/不同，**以线上为准**，
--      发 2 上线后该过程会被仓库版本覆盖，发版说明要写这一条。

-- (2) 迁移记录与表数量（发 2 不新增迁移文件，基线应与发 1 核查时一致）
SELECT filename, applied_at FROM esf_platform.schema_migrations ORDER BY filename;
SELECT COUNT(*) AS tables FROM information_schema.tables
 WHERE table_schema = 'esf_platform' AND table_type = 'BASE TABLE';

-- (3) 有没有「结算到一半」的排位场次（0.2 那个缺陷的受害者）
--     比赛已 finished，但下注没结算 → 钱包没到账、流水没写
SELECT m.id, m.status, m.winner, m.finished_at,
       (SELECT COUNT(*) FROM esf_platform.ranked_bets b WHERE b.match_id = m.id) AS bets,
       (SELECT COUNT(*) FROM esf_platform.ranked_bets b WHERE b.match_id = m.id AND b.settled = 1) AS settled_bets
  FROM esf_platform.ranked_matches m
 WHERE m.status = 'finished'
   AND EXISTS (SELECT 1 FROM esf_platform.ranked_bets b WHERE b.match_id = m.id AND b.settled = 0);

-- (4) 还有没有「下注了但整场没结算」的场次（比赛卡在 waiting/live）
SELECT m.id, m.status, m.mode, m.created_at,
       (SELECT COUNT(*) FROM esf_platform.ranked_bets b WHERE b.match_id = m.id) AS bets
  FROM esf_platform.ranked_matches m
 WHERE m.status IN ('waiting', 'live')
   AND EXISTS (SELECT 1 FROM esf_platform.ranked_bets b WHERE b.match_id = m.id AND b.settled = 0);

-- (5) 约战房：live 但已超时的（这些房会被超时清理关掉；发 2 后新局会重置计时）
SELECT id, status, round_no, best_of, started_at, time_limit_sec,
       TIMESTAMPDIFF(SECOND, started_at, NOW()) AS elapsed
  FROM esf_platform.challenge_rooms
 WHERE status = 'live' AND started_at IS NOT NULL
   AND started_at < DATE_SUB(NOW(), INTERVAL time_limit_sec + 180 SECOND);

-- (6) total_earned 现状（发 2 后管理员结算不再累计它）
SELECT COUNT(*) AS wallets, SUM(total_earned) AS sum_total_earned FROM esf_platform.wallets;
```

**判断与分支**

- (1) 三个过程与仓库文件**逐字一致**（除 1a 那处别名）→ 可以继续发 2。
- (1) 里出现**仓库没有的差异** → 停，先把线上定义抄回 `server/sql/procedures/`，再发。
- (3) / (4) 有结果 → 这些场次是缺陷受害者，**发 2 之后可以补结算**（过程有 `status IN ('waiting','live')` 闸门，
  已 finished 的场次需要人工处理，别自己动生产数据，先看清单再决定）。
- (5) 有结果 → 这些房本来就是「超时未清理」的存量，发 2 之后新开局的房会按单局重新计时。

---

## 2. 真人验收：排位 1 场（管理员手动结算）

准备：两个账号（甲、乙），新号、0 场、1000 分；一个有金币的旁观账号（丙）。

| # | 做什么 | 看什么 | 期望 |
|---|---|---|---|
| R-1 | 甲、乙各带 1000 金币，进排位排队 → 匹配成 1v1，进比赛服打完一整局 | 游戏内结算弹窗 | 正常出胜负，**分数按动态 Elo**：两人同为 1000 分、0 场 → 胜方 **+20**、负方 **-20**（K=40、期望值 0.5、倍率 1.00）。不是改前的 +25/-20。 |
| R-2 | 查库核对 R-1 | `SELECT user_id, team, rating_before, rating_after FROM esf_platform.ranked_match_players WHERE match_id = ?;` | `rating_after` 有值，胜方 1020、负方 980；`ranked_profiles` 的 rating/wins/losses/matches 同步更新。 |
| R-3 | **关键**：丙在 R-1 那场开赛前押注（比如押 A 队 100 金币），A 队赢 | 丙的钱包 | 丙到账 = `FLOOR(100 × 总池 × 0.95 ÷ 赢家池)`；A 队没赢则原路退回（`ranked_refund` 流水）。**这一步在有缺陷的线上是拿不到钱的**，是发 2 修复效果的现场证据。 |
| R-4 | **管理员手动结算**：另开一场 1v1（有下注），由管理员在管理台手动结算 | 管理台返回 / 比赛结果 | 结算**成功不报错**；甲 +20 / 乙 -20（不是 +25/-20）；押中的人按 0.95 抽水到账；押错的到账 0。 |
| R-5 | 对 R-4 那场**再点一次**手动结算 | 管理台 / 钱包 | 被拒（提示比赛不存在或已结束）；**金币不再变动**（不能重复派彩）。 |
| R-6 | 查 R-4 的流水 | `SELECT user_id, amount, reason FROM esf_platform.coin_transactions WHERE created_at >= '发 2 之后的某时刻' ORDER BY id;` | 押中的人有 `reason='ranked_win'` 的流水；没人押中时是 `reason='ranked_refund'`。 |
| R-7 | 查 R-4 后的 `wallets.total_earned` | `SELECT user_id, coins, total_earned FROM esf_platform.wallets WHERE user_id IN (...);` | `coins` 增加了，**`total_earned` 没增加**（统一后管理员结算不再累计它——本次拍板「接受差异」，只写发版说明，不改过程）。 |

---

## 3. 真人验收：约战 BO3 1 场（含「单局打满 15 分钟不被误关」）

准备：两个账号（甲、乙），能开 BO3（约战房设置里局数选 3）。

| # | 做什么 | 看什么 | 期望 |
|---|---|---|---|
| C-1 | 甲建 BO3 约战房，乙进服，双方准备 → 开赛 | HUD 比分 | 正常开赛，第 1 局。 |
| C-2 | 第 1 局打完 | 平台房间的 `series.rounds` | 变成 **1 局**；房内 `round_no` 变成 **2**；`challenge_results` **还没有行**（没打满不算结束）。**这个时刻也是单局计时被重置的那一刻**（第 2 局从这时开始计 15 分钟，见 C-7）。 |
| C-3 | 查库 | `SELECT round_no, winner, score_a, score_b FROM esf_platform.challenge_rounds WHERE room_id = ? ORDER BY round_no;` | 正好 **1 行**，`round_no=1`。 |
| C-4 | **单局打满 15 分钟不被超时清理误关**（第 2 局故意打满 15 分钟，别提前结束） | 房间状态 | 打满 15 分钟时房间**仍然是 live**，不会被超时清理自动关掉。查库：`SELECT status, round_no, started_at, time_limit_sec, TIMESTAMPDIFF(SECOND, started_at, NOW()) AS elapsed FROM esf_platform.challenge_rooms WHERE id = ?;` → `status='live'`、`elapsed ≈ 900`（< 1080 = 900+180 宽限）。<br>**旧版本这里会被误关**（第 2 局继承了第 1 局的开始时间）。<br>嫌 15 分钟太久可以临时把 `time_limit_sec` 调小（如 300）再打满 300 秒，验收完改回。 |
| C-5 | 第 2 局打完（第 2 局 A 赢） | 结果弹窗 / 房间 | 2:0 → **房间自动关闭**（`status='closed'`、`closed_at` 有值）、结果页显示系列赛比分、rematch 按钮可用。 |
| C-6 | 查库 | `SELECT * FROM esf_platform.challenge_results WHERE room_id = ?;` | 1 行：`winner='a'`、`score_a=2`、`score_b=0`、`victory_type='series'`、`victory_limit=2`。 |
| C-7 | **在第 1 局结束、第 2 局刚开始时立刻查**（就是 C-2 那个时刻，**不是**打完 BO3 之后） | `SELECT started_at, round_no, TIMESTAMPDIFF(SECOND, started_at, NOW()) AS elapsed FROM esf_platform.challenge_rooms WHERE id = ?;` | `started_at` 被刷新成**第 1 局结束那一刻**（`elapsed` 接近 0），`round_no=2` → 单局计时重置生效。<br>**打满 BO3 收房的那一局（达标分支）不刷新 `started_at`**，过程只写 `status='closed'` 与 `closed_at`；所以第 2 局打完之后再查，`started_at` 仍是第 2 局的开始时刻——**这是对的，不是没修好**。<br>旧版本这里不会刷新（第 2 局继承第 1 局的开始时间）。 |
| C-8 | 事后查 C-4 那个打满 15 分钟的房 | `SELECT status, closed_at, started_at FROM esf_platform.challenge_rooms WHERE id = ?;` | 房间是被**正常结算关掉**的：`closed_at` 落在**第 2 局结束前后几秒**内，而不是「第 2 局开始 + 1080 秒」那么早（那才是被超时清理提前关掉的特征）。另外 `started_at` 仍是第 2 局的开始时刻（收房那一局不刷新，见 C-7）。 |

> 说明：客户端目前**没有**调用 `POST /api/challenges/:id/rounds`（`esf-launcher/api.cjs` 里没有 rounds 请求），
> 回合结果由 AMXX 插件直接调 `report_challenge_round`（`amxx/test_ranked.sma:911`）。
> 所以上面每一项都以**插件上报 + 查库**为准；HTTP 那条路由本次只做等价性回归测试，不做真人验收。

---

## 4. 本地已自动验证的部分（不需要真人）

在 `server/` 目录下：

```powershell
npm.cmd test
```

- 期望：**171 项全绿**（原有 156 + 新增 15）。
- 新增两个文件已进 `package.json` 的 `test` 脚本：
  - `server/test/ranked-settle.test.js`（7 项）：管理员 HTTP 路径与直接 `CALL settle_ranked_match` **逐字段一致**；
    动态 Elo +20/-20；竞猜派彩金额（池 200 / 赢家池 150 / 抽水 5% → 押 50 得 63、押 100 得 126）；
    `total_earned` 不再累计；幂等（同一场连调两次只生效一次）；非管理员 403；非法 winner 400。
  - `server/test/challenge-rounds.test.js`（8 项）：HTTP 路径与直接 `CALL report_challenge_round` **状态一致**；
    未达标（写 1 行回合、`round_no` 递增、**单局计时重置**、不写最终结果）；BO3 达标（写 `challenge_results` + 关房）；
    同一局重复上报只保留一行；非成员 403；已结束房间 409；房间不存在 404；非法 winner 仍按 a（容错保持现状）。

全新建库验证（过程重建机制）——**先满足前置条件，否则 migrate 连不上**：

- `server/.env` 里必须有 `DB_ROOT_SOCKET=ESFDevMySQL`。开发实例初始化时**只建了 `root@localhost`**，
  而实例带 `--skip-name-resolve`，用 TCP 连过去匹配不到 localhost 账号 → 迁移脚本报
  `Host '127.0.0.1' is not allowed to connect`（见 `server/README.md` 的排错表、
  `server/scripts/dev-db.cjs` 里那段命名管道注释）。**迁移脚本的 root 连接必须走命名管道**。
  `.env` 是 gitignore 的，新克隆的工作树要自己补上这一行，同时要有
  `DB_HOST=127.0.0.1`、`DB_PORT=3307`、`DB_NAME=esf_platform`、`DB_USER=esf_app`、
  `DB_ROOT_USER=root`、`DB_ROOT_PASSWORD=`（空）。
- 需要本机装好 MySQL 8.0（`dev-db.cjs` 默认从 `C:\Program Files\MySQL\MySQL Server 8.0` 取 mysqld）。

```powershell
node scripts/dev-db.cjs reset     # 删掉开发实例的数据目录重来（一次性初始化；会清空本地数据）
node scripts/dev-db.cjs start     # 启动 127.0.0.1:3307
node scripts/migrate.js           # 建库 + 建表 + 重建三个存储过程
```

- 期望日志出现 `已重建存储过程 report_challenge_round.sql` / `settle_challenge_match.sql` / `settle_ranked_match.sql`，
  以及 `完成：57 张表`；`SHOW CREATE PROCEDURE` 与 `server/sql/procedures/*.sql` 逐字一致。
- **`stop` / `start` 不会删库**：在已有库上跑 `migrate.js` 只会重建三个存储过程，不会重建表；
  要「全新建库」必须用上面的 `reset`。
- **跑全量测试前要补一行 `server_status`**：新库里没有监控写入的在线状态行，
  `api.test.js` 的「连服 Token：比赛服已经开打时」会因为找不到 `fcx-1v1-1` 的 `server_status` 而失败
  （它靠把 `players` 改成 3 来触发「只能观战」分支）：

```sql
INSERT INTO esf_platform.server_status (server_id, name, map, players, max_players, ping_ms, online)
SELECT id, name, 'esf_cell', 0, 12, 10, 1 FROM esf_platform.servers WHERE server_key = 'fcx-1v1-1';
```

---

## 5. 回滚

| 层 | 怎么退 |
|---|---|
| 代码 | `git revert` 发 2 的提交（纯代码回滚，无数据副作用）。 |
| 存储过程（约战） | `sql/procedures/report_challenge_round.sql` 里去掉 `started_at = NOW(),` 那一行，下次 migrate 就回到旧行为（`started_at` 不刷新）。 |
| 存储过程（结算） | 回退 `sql/procedures/settle_ranked_match.sql` 到发 1 的内联版本（含 `b.` 别名的原样）——**注意这会把缺陷一起带回来**。 |
| 数据 | 发 2 不改历史数据、不写迁移记录，**没有需要回滚的数据**。 |

## 6. 发版说明模板（两条行为变更 + 一条缺陷修复）

```
发 2：排位结算统一 + 约战回合统一

1) 排位结算口径统一（行为变更）
   管理员手动结算的排位赛，胜负分从固定 +25/-20 改为与插件结算一致的动态 Elo：
   K=40/24/16/8，24 小时内重复对手倍率 1.00/0.60/0.30/0.00，掉线判负 -30、被掉线方战胜 +10。
   插件自动结算的路不变。历史数据不追溯。

2) 约战每局重新计时（行为变更）
   约战每局结束后重新开始计 15 分钟（单局上限），修复 BO3 第 2/3 局还在打就被超时清理误关房间的问题。
   同时约战回合的局数会正常推进，打满 BO3 后自动结算并关闭房间。

3) 修复：排位结算在「有人押中」时报错（缺陷修复）
   结算存储过程里一条写金币流水的 SQL 误用了不存在的表别名，导致只要有人押中，整场结算失败。
   本次修复。若你之前遇到过「比赛结束了但金币没到账」，就是这个问题，发 2 之后新场次不会再有。

4) 钱包「累计收益」展示数字的口径差异（已知并接受，本次不改存储过程）
   发 2 起排位结算统一到存储过程 settle_ranked_match，**管理员手动结算的场次
   只加 coins、不再累计 total_earned**（过程口径），因此钱包里的「累计收益」
   这个展示数字在管理员结算的场次上不再增长，与插件结算路径的累计口径不一致。
   本次按用户决定**不改存储过程**，只在此写明差异。
   线上钱包基线（发 2 上线时）：**57 个钱包 / sum(total_earned) = 12197**
   （口径：`SELECT COUNT(*) AS wallets, SUM(total_earned) AS sum_total_earned
   FROM esf_platform.wallets;`）。金币本身照常到账，受影响的只有这个展示数字。
```
