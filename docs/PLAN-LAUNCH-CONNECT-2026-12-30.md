# 方案：点进服必须真的连到票指定的房间（含可观测性与 presence 三态）

日期：2026-12-30　范围：只读排查后的**设计方案**，本轮未改任何产品代码、客户端文件与线上环境。
执行目录：`C:\Users\Administrator\Desktop\esf-launcher`（启动器代码在 `esf-launcher/` 子目录）。
性质：按用户 2026-12-26 定的规矩，复杂难度先由 M4 出方案，再派执行模型实现；本文即方案。

---

## 0. 结论（先看这段）

1. **根因仍未定位，但"必然失败"的路径和"无法判断"的盲区都已定位到具体代码。** 兜底路径 `launchDirectNoHl`（`esf-launcher/main.cjs:1094`）只传 `-game`，走兜底必然连不上；`presence:ping`（`main.cjs:1594`）把"本机有游戏进程"直接报成 `ingame` 并带上 `serverKey`。
2. **本轮只读补查拿到三条会改变设计的事实**（详见 §1）：本机客户端确实是"壳 hl.exe + 真进程 no_hl.exe"结构；12-27 那次成功证明**这台**客户端的壳没有丢参，所以"壳丢参"不能写死成普适结论，必须按客户端实测判定；引擎控制台日志（`qconsole.log`）里确实有 `Connecting to …` / `Connection accepted by …`，但**平台启动当前不带 `-condebug`，所以从来不写**——这正是"没有玩家日志"的成因，是可以被设计消除的。
3. **方案核心三件事**：
   - 启动后**校验参数是否真的到达真进程**（读真进程命令行），没到就结束进程树、**重新签票**、用真进程 exe **带完整参数直连重发**；
   - 用**引擎控制台日志 + 平台凭证消费 + A2S 玩家列表**三路信号判定"真的连进房间"，并把失败原因分类；
   - **presence 三态**（starting / ingame / connected）+ 本地日志 + **平台失败上报接口**，下次不用再找玩家要日志。
4. **保证"连到票指定的房间"还差一条源头修正**：`launch:join` / `launch:spectate` 现在用渲染层传进来的 `ip`/`port` 拼地址（`main.cjs:1906/1926`），应改为**以服务端签票时返回的权威地址为准**。
5. 验证分三层：纯单测 → **桩进程端到端（真实 spawn、真实参数投递校验、完全不开真实游戏窗口）** → 真机双击验收脚本（本轮不做，需另行授权）。

---

## 1. 本轮只读补查得到的新事实

| # | 事实 | 证据 | 对方案的影响 |
|---|---|---|---|
| 1 | 本机客户端同时有 `hl.exe`(2,213,888B, 2020) 与 `no_hl.exe`(98,984B, 2019)；启动器每次启动后都记到"识别到游戏进程名: no_hl.exe" | `G:\FCX1\FCX7.02融合版` 目录清单；`esf\esf_launcher.log` 12-26/27/28 多条 | 壳+真进程结构属实，但**不能假定壳一定丢参** |
| 2 | 12-27 06:22:26 成功那次：命令行 `hl.exe -game esf +setinfo … +exec launcher.cfg +connect 114.132.84.150:27016`，经壳拉起，114 侧 `verified id=1 user=yun` | `esf\esf_launcher.log`；`docs/HANDOFF-PLATFORM-TOKEN-MISSING-2026-12-27.md` | **参数到位时绝不能加任何额外动作**（不重签票、不杀进程、不重发），否则 12-27 路径会回归 |
| 3 | 引擎控制台日志存在且含连接生命周期：`Connecting to 127.0.0.1:27019...` / `Connection accepted by 127.0.0.1:27019` / `NET Ports: server 27015, client 27005`；但该文件 mtime = 2026-12-26 05:05，之后 12-26 07:04、12-27、12-28 的**所有平台启动都没有再写** | `G:\FCX1\FCX7.02融合版\qconsole.log`（根目录，非模组目录） | 平台启动需显式加 `-condebug` 才有本地连接证据；读取时必须**多路径 + 脱敏** |
| 4 | 217 三个房间未装 `esf_platform_auth` / `ranked_lock` | 事项简报（12-26 核实） | 凭证消费（`used_at`）**不能**作为唯一"已进服"信号；`amxx_builds` 心跳表可用来判断某服有没有装插件（现成设施） |
| 5 | `presence.state` 是 `ENUM('lobby','ingame')` | `server/sql/004_social.sql:9` | 加状态必须迁移；建议**先不改列**，服务端用 zod 收新值 + 写入时归一（见 §5 回滚） |
| 6 | `launch_tokens` 无 `purpose` 列但代码在用 | `server/sql/001_schema.sql:30-44` vs `services/tokenService.js:126` | 迁移脚本要沿用现有 `ensureColumn` 风格，别假设列一定存在 |
| 7 | 现有测试骨架成熟 | `esf-launcher/tests/main.test.cjs`（electron/child_process/fetch 全桩，已有 spawn 参数、launcher.cfg、日志脱敏断言） | 新逻辑可纯单测覆盖，回归门禁现成 |

