---
title: AMXX 连接复用与心跳根因修复（2026-12-21，待排期上 114）
category: decision
tags: [amxx, mysql, heartbeat, perf, 114, binlog]
updated: 2026-12-22T04:56:00+08:00
---

# AMXX 连接复用与心跳根因修复（2026-12-21）

> 状态：**已作为 BUILD 0.72 上线 114（2026-12-22 04:49:02，提交 e244029 + 5fc92e2；未合并 main、未推送、未打 tag、客户端 0.6.73 未动）。** 上线实测、指标对比与回滚点见 [[release/ops-20261222-114-072]]。

## 背景与根因

217 性能调查实测 114 游戏服上 AMXX 插件每秒新建约 40 条 MySQL 连接、每秒 40 次 `REPLACE INTO amxx_builds`（`Com_set_option` 与 `Com_replace` 严格 1:1），把设计为 60 秒一次的 `platform_heartbeat_sec` 放大成每秒 40 次，反复覆盖同样的 4 行，217 binlog 每天涨 139.8 MB，而 217 C 盘仅剩 432 MB。

根因有两处，都在 `amxx/esf_platform_auth.sma` 与 `amxx/esf_ranked_lock.sma`：

1. **心跳调度参数类型错误（tag mismatch）**：`scheduleHeartbeat()` 里 `new interval = get_pcvar_num(...)` 是 int，直接传给 `set_task(Float:time, ...)` 没有数值转换，编译器给出 `warning 213: tag mismatch`（auth 第 100 行 / lock 第 88 行）。int 60 的位模式被当成 `~8.4e-44` 秒，心跳退化成按服务器帧频触发（本地实测约 19 次/秒，114 约 40 次/秒）。
2. **SQLx 线程查询每次重连**：`SQL_ThreadQuery(Handle:db_tuple, ...)` 按 sqlx 文档 *a new connection/disconnection is made for each query*，tuple 只是连接参数缓存。原代码 `SQL_Connect(g_db, ...)` 的返回值（真正的持久连接 handle）被丢弃，`g_db` 仍是 tuple，于是每次心跳/查询都新建连接、发 `SET NAMES utf8mb4` + 语句、再断开。1 次心跳 = 1 条连接 + 2 条语句。

## 改动说明（仅 2 个插件 + 2 处被重构替代的测试断言）

### amxx/esf_platform_auth.sma
- 新增 `g_dbTuple`（连接参数）与 `g_db`（`SQL_Connect` 返回的持久连接句柄），`g_inEnsure` 防止重连递归。
- `ensureDatabase()`：`SQL_SetCharset(tuple, "utf8mb4")` 后 `SQL_Connect` 建一条持久连接并保存句柄（不再丢弃返回值）。
- 新增 `dbQuery()` / `dbExecute()`：在持久连接上用 `SQL_PrepareQuery` + `SQL_Execute` 同步执行，连接失效时丢弃旧连接重连重试一次；`dropDatabaseConnection()` 与 `plugin_end()` 负责释放。
- `scheduleHeartbeat()`：`set_task(float(interval), "taskHeartbeat")`，严格按 `platform_heartbeat_sec`（默认 60 秒；仍保留 <10 秒回落 60 的保护）触发。
- `taskHeartbeat` / `recordBuildHeartbeat`：改走 `dbExecute`，不再 `SQL_ThreadQuery`。
- `taskVerify` 与 `client_disconnected`：token 查询、消费 UPDATE、会话 INSERT/UPDATE 改为在同一持久连接同步执行，删除 `OnTokenChecked` / `OnAuxQuery` / `OnBuildHeartbeatDone` 回调；查询期间玩家断开会释放 handle 并返回。SQL 文本、错误码、拒绝/放行、昵称同步逻辑保持不变。

