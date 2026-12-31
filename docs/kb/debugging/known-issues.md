---
title: 已解决的问题与根因
category: debugging
tags: [troubleshooting, root-cause]
updated: 2026-12-15T04:15:00+08:00
---

# 已知问题

## 1. 中文提示乱码（插件）

- 现象：`client_print` / 控制台出现"鎬ュ埌"、`[??λ]`、`???`。
- 根因：构建时把源码转 GBK 再编译 → 二进制存 GBK 字节；客户端与 HLDS 控制台按 **UTF-8** 解释。
- 修复：0.46 起 **UTF-8 直编**（不转码）；控制台日志改英文/ASCII。详见 [[amxx-plugins]]。

## 2. 朋友进排位被踢 `RANKED_LOCKED`

- 现象：`Kicked :"RANKED_LOCKED: …"`。
- 根因：游戏进程没执行 `launcher.cfg` → userinfo 没有 `_platform_token` → 以 guest 进服
  （`platform_allow_guest 1`），而 `esf_ranked_lock` 对有比赛的服踢非参赛者。
- 修复：0.48 guest 兜底（参赛名单 + 本服 10 分钟内未被使用的 token → 放行）；长期修法是启动器 `+setinfo`。

## 3. 客户端"下载一半变全量"

- 现象：进度条走一半跳回 0 并下载完整包。
- 根因：`%LOCALAPPDATA%\esf-launcher-updater\current.blockmap` 与 `installer.exe` 版本不一致，
  差量拼装 sha512 不符 → electron-updater 静默回落全量。
- 修复：`sanitizeUpdaterCache` 校验 blockmap 与 installer 尺寸；`LOCALAPPDATA` 从 `process.env` 取（Electron 无该 getPath key）。
- 详见 [[launcher-updater]]。

## 4. 管理台服务器名乱码

- 现象：`[ESF-FCX]???[2]`。
- 根因：数据库里存的就是 0x3F（`?`），来自更早的 GBK/UTF-8 混写，不可逆。
- 修复：直接改成「[ESF-FCX]新手房[2]」；新写入路径 utf8mb4 正常。

## 5. 插件心跳缺失（新手房）——**2026-12-12 已修**

- 现象：`amxx_builds` 只有 `fcx-1v1-1`，没有 `fcx-1v1-2`。
- 根因（2026-12-11 定位，**原先「没配 server_key」的判断是错的**）：114 **两台房的 `amxx.cfg` 里 `platform_server_key` / `ranked_server_key` 都写着 `fcx-1v1-1`**，所以两台房的心跳都写到同一行，`fcx-1v1-2` 永远不会出现。平台 `servers` 表的对应关系是：`fcx-1v1-1` = 单挑房（114:27016）、`fcx-1v1-2` = 新手房（114:27017）。
- 修复（2026-12-12）：按房间**运行中 rehlds 命令行的 `-port`** 回填 key（27016→`fcx-1v1-1`、27017→`fcx-1v1-2`），两房 `amxx_builds` 现在各有两行 0.71。
- 同源问题见第 17 条（对局记录停写）；改配置必须配合重启房间才生效，见 [[current-state]] 的「114 两台房修复」。

## 6. 114 无法 WinRM

- 现象：本机 `Test-NetConnection 114.132.84.150 -Port 5985` 失败，但服务器上 `netstat` 显示 LISTENING。
- 根因：腾讯云安全组未放行 5985。
- 处理：用 RDP + 队列代理，见 [[remote-ops]]。

## 7. 迁移期数据导入乱码

- 现象：导入 dump 报 `ERROR 1064`，中文表名/内容乱码。
- 根因：文本方式传输时编码被转坏。
- 处理：一律 gzip + base64 二进制传输，`--default-character-set=utf8mb4`。

## 8. 开局不会自动分配队伍（待处理）

