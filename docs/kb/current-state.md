---
title: 线上现状
category: state
tags: [state, versions, deployment]
updated: 2026-12-10T00:00:00+08:00
---

# 线上现状（2026-12-05）

只放"现在是什么"，决策理由见 [[migration]]、[[launcher-updater]]、[[ranked-challenge]]、[[amxx-plugins]]、[[lobby-presence-sound]]、[[account-security]]、[[maintenance-channel]]。
任何数字变化后**直接改这里**，不要留下旧值。

## 版本

| 项 | 值 |
|---|---|
| 启动器线上版本 | **0.6.66**（tag `v0.6.66` → `58b0738`；安装包 134,486,540 B；2026-12-05 18:58 发布；3D 金属段位勋章、大厅保持正式版布局 + 单行公告、系统弹窗换应用内对话框、注册即时校验、键盘焦点与动效统一） |
| 服务端线上 bundle | 观战闸门修复（`canSpectate` 镜像 `tokenService`、观战分支收口 `joinSpectate`、公开服 400 文案、`env.js` 期望值 0.70）+ **大厅字段补齐**（房间顶层 `spectatorCount` / `spectatorLimit`、约战房摘要 `map` + `status`、`/api/config` 的 `noticeSource` / `noticeUpdatedAt`）+ 早已在线上的 BYOS 自建服（`052_byos_servers.sql`）：193,474 B / 34 SQL / 21 路由，sha256 `6fff32a8…`；2026-12-05 15:36 部署（源码已随 `v0.6.66` 入库），`health: up`，57 张表，**无新迁移**；0.6.66 发布时 bundle 与线上一致（未改动），API 未重启 |
| AMXX 插件 | **0.70**（0.69 的全部行为 + 排位/擂台对 `purpose=spectate` 放行）；已应用到 114 两台游戏服，`fcx-1v1-1` 心跳 2026-12-05 12:45:20 上报 0.70 |
| 更新源 | https://119.29.82.217/updates/ |

## 服务端

| 项 | 值 |
|---|---|
| 平台 API / 更新源 | https://119.29.82.217（Caddy 反代 → 127.0.0.1:3000） |
| 新服务器 | 119.29.82.217，Windows Server 2022，主机名 10_1_0_13 |
| 老服务器（已下线） | 119.91.99.176，Windows Server 2012 R2；2026-11-30 07:44 停 API、封 3000、删 `esfops`、复位 `LocalAccountTokenFilterPolicy` 后关机（磁盘保留，云控制台可再开机） |
| 游戏服 | 114.132.84.150，Windows Server 2016，端口 27016 / 27017 |
| 数据库 | 217 本机 MySQL 8.0.29，库 `esf_platform`，端口 3306，utf8mb4 |
| 服务端代码 | `C:\esf\server`（API）、`C:\esf\updates`（更新 feed / AMXX）、`C:\esf\caddy` |
| 运行时 | `C:\esf\node\node.exe` 18.20.8、npm 10.8.2（不在 PATH）；`package.json` engines 写 node>=20，实际 18 仅警告 |
| 计划任务 | `ESFMySQL`、`ESFAPI`、`ESFCaddy`（开机自启）；另有 5 分钟看护任务 |

## 发布链路

`scripts\release.ps1`（PS 5.1，必须 `-Approved`）：

1. bump `esf-launcher/package.json` + lock；更新 `releases.json`、官网、部署脚本、KB；
2. 重建 `deploy\esf-server-bundle.zip`，跑 `check-versions`（应 12 PASS）；
3. eslint、启动器测试、vite build；
4. 校验服务端 bundle 的 sha256/size 与 manifest，再 commit + tag + push；
5. 等 GitHub Actions 产物，下载并校验 exe sha512；
6. WinRM 部署 217：客户端资产 + 服务端 bundle（备份 → 停 API → 解压 → `npm install` → `migrate.js` → 失败回滚）+ .env + 重启；
7. 验证 latest.yml / HEAD / Range / 双端 `/api/config`。

逃生开关：`-SkipServerDeploy` 只发客户端；`-SkipDeploy` 只准备产物；`-SkipWait` 不等待 Actions。

## AMXX 插件

