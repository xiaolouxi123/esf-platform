# 决定：启动器「点进服必须连到票指定的房间」P0 实现（2026-12-30）

日期：2026-12-30　范围：按 [方案](../PLAN-LAUNCH-CONNECT-2026-12-30.md) §8 的 P0 清单实现，**只实现、不发版**。
执行目录：`C:\Users\Administrator\Desktop\esf-launcher`（直接改主工作区，未建工作树、未提交、未推送）。

## 1. 结论

平台侧「玩家点了进入房间之后到底发生了什么」从**完全不可见**变成**可判定、可上报、可回溯**：

- 每次启动都产出一份 **LaunchPlan**（参数 + 必须到达真进程的关键参数）；
- spawn 后 **3s / 6s / 10s** 三次读**真进程**命令行，判断参数有没有真的送到（不再是「壳收到了就算送达」）；
- 缺参 → 结束进程树 → **重新签票** → 用真进程 exe 带**完整参数**直连重发（只允许一次），8 秒没窗口就回退壳启动；
- 用**引擎控制台日志**（S1）判定「到底连上没有、连到哪」，区分 `CONNECT_FAILED` / `WRONG_TARGET` / `CONNECT_TIMEOUT`；
- presence 改成 **starting / ingame / connected** 三态（外加 lobby），不再把「停在主菜单」说成「在某台服」；
- 失败现场脱敏后上报 `POST /api/launch-report`，落库新表 `launch_reports`（迁移 063 建表、064 补 address 列、065 补 claimed_address 列），下次不用再找玩家要日志。

## 2. 关键数字与开关

| 项 | 值 | 位置 |
|---|---|---|
| 迁移编号 | **063**（060/061/062 被值班台分支占用）+ **064**（补 address 列）+ **065**（补 claimed_address 列） | `server/sql/063_launch_reports.sql`、`server/sql/064_launch_reports_address.sql`、`server/sql/065_launch_reports_claimed_address.sql`（及各自 `server/sql/down/` 回滚脚本） |
| `/api/config` 的 `apiVersion` | **1 → 2** | `server/src/routes/config.js`（只改这一行） |
| presence 状态列 | **本轮不改 ENUM**（服务端收 4 态、落库归一 2 态） | `server/src/routes/presence.js` |
| 参数投递校验 | spawn 后 3s / 6s / 10s | `esf-launcher/main.cjs` `verifyArgsDelivery` |
| 连接观察 | 最长 90 秒，节奏 2/3/5/8 秒 | `esf-launcher/main.cjs` `watchConnect` |
| 直连无窗口判定 | 8 秒 | `esf-launcher/main.cjs` `waitForGameWindow` |
| 客户端设置项 | `launchStrategy`（auto/shell-only/direct-only，默认 auto）、`launchDebugLog`（默认开）、`directLaunchUnsupported` | `esf-launcher/store.cjs` |

## 3. 这轮没有照方案做的地方（逐条说明）

1. **`-condebug` 进了 spawn 参数，main.test.cjs 的 3 处精确参数断言同步加了 `-condebug`**。
   方案 §3.4 要求启动参数追加 `-condebug`（否则引擎不写控制台日志，S1 永远拿不到信号），
   §6 又要求「现有 join/spectate/local 参数断言保持不变」。两者在 argv 层面互斥：
   `hw.dll` 里确认 `-condebug` 是命令行开关，而 `condebug` 控制台命令是**开关式**的
   （写进 launcher.cfg 有「上一次的开关状态被存档导致这次反而关掉」的风险）。
   取舍：保留 S1 的确定性，断言里补上 `-condebug`，其余要素（凭证、setinfo 顺序、`+connect` 目标）一个没动，
   并新增断言「`buildJoinArgs` / `buildLocalArgs` 的输出不含 `-condebug`」守住原契约。
2. **S2（凭证消费状态接口）/ S3（A2S 交叉验证）没做** —— 方案 §8 明确放在 P1。
   因此 `CONNECT_TIMEOUT` 只在**引擎日志可用但没有连接成功记录**时才判；
   引擎完全没写日志（15 秒内无任何日志）记 `ENGINE_LOG_UNAVAILABLE`，**不算失败**，避免假失败。
3. **presence 的 ENUM 列没改** —— 方案 §3.5 建议分两步，先 zod 收新值 + 落库归一，稳定后再改列。
   本轮走的是「第一步」，服务端 HTTP 响应的 `data.state` 仍回客户端上报的原值。