- 现象：约战/排位房间已经登记了 `team`，但玩家进服后仍是未选队/同队；必须手动在控制台输入 `jointeam 1` 或 `jointeam 2` 才生效，且 ESF 对切队有 8 秒冷却。
- 现状代码（以线上 0.48 分支 `fix/amxx-ascii-logs` 为准；`test_ranked.sma` 共 3,064 行，版本 `1.2.0-r14`）：`autoPlayerStart()` 在 `amxx/test_ranked.sma:2849-2879`，只统计 `Get_Team()`，双方人数相等才走 legacy 开赛；全文件没有任何 `client_cmd` / `engclient_cmd` 下发 `jointeam`。`hookJoint()` 在 `:1905-1945`，只做拦截，不负责分配。平台房间的 `g_challengeTeam[id]` 已从 `challenge_room_players.team` 读到（`:505-563`），但只用于 HUD/结算，没有写回引擎队伍。因此队伍不相等时，`autoPlayerStart()` 不会开赛；即使 `startChallengeBattle()` 按内部队伍开赛，玩家在引擎侧仍未选队，无法正常出生。
- 相关：`register_clcmd("jointeam 1"/"jointeam 2"/"jointeam 5", "hookJoint")` 在 `:3038-3040`；`Get_Team()` 用 `get_user_team()` 首字母 G/E 判队（`:2406-2419`）。main 的旧源码行号不同（旧 `autoPlayerStart` 在 2448 附近），评估必须以线上分支为准。
- 可选修法：
  1. 插件主动分配（不逆向）：在 `OnChallengeIdentify` / `OnRankedIdentify` 拿到平台队伍后，置内部标记 `g_teamAssigning[id]=true`，用 `engclient_cmd(id, "jointeam", team == 1 ? "1" : "2")` 下发（必要时再补 `menuselect` 选职业）；`hookJoint()` 对内部标记放行，避免被自己的登录/2v2 拦截规则挡住。下发后 0.5–1 秒校验 `Get_Team()`，不匹配则等 8.2 秒重试，最多 2 次；超时以 `TEAM_ASSIGN_FAILED` 终止开局并在 HUD 提示。先实测“首次选队是否也吃 8 秒冷却”：若首次不吃，进服后 1 秒内一次即可；若吃，则按 8.2 秒节奏重试。
  2. 逆向 ESF.dll：找 8 秒冷却对应的 cvar / `m_flNextTeamChange` 字段 / `CBasePlayer::JoinTeam`，优先把冷却 cvar 设为 0；其次用 Orpheu 直接调用 JoinTeam 或清冷却。只有在方案 1 的 8 秒重试不可接受时再做。
  3. 启动器预选：进服前把队伍写进启动参数或 `launcher.cfg`，让首次 `jointeam` 不触发冷却；插件只做校验。需要实机验证命令执行时机。
- 状态：**已实施（2026-11-11，编译验证通过），待真机验收**。采用方案 1：`platformAssignTeam()`
  在 `OnRankedIdentify` / `OnChallengeIdentify` 拿到平台队伍后登记 `g_platformDesiredTeam`，
  由 `taskTeamAssign` 用 `engclient_cmd(id, "jointeam", "1"/"2")` 下发；下发期间置
  `g_teamAssigning[id]`，`hookJoint` 对该标记放行（平台模式 `PS_IS_LOGGED=false` 会误拦）；
  `taskTeamVerify` 在 0.8 秒后校验 `Get_Team()`，不匹配按 **8.2 秒冷却重试最多 2 次**，
  仍失败记 `TEAM_ASSIGN_FAILED` 并提示玩家。`startChallengeBattle()` 在
  `platformTeamAssignmentPending()` 为真时延后开赛（最多 5 次 / 约 10 秒），避免同队出生，
  超时强制开赛且留日志。断线、换房、resetall 均清理任务与标记。
  `amxx/tools/build-current.ps1` 编译 **0 error / 0 warning**，`test_ranked.amxx` 26638 B；
  静态防回归断言见 `server/test/amxx-challenge.test.js`（后端 100/100 通过）。
  **注意**：线上仍运行旧 0.52 二进制，此修复需打包发布后才生效；是否"首次选队也吃 8 秒冷却"
  仍需真机确认（KB `current-state` 待办 9）。

## 9. 本地 listen server 开房被平台校验踢出

- 现象：本机 `hl.exe` 开 listen server（New Game / LAN）后，房主反复收到
  `[平台] 未检测到平台凭证，请从 ESF 平台启动游戏`、`[排位赛] 本地房主无法被踢出，请从平台进入比赛`，
  控制台刷 `[ESF-REJECT]` / `[ESF-LOCK]` 日志；`jointeam` 还被 `hookJoint` 以
  "未登录账号，禁止加入比赛" 拦掉，实际既踢不掉也玩不了。
- 根因：本机 `G:\FCX1\FCX7.02融合版\esf\addons\amxmodx\configs\amxx.cfg` 里
  `platform_enforce "1"`、`ranked_lock "1"`、`platform_server_key "fcx-1v1-1"`（指向生产服）。
  房主没有 `_platform_token` → `esf_platform_auth.sma` 走 `rejectPlayer` 下发 `kick`，
  但 **listen server 房主引擎踢不掉**；`esf_ranked_lock.sma` 的 loopback 兜底只跳过 kick，
  仍写拒绝状态、弹提示；`test_ranked.sma` 的 `hookJoint` 因 legacy `PS_IS_LOGGED=false` 阻止选队。
  旧做法（把 `platform_enforce` 设 `0`）只是 workaround，且锁服插件不看这个 cvar。
- 修复（2026-11-11，`BUILD 0.54`）：三个插件各加入同名 `isLocalListenGuest(id)`，
  判定条件为 **非 `is_dedicated_server()` + IP 为 `127.0.0.1` / `::1`**：
  1. `esf_platform_auth.sma`：`rejectPlayer` 在任何拒绝原因下先按 guest 放行
     （`allowLocalListenGuest`，只提示一次、不写 `g_authed`/会话/战绩、不排踢人任务）。
  2. `esf_ranked_lock.sma`：`taskCheckPlayer` 对无凭证的本地连接直接跳过锁服查询；
     `rejectPlayer` 兜底也不踢、不写拒绝状态。
  3. `test_ranked.sma`：`hookJoint` 在**无进行中的平台比赛**时放行手动 `jointeam`。