| 项 | 值 |
|---|---|
| 当前源码 BUILD | **0.70**（`esf_platform_auth.sma:26`、`esf_ranked_lock.sma:27`；包版本只取 auth 的 BUILD，`test_ranked.sma` / `esf_gamemode.sma` 没有 BUILD 常量）。相对 0.69 只加了 `esf_ranked_lock` 排位分支的 spectate 例外，`test_ranked.sma` r16 行为（非平台局/混合局不踢人、回落 legacy、中途不能分队、BattleLimt 每场复位 10）不变 |
| 生产 `.env` 期望值 | `AMXX_EXPECTED_PLATFORM_AUTH=0.70`、`AMXX_EXPECTED_RANKED_LOCK=0.70`、`AMXX_EXPECTED_TEST_RANKED=0.53`（0.70 包没有改 `test_ranked` 二进制）、`AMXX_EXPECTED_GAMEMODE` 未设（回落 `env.js` 默认 1.0.0） |
| 线上心跳 | `amxx_builds` 只有 `fcx-1v1-1` 两行（platform_auth / ranked_lock 均 0.70，与期望一致 → 插件中心不再 drift）；`test_ranked` 与其余服务器没有心跳行 → 插件中心显示 `missing`（不是 drift） |
| 受管插件 | esf_gamemode / esf_platform_auth / esf_ranked_lock / test_ranked |
| 分发 | `scripts\publish-amxx.ps1` → 217 `C:\esf\updates\amxx` → 114 `ESFAmxxUpdate` 计划任务 |
| 比赛服 | 仅 114 `fcx-1v1-1`；217 两台 EVM 为约战服/公开服，不参与排位 |
| 本地编译 | amxxpc 1.10.0.5392 + `-d1` + UTF-8 无 BOM（`amxx\tools\build-current.ps1`） |

## 当前待办