### 候选根因 → 方案里哪个信号能定性

| 候选 | 现在为什么判不了 | 方案中的定性信号 |
|---|---|---|
| ① 壳进程丢参 | 没有玩家日志 | 真进程命令行校验 → `ARGS_DROPPED`（含 shell/real exe 名与缺失参数） |
| ② 主程序选错 | `checkGameDir` 只校验文件存在 | 启动前目录校验 + 真进程识别 + 无进程/无窗口分类 |
| ③ 连到别的地址 / 玩家网络 | 服务端无请求日志 | 引擎日志 `Connecting to X` 与票地址比对 → `WRONG_TARGET`；签票返回权威地址 |
| ④ 玩家自己退出 | 无法与失败区分 | 退出时点 + 是否已 connected → `PLAYER_QUIT_BEFORE_CONNECT` |
| ⑤ 服务端拒绝 / 凭证问题 | 服务端看不到客户端 | `launch-report` + 凭证消费状态 + 引擎失败行（kick / full / challenge） |

---

## 2. 设计总览

```
L1 LaunchPlan      把"本次启动要达成什么"显式化（kind/args/mustHave/token/address），取代 5 个 handle 里各拼各的
L2 参数投递校验     spawn 后读真进程命令行 → 参数到底有没有到真进程
L3 失败即自愈       缺参 → 结束进程树 → 重新签票 → 真进程 exe 带完整参数直连重发（只允许一次）
L4 连接判定         引擎日志(S1) + 凭证消费(S2) + A2S 列表(S3) → connected / 失败分类
L5 可观测           本地双日志 + 平台 launch-report + presence 三态
L6 兜底对齐         无窗口对话框与 launchDirectNoHl 走同一 LaunchPlan（不再裸 -game）
```

---

## 3. 逐条改动设计

### 3.1 `esf-launcher/launcher-core.cjs`：新增纯函数（全部可单测）