- 安全边界（关键）：`is_dedicated_server()` 是第一道判定，生产两台 HLDS 都是 dedicated，
  **这段放行在线上永远不会触发**，平台强制校验强度不变；从公网连入 listen server 的玩家
  IP 非 loopback，仍走完整校验；**带有效 token 的本地客户端仍走完整校验**，
  `amxx/local-verify.cjs` 与双开验收的 token 消费链路不受影响。
  静态防回归断言见 `server/test/amxx-auth.test.js`（后端 103/103）。
- 本机落地：`dist/amxx-0.54/` 的 4 个 `.amxx` 已覆盖到上述游戏目录 `plugins/`，
  逐文件 SHA256 校验一致，旧文件备份在 `plugins/backup-before-0.54-20261111-064942/`。
- 验证方式：重开一局本地 listen server，日志应出现
  `[Platform] local_listen_guest=1`、`[ESF-LOCK] local_listen_guest=1 ... skip lock check`，
  且**不再出现** `[ESF-REJECT] kick` / `[ESF-LOCK] kick`；房主可手动 `jointeam 1`/`2` 选队。
- 状态：**源码与本机场已修，编译 0 error / 0 warning、静态断言通过；待真机开一局确认**。
  0.54 包已本地打包但**未上传生产更新源**（生产 dedicated 不受此问题影响，
  留待下次常规发布一并上线）；生产 `.env` 仍显式 `AMXX_EXPECTED_*=0.53`，与线上 0.53 一致，
  不要因为仓库默认值升到 0.54 就误判为 drift。

## 11. 值班台服务器缓存回归（2026-12-27 发现，2026-12-30 已验收）

- 现象：在管理台新增/修改/上下架服务器后，预期清除大厅服务器列表缓存；工作树已加入 `serversCache.clear()` 与集成回归用例。
- 根因与处理：工作树 `server/.env` 指向 DB_PORT=3308 / ESFDevMySQL3308，而 `server/scripts/dev-db.cjs` 默认 3307 / ESFDevMySQL；且 MySQL 8.0.40 只给 `--enable-named-pipe` 不会创建管道，必须同时给 `--named-pipe` 与 `--socket=ESFDevMySQL3308`。2026-12-30 用独立数据目录 `.devdb/data` 在 3308 起隔离实例并迁移（61 张表、4 台服务器），未连生产或主仓实例。
- 验收状态：`server/test/challenges.test.js` 9 项全部通过（9/9 pass，0 fail/skip），含新增缓存回归用例（普通玩家 403、创建后立即可见、下架后立即消失）；上一版记录写成 10 项是笔误，文件实际只有 9 个 `test()`。测试完成后隔离实例已停止。
- 环境证据：该工作树 `server/.env` 指向 DB_PORT=3308 / ESFDevMySQL3308；`server/scripts/dev-db.cjs` 默认 DEV_DB_PORT=3307 / ESFDevMySQL。显式覆盖 DB_PORT=3307、DB_ROOT_SOCKET=ESFDevMySQL 后，迁移仍报 `connect ENOENT \\\\.\\pipe\\ESFDevMySQL`。不要连生产或主仓实例来绕过。
- 对应交接：Bunny `协助开发报告-值班台临时密码与缓存修复-2026-12-27.md`。

## 10. 全新建库的排序规则混用 → `/api/servers` 500（2026-12-08 定位并修复，**发 1 已于 2026-12-10 上线**）

- 现象：全新开发库上跑后端测试，10 个用例失败；直接打 `GET /api/servers` 返回 500，
  报错 `Illegal mix of collations (utf8mb4_unicode_ci,IMPLICIT) and (utf8mb4_0900_ai_ci,IMPLICIT)`。
- 根因：`migrate.js` 建库时写了 `DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`，
  `sql/*.sql` 建的表继承这个库默认（`utf8mb4_unicode_ci`）；但 `migrate.js` 内联的
  `CREATE TABLE ... DEFAULT CHARSET=utf8mb4` **不写 COLLATE**，MySQL 8 里这固定对应字符集
  `utf8mb4` 的默认排序规则 `utf8mb4_0900_ai_ci`（与 `collation-server` 无关，改服务端默认值没用）。
  两类表排序规则不同，`JOIN servers.server_key = ranked_matches.server_key` 这类比较直接报错。
  影响面：任何**按现脚本新建**的库（新机、灾备重建、开发库）都会踩到；
  线上库是 2026-11-08 建的、那时建库还没写显式 COLLATE，**线上没有这个混用**。
- 修复分两步，**范围必须写准**：
  1. 发 1（`server/scripts/migrate.js`）：只把 **migrate.js 内联建表**（14 处）显式写成
     `COLLATE utf8mb4_unicode_ci`。这一步之后 `sql/*.sql` 里那 19 处仍然缺 COLLATE，
     全新库实测仍有 **19 张表 / 39 列**停在 `utf8mb4_0900_ai_ci`（`040_arena_tickets`、
     `015_challenge_limits`、`016_challenge_rounds`、`045_assets_v2`、`046/047/049` 等），
     只是恰好不再触发上面那条 `server_key` JOIN。
  2. 发 1 收尾（2026-12-08，用户决定）：给 `server/sql/*.sql` 里 **19 处**只写
     `DEFAULT CHARSET=utf8mb4` 的建表语句补 `COLLATE=utf8mb4_unicode_ci`
     （`015`×1、`016`×1、`040`×2、`045`×8、`046`×4、`047`×1、`049`×2；
     `010`/`013`/`051` 本来就写了，未动）。**只改表选项，不动列级排序规则、不动数据语句**。