1. **0.6.62 / 0.6.63 / 0.6.64 已连续发布**：0.6.62 客户端默认 HTTPS + 就地更新备份/校验/回滚；0.6.63 私聊、频道三栏、设置折叠、地图本地开图、更新看门狗；0.6.64 开赛房只给排队/观战 + 服务端拒绝加入凭证、Steam 目录引导、受保护目录改手动下载、约战 0:0 作废。0.6.64 于 2026-11-30 23:41 发布（未改服务端）。
2. **仍未关闭的真人项**：0.6.58→0.6.60 自动更新、0.6.59 覆盖安装、真实 FCX 模型包上传/审核/安装/游戏内验证、卸载恢复、1180×780 上传安装、真实网络资源库分页。按 `docs/ACCEPTANCE-DEFERRED-2026-11-22.md` **暂缓不等于通过**。
3. **更新看门狗已随 0.6.63 发布**：装后启动新版观察 20 秒，崩溃则还原备份、写 `reason=start-crash` 并重开旧版；单测 32 项 + 两条模拟通过。
4. **P0-C 收尾**：客户端默认已 HTTPS；217 的明文 3000 按用户决定**保持开放**；老 119 已于 2026-11-30 停机下线。IP 证书是 Let's Encrypt 6 天短周期，靠 `ESFCaddyWatch` 5 分钟自愈 + 自动续期。
5. **0.6.62 的已知限制**：候场只登记不自动进场；目标地图来自 A2S，最多滞后 15 秒；看门狗未做（见第 3 条）。
6. 217 Node 18 与 `engines>=20` 不一致；下次维护窗口评估升到 Node 20/22。MySQL 里老 119 的 `esf_app@119.91.99.176` 授权已于 2026-12-01 删除，只剩本机与 114 的账号。
7. 文档入口已整理：新增 `docs/README.md` 单一入口，23 份历史交接/阶段设计/旧评估/旧发布清单移到 `docs/archive/`；`docs/RELEASE.md` 已改为 `scripts/release.ps1` 一键流程（`-Approved` 闸门、`-SkipServerDeploy` 不重启 API、老机下线、缓存与兜底）。
8. UI 收尾见 `docs/HANDOFF-2026-11-30.md` 第 6.5 节。已完成（随 0.6.63/0.6.64 发布）：私聊、频道三栏（服务端已读）、设置分区折叠 + 吸底保存、地图库「本地开图」CTA、1366×768/1180×780 横向溢出回归、字号 token 收敛（新样式区 + `npm run check:fonts` 基线守门）、频道/私聊错误态与重试、频道与私聊轮询合并、版面基线 `npm run check:layout`（关键容器 ±2px）。剩余：整站字号 token（历史样式仍有 1165 处写死，靠基线只降不升）、视觉截图基线（动态内容噪声大，暂以版面基线代替）。
9. **私聊与频道服务端已上线，客户端已随 0.6.64 交付**（2026-11-30 23:41）：`046/047` 已单独应用，生产 `/api/chat/state` 401 探针通过；用户已验收这几轮功能并同意发版。剩余真人验收项见第 2 条。
10. **迁移 baseline 已改成核对式（发 1，本地完成、**未上线**）**：`schema_migrations` 只跑没执行过的 SQL，`--force` 才整体重放；baseline 不再「只登记不执行」——`server/scripts/migrate.js` 从迁移文件文本推导它应该产出的对象（表 / 视图 / 存储过程 / `ALTER TABLE ADD COLUMN` 的列 / `ADD [UNIQUE] KEY|INDEX` 的索引 / `MODIFY COLUMN` 的列类型 / `ADD CONSTRAINT` 外键），逐个用 information_schema 核对：齐全才登记，缺哪个就执行该文件补建后再登记，推不出对象（纯数据修补）则不登记、报错中止并给出人工登记用的 INSERT 与 checksum；文件循环结束后再做一次全量复核，已登记文件的对象缺一个就报错中止并列出「文件 → 对象」。apply 模式与 `--force` 语义不变（已登记文件照旧跳过）。当前仓库里推不出对象的只剩 `002_seed.sql`（纯种子 INSERT）。生产库是 2026-11-08 那次迁移建的（当时建库还没写显式 COLLATE），**发 1 上线前必须先跑生产只读核查**（见 [[migration]]）。`006` 的 `assets.kind` 截断已修为超集枚举。
11. **治理闭环与 0.6.65 已发布（2026-12-01 03:32）**：`049_moderation.sql`（举报工单 + 处罚表）；频道/私聊举报进同一队列；管理台「举报处理」支持警告/禁言/封禁/驳回，审计留痕；禁言拦截频道与私聊发送，永久封禁拦截登录与请求；管理员仍不能读私聊正文，只看被举报那条快照。同版本还带：上传多文件（≤8）与流式进度、资源下架（作者/管理员）、协作者动态（PR/推送，需仓库 secret `ESF_PULL_SECRET`）、成员抽屉加入/观战。
12. **玩家意见两条修复（2026-12-05）**：服务端已部署、插件 0.70 已发布并在 114 生效，客户端已随 **0.6.66**（2026-12-05 18:58）发布。游戏内真正观战（排位 / 擂台 / 约战）仍需真人双开验收（`docs/GAME-ACCEPTANCE-RUNBOOK.md`）；服务端与插件就位不等于验过。
13. **线上代码已可从仓库复现**：服务端与客户端改动已随 `v0.6.66` 提交并打 tag（`58b0738`），`package.json` = 0.6.66；`check-versions` 12 PASS。旧工作树未入库的问题已解决。
14. **插件中心观测缺口**：`test_ranked` 与非 `fcx-1v1-1` 的服务器都没有心跳行（`missing`），`AMXX_EXPECTED_TEST_RANKED` 停在 0.53；要让插件中心对全部受管插件给出可信状态，需要补心跳或把它移出 `HEARTBEAT_PLUGINS`。
15. **发 1 待发版清单（2026-12-08，本地已完成，未上线）**：① 新增 `server/sql/053_ranked_match_players_user_index.sql`，给 `ranked_match_players` 加 `KEY idx_rmp_user (user_id, match_id)`（幂等：先查 information_schema.statistics 再决定是否 ADD）。成员栏 `/api/members` 与 `/api/members/presence`（800ms 轮询）里「按 user_id 过滤」的相关子查询因此走覆盖索引（本地 EXPLAIN：`key=idx_rmp_user`、`type=ref`、Extra `Using index`）。**更正一个常见误解**：外键 `fk_rmp_user` 会让 MySQL 附带建一个只含 user_id 的单列索引，所以并不是「完全没有 user_id 索引、必然全表扫描」；053 的收益是覆盖索引（把 match_id 一起带进索引）以及索引不再依赖建表方式与外键历史。② 修掉全新建库的排序规则混用（见 [[known-issues]] 第 10 条）：migrate.js 内联 `CREATE TABLE` 只写 `DEFAULT CHARSET=utf8mb4`，MySQL 8 下固定是 `utf8mb4_0900_ai_ci`，与建库时写的 `utf8mb4_unicode_ci` 不同 → `JOIN servers.server_key = ranked_matches.server_key` 报 `Illegal mix of collations`，`/api/servers` 直接 500，本地后端 10 个用例因此失败。内联建表现在显式写 `COLLATE utf8mb4_unicode_ci`；**已存在的表不会被改动，线上库零影响**（CREATE TABLE IF NOT EXISTS 是空操作）。