| 函数 | 目标行为 | 失败怎么记 / 怎么报 |
|---|---|---|
| `buildLaunchPlan({kind, modName, address, map, mode, cfgName, token, username})` | 返回 `{kind, args, mustHave, token, serverKey, address}`；`kind ∈ join/spectate/custom/local/guest`；`mustHave` 描述**必须出现在真进程命令行里**的关键参数（join/spectate/custom 必须有 `+connect <address>`；join/spectate 还必须有 `+setinfo _platform_token`；全部必须有 `-game <modName>`） | 纯函数，无副作用；参数非法直接抛错，由调用方记 `PLAN_INVALID` |
| `buildProcessProbeScript(pids)` / `parseProcessProbe(stdout)` | 仿 `game-window-probe.cjs` 的做法，生成 PowerShell（`Get-CimInstance Win32_Process`）取 `ProcessId/ParentProcessId/Name/ExecutablePath/CommandLine`，输出 JSON，解析成数组 | 解析失败返回 `{procs:[], error}`；调用方记 `PROBE_FAILED`（不当作启动失败） |
| `pickRealGameProcess(procs, {gameRoot, modName})` | 在进程树里挑"最深、exe 位于游戏根目录内、命令行含 `-game`"的进程作为真进程，返回 `{pid, exePath, cmdline}` | 找不到返回 `null` → 记 `REAL_PROCESS_NOT_FOUND` |
| `argsDelivered(cmdline, mustHave)` | 判断 `+connect <address>` / `+setinfo _platform_token`（只看键，不比值）/ `-game <modName>` 是否都在；返回 `{ok, missing[]}` | `missing` 直接进日志与上报 |
| `redactCommandLine(cmdline)` | 把 `_platform_token <值>` 替换成 `<redacted>`，与现有 `redactLaunchArgs`（`launcher-core.cjs:248`）语义一致 | **所有日志/上报/诊断包前必须过这一道**，由测试兜底 |
| `classifyEngineLog(text, {address})` | 从引擎日志提取 `Connecting to X` / `Connection accepted by X` / 失败行（Couldn't connect、Server is full、Bad challenge、You have been kicked…），返回 `{attempted, accepted, target, failureLine}` | 无日志返回 `{attempted:false}` → 记 `ENGINE_LOG_UNAVAILABLE`，**不算失败** |

**不改动**：`stripStalePlatformInfo`（五键清理，`launcher-core.cjs:32/105`）、`platformInfoArgs`（:222）、`buildJoinArgs`（:230）、`buildLocalArgs`（:139）、`writeLauncherCfg`、`appendLog` 的现有行为与导出——`main.test.cjs` 现有断言必须全绿。

### 3.2 `esf-launcher/main.cjs`：启动计划 + 参数投递校验

- **新增模块级 `activeLaunch`**：`{id, kind, plan, token(仅内存), maskedToken, serverKey, address, issuedAt, stage, attempts, realExe, shellExe, reason, signals}`。三开（`--instance=`）按实例隔离。
- **`launch:join`（:1906）/ `launch:spectate`（:1926）地址来源改为服务端权威**：
  - `issueLaunchToken` 增加返回 `address`（来自 `requireServer` 的 `ip:port`）；客户端优先用 `issued.address`，旧服务端没有该字段时才回退渲染层的 `ip`/`port`。
  - 目标：无论前端传什么，**连的一定是票绑定的那台服**（直接消灭候选 ③）。
- **`spawnGame(args)`（:841）**：
  - 保留：`windowsHide:false`、`detached`、cwd、engine.cfg 分支（`detectEngineCfg`/`applyEngineArgs`）、`learnGameProcesses` 4s/12s、`appendLaunchLog` 行格式。
  - 新增：spawn 成功后 **3s / 6s / 10s 三次参数投递校验**（`probe → pickRealGameProcess → argsDelivered`）。
  - 判定：
    - 真进程存在且 `ok` → 记 `launch: args delivered pid=… exe=…`，进入 §3.4 连接观察；
    - 真进程存在但缺参 → 记 `launch: ARGS_DROPPED shell=<…> real=<…> missing=[…]` → 触发 §3.3；
    - 无进程 → 沿用 `watchGameWindow`（:1039）现有 exited 判定，**不重复弹窗**。
  - 失败怎么记：`appendLaunchLog`（userData/launcher.log）+ `log()`（模组目录 `esf_launcher.log`）双写，命令行一律 `redactCommandLine`。
  - 失败怎么报：进 §3.5 上报队列，`reasonCode=ARGS_DROPPED`。
- **`learnGameProcesses`（:531）**：一次 CIM 查询同时取 `Name/ExecutablePath/CommandLine`；`learnedGameNames` 语义不变（`isGameRunning`、关闭逻辑不受影响），额外把真进程路径记进 `activeLaunch.realExe`。
- **`checkGameDir`（:809）启动前校验加强**（现有报错文案不变）：
  - 模组目录必须含 `liblist.gam` 或 `maps/*.bsp`（现在只判目录存在）；
  - 若 `hlPath` 不在游戏根目录，或根目录里存在 `no_hl.exe` / `ESF_mp.exe` / `engine\engine.cfg` 布局，给**提示**（不拦截）；
  - 失败记 `GAME_DIR_INVALID` 并上报。