- 验证（发 1 收尾后，全新库）：所有 `BASE TABLE` 的 `table_collation` 与所有字符串列的
  `collation_name` 都是 `utf8mb4_unicode_ci`；跨表 `server_key` JOIN 不再报 Illegal mix；
  后端测试 156/156 通过。
- **未覆盖的边界**：① 生产库里**已存在的表不会被转换**——`CREATE TABLE IF NOT EXISTS`
  是空操作，本次没有写任何 `ALTER TABLE ... CONVERT` 迁移，线上仍是它原来的排序规则；
  ② 这次改的是「新建库」的一致性，线上若本来就有混用，需要单独核查后再决定是否转换；
  ③ `server/sql/001_schema.sql` 里的 `CREATE DATABASE IF NOT EXISTS esf_platform
  DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci` 与 migrate.js 建库时写的
  `utf8mb4_unicode_ci` 不一致——migrate.js 先建库，这条是空操作，所以不影响
  「按 migrate.js 新建」的库；但**手工只跑 sql/ 目录**建库时会得到 0900 默认。本次未改
  （超出「只补建表语句」的范围），记在这里备查。

## 11. baseline 只登记不执行 → 「登记了但对象没建」永久沉默（2026-12-08 发 1 修复，**已于 2026-12-10 上线**）

- 现象：老 baseline 分支对每个 `sql/*.sql` 只往 `schema_migrations` 写一条记录，**从不执行**。
  库里如果缺了某个迁移该建的对象（老库手工删过表、迁移脚本写错、某次迁移执行到一半失败），
  记录照样在，后续再也不会有人发现，迁移也就永远补不上。
- 修复（发 1）：baseline 改为核对式——从迁移文件文本推导它应该产出的对象
  （表 / 视图 / 存储过程 / `ADD COLUMN` 的列 / `ADD [UNIQUE] KEY|INDEX` 的索引 /
  `MODIFY COLUMN` 的列类型 / `ADD CONSTRAINT` 外键），逐个用 information_schema 核对：
  齐全才登记，缺就执行该文件补建后再登记，推不出对象的不登记并报错中止（附人工登记的
  INSERT 与 checksum）；文件循环结束后再做一次全量复核，缺对象就报错中止并列出「文件 → 对象」。
  apply 模式与 `--force` 语义不变。详见 [[current-state]] 待办 10。

## 12. 排位结算过程写金币流水时用了不存在的表别名 → 有人押中就结算失败（2026-12-08 发 2 定位并修复，**已于 2026-12-10 上线**）

- 现象：`settle_ranked_match` 在「赢家池 > 0」（有人押中）时报
  `ER_BAD_FIELD_ERROR: Unknown column 'b.match_id' in 'where clause'`；没人押中（走退款分支）时正常。
- 根因：写 `ranked_win` 金币流水那条 INSERT 里写了 `FROM ranked_bets WHERE b.match_id = ...`，
  但 `FROM ranked_bets` **没有起别名 b**。错误从 `sql/042_dynamic_elo.sql` 引入；`sql/039`
  （更早的固定 +25/-20 版）写法是对的，而 `migrate.js` 的内联副本抄的是 042 的版本、它最后执行 →
  **线上实际生效的就是这个错版**。
- 影响：插件路径（`amxx/test_ranked.sma` 的 `CALL settle_ranked_match(...)`）在有押中时整场结算失败。
  插件是 autocommit 调过程，过程内逐条语句自动提交：**报错语句之前的已经落库，报错语句之后的没执行**。
  按线上错版的语句顺序（赢家池 > 0 分支）逐条看：
  1. `UPDATE ranked_matches SET status = 'finished'`（已落库）；
  2. 改分与 Elo 更新（已落库）；
  3. `UPDATE wallets ... SET w.coins = w.coins + FLOOR(...)`（**钱包加钱已落库**）；
  4. 写 `ranked_win` 流水那条 INSERT（**在这里报 `ER_BAD_FIELD_ERROR`**）；
  5. `UPDATE ranked_bets SET settled = 1, payout = ...`（**没执行，下注仍未结算**）。
  → 线上实际表现是「**金币已到账、ranked_win 流水没写、下注仍未结算（`settled` 仍为 0）**」，
  不是「比赛结束了但金币没到账」；比赛本身已置 `finished`、分数已改。
  遗留：这些下注仍留在该场次里 `settled = 0`，发 2 上线后**不能靠重跑自动补**
  （过程有 `status IN ('waiting','live')` 闸门，已 `finished` 的场次要人工处理，
  清单见 [[migration]] 的只读核查脚本 `docs/kb/decision/release-readonly-checks.sql`）。