4. **`launch_reports` 的 `address` 列口径在 2027-01-01 改过了**（原口径：064 补列、记客户端上报值）——
   063 建表时按当时的隐私口径只校验不落库；064 补列之后先记「客户端上报值、服务端不校验」；
   2027-01-01 用户拍板（统一发版前做）后：**`address` 只装服务端按票解析出的权威地址**
   （票绑的 `servers.ip:servers.port`，与 `issueLaunchToken` 返回的 `address` 同一来源），
   客户端上报的值改落 065 补的 `claimed_address` 列。
   两列并排就能看出「客户端以为自己在连哪」与「票绑定的是哪」是否一致 —— 这正是 `WRONG_TARGET` 的取证口径。
   客户端上报值本身仍**不校验**（上报 schema 的 `.strict()` 只挡未知字段名，挡不住内容；
   玩家 IP 不由平台采集，但客户端可以往这两个字段写任意不超过 64 字符的文本），只是不再当权威。
   **查不到票 / 票上的房间没有可用 ip:port → `address` 落 NULL**（不猜、不拿客户端的值顶替）。
   历史行不回填：065 之前写入的行 `address` 里仍是老的客户端上报值，
   排查时以 `created_at` 是否晚于本迁移为准。
5. **V3 真机验收脚本本轮只写不跑**（`deploy/验收-进服链路.bat` / `.ps1` / `deploy/verify-launch-chain.cjs`）。
6. **诊断包不带引擎日志原文**：按隐私要求（日志/上报/诊断包都不出现 IP、token、昵称全文），
   诊断包里只给分类结果 + 最多 20 行「地址已替换成 `<addr>`」的脱敏片段。
7. **前端 ingame 的文案没有按方案改成「游戏已启动 · 未进服」**：服务端这一轮不改 ENUM 列，
   connected 落库时归一成 ingame，照方案改文案会让**真正在房里的人**也被显示成「未进服」。
   本轮只补了 starting（正在启动游戏）与 connected（同 ingame 的显示与权重）两种新态的展示，
   ingame 的文案保持「游戏中 · 服务器/地图」不动，等第二步改列之后再拆开；
   成员名册小圆点等 jsx 里直接判 state === ingame 的地方也一并留到第二步。

## 4. 与值班台分支（`feat/auto-20261221-ffad70e9`）的重叠面

本轮碰到的值班台也改过的文件：`server/scripts/migrate.js`（**本轮没改**，SQL 目录自动扫描，新迁移不需要改它）、
`server/src/routes/config.js`（只改 `apiVersion` 一行）、`server/src/services/tokenService.js`（只加返回值 `address`）。
另有本轮新改但值班台没碰的：`server/src/routes/presence.js`、`server/src/services/economy.js`、
`server/src/app.js`、`server/src/middleware/rateLimit.js`、新增 `server/src/routes/launchReport.js`。
合并时优先看 `config.js` 与 `tokenService.js` 这两个文件的冲突。

## 5. 验证结果（本机真实输出）

下面每个数字都是本机实跑出来的，命令可原样复现。**本轮只实现、不发版**，所有服务端验证都跑在本地 dev 库 `127.0.0.1:3307` 上。

### 5.1 客户端

```
npm.cmd --prefix C:\Users\Administrator\Desktop\esf-launcher\esf-launcher test
ℹ tests 89
ℹ pass 89
ℹ fail 0
ℹ duration_ms 76572.8498
```

89 = 上一轮的 88 + 本轮返工新增的 1 条「跑完全部情形后 `%TEMP%` 没有新增 `esf-v2-*`」文件级断言；
`launch-plan` / `game-process-probe` / `launch-flow` 三个新测试文件与 `main.test.cjs` 扩展都在内。

```
npm.cmd --prefix C:\Users\Administrator\Desktop\esf-launcher\esf-launcher run lint
> eslint .
```

lint 无任何输出 = 通过。

### 5.2 服务端

`server/package.json` 的 test 清单是 **33 个文件 / 237 个用例**（磁盘上另有 `test/ranked-tiers.test.js` 没登记进清单，不在 `npm test` 范围内）。
上一轮记录的「31 个文件 228/228」是手写清单漏了 `test/titles.test.js` 的错数，**已作废**。

**全量口径要串行跑**：

```
Set-Location C:\Users\Administrator\Desktop\esf-launcher\server
node --test --test-concurrency=1 <package.json 里那 33 个 .test.js>
ℹ tests 238
ℹ pass 238
ℹ fail 0
ℹ duration_ms 18650.6259
```

串行口径连跑两次都是全绿（加 064 断言前 237/237，加完是 238/238）。交叉印证：

| 范围 | 命令 | 结果 |
|---|---|---|
| 33 个文件（package.json 清单） | `node --test --test-concurrency=1 <33 个>` | **238/238**（含 064 的 address 落库断言） |
| 31 个既有文件（去掉本轮新增 2 个） | `node --test --test-concurrency=3 <31 个>` | **219/219** |
| 本轮新增 2 个文件 | `node --test --test-concurrency=3 test/presence-states.test.js test/launch-report.test.js` | **19/19** |