### amxx/esf_ranked_lock.sma
- 同样改为 `g_dbTuple` + `g_db` 持久连接与 `dbQuery` / `dbExecute` / `dropDatabaseConnection` / `plugin_end`。
- `scheduleHeartbeat()`：`set_task(float(interval), "taskHeartbeat")`，按 `ranked_heartbeat_sec`（默认 60 秒）触发。
- `taskCheckPlayer` / `checkGuestLock` / `checkGuestMatchBind`：SQL 文本与判定分支（观战放行、CHALLENGE_LOCKED、RANKED_LOCKED、guest 新鲜 token 兜底、fail_open、verify_timeout=1 日志）逐条保留，仅把异步回调 `OnLockChecked` / `OnGuestLockChecked` / `OnGuestBindChecked` 合并为同步处理；期间玩家断开会释放 handle 并返回。

### 测试
- `server/test/amxx-auth.test.js`：心跳断言改为要求 `set_task(float(interval), "taskHeartbeat")`，并禁止旧的 int 写法。
- `server/test/amxx-challenge.test.js`：guest 锁校验断言从已删除的回调名改为 `checkGuestLock` 内同步 `dbQuery(query`。
- 未改动 `amxx/test_ranked.sma`（比赛判定/复活判定在其中的代码与产物字节未变）。

## 本地验证数据

验证环境（均为本工作树新建，未碰 114/217/3307/3308 与其他任务）：
- 独立 MySQL 实例 `127.0.0.1:3311`（`.devdb` 新建数据目录，跑项目 migrate 建表 + 本地 esf_amxx 账号）。
- 独立最小 HLDS（复制 `dist/perf-local-server`，端口 27025，`plugins.ini` 只装 `esf_platform_auth` 与 `esf_ranked_lock`，`amxx.cfg` 指向 3311，`platform_server_key/ranked_server_key = fcx-perf-local`，心跳 60 秒）。
- 观测：MySQL `general_log` 表（`Connect` / `Quit` / `Query` 原始语句）+ `amxx_builds.updated_at`。

### 修改前（0.71 基线，哈希与线上 0.71 一致）
统计窗口 2026-12-21 04:28:50–04:29:16（25 秒）：
- `esf_amxx` 新建连接：约 **18–19 条/秒**（25 秒共 486 次 Connect；逐秒 18/19）。
- `REPLACE INTO amxx_builds`：约 **18–19 次/秒**（逐秒 18/19，与 `SET NAMES utf8mb4` 严格 1:1）。
- Query 语句总数：约 **38.6 条/秒**（每次心跳 = SET NAMES + REPLACE 两条语句；114 上还叠加其他查询，约 121 条/秒）。
- 编译日志确认 `esf_platform_auth.sma(100) warning 213: tag mismatch`、`esf_ranked_lock.sma(88) warning 213: tag mismatch`。

### 修改后
启动 2026-12-21 04:32:03（修正后两个插件各建 1 条持久连接，立即各写 1 次心跳）：
- 观测窗口 04:32:03 → 04:33:1x（68 秒）：`esf_amxx` 的 `Connect` 总数始终为 **2**（新增连接 **0 条/秒**，连接被复用）。
- `REPLACE INTO amxx_builds` 总数从 2 变为 4：两次写入分别发生在 **04:32:03** 与 **04:33:03**，间隔恰好 **60 秒**，即两个插件各 1 次/分钟 → 合计 **0.033 次/秒**（单插件 0.017 次/秒，单条插件心跳仅 1 条 REPLACE，不再每 60 秒重发 SET NAMES）。
- 04:34–04:35 期间心跳继续按 60 秒推进（`updated_at = 04:35:03`），稳定后 `information_schema.processlist` 里 `esf_amxx` 为 2 条 `Sleep` 持久连接。
- 额外做了 MySQL 重启恢复：04:33:50 重启本地 MySQL 后，下一次心跳自动恢复成功（`updated_at = 04:35:03`，2 条持久连接），无需重启 HLDS、无重连风暴。

| 指标（每插件测试服合计） | 修改前 | 修改后 |
|---|---|---|
| 新建 MySQL 连接 | ~18.9 条/秒 | 0 条/秒（启动后 2 条常驻，68 秒内新增 0） |
| REPLACE amxx_builds | ~18.9 次/秒 | 0.033 次/秒（2 次/60 秒，两插件各 1 次） |
| MySQL 语句总量 | ~38.6 条/秒（114 约 121 条/秒） | ~0.033 条/秒（稳态仅心跳 REPLACE） |
| 心跳周期 | 退化为帧频（~19 次/秒） | 严格 60 秒 |