- 修复（发 2）：`server/sql/procedures/settle_ranked_match.sql` 里只删掉那三个多余别名，
  其余与原内联版本逐字一致（写法与 `sql/039` 的正确版相同）。过程每次 migrate 都会重建，修复随之生效。
- **已确认（2026-12-09 逐字比对）**：线上 `settle_ranked_match` 就是这个错版 —— 线上原文 = 仓库版本
  删掉那三个多余别名，其余 134 行逐字一致（比对结论见 [[migration]]，
  核查语句见 `docs/kb/decision/release-readonly-checks.sql` 与 `docs/FA2-ACCEPTANCE-RUNBOOK.md` 第 1 节）。
- 验证：新增 `server/test/ranked-settle.test.js`（管理员 HTTP 路径与直接 CALL 逐字段一致、派彩金额、
  幂等、`total_earned` 不累计），本地全绿。

## 13. 约战回合不上报：局数不推进、单局计时不重置（2026-12-08 发 2 修复，**已于 2026-12-10 上线**）

- 现象：约战 BO3 的第 2/3 局仍会被「超时清理」关掉房间；`challenge_rounds` 只留一行；
  打满 BO3 不自动写 `challenge_results`、房间不自动关。
- 根因：HTTP 路径 `challenges.js` 的 `finishRound` 以前**只往 `challenge_rounds` 插一行**，
  不统计胜局、不推进 `round_no`、不写 `challenge_results`、不关房；`started_at` 被置 `NULL`（停表），
  而不是重新计时。存储过程 `report_challenge_round` 本身有完整逻辑（胜局统计、达标写结果并关房、
  `round_no + 1`），但 HTTP 路径没调用它。
- 修复（发 2）：`finishRound` 改为事务内 `CALL report_challenge_round(...)`（校验放进事务内 `FOR UPDATE`，
  保持 404/409/403 语义），并把过程的「未达标」分支改成**每局重新计时**（`started_at = NOW()`）。
  `time_limit_sec`（默认 900 秒）是**单局**上限，不重置的话 BO3 第 2 局可能还在打就被超时清理关掉。
- 副作用（行为变更）：插件路径也走这个过程（`amxx/test_ranked.sma:911`），**插件侧同样受单局重新计时影响**；
  约战最终结果仍以插件的 `settle_challenge_match` 为准（`challenge_results` 有两个写入者、后写覆盖，
  既有行为本次不改）。
- 已知限制：`POST /api/challenges/:id/rounds` 目前**客户端没有调用**（`esf-launcher/api.cjs` 无 rounds 请求）；
  客户端重试同一局会被记成新一局（过程按 `room_id + round_no` 幂等，房间号已推进）。以后接客户端要带 `round_no` 再做幂等。
- 验证：新增 `server/test/challenge-rounds.test.js`（8 项，含 HTTP 路径与直接 CALL 状态一致）。

## 14. 并发注册/改昵称会写出同名玩家（2026-12-09 发 3 修复，**已于 2026-12-10 上线**）

- 现象：两个注册请求（或两个改昵称请求）同时到达时**两个都能成功**，
  库里留下两个 `game_name` 相同的玩家，大厅里出现两个同名的人。
- 根因：应用层是「先 SELECT 查重，再 INSERT/UPDATE」——两个请求都可能在对方写入之前查到「没人用这个昵称」。
  当时 `users` 表只有 `UNIQUE KEY uk_username`，`game_name` 上没有任何唯一约束，数据库不拦。
- 修复（发 3）：`server/sql/054_users_game_name_unique.sql` 给 `users.game_name` 加
  `UNIQUE KEY uk_game_name (game_name)`（`ALGORITHM=INPLACE, LOCK=NONE`），由数据库兜底；
  应用层查重保留（友好提示 + 「昵称不能与别人账号名相同」）。
  写库遇到 `ER_DUP_ENTRY` 时由 `lib/errors.js` 的 `duplicateConflict()` 翻译成与应用层一致的 409 文案。
- 迁移前置检查：migrate.js 执行 054 前先查重，**有重复就报错中止并列出重复清单**，
  不静默跳过（跳过等于没修），也不登记迁移 → 没有半完成状态。
- 验证：新增 `server/test/register-race.test.js`（4 项：索引存在且唯一；并发注册恰好 1 个 201 + 1 个 409
  且 code=CONFLICT；并发直写只有一条成功；并发改昵称恰好 1 个 200 + 1 个 409）；
  本地 `npm test` 177/177 全绿（返工新增 `server/test/admin-delete-user.test.js` 2 项，见第 15 条）。
- **待办**：生产库若查出重复昵称，去重策略尚未拍板（见 [[account-security]]），本次不改历史数据。

## 15. 注销账号写常量昵称 → 第二个注销账号直接失败（2026-12-09 发 3 返工修复，**已于 2026-12-10 上线**）

- 现象：管理台「注销账号」对**第一个**账号正常，注销**第二个**账号直接失败
  （`409 CONFLICT「数据已存在」`），第三个同样失败 —— 注销功能对第二个及以后的账号完全不可用。