16. **部署产物与运维记录（2026-12-05，两次部署）**：平台服**没有**残留 staging 目录（部署是直接解压覆盖 `C:\esf\server`）。第二次（15:36，大厅字段）上传包 `C:\esf\server-bundles\esf-server-bundle-lobby-20261205-153605.zip`（193,474 B），备份 `server-src-pre-lobby-20261205-153650.zip`（3,774,427 B）、`env-20261205-153650.bak`（3,176 B）、`esf_platform-20261205-153606.sql`（726,359 B）；第一次（12:42，观战闸门）的 `esf-server-bundle-spectate-20261205-124244.zip` 与对应备份仍在原处。`ops_jobs` 49–54 全部 `done`（49 触发插件更新，50–54 只读探测；50/51 的路径被 MySQL 字符串转义吃掉反斜杠、无输出，52/53 是修正后的复测）。都是可留存的记录，不需要清理。

17. **发 2 待发版清单（2026-12-08，本地已完成，未上线）**：① 排位结算统一到存储过程 `settle_ranked_match`——管理员手动结算（`POST /api/ranked/finish`）原来走 JS 写死的 +25/-20，现在与插件结算同口径（动态 Elo K=40/24/16/8、24h 重复对手倍率 1.00/0.60/0.30/0.00、AFK 判负 -30 / 被掉线方战胜 +10）；插件自动结算的路不变，历史数据不追溯。② 约战回合统一到 `report_challenge_round`——HTTP `finishRound` 改成事务内 CALL（校验在事务内 `FOR UPDATE`），并且**每局重新计时**（`started_at = NOW()`），修 BO3 第 2/3 局还在打就被超时清理误关房间（`time_limit_sec` 是单局上限）。③ 三个存储过程的唯一权威副本挪到 `server/sql/procedures/`，每次 migrate 重建（DROP + CREATE）、**不登记进 `schema_migrations`**；`sql/036/037/039/042` 只留注释，migrate 的「内容有变化，但已执行过，跳过」是预期噪音。④ 顺带修掉 `settle_ranked_match` 写 `ranked_win` 金币流水那条 SQL 的**不存在的表别名 `b.`**——只要有人押中整场结算就 `ER_BAD_FIELD_ERROR`（见 [[known-issues]] 第 12 条）；意味着线上「押中了却没到账」的排位场次是可能的，上线前核查语句见 [[migration]] 同名小节与 `docs/FA2-ACCEPTANCE-RUNBOOK.md`。⑤ `total_earned` 口径：用户拍板**接受差异**——统一后管理员结算的场次不再累计 `total_earned`，**不改存储过程**，只在发版说明与 KB 写清楚。**本地验证**：全新建库 57 张表 + 3 个过程且 `SHOW CREATE PROCEDURE` 与 `sql/procedures/*.sql` 逐字一致，`npm test` 171/171 全绿；真人回归清单（排位 1 场 + 约战 BO3 1 场 + 单局打满 15 分钟不被误关）见 `docs/FA2-ACCEPTANCE-RUNBOOK.md`。**未发版、未打包、未连生产库、未 push、未合并主目录**。

18. **发 3 待发版清单（2026-12-09，本地已完成，未上线）**：① 新增 `server/sql/054_users_game_name_unique.sql`：
    给 `users.game_name` 加 `UNIQUE KEY uk_game_name (game_name)`（`ALGORITHM=INPLACE, LOCK=NONE`，在线加、允许并发 DML）；
    应用层查重保留（友好提示 + 「昵称不能与别人账号名相同」）。② `migrate.js` 执行 054 前**先查重**：
    `users.game_name` 有重复值就**报错中止**并列出清单（昵称 + id/username/created_at），
    既不静默跳过也不登记迁移（不留半完成状态）；手工跑 054 时有重复值会直接 ERROR 1062。
    ③ 注册（`routes/auth.js`）与改昵称（`routes/me.js`）捕获 `ER_DUP_ENTRY`，
    由 `lib/errors.js` 的 `duplicateConflict()` 按唯一键名翻译成与应用层一致的 409 文案；
    全局 `errorHandler.js` 的兜底保持不动（还兜着 `uk_username` 等）。
    ④ 测试夹具的硬编码昵称全部改成带运行戳的全局唯一值（api / assets-package / byos-servers /
    challenge-server-gate / challenges / dm / moderation / pull-events / ranked / ranks / titles 共 11 个文件），
    否则加了唯一索引后夹具自己会撞名。**本地验证**：无重复时 migrate 建索引成功（全新库 57 表 + 36 条迁移），
    有重复时 migrate 报错中止且清单正确（不登记、不建索引）；新增 `server/test/register-race.test.js`（4 项）
    与 `server/test/admin-delete-user.test.js`（2 项），`npm test` **177/177** 全绿。
    ⑤ **发 3 返工（2026-12-09，核对发现的高严重度回归）**：注销账号原本把 `game_name` 写成常量
    `'已注销账号'`，与 `uk_game_name` 冲突 → 第二个注销账号直接 409，注销功能不可用；
    若生产已有 ≥2 条这样的历史注销记录，054 的前置查重还会让 migrate 中止、发 3 上不了线。
    现在注销写入 `CONCAT('已注销账号_', id, '_', 随机后缀)`（照抄同一条 UPDATE 里 `username` 的做法）；
    `lib/errors.js` 的 `duplicateConflict()` 改**精确匹配**键名（`==` 或以 `.`+键名 结尾），
    避免 `uk_game_name_history` 这类索引名被误翻译成昵称冲突。
    全仓扫过 `game_name` 写入点：只有注销、注册、改昵称三处；AMXX 插件只 SELECT `game_name`
    同步到游戏引擎昵称、不写平台库 → 不会撞车，插件不改。
    **生产库查重语句见 [[migration]] 同名小节（含历史注销账号查询与生产同版本手工 ALTER 验证）；
    若查到重复，去重策略待用户拍板，本次不改历史数据。**
    **未发版、未打包、未连生产库、未 push、未合并主目录**。