219 + 19 = 238 ✓。

**并发跑会偶发挂，但挂的永远不是本轮新增的用例**（`--test-concurrency=3` 与默认并发下实测到的失败项）：

- `test/moderation.test.js` 三项报 `ER_LOCK_DEADLOCK` —— `server/src/services/moderation.js:59` 的 INSERT 在共享 dev 库上撞 InnoDB 死锁。该文件单跑 **7/7**。
- `test/presence-mode-sync.test.js` 的「A 设置 focus/dnd，B 的在线名册能看到」—— `test/members-pagination.test.js` 会造 **521 个账号**，而 `presence-mode-sync.test.js:39` 显式请求 `/api/members/presence?limit=500`（SQL 是 `LIMIT limit + 1` = 501、`ORDER BY u.id ASC`），并行时 id 最大的那两个账号被截掉，`seenByB` 取不到 → 断言失败。该文件单跑 **1/1**。

`server/src/routes/members.js`、`server/test/members-pagination.test.js`、`server/test/presence-mode-sync.test.js` 三个文件**本轮都没改**，属于既有测试隔离缺陷，不是本轮引入的。

**选项位置有坑**：`--test-concurrency=3` 必须写在**文件列表之前**；写在列表后面会被 Node 当成位置参数、悄悄退回默认并发（默认并发下 moderation 死锁必现）。

### 5.3 V2 桩进程端到端

```
node --test C:\Users\Administrator\Desktop\esf-launcher\esf-launcher\tests\launch-flow.test.cjs
ℹ tests 6
ℹ pass 6
ℹ fail 0
ℹ duration_ms 76066.1295
```

6 = 编译桩 1 + 情形 A/B/C/D 4 + 文件级清理断言 1。
桩用 `csc.exe` 编成**真 exe**（`hl.exe` 壳可丢参/透传、`no_hl.exe` 真进程记录自己的命令行并按需写引擎日志），真实 spawn、真实进程探针。

把场景执行器 `launch-flow-scenario.cjs` 单独跑（桩源用 `%TEMP%\esf-v2-dbg\stubs`，只读），`##RESULT##` 摘要：

| 情形 | 退出码 | `cleanup.ok` | 清理尝试次数 | `stillAlive` | 结束掉的 pid |
|---|---|---|---|---|---|
| A 壳丢参 → 直连重发 | 0 | true | 1 | `[]` | 11496, 3444 |
| B 参数送达 + 连接成功 | 0 | true | 1 | `[]` | 13972, 15444 |
| C 参数送达但不连上 | 0 | true | 1 | `[]` | 6576, 11508 |
| D 直连无窗口 → 回退壳 | 0 | true | 1 | `[]` | 19696, 15816, 19676, 4936 |

- **情形 A/B 里的「窗口」是桩程序自己开的 WinForms 窗口**（窗口标题 `ESF stub game`），不是真实游戏窗口；真实窗口判定留给 V3。
- 清理现在有硬断言：每个情形跑完都过 `assertCleaned()`（`cleanup.ok` 为真、工作目录已不存在、`stillAlive` 为空）；另有一条**注册在四个情形之后**的文件级断言 —— 跑前跑后 `%TEMP%` 的 `esf-v2-*` 列表必须完全一致。
- 桩 exe 的编译目录前缀是 `esf-stubbin-`，不混进 `esf-v2-*` 统计。

### 5.4 `%TEMP%` 残留：跑前跑后完全一致

`%TEMP%` = `C:\Users\Administrator\AppData\Local\Temp`

| 目录 | 文件数 | 总字节 | 内容摘要 |
|---|---|---|---|
| `esf-v2-A-ERGEbV` | 5 | 8435 | `game\no_hl.exe`(5632) + `game\qconsole.log`(39) + `userdata\launcher.log`(2077) + `userdata\session.bin`(131) + `userdata\settings.json`(556) |
| `esf-v2-A-Fft5bU` | 5 | 8436 | 同上，`launcher.log` 2078 |
| `esf-v2-A-kUsy0b` | 5 | 8433 | 同上，`launcher.log` 2075 |
| `esf-v2-A-u6W2xI` | 5 | 8433 | 同上，`launcher.log` 2075 |
| `esf-v2-A-X9Qq4P` | 4 | 8246 | 无 `qconsole.log`，`launcher.log` 1927 |
| `esf-v2-A-ydF8Q2` | 5 | 8288 | 同上，`launcher.log` 1930 |
| `esf-v2-A-yVb9RU` | 5 | 8435 | 同上，`launcher.log` 2077 |
| `esf-v2-dbg` | 2 | 11264 | `stubs\hl.exe`(5632) + `stubs\no_hl.exe`(5632) |