对比 114 调查值（~40 连接/秒、~40 REPLACE/秒、~121 语句/秒）：按本地比例外推，上线后 114 两房四行心跳合计约 4 次/60 秒 ≈ 0.067 次/秒，目标「接近每秒 1 条」已远低于。

## 编译产物与哈希（amxxpc 1.10.0.5392, `-d1`, UTF-8 无 BOM）

修改后（`dist/perf-fixed/`，本地验证产物，BUILD 仍 0.71）：
> 最终 0.72 发版产物（BUILD 字符串变化导致字节略增）：`esf_platform_auth.amxx` 6,384 B / `6abe71c7…`、`esf_ranked_lock.amxx` 5,210 B / `b30ecf1c…`；见 [[release/ops-20261222-114-072]]。
- `esf_platform_auth.amxx` — 6,382 B — SHA256 `73b2b2ddfdb52657ca5ef446902d03871136c6892c5438e4e96d88d989035ed8`
- `esf_ranked_lock.amxx` — 5,207 B — SHA256 `2f7150989e03026625cb0036fb2f51c97f6f42df2a63cb7cf69bc1d617d52f7f`
- `esf_gamemode.amxx` — 620 B — `c878f71d...`（未改，与基线相同）
- `test_ranked.amxx` — 30,557 B — `3b76fddb...`（未改，与基线逐字节相同）
- 两插件编译 0 warning（只剩 `test_ranked.sma` 原有的两处 warning 213）。

修改前基线（`dist/perf-baseline/`，与线上 0.71 哈希一致）：
- `esf_platform_auth.amxx` — 6,099 B — `878a0caaced6dd65c01ef5885bb64275821dd7acdb677d24d0f56f5d97c60aff`
- `esf_ranked_lock.amxx` — 4,916 B — `1cd7ba0ba799db0d5b4bc2dac5329c626881e31ec3c5adf3326eb72d099de274`

静态回归：`node --test server/test/amxx-auth.test.js server/test/amxx-query.test.js server/test/amxx-challenge.test.js` → 39/39 通过。

## 部署到 114 的步骤（只写不执行，等用户拍板）

前提：114 两台房（27016 单挑房 `fcx-1v1-1` / 27017 新手房 `fcx-1v1-2`）；无人在线且无 waiting/live 排位或 live 约战。

1. **先确认发布通道版本策略**：本次按要求未改 BUILD，仍为 0.71。但 114 的 `ESFAmxxUpdate` 先比对 `amxx-version.txt` 版本号、`scripts/publish-amxx.ps1` 也拒绝「同版本不同内容」。所以二选一（需用户决定）：
   - **方案 A（推荐，走正规更新通道）**：单列把 `BUILD` 升到 0.72（两个 sma 各一行 + `server/src/env.js` 的 `AMXX_EXPECTED_PLATFORM_AUTH/RANKED_LOCK` + 测试断言同步改 0.72），重新编译打包发布到 217 `C:\\esf\\updates\\amxx`，由 114 计划任务 `ESFAmxxUpdate` 拉取、备份、替换并重启 rehlds。
   - **方案 B（手动，不升版本）**：在停机窗口经 RDP/队列代理直接拷两个 `.amxx` 到两台房的 `esf\\addons\\amxmodx\\plugins\\`（先备份原文件与 `C:\\esf-agent\\amxx-version.txt`），校验 SHA256 后重启两台房（hlsm 会自动拉起，约 10 秒）。