19. **架构修复 A 批（读路径放大与查询健康）5 条 + C2 迁移可逆约定（2026-12-10，本地完成，未上线）**：
    ① `/api/servers` 的查询放大：查询数从「`3 + 活跃排位局数 + Σ每台服务器(0|3|4|7)`」的公式值降到**固定 8 条**
    （排位选手一条 `IN` 查询取回所有局、约战身份/观战人数各一条、擂台态一条窗口函数查询）；
    另加 **5s 短缓存**（`SERVERS_CACHE_MS=0` 可关，按 userId 分，写操作经房态版本号立刻失效）。
    ② 连接池补 `connectTimeout` / `acquireTimeout` / `queueLimit`，取不到连接时返回 **503 + `code:'DB_BUSY'`**
    （不再是无限排队；客户端轮询失败保留旧数据）。
    ③ `GET /api/challenges` 不再写库：过期回收交给已有的 15s 定时器（`serverPoller.expireChallenges()`），
    读接口只按状态谓词判定过期。
    ④ 新增迁移 **`server/sql/055_ranked_profiles_indexes.sql`**（`idx_rp_rank (rating, wins)` + `idx_rp_matches (matches)`），
    配套 `server/sql/down/055_ranked_profiles_indexes.down.sql`；**下一个可用迁移编号 056**。
    ⑤ 轮询端点限流：`serversLimiter` / `membersLimiter` / `membersPresenceLimiter` / `rankedStateLimiter` / `presenceLimiter`
    （60s 窗口，阈值按真实轮询频率留 3~5 倍余量，可用环境变量单独覆盖），计数键 `userId || ip`；
    限流器挂在 `requireAuth` 之后，测试环境可用 `RATE_LIMIT_ENFORCE=1` 强制生效。
    ⑥ 成员名册不再按 `u.id ASC LIMIT 500` 截断（**id>500 的成员原本永远不出现**），改为游标分页
    （`?cursor=&limit=`，默认 200、上限 500，响应追加 `nextCursor` / `hasMore` / `total`）。
    ⑦ **C2 迁移可逆约定先行落地**：`server/sql/down/`（约定见该目录 README）、回滚执行器
    `server/scripts/migrate-down.js`、migrate 全量复核改为先自愈再中止；**migrate 的授权签发已前移到
    存储过程重建之前**（MySQL 的 `DROP PROCEDURE` 会连带删掉过程上的 `GRANT EXECUTE`，所以重建后还要补签）。
    **本地验证**：`npm test` **196/197**（干净库上唯一失败项是既有的 `api.test.js:541`，与 A 批无关，见 [[known-issues]] 第 16 条；A 批新增的 20 项全通过）；最坏态 `/api/servers` 端点查询数 8 条（旧口径约 35 条）、
    缓存命中 0 条；名次统计 EXPLAIN 命中 `idx_rp_rank`、1 万行下 P95 4ms；down 回滚后 migrate 自动补回结构。
    **未发版、未打包、未连生产库做任何写操作、未 push、未打 tag、未合并主目录**；
    发版脚本的「回滚含数据库」分支（mysqldump 备份/恢复）属 C 批，本次未做。