前 7 个是上一轮之前 A 情形的残留：`hl.exe` 已被删掉，只剩当时被占用的 `no_hl.exe` 和会话文件；`esf-v2-dbg` 是桩 exe 目录。**本轮按约定只列不删**。

跑完 4 个 V2 情形 + 一次客户端全量 `npm test` 之后，`esf-v2-*` 仍是这 8 项、同名同大小 → **本轮不再新增残留**。
这正是本轮返工要修的那一条：以前 `runScenario` 抛错时目录会留在 `%TEMP%`；现在清理结果写进 `##RESULT##` 的 `cleanup` 字段（清不掉就以退出码 3 暴露），并且每轮都有断言守住。

### 5.5 迁移 063 / 064

**063**（建表）上一轮就在本地 dev 库 `127.0.0.1:3307` 演练过（`SHOW TABLES LIKE 'launch_reports'` → 1 行，表存在），二次执行幂等；**没碰 217、没碰 114**。

**064**（补 `address` 列）2026-12-31 在本地 dev 库实跑过一遍，含回滚与重放闭合：

```
[migrate] 已执行 064_launch_reports_address.sql
[migrate] 全量复核通过：43 个已登记迁移的对象都在
[migrate] 完成：59 张表，1 台服务器
```

- 列建起来了：`SHOW COLUMNS FROM launch_reports LIKE 'address'` → 1 行，`varchar(64)`、允许 NULL。
- 迁移登记：`schema_migrations` 里有 `064_launch_reports_address.sql` 一行（带 checksum）。
- 回滚脚本可用：`node scripts/migrate-down.js 064_launch_reports_address --confirm-destructive` → `[migrate-down] applied …`，随后查列 → **空结果**（列已删）。
- 重放闭合：再跑 `npm run migrate` → `[migrate] 已补执行 064_launch_reports_address.sql`（对象缺失时自动补），查列 → 1 行，列回来了。

> 注意：063 的文件注释在它已执行之后补了一句（指向 064），迁移器会提示「内容有变化，但已执行过，跳过」——只改了注释，DDL 没动，不影响结果。

**065**（补 `claimed_address` 列）2027-01-01 在本地 dev 库 `127.0.0.1:3307` 实跑过：

```
[migrate] 已执行 065_launch_reports_claimed_address.sql
[migrate] 完成：62 张表，1 台服务器
```

- 列建起来了：`SHOW COLUMNS FROM launch_reports LIKE 'claimed_address'` → 1 行，`varchar(64)`、允许 NULL。
- 迁移登记：`schema_migrations` 里有 `065_launch_reports_claimed_address.sql` 一行（带 checksum）。
- **发版顺序**：服务端 bundle 的 `INSERT` 会写 `claimed_address` 列 → **必须先 `npm run migrate` 再上 bundle**，
  否则上报接口会因缺列报错。217 尚未应用 063/064/065（发版时一次跑完）。
- 改过注释的 064 在本地 dev 库重新登记了 checksum（只改注释、DDL 没动，库里的结构没变）。
- 回滚：`node server/scripts/migrate-down.js 065_launch_reports_claimed_address --confirm-destructive`。
- 本轮验证：`node --test test/launch-report.test.js` → **14/14**（含「客户端谎报 address → 落库的是票地址」
  「查不到票 → address 落 NULL、claimed_address 仍留着」两条新用例）；服务端全量
  `node --test --test-concurrency=1 <package.json 清单>` → **322/322**；客户端 `npm test` → **89/89**；
  客户端 `npm run lint` → exit 0。

### 5.6 收尾

验证跑完后用 `npm.cmd --prefix ...\server run db:stop` **正常停掉**本地开发库：
`db:status` → 「未运行　地址 127.0.0.1:3307」，`Get-NetTCPConnection -LocalPort 3307` → 无监听。
3306 的系统 MySQL80（pid 6564）与 27015 上的 `AppleMobileDeviceService.exe`（pid 4656）**未动**，仍在监听。

## 6. 回滚

- 客户端：`launchStrategy=shell-only` + `launchDebugLog=off` 即可退回今天的行为（不校验、不连引擎日志）。
- 服务端：`/api/config` 的 `apiVersion` 改回 1，客户端自动退回旧 presence 语义。
- 数据层：`node scripts/migrate-down.js 063_launch_reports --confirm-destructive`；只回滚 065 用 `node server/scripts/migrate-down.js 065_launch_reports_claimed_address --confirm-destructive`（只删 `claimed_address` 列）。
- 发版层面按现有更新器回滚到 0.6.73。