### 3.3 自愈：参数没到位 → 直连真进程重发（核心）

**触发条件（必须同时满足，避免误伤）**
1. `kind ∈ {join, spectate, custom}`（必须有 `+connect`；`local`/`guest` 只校验 `-game`，缺 `-game` 才触发）；
2. 真进程已稳定（连续两次探针命中同一 pid）；
3. `argsDelivered` 判定缺参；
4. 本次启动尚未做过直连重发（`activeLaunch.attempts < 2`）。

**动作**
1. `stopGameForSwitch()`（:581）结束整棵进程树（现有实现已先杀壳再杀子）；
2. **重新签票**：`api.launchToken(serverKey, purpose)`——`tokenService` 10s 复用 + 120s TTL，未过期会复用同一条，过期会新签；**绝不能拿旧 token 重发**（否则服务端 `PLATFORM_TOKEN_EXPIRED`）；
3. `prepareLaunch(token, username)`（:825）重写 `launcher.cfg` + 五键清理（直连是新进程实例，cfg 必须对应当前 token）；
4. 用**真进程 exe**（`activeLaunch.realExe`，其次 `no_hl.exe`，其次 `ESF_mp.exe`）+ **完整 `plan.args`**（含 `+connect`/`+setinfo`/`+exec`）+ 现有 compat/render 参数重新 spawn；
5. 再做一次参数投递校验；仍缺参 → 不再重试，记 `ARGS_DROPPED_AFTER_DIRECT`，弹一次可理解的提示（"这个整合包的启动方式平台无法自动接入，请把启动日志发给客服"），并上报。

**护栏**
- 有些客户端**必须**经壳启动（壳做 Steam/Rev 模拟初始化，本机 `rev.ini` 就是这种形态）。护栏：直连后 **8 秒内没有出现游戏窗口**（复用 `watchGameWindow`）→ 判定 `DIRECT_LAUNCH_FAILED`，**回退壳启动**（用原 token，不重签），把该 gameDir 标记 `directLaunchUnsupported`（写 settings，本次会话内不再尝试），并上报。
- 设置项 `launchStrategy: 'auto' | 'shell-only' | 'direct-only'`（默认 `auto`），客服/玩家可强制。
- **不做"永久直连优先"**：每次都走同一条阶梯（先按配置启动 → 校验 → 缺参才自愈），避免把一次推断固化成长期行为。

### 3.4 连接判定 `watchConnect(plan)`

spawn 后启动，最长 90 秒，节奏 2s / 3s / 5s / 8s / …（避免高频）。三路信号任一命中即 `connected`：

- **S1 引擎控制台日志（主信号，本地、不依赖插件）**
  - 启动参数追加 `-condebug`（设置项 `launchDebugLog`，默认开）；启动前把旧的 `qconsole.log` / `console.log` 记录起始 offset（只读增量）。
  - 路径覆盖：**游戏根目录与模组目录**都找 `qconsole.log` 与 `console.log`（本机实测在根目录；`amxx/local-verify.cjs` 注释写的是模组目录，两者都要覆盖）；按 latin1 读，避免 GBK 乱码。
  - `Connection accepted by <票地址>` → connected；`Connecting to <其它地址>` → `WRONG_TARGET`；失败行 → `CONNECT_FAILED:<行>`。
  - **脱敏**：增量在写日志/上报前必须 `redactCommandLine`；**诊断包不整段附引擎日志**，只附分类结果 + 最多 20 行脱敏片段。
  - 会话结束后把本次 condebug 日志截断/删除（避免长期堆积与凭证残留），结论保留在 `launcher.log`。
  - 若 15 秒内没出现任何引擎日志 → 记 `ENGINE_LOG_UNAVAILABLE`，**不算失败**，继续用 S2/S3。