2. 部署前备份：两台房现有 `esf_platform_auth.amxx` / `esf_ranked_lock.amxx`（0.71 基线哈希见上）与 `amxx-version.txt`；若走方案 A，更新器自动备份在 `C:\\esf-agent\\backups\\<时间戳>\\`。
3. 部署后核验：
   - 两台房日志出现 `[Platform] database connected (...) build 0.71`（或 0.72）与 `[ranked] database connected`，无 `build heartbeat failed` / `database connection failed`。
   - 217 MySQL：`amxx_builds` 四行（两房 × 两插件）`updated_at` 每 60 秒推进一次；`SHOW GLOBAL STATUS` 的 `Connections`、`Com_replace` 每秒增量从约 40 降到接近 0（每分钟约 4 次 REPLACE）；`SHOW PROCESSLIST` 每房每插件 1 条常驻连接（两房共 4 条）。
   - 217 binlog 文件增长速度应回落到每天 KB 级；观察 10–15 分钟内 `Com_replace` 增量与 `amxx_builds` 时间戳。
   - 功能抽检：带平台 token 进服验证成功、无 token 被拒/guest 逻辑、锁服锁场与观战放行；`amxx.log` 无新增错误。
4. 观察 114 进程 FPS（rcon `stats`）和玩家进服延迟，确认同步查询没有可见卡顿。

## 风险

- **同步查询占用主线程**：改成持久连接后，token 校验、锁服查询、心跳 REPLACE 用 `SQL_PrepareQuery/SQL_Execute` 在游戏主线程阻塞执行。正常 114→217 单条索引查询的往返约几十毫秒；但**数据库不可达时**每次查询可能阻塞到 tuple 的连接超时 5 秒（且玩家进服/断线都会触发）。原来的 `SQL_ThreadQuery` 不阻塞主线程但每次重连。建议低峰部署并观察 FPS；若 114→217 链路抖动频繁，可考虑后续把超时调小或加失败退避（本次未改，需另行评估）。
- **编译/版本通道**：BUILD 未变导致 114 自动更新器不会识别新包；必须按上面方案 A 或 B 明确选择，避免漏更其中一间房。
- **行为等价性**：两个插件的 SQL 文本、判定分支、日志/错误码均保留；但删除了异步回调，同步点改为在玩家连接延迟任务（1s / 1.5s）里直接完成。未在 114 真实双账号对局中验收，仍依赖部署后抽检。
- **0.71 旧二进制回滚后问题会回来**：回滚到旧 0.71 会恢复每秒几十次重连与 binlog 暴涨，只在出现功能性回归时作为临时止血。
- 未验证项：114→217 公网链路上的真实 RTT/阻塞时长、真实玩家 token/锁服完整链路（本地仅验证心跳、连接复用与 MySQL 重启恢复；静态测试 39/39）。赛事判定与复活判定算法未改动。

## 回滚办法

1. 确认问题后先停掉更新通道（避免再次自动替换）或记录当前时间点。
2. 用部署前备份把两台房的 `esf_platform_auth.amxx`（SHA256 `878a0caa…`）与 `esf_ranked_lock.amxx`（SHA256 `1cd7ba0b…`）覆盖回 `esf\\addons\\amxmodx\\plugins\\`；若走方案 A，把 `C:\\esf-agent\\amxx-version.txt` 写回 `0.71` 及对应 sha256（旧包与 manifest 需保留在 217 `C:\\esf\\updates\\amxx`）。
3. 重启两台房 rehlds（hlsm 自动拉起），`amxx plugins` 确认两插件 running，`amxx.log` 出现 `database connected ... build 0.71`；平台插件中心两房恢复预期状态；关注 217 binlog 是否又加速以确认已完全回滚。

## 实际部署记录（2026-12-22）

已按方案 A 执行：BUILD 升 0.72，提交 `e244029` + `5fc92e2`；2026-12-22 04:49:02 114 更新器应用 `0.71 -> 0.72`（`applied=4 unchanged=4`，停服约 15 秒，当时四服在线 0）；04:51:43–04:52:43 60 秒采样 `Connections` 0/s、`Com_replace` 0.067/s、`Queries` 0.72/s（部署前约 39.5/s、39.5/s、119/s）。实际回滚点：114 `C:\esf-agent\backups\20261222-044902` 与 `amxx-version.txt` 旧值 `0.71|e48b759c…`；217 `C:\esf\backups\amxx-manifest-pre-072-20261222-044735.json` 与 `C:\esf\backups\env-pre-072-20261222-044759.bak`。详见 [[release/ops-20261222-114-072]]。