- 根因：`server/src/routes/admin.js` 的注销 UPDATE 把 `game_name` 写成常量 `'已注销账号'`，
  而发 3 给 `users.game_name` 加了唯一索引 `uk_game_name`。
  库里只要有一条注销记录，第二个注销账号写同一个昵称就撞 `ER_DUP_ENTRY`，
  被全局 `errorHandler.js` 的兜底翻译成 409「数据已存在」。
- 更糟的一种情况：生产若已经有 **≥2 条**历史注销记录（昵称都是常量 `'已注销账号'`），
  054 的前置查重会把它当重复昵称 → migrate **报错中止** → 发 3 根本上不了线。
  （这批历史行不是「两个真人同名」，处理方式完全不同：改历史行，不是让真人改名。）
- 修复（发 3 返工）：注销写入的 `game_name` 改成 `CONCAT('已注销账号_', id, '_', 随机后缀)`，
  照抄同一条 UPDATE 里 `username` 的既有做法。带随机后缀是因为同一个账号允许被重复注销
  （路由只挡 owner 和自己），纯 `id` 会让第二次注销写出同样的昵称、再次撞唯一索引。
  长度：`'已注销账号_'`(6) + id + `'_'` + 4 位 hex，VARCHAR(32) 够用（id 为 20 位时也才 31）。
- 连带修：`lib/errors.js` 的 `duplicateConflict()` 原来用 `key.includes(name)` 子串匹配键名，
  将来出现 `uk_game_name_history` 这类索引会被误翻译成昵称冲突。改为精确匹配
  （`key === name` 或 `key.endsWith('.' + name)`），并补了用例。
- 全仓扫过 `game_name` 的写入点，只有三处：`routes/admin.js`（注销）、
  `routes/auth.js`（注册，用户自选）、`routes/me.js`（改昵称，用户自选），后两处本来就受索引约束。
  AMXX 插件侧 `amxx/esf_platform_auth.sma:283` 只 **SELECT** `u.game_name`，
  再用 `set_user_info` 同步到**游戏引擎**昵称，**不写平台库** → 不会与 `uk_game_name` 撞车，插件不用改。
- 验证：新增 `server/test/admin-delete-user.test.js`（2 项：连续注销两个账号都成功且两条 `game_name` 不同；
  `duplicateConflict` 精确匹配，`uk_game_name_history` 不被当成昵称冲突）。
  已用「把昵称改回常量」的方式验证过测试确实能抓到缺陷（第二次注销返回 409）。
  本地 `npm test` 177/177 全绿。
## 16. `api.test.js` 的「比赛服已经开打」用例依赖 `server_status` 行 → 全新库上必失败（2026-12-10 定位，**未修**）

- 现象：`server/test/api.test.js:541`「连服 Token：比赛服已经开打时，后来的人不能签加入，只能观战」失败，
  报错原文：
  ```
  ✖ 连服 Token：比赛服已经开打时，后来的人不能签加入，只能观战
    AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
    200 !== 409
    at test/api.test.js:551
  ```
  （断言在 `api.test.js:551`：`assert.equal(join.status, 409)` 与 `join.body.code === 'ARENA_IN_PROGRESS'`；
  实际拿到 200 = 签发接口认为这台服没人开打，正常放行了加入凭证。）
- 触发条件：**库是全新建的**时必失败 —— 单独跑 `api.test.js` 失败（40 项里 39 过 1 败），
  全量 `npm test` 同样失败（失败项就是这一条）。库里已有 `server_status` 行时同一条通过。
  全新库的来源：migrate 从零建库（本机一次性实例）、CI 的 MySQL 8 service（`ci.yml` 的 server job）、
  任何只跑过 migrate 没跑过 API 进程的库。
- 根因：用例靠 `UPDATE server_status st JOIN servers s ON s.id = st.server_id SET st.players = 3
  WHERE s.server_key = 'fcx-1v1-1'` 把种子服的人数改成 3，但**全新库里 `server_status` 表是空的** ——
  这张表只由 A2S 轮询器（`server/src/services/serverPoller.js` 的 `pollServer()`）写入，
  要 API 进程起来跑过一轮才有行。实测该 UPDATE 在干净库上 `Rows matched: 0 / Changed: 0`；
  随后 `server/src/services/tokenService.js:41-45` 读
  `SELECT COALESCE(players, 0) AS players FROM server_status WHERE server_id = ?` 查不到行 →
  `players = 0` → `playing` 为假 → 不抛 `ARENA_IN_PROGRESS`，接口返回 200。
- **与架构修复 A 批无关**（2026-12-10 真基线对照）：
  - 用 main 的 `migrate.js` 从零建库 + main 的 `server/` 代码 → 同一条同样失败
    （单跑 39/40，全量 **176/177**，失败项与报错原文一致）；
  - 换成分支代码、同样是干净库 → 全量 **196/197**，失败项也只有这一条。
  两边差异只是 A 批新增的 20 项用例；A 批新增的用例本身全绿。
  - 2026-12-15 五条分支合入 main 后，全新本地库全量实测 **197/198**（27 个测试文件），唯一失败项仍是这一条。