- **S2 平台凭证消费（权威，但只对装了插件的服有效）**
  - 新增 `GET /api/launch-token/status?token=…`（见 §3.6）：`{found, used, usedAt, serverKey, pluginAuth}`；`pluginAuth` 由 `amxx_builds`（`plugin='platform_auth'`，age ≤ `env.amxx.heartbeatStaleSeconds`）判定。
  - `used=true` → connected；`pluginAuth=true` 且 60 秒后仍 `used=false` → `PLATFORM_REJECTED`（客户端只报"凭证未被服务端接受"，具体 MISSING/EXPIRED 仍以服务端日志为准）。
  - 217 三个房间 `pluginAuth=false` → **不因 used=false 判失败**。
- **S3 A2S 玩家列表（交叉验证）**
  - 复用现有 `GET /api/servers/detail?serverKey=…`（`server/src/routes/servers.js:214`，已有 `playerList`）。
  - 匹配：平台 `gameName` 或 `config.cfg` 里的 `name`（去颜色控制符、GBK/UTF-8 归一、31 字节截断、大小写不敏感）。命中 → connected；S1 已 accepted 时以 S1 为准（列表可能延迟或被过滤）。

**结果落盘**：`appendLaunchLog('connect: result state=connected signal=engine-log elapsed=6.2s')` + `log()` 同步（保持现有行格式，只增新行，统一前缀 `launch:` / `connect:` 便于 grep）。

**退出分类**：参数已投递但未 connected 时进程退出 → `PLAYER_QUIT_BEFORE_CONNECT`；connected 之后退出 → 正常退出（现有 `hideToTrayForGame` 的"游戏已退出，平台已恢复"不变）。

### 3.5 presence 三态 + 平台失败上报

**客户端状态机**（`main.cjs` 新增 `launchState()`，`presence:ping`（:1594）改为读它）

| 内部状态 | 上报 state | 是否带 serverKey |
|---|---|---|
| 无游戏进程 / 失败 | `lobby` | 否 |
| 已签票/已 spawn，参数投递未确认 | `starting` | 否 |
| 真进程在跑且参数已投递，未确认进房 | `ingame` | 是 |
| 已确认连进房间 | `connected` | 是 |

> 现状是"有进程就 `ingame` + 带 `serverKey`"，等于把"在主菜单"显示成"在某服"。这是要修的第二个谎。

**兼容旧服务端**：`/api/config` 的 `apiVersion` 现在恒为 1，本次升 2。`apiVersion < 2`（或拉取失败）时降级映射：`starting → lobby`、`ingame → ingame`、`connected → ingame`——保证任何情况下都不谎报"已进服"。结果做一次性缓存。

**服务端**
- `server/src/routes/presence.js`：`pingSchema.state` 扩为 `z.enum(['lobby','starting','ingame','connected'])`（旧值照常可用）。
- `server/src/services/economy.js:28` `awardPresenceCoins`：`connected` 视同 `ingame`（2 金/分），`starting` 按大厅 1 金/分——**不新增薅金口子，也不减现有 ingame 收益**。
- `GET /api/presence`、`GET /api/members`、`GET /api/members/presence`（`routes/members.js:63/206`）排序 `ORDER BY (p.state='ingame') DESC` → 改为 `p.state IN ('ingame','connected')`。
- 迁移 `server/sql/060_presence_states.sql`：`ALTER TABLE presence MODIFY state ENUM('lobby','starting','ingame','connected') NOT NULL DEFAULT 'lobby';`（`presence` 每用户一行，ALTER 很快；仍走维护窗口 + 备份）。**建议分两步**：先只加 zod 枚举 + `apiVersion=2`（写入时把 `starting/connected` 归一成 `lobby/ingame` 落库），确认稳定后再改列——回滚成本最低。

**前端显示**（`esf-launcher/src/lib/presenceDisplay.js`）
- `activityOf`：`connected` → 现有"游戏中 · 服务器/地图"；`ingame` → "游戏已启动 · 未进服"；`starting` → "正在启动游戏"；其余不变。
- `presenceToneFor` / `activityWeight`：`connected` 等同 `ingame`（不染色、权重 2），`starting` 等同 lobby。

**失败上报**：`POST /api/launch-report`（requireAuth + 限流）
- body：`{serverKey, address, purpose, stage, reasonCode, detail(≤2KB, 已脱敏), launcherVersion, entryExe, realExe, argsDelivered, missingArgs, signals:{engineLog, tokenUsed, a2s}, elapsedMs, clientOs}`。
- 落库新表 `launch_reports`（迁移 `061`）：`id / user_id / server_key / address / purpose / stage / reason_code / detail(JSON) / launcher_version / created_at`，索引 `(user_id,created_at)`、`(server_key,created_at)`、`(reason_code,created_at)`；**只存脱敏后的内容**。
- 读取：给值班台留 `GET /api/admin/launch-reports`（admin/ops）；本轮可先只做写入 + 一条 SQL 排查口径，避免再次"217 API 不记请求日志 → 查无实据"。
- 客户端：上报失败不阻塞玩家（try/catch，静默重试 1 次）。
- 隐私：不上传 IP、昵称全文、token、引擎日志原文（只上传分类结果 + 脱敏片段）。

### 3.6 服务端小改（随统一发版，不单独上线）

1. `GET /api/launch-token/status`（`server/src/routes/launch.js`）：requireAuth + 限流；`SELECT id, used_at, authorized_until, server_key FROM launch_tokens WHERE token=? AND user_id=?`（**只回本人**）；返回 `{found, used, usedAt, serverKey, pluginAuth}`。
2. `POST /api/launch-report`（新 `server/src/routes/launchReport.js` 或并入 `launch.js`）。
3. presence 三态（zod + 排序 + 经济）+ 迁移 060；`launch_reports` 表 + 迁移 061。
4. `GET /api/config` 的 `apiVersion` 1 → 2（能力协商开关）。
5. `issueLaunchToken` 返回值增加 `address`（权威地址）。
6. **不动**：tokenService 的签发/复用/权限判定、ranked / challenge / arena 逻辑、AMXX 插件。

### 3.7 兜底路径与对话框对齐

- `launchDirectNoHl`（:1094）重写为 `launchRealExeDirect(exePath, plan)`：**必须用完整 `plan.args`**（含 `+connect`/`+setinfo`/`+exec`），不再是 `['-game', modName()]`；保留 `windowsHide:false` / `detached` / cwd / `spawnedGamePids`；候选顺序 `activeLaunch.realExe` → `no_hl.exe` → `ESF_mp.exe`。失败记 `DIRECT_LAUNCH_FAILED` 并上报。
- `showNoWindowDialog`（:1117）：按钮从"直接启动 no_hl.exe"改为"用完整参数直接启动游戏"，点击后走 §3.3 的**重签票 + 完整参数**路径；文案同步改。
- `watchGameWindow`（:1039）：判定与文案不变，新增把 reason 写进 `activeLaunch.stage` 以便上报。
- `app:export-diagnosis`（:1237）：追加"本次启动结论"段（stage / reason / signals / realExe / argsDelivered），引擎日志只附脱敏分类片段。

---

## 4. 不破坏既有行为的护栏（对应需求 4）

| 既有行为 | 护栏 |
|---|---|
| 凭证修复（五键清理 + 命令行 `+setinfo`） | 不改 `stripStalePlatformInfo` / `platformInfoArgs` / `buildJoinArgs` 的输出；`main.test.cjs` 现有断言作为门禁 |
| 12-27 v3 成功路径 | **参数到位时零额外动作**：不重签票、不杀进程、不重发；engine.cfg 分支不变 |
| 普通对局 / 本地开图 / 游客 / 自定义直连 | `plan.kind` 区分；`local`/`guest` 只校验 `-game`，不触发连接判定与上报（避免噪音） |
| 已有日志格式 | `appendLaunchLog` 与 `log()` 行格式不变，只增新行（新行统一 `launch:` / `connect:` 前缀） |
| 关闭/切服逻辑 | `learnedGameNames` / `spawnedGamePids` / `stopGameForSwitch` 语义不变，只扩展 learn 的字段 |
| 三开验收 | `activeLaunch` 按 `--instance` 隔离，沿用现有 cfg/端口隔离思路 |