- 修法（**本批不做，属超范围**）：两个方向，等用户拍板 ——
  ① 让用例自建夹具：在 `api.test.js` 的 before 钩子里给种子服 `fcx-1v1-1` 插一行 `server_status`
  （等价于轮询器写过一轮），用例不再依赖库的历史状态；
  ② 或把断言从「依赖 A2S 状态」改成「先建对局再断言」，绕开 `server_status`。
  两种改法都只碰 `server/test/api.test.js`（测试夹具），不动产品代码。
- 附带影响：CI（`.github/workflows/ci.yml` 的 server job 用全新 MySQL 8 service）跑的就是这种干净库，
  所以这一条在 CI 上同样是红的。

## 16. 迁移文件写死库名 → `DB_NAME` 覆盖无效（2026-12-10 定位，**未修**）

- 现象：`server/.env` 里把 `DB_NAME` 改成别的库名（例如 `esf_dev`）再跑 `node scripts/migrate.js`，
  **迁移仍然作用在 `esf_platform` 上**——`DB_NAME` 指定的库被建出来却是空的，
  而 `esf_platform` 的表被改了。改 `DB_NAME` 拦不住迁移跑错库。
- 根因：**13 个迁移文件把库名写死在 SQL 里**，不读 `DB_NAME`：
  `001_schema.sql`（`CREATE DATABASE IF NOT EXISTS esf_platform` + `USE esf_platform`）、
  `002_seed.sql`、`003_assets.sql`、`004_social.sql`、`005_roles_audit.sql`、`006_assets_sprite.sql`、
  `007_platform.sql`、`008_challenges.sql`、`009_favorites.sql`、`044_assets_map.sql`、
  `045_assets_v2.sql`、`046_dm.sql`、`047_chat_read.sql`——每个文件开头都有 `USE esf_platform;`
  （`server/sql/` 下共 36 个 `.sql`，其余 23 个不带库名，跟随连接的当前库）。
  `migrate.js` 自己虽然按 `env.db.name` 建库并 `USE`（`scripts/migrate.js:691`、`:693`），
  但紧接着执行这 13 个文件时，文件里的 `USE esf_platform;` **把会话的当前库又切回去了**，
  后续语句（含 `schema_migrations` 的读写与对象核对）随之都落在 `esf_platform` 上。
- 影响：**跑 migrate 前不能只靠改 `DB_NAME` 来保护另一个库**。2026-12-09 的发版准备演练就踩过这个坑——
  一次迁移误跑进本机开发库，逐行还原并复核后才恢复；当时实测写死库名的迁移文件是 **13 个**。
  演练结论按当时约束未回写 KB，本条是补记。
- 规避办法（**未写进代码**）：要指向别的库，先把 `server/.env` 的 `DB_NAME` 改掉**并且**确认目标库名与
  这 13 个文件里写死的名字不同；两者相同时 `USE` 语句仍会把会话切回 `esf_platform`。
  只建库不跑表结构时，用 `DB_NAME` 指向新库即可（那 13 个文件不执行时不会有 `USE` 切库）。
- 状态：**未修**。彻底修法是把库名从这 13 个文件里去掉（改成不带库名的裸表名，靠连接的当前库），
  或让 `migrate.js` 在执行每个文件前强制 `USE` 回 `env.db.name`。属产品代码改动，
  按「每批只改计划范围内的事」的约定，本轮不并入 KB 之外的改动，等下一批硬伤批次一起做。
- 相关：[[migration]] 记迁移与发版的关系；[[hardening-plan]] 的 B 批「写入一致性与事务边界」

## 17. `play_sessions` 停写：token 的 server_key 与房间对不上（2026-12-11 定位，**2026-12-12 已修**）

- 现象：`play_sessions` 最后一条是 id 107 / `2026-12-05 15:55:25Z`，之后 0 行；114 插件日志里反复出现 `guest allowed`；`launch_tokens` 里最近一条 token（id 346）`used_at` 为 NULL。
- 根因（两层叠加）：
  1. **key 错配**：平台按 `servers.server_key` 签发 token（`server/src/services/tokenService.js` 的 `issueLaunchToken`），插件校验时按 `WHERE t.token = ? AND t.server_key = ?`，`?` 取自本机 `platform_server_key`。114 新手房配的是 `fcx-1v1-1`，而它的 token 按 `fcx-1v1-2` 签 → **命中 0 行**。
  2. **guest 放行掩盖失败**：命中 0 行时走 `allowGuestEntry`（`platform_allow_guest 1`）——玩家照常进服，但**不写 `play_sessions`、不消费 token、不记战绩**。仓库默认与安装脚本都是 `platform_allow_guest 0`。
- 修复（2026-12-12）：按第 5 条把两台房的 key 改对，并把 `platform_allow_guest` 从 `1` 改回 `0`（改动需重启房间才生效；两步在同一窗口做完，只停服一次）。
- 验证：带凭证进服 → `verified id=1 user=Verify071` 且 `play_sessions` 新增 id 108（`fcx-1v1-2`）；不带凭证 → `[ESF-REJECT] code=PLATFORM_TOKEN_MISSING` + `kick`。