---

## 5. 验证方式（不开用户游戏窗口）

**V1 纯单测（无进程）**：§3.1 全部纯函数 + `main.test.cjs` 扩展断言（见 §6）。

**V2 桩进程端到端（真实 spawn，不碰真客户端、不开真实游戏窗口）**
- 用 `Add-Type -TypeDefinition … -OutputAssembly … -OutputType ConsoleApplication`（PowerShell 5.1 可用；备选 `.NET Framework csc.exe`）生成两个**真 exe** 桩（`spawn` 不带 shell 不能跑 `.cmd`，必须是 exe）：
  - `stub-shell.exe`：丢弃全部参数后拉起 `stub-game.exe`；
  - `stub-game.exe`：把收到的命令行写入文件；若含 `+connect` 则向本地 UDP 端口发包，并向模拟引擎日志写 `Connection accepted by <addr>`。
- 在临时目录伪造游戏根（`hl.exe`=桩壳、`no_hl.exe`=桩真进程、`esf/` 模组目录、`maps/`、`config.cfg` 残留），settings 指过去，跑**真实 spawn 路径**：
  - A：壳丢参 → 判定 `ARGS_DROPPED` → 自动直连真进程 → 真进程命令行含 `+connect`/`+setinfo`；
  - B：桩真进程写了 `Connection accepted` → 状态机走到 `connected`，presence 发 `connected`；
  - C：桩真进程不写连接 → 90 秒后记 `CONNECT_TIMEOUT` 并产生 `launch-report` 请求体（用本地假后端断言字段与脱敏）；
  - D：直连后 8 秒无窗口 → 回退壳启动，不重复重试。
- 这层证明的是**契约**：参数一定到达真进程、连接一定被验证、失败一定被分类并上报。

**V3 真机端到端（需另行授权；按用户 2026-12-26 规矩做成"双击脚本 → 屏幕显示结果"）**
- 一个 `验收-进服链路.bat/.ps1`：自动起本地测试服（listen server，复用 `amxx/local-verify.cjs` 做法）→ 用启动器同一套 plan 拉起客户端连本地服 → 屏幕上直接显示四行结果：①真进程命令行是否含 `+connect` ②引擎日志是否出现 `Connection accepted` ③本地库里凭证是否被消费 ④presence 上报的状态。
- 不写"用户照着做"文档；**本轮不做**（只读），列为发版前验收项。

---

## 6. 要补的测试

**客户端**
- `tests/launch-plan.test.cjs`（新）：`buildLaunchPlan` 五种 kind 的 args 与 mustHave；`argsDelivered` 命中/缺 `+connect`/缺 `+setinfo`/地址不同/大小写与引号；`redactCommandLine` 输出不含 token；`classifyEngineLog` 的 accepted / attempted / 其它地址 / 失败行 / 无日志；`pickRealGameProcess` 的多层进程树、壳与真进程同名、exe 不在游戏根目录。
- `tests/game-process-probe.test.cjs`（新，仿 `game-window-probe.test.cjs`）：脚本生成与解析的字段序、异常输出、超时。
- `tests/main.test.cjs`（扩展）：① 现有 join/spectate/local 参数断言**保持不变**（防回归）；② presence 三态下的 state 与 serverKey；③ `apiVersion=1` 降级映射；④ 缺参触发直连重发（断言第二次 spawn 的 exe 与 args，且**重新签票**）；⑤ 日志与上报体不含完整 token。
- `tests/presence-priority.test.cjs`：状态枚举扩到 4 态，576 组合属性测试同步。

**服务端**（`server/test/`）
- `presence-states.test.js`：新状态写入/读取、旧客户端 `lobby`/`ingame` 不受影响、非法值 400。
- `launch-token-status.test.js`：只回本人、used 判定、`pluginAuth` 判定。
- `launch-report.test.js`：字段校验、**body 里出现 token 字符串则拒绝或落库前剥离**、限流。
- 经济：`connected` 计 2 金、`starting` 计 1 金。

**门禁**：`npm test`（现有 15 个测试文件全绿 + 新增）、`npm run lint`、server 测试集、迁移在本地 dev DB 演练（**不改 217**）。

---

## 7. 风险与回滚

| # | 风险 | 影响 | 缓解 | 回滚 |
|---|---|---|---|---|
| 1 | 直连真进程在某些整合包上起不来（壳做 Steam/Rev 初始化） | 玩家进不去 | 8 秒无窗口即回退壳启动 + 标记该目录不再尝试 + 上报；设置可强制 `shell-only` | 设置项即时降级为今天的行为 |
| 2 | `-condebug` 可能把 token 写进引擎日志 | 凭证泄露面扩大 | 只读增量、写入前脱敏、诊断包不附原文、会话结束截断；设置可关 | `launchDebugLog=off` |
| 3 | 新 presence 状态与旧服务端不匹配 | 400 / 被拒 | `apiVersion` 协商 + 降级映射；zod 兼容旧值 | 服务端把 `apiVersion` 改回 1 |
| 4 | ENUM 迁移锁表 | 短暂不可用 | `presence` 每用户一行，ALTER 很快；维护窗口 + 备份；**建议分两步（先不改列）** | 迁移回滚脚本把 `starting/connected` 归一为 `lobby/ingame` 后收回二值 ENUM |
| 5 | 自愈时重新签票 | token 量增加 | `tokenService` 10s 复用未变，仅自愈时多签一次 | 关闭自愈（`launchStrategy=shell-only`） |
| 6 | 误判"参数没到位"导致无谓杀进程 | 打断正常游戏 | 三重触发条件 + 连续两次探针确认 + 只允许一次自愈 | 同上 |
| 7 | 上报接口被刷 | 脏数据 | 限流 + 只回本人 + body 大小限制 + 不存原文 | 关接口（`apiVersion` 降级后客户端不再发） |
| 8 | 引擎日志路径/编码差异（GBK、qconsole vs console、根目录 vs 模组目录） | 判不出连接 | 多路径 + latin1 + 只依赖 ASCII 关键字；无日志不算失败 | 关闭 S1，仅用 S2/S3 |
| 9 | 12-27 v3 成功路径回归 | 已修好的又坏 | 参数到位时零额外动作；现有断言全绿作门禁 | 回滚到 0.6.73 |

**回滚总原则**：客户端两个设置项（`launchStrategy=shell-only`、`launchDebugLog=off`）可即时降级为今天的行为；服务端把 `apiVersion` 改回 1 即可让新客户端退回旧行为；发版层面按现有更新器回滚到 0.6.73。

---

## 8. 建议执行顺序（给执行模型）

- **P0（发版必须）**：§3.1 纯函数 → §3.2 参数投递校验 + 权威地址 → §3.3 自愈 → §3.7 兜底对齐 → §3.4 S1 引擎日志 → §3.5 presence 三态（客户端 + 服务端 zod + `apiVersion`）+ 上报接口与表 → V1/V2 测试。
- **P1（同版或下一版）**：S2 凭证消费接口、S3 A2S 交叉验证、值班台读取页。
- **P2（后续）**：把"某客户端目录的启动策略"做成可远程下发配置。

---

## 9. 本轮未做 / 需另行授权

- 未改任何产品代码、客户端文件、线上环境；未开游戏、未驱动游戏窗口、未注入输入。
- 真机 V3 验收、发版、部署 217、执行迁移，均需另行授权（发版仍固定交给长期保留的发版专用会话）。
- 仍未知：三个账号（144 / 145 / 148）用的是哪种客户端目录与主程序——**这正是本方案要消灭的盲区**：上线后 `launch-report` 会直接给出 `entryExe` / `realExe` / `argsDelivered` / `reasonCode`。
- 方案被采纳后，`docs/kb/` 的决定页与变更日志由执行侧同步更新（本轮只读，未写 KB）。