## 18. 「游戏服心跳停摆」是观测口径缺陷，不是心跳真的停了（2026-12-11 定位，**插件侧 0.71 已上线，平台侧判定口径仍未上线**）

- 现象：插件中心报「心跳过期 / attention」，`amxx_builds.updated_at` 看起来停更。
- 根因：0.70 及之前的插件**只在初始化时写一次心跳**，于是 `updated_at` 的真实语义是「上次插件加载时间」；平台侧 `routes/plugins.js` 用 `age_sec > heartbeatStaleSeconds`（默认 900 秒）判 `stale` → 每次重启 15 分钟后必然误报。
- 修复现状：**插件侧已修**（0.71 起 `platform_heartbeat_sec` / `ranked_heartbeat_sec` 默认 60 秒周期心跳，`amxx_builds` 实测 age 0 秒）；**平台侧「心跳偏旧且平台自己也拿不到服务器状态才算 stale」的判定还没上线**——实现只存在于**未合并的分支 `fix/heartbeat-session-20261210`**（`server/src/lib/heartbeat.js` + `server/src/routes/plugins.js`），**没有进 main、没有部署到 217**（2026-12-12 用户决定暂缓上线）。插件侧周期心跳已让误报自然消失，平台侧改动可缓。
- 遗留：`test_ranked` 不写心跳 → 插件中心对所有房间显示 `missing`，房间总状态因此是 `attention`（老问题，与本次无关）。

## 19. 连服 token 有效期偏短（2026-12-12 观察并已调大）

- 现象：`server/src/env.js` 的 `launchTokenTtlSeconds` 原本默认 120 秒（生产 `.env` 未覆盖），插件校验要求 `t.expires_at > NOW()`。
- 风险：客户端是**点「加入房间」时才签 token**（`esf-launcher/main.cjs` 的 `launch:join`），FCX 客户端加载慢时可能超过 120 秒才连上 → 凭证过期 → `platform_allow_guest 0` 下会直接把人拒掉（错误码 `PLATFORM_TOKEN_EXPIRED`），而不再是按 guest 放行。
- 缓解：token 被消费时同时写 `authorized_until = NOW() + 12 HOUR`，同一会话换图/重连可复用。
- 修复（2026-12-12，用户拍板）：生产 `.env` 加 `LAUNCH_TOKEN_TTL_SECONDS=300`（改前备份 `C:\\esf\\backups\\env-pre-ttl300-20261212-004831.bak`），重启 `ESFAPI` 生效；仓库侧 `server/src/env.js` 默认值同步改成 300、`deploy/deploy-esf-server.ps1` 的 `.env` 模板补上该键（两份部署脚本都只备份/保留既有 `.env`，不会把这行冲掉）。实测：签出的 token `created_at`→`expires_at` 恰好 300 秒，真实客户端带凭证进服正常。
  与 C2「回滚不回滚数据库」会碰到同一片迁移代码。

## 20. 心跳退化成每秒 40 次重连 + REPLACE，217 binlog 暴涨（2026-12-21 定位修复，2026-12-22 作为 0.72 上线 114）

- 现象：114 每房每秒约 40 条新 MySQL 连接、40 次 `REPLACE INTO amxx_builds`（`Com_set_option`/`Com_replace` 1:1），217 binlog 每天 139.8 MB，C 盘仅剩 432 MB。
- 根因：① `scheduleHeartbeat()` 把 int 直接传给 `set_task(Float:time)`（warning 213 tag mismatch），60 的位模式被当 ~8e-44 秒，心跳按帧频触发；② SQLx 的 `SQL_ThreadQuery(tuple)` 每次查询新建并关闭连接，原代码丢弃了 `SQL_Connect` 返回的持久连接 handle。
- 修复：两个插件改为 `SQL_Connect` 持久连接 + 同步 `SQL_PrepareQuery`/`SQL_Execute`（失效自动重连一次），`set_task(float(interval), "taskHeartbeat")` 严格 60 秒。本地独立测试服实测：修改前约 18.9 连接/秒、18.9 REPLACE/秒；修改后启动 2 条常驻连接，68 秒内 0 新连接，REPLACE 仅 04:32:03、04:33:03 各 1 次/插件（60 秒整）。上线后 114 实测（2026-12-22，60 秒窗口）：`Connections` 0/s、`Com_replace` 4 次/60s（0.067/s）、`Queries` 0.72/s（部署前约 39.5/s、39.5/s、119/s），`amxx_builds` 四行 0.72 每分钟推进。详见 [[decision/amxx-sql-connection-reuse-2026-12-21]] 与 [[release/ops-20261222-114-072]]。
- 上线：2026-12-22 04:49:02 114 更新器应用 0.72（`applied=4 unchanged=4`，停服约 15 秒，当时四服在线 0），`amxx-version.txt` = `0.72|0b4ceba9…`；217 `.env` expected 两行同步 0.72（备份 `C:\esf\backups\env-pre-072-20261222-044759.bak`）；未合并 main、未推送、未打 tag；回滚点 `20261222-044902`、`amxx-manifest-pre-072-20261222-044735.json`，详见 [[release/ops-20261222-114-072]]。

