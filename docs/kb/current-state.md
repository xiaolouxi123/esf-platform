---
title: 线上现状
category: state
tags: [state, versions, deployment]
updated: 2026-12-15T08:12:00+08:00
---

# 线上现状（2026-12-05）

> 2026-12-15 整合：五条分支已合入 main（`f4b8414`），尚未发版；线上客户端仍是 0.6.68、服务端 bundle 仍是 v0.6.67。
> 2026-12-15 审核版硬约束：全机只保留 C:/Users/Administrator/ESF审核版/ESF平台-审核版 一份，桌面唯一快捷方式 ESF平台-审核版.lnk；npm.cmd run review:build 原地覆盖，不再新建带提交号/时间戳的目录（旧 build-review-local.cjs 已改成转发同一入口）。
> 2026-12-15 06:50 本地审核候选（未提交、未发版）：正式排位接入九段新表与 2D 透明徽章、单挑/双人独立积分池（新表 ranked_mode_profiles + 056 迁移；旧表旧 rating 未改），ESF-Hero 九主题背景/粒子/晋级动画/音效。本地验证全绿（详见 [[log]]）；唯一审核版已原地重建，仍连线上旧后端，拆池待 0.6.69 部署后验收。
> 2026-12-15 07:25 第三轮改动（未提交、未发版）：排位 hero 的 HUD/模式/CTA 移到当前段位卡下；排行榜改透明徽章列并折入规则公告；当前段位卡加旋转粒子边框；RankMedal 拆 core/aura/cloud/particles 独立分层（9段各自粒子形态与动画），详见 [[log]]。
> 2026-12-15 08:12 LeiBox 打磨轮（未提交、未发版，0.6.68）：大厅/排位 CTA 玻璃化、本地对局与组队标签蓝、房间加入按钮按 kind 对齐色、左轨流体胶囊、自己头像三态状态器（仅本机）、全站立体按压微尘、上传类型下拉裁切修复；dissolve 上传复查仍在。验证与审核版见 [[log]]。

只放"现在是什么"，决策理由见 [[migration]]、[[launcher-updater]]、[[ranked-challenge]]、[[amxx-plugins]]、[[lobby-presence-sound]]、[[account-security]]、[[maintenance-channel]]。
任何数字变化后**直接改这里**，不要留下旧值。

## 版本

| 项 | 值 |
|---|---|
| 启动器线上版本 | **0.6.68**（tag `v0.6.68` → `c782d6d`；安装包 129,668,579 B / sha512 `RmGvhy45…TCA==`；**2026-12-11 23:22 已部署到 217 更新源**，`/api/config` 的 `latestVersion` / `downloadUrl` / 公告与 `release_notes` 都是 0.6.68；服务端 bundle 未动，仍是 `v0.6.67` 那次。内容：界面层设计收口（写死色并入设计令牌、大厅与服务器列表类别标签统一为胶囊 + 色点、错误文案统一、弹层无障碍契约修复），另含登录/注册/大厅新背景与主视觉、水晶龙珠徽标、顶栏神龙动画、设置 3×3 宫格弹层、大厅对局 hero 卡（2K 废墟底图 + 少年悟空人像 + 鼠标靠近视差）。**0.6.66 → 0.6.68 差量离线复算通过**（28 个操作，拷贝 120,927,515 B、需下载 8,741,064 B = 6.74%，拼装 sha512 与 `latest.yml` 一致）；**真机自动更新仍待用户实测**（差量还取决于那台机器更新缓存里有没有配套 `installer.exe`，详见 [[launcher-updater]]）。发布记录 `r-20261211-230538-0.6.68-uov`（停服 3 秒）。此前 0.6.66（tag `v0.6.66` → `58b0738`，134,486,540 B，2026-12-05 18:58）已由本次覆盖；`v0.6.67` 的安装包只在 GitHub release，未部署到 217 |
| 服务端线上 bundle | **发 1 / 发 2 / 发 3 已于 2026-12-10 00:03 上线；2026-12-11 18:44 按同一流程再次整包部署，main 已推 origin 并打 tag `v0.6.67`**（服务端 bundle 部署：本地打包 → WinRM 上传 sha256 校验 → 备份 → 解压覆盖 `C:\esf\server` → `npm install` → `migrate`，**两次 migrate 退出码均为 0**）：① 发 1 = 迁移 baseline 核对式 + `053_ranked_match_players_user_index.sql`；② 发 2 = 排位/约战结算统一到存储过程 `settle_ranked_match` / `settle_challenge_match` / `report_challenge_round`（每次 migrate 重建）；③ 发 3 = `users.game_name` 唯一索引 `uk_game_name` + 注销账号昵称唯一化。**2026-12-11 那次的增量**：`server/scripts/migrate.js` 日志落盘改 UTF-8（`7e3c8e8`）在 217 生效，`C:\esf\logs\migrate.log` 已是 UTF-8 无 BOM、数字不再被转码成 `?`；预检逐文件哈希对比显示线上 103 个文件与仓库字节不一致（`core.autocrlf=true` 的换行差异，内容差异只有 `migrate.js`），整包覆盖后与 main 逐字节一致。**跑后核对通过（2026-12-11 18:44）**：`schema_migrations` 36 条、基表 57 张、3 个存储过程 `last_altered=18:44:36`（重建）、`uk_game_name` non_unique=0、`idx_rmp_user` 在、昵称查重 0 行、已结束未结算押注 0 行、超时未关约战房 0 行、`play_sessions_30m=0`；对外 `/api/health` `ok=true db=up`、`/api/config` 与 `/updates/latest.yml` 仍是 0.6.66（**公告未改**）。备份留档：`C:\esf\backups\esf_platform-pre-release-20261211-184421.sql`（890,687 B）、`server-src-pre-release-20261211-184421.zip`（372,498 B）、`env-20261211-184421.bak`（3,540 B）、`C:\esf\server-bundles\esf-server-bundle-20261211-184421.zip`（103 文件 / 208,627 B / sha256 `69db3ab3…e8a`）；**回滚** = 杀 3000 端口 → `Expand-Archive server-src-pre-release-20261211-184421.zip -DestinationPath C:\esf\server -Force` → `schtasks /run /tn ESFAPI`（本次无新迁移，DB 无需回滚；2026-12-10 那次的备份 `esf_platform-pre-release-20261210-000213.sql` / `server-src-pre-release-20261210-000213.zip` 仍在原处）。发布记录见 `docs/kb/release/releases.jsonl`（`r-20261210-012157-0.6.67-skq` 停服 67 秒；`r-20261211-184801-0.6.67-wfs` 停服 9 秒，operator 均为 `bunny`）。此前 2026-12-05 15:36 的观战闸门 + 大厅字段补齐（193,474 B / 34 SQL / 21 路由，sha256 `6fff32a8…`，源码已随 `v0.6.66` 入库）已含在其中 |
| AMXX 插件 | **0.71**（0.70 行为不变 + 心跳周期化：`platform_heartbeat_sec` / `ranked_heartbeat_sec` 默认 60 秒；连接日志里的 build 从写死的 0.49 改成真实 BUILD）；2026-12-12 00:23 已发到 217 更新源并由 114 `ESFAmxxUpdate` 应用到两台房，两台房 `amxx_builds` 均上报 0.71 |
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
| 连服 token 有效期 | `LAUNCH_TOKEN_TTL_SECONDS=300`（2026-12-12 从 120 调大；改前备份 `C:\esf\backups\env-pre-ttl300-20261212-004831.bak`，仓库默认同步为 300，见 [[known-issues]] 第 19 条） |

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
| 当前源码 BUILD | **0.71**（`esf_platform_auth.sma` 与 `esf_ranked_lock.sma` 的 BUILD 常量；包版本只取 auth 的 BUILD）。相对 0.70 只加了：① 心跳改成周期任务（`platform_heartbeat_sec` / `ranked_heartbeat_sec`，默认 60 秒，下限 10 秒），② 连接日志里写死的 `build 0.49` 改成打印真实 BUILD；`test_ranked.sma` r16 行为不变。仓库改动在分支 `fix/114-serverkey-plugin-0.71`（工作树 `.worktrees/fix-114-071-0.71`），**未合并、未推送、未打 tag** |
| 生产 `.env` 期望值 | `AMXX_EXPECTED_PLATFORM_AUTH=0.71`、`AMXX_EXPECTED_RANKED_LOCK=0.71`（2026-12-12 00:20 改，备份 `C:\esf\backups\env-pre-071-20261212-002045.bak`）、`AMXX_EXPECTED_TEST_RANKED=0.53`（0.71 包没有改 `test_ranked` 二进制）、`AMXX_EXPECTED_GAMEMODE` 未设（回落 `env.js` 默认 1.0.0） |
| 线上心跳 | `amxx_builds` 四行：`fcx-1v1-1` 与 `fcx-1v1-2` 各两条（platform_auth / ranked_lock 均 0.71，age 0 秒，周期心跳）；`test_ranked` 与 217 的两台 EVM 房没有心跳行 → 插件中心显示 `missing`（老问题，与本次无关，见待办第 14 条） |
| 受管插件 | esf_gamemode / esf_platform_auth / esf_ranked_lock / test_ranked |
| 分发 | `scripts\publish-amxx.ps1` → 217 `C:\esf\updates\amxx` → 114 `ESFAmxxUpdate` 计划任务 |
| 比赛服 | 仅 114 `fcx-1v1-1`；217 两台 EVM 为约战服/公开服，不参与排位 |
| 本地编译 | amxxpc 1.10.0.5392 + `-d1` + UTF-8 无 BOM（`amxx\tools\build-current.ps1`） |

## 114 两台房修复（2026-12-12，一次停服完成）

| 项 | 值 |
|---|---|
| 根因 | 两台房的 `amxx.cfg` 里 `platform_server_key` / `ranked_server_key` **都写着 `fcx-1v1-1`**（新手房 27017 写成了单挑房的 key），且 `platform_allow_guest` 都是 `1`。平台按 `servers.server_key` 签发 token，插件按本机 `platform_server_key` 查 → 新手房的 token 命中 0 行 → 命中 0 行时走 guest 放行 → 玩家能进服，但**不写 `play_sessions`、不消费 token**（`play_sessions` 最后一条停在 2026-12-05 15:55:25Z） |
| 改法 | 按**运行中 rehlds 命令行的 `-port`** 回填 key（27016→`fcx-1v1-1`、27017→`fcx-1v1-2`，映射取平台 `servers` 表，不靠目录名猜），并把 `platform_allow_guest` 改 `0`。**改配置不影响在线玩家**，要等插件重载（重启房间）才生效 |
| 留档 | 配置备份 `C:\esf-agent\backups\cfg-114-20261212-001901\`（27016-amxx.cfg、27017-amxx.cfg）；插件备份 `C:\esf-agent\backups\20261212-002302\`；平台 `.env` 备份 `C:\esf\backups\env-pre-071-20261212-002045.bak` |
| 回滚 | 把备份的 `amxx.cfg` 拷回原位并重启房间即可恢复旧配置；插件回滚 = 把 `C:\esf-agent\backups\20261212-002302\<房间>\` 的 .amxx 拷回 `esf\addons\amxmodx\plugins`，并把 `C:\esf-agent\amxx-version.txt` 写回 `0.70` 与旧 sha256（`1360f64e4b99…`） |
| 停服 | 2026-12-12 00:23:02 一次做完：插件更新器替换完 4 个二进制后 `Stop-Process rehlds`，看护进程 `hlsm` 约 10 秒后拉起两台房（rehlds 起于 00:23:12），**两台房只停这一次**；改配置与发插件在同一窗口内完成 |
| 验证 | 带凭证 → `L20261212.log` 有 `[Platform] verified id=1 user=Verify071 role=user`，`play_sessions` 新增 id 108（`fcx-1v1-2`，00:26:59→00:32:19，**12-05 以来第一条**）；不带凭证 → `[ESF-REJECT] code=PLATFORM_TOKEN_MISSING` + `kick`；`amxx_builds` 四行全 0.71；磁盘 .amxx 哈希与 0.71 包一致；日志 `database connected (119.29.82.217) build 0.71` |
| 更新通道 | `ESFAmxxUpdate` 每 10 分钟跑一次，2026-12-12 00:23:02 实测拉取 0.71 成功（`update available: 0.70 -> 0.71 (e48b759c20c5)`、`applied=4`）。历史断点：2026-12-05 15:37 Caddy 返回 502、2026-12-10 00:57 主备两个源都超时——属**网络/反代瞬时故障**，不是脚本或任务坏了（任务 `LastTaskResult=0`；成功且无更新时不写日志） |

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
10. **迁移 baseline 已改成核对式（发 1，**已于 2026-12-10 上线**）**：`schema_migrations` 只跑没执行过的 SQL，`--force` 才整体重放；baseline 不再「只登记不执行」——`server/scripts/migrate.js` 从迁移文件文本推导它应该产出的对象（表 / 视图 / 存储过程 / `ALTER TABLE ADD COLUMN` 的列 / `ADD [UNIQUE] KEY|INDEX` 的索引 / `MODIFY COLUMN` 的列类型 / `ADD CONSTRAINT` 外键），逐个用 information_schema 核对：齐全才登记，缺哪个就执行该文件补建后再登记，推不出对象（纯数据修补）则不登记、报错中止并给出人工登记用的 INSERT 与 checksum；文件循环结束后再做一次全量复核，已登记文件的对象缺一个就报错中止并列出「文件 → 对象」。apply 模式与 `--force` 语义不变（已登记文件照旧跳过）。当前仓库里推不出对象的只剩 `002_seed.sql`（纯种子 INSERT）。生产库是 2026-11-08 那次迁移建的（当时建库还没写显式 COLLATE），发 1 上线前的生产只读核查**已于 2026-12-10 执行并通过**（见 [[migration]]）。`006` 的 `assets.kind` 截断已修为超集枚举。
11. **治理闭环与 0.6.65 已发布（2026-12-01 03:32）**：`049_moderation.sql`（举报工单 + 处罚表）；频道/私聊举报进同一队列；管理台「举报处理」支持警告/禁言/封禁/驳回，审计留痕；禁言拦截频道与私聊发送，永久封禁拦截登录与请求；管理员仍不能读私聊正文，只看被举报那条快照。同版本还带：上传多文件（≤8）与流式进度、资源下架（作者/管理员）、协作者动态（PR/推送，需仓库 secret `ESF_PULL_SECRET`）、成员抽屉加入/观战。
12. **玩家意见两条修复（2026-12-05）**：服务端已部署、插件 0.70 已发布并在 114 生效，客户端已随 **0.6.66**（2026-12-05 18:58）发布。游戏内真正观战（排位 / 擂台 / 约战）仍需真人双开验收（`docs/GAME-ACCEPTANCE-RUNBOOK.md`）；服务端与插件就位不等于验过。
13. **线上代码已可从仓库复现**：服务端与客户端改动已随 `v0.6.66` 提交并打 tag（`58b0738`），`package.json` = 0.6.66；`check-versions` 12 PASS。旧工作树未入库的问题已解决。
14. **插件中心观测缺口**：`test_ranked` 与非 `fcx-1v1-1` 的服务器都没有心跳行（`missing`），`AMXX_EXPECTED_TEST_RANKED` 停在 0.53；要让插件中心对全部受管插件给出可信状态，需要补心跳或把它移出 `HEARTBEAT_PLUGINS`。
15. **发 1 已于 2026-12-10 上线（与发 2、发 3 同批）**：① 新增 `server/sql/053_ranked_match_players_user_index.sql`，给 `ranked_match_players` 加 `KEY idx_rmp_user (user_id, match_id)`（幂等：先查 information_schema.statistics 再决定是否 ADD）。成员栏 `/api/members` 与 `/api/members/presence`（800ms 轮询）里「按 user_id 过滤」的相关子查询因此走覆盖索引（本地 EXPLAIN：`key=idx_rmp_user`、`type=ref`、Extra `Using index`）。**更正一个常见误解**：外键 `fk_rmp_user` 会让 MySQL 附带建一个只含 user_id 的单列索引，所以并不是「完全没有 user_id 索引、必然全表扫描」；053 的收益是覆盖索引（把 match_id 一起带进索引）以及索引不再依赖建表方式与外键历史。② 修掉全新建库的排序规则混用（见 [[known-issues]] 第 10 条）：migrate.js 内联 `CREATE TABLE` 只写 `DEFAULT CHARSET=utf8mb4`，MySQL 8 下固定是 `utf8mb4_0900_ai_ci`，与建库时写的 `utf8mb4_unicode_ci` 不同 → `JOIN servers.server_key = ranked_matches.server_key` 报 `Illegal mix of collations`，`/api/servers` 直接 500，本地后端 10 个用例因此失败。内联建表现在显式写 `COLLATE utf8mb4_unicode_ci`；**已存在的表不会被改动，线上库零影响**（CREATE TABLE IF NOT EXISTS 是空操作）。

16. **部署产物与运维记录（2026-12-05，两次部署）**：平台服**没有**残留 staging 目录（部署是直接解压覆盖 `C:\esf\server`）。第二次（15:36，大厅字段）上传包 `C:\esf\server-bundles\esf-server-bundle-lobby-20261205-153605.zip`（193,474 B），备份 `server-src-pre-lobby-20261205-153650.zip`（3,774,427 B）、`env-20261205-153650.bak`（3,176 B）、`esf_platform-20261205-153606.sql`（726,359 B）；第一次（12:42，观战闸门）的 `esf-server-bundle-spectate-20261205-124244.zip` 与对应备份仍在原处。`ops_jobs` 49–54 全部 `done`（49 触发插件更新，50–54 只读探测；50/51 的路径被 MySQL 字符串转义吃掉反斜杠、无输出，52/53 是修正后的复测）。都是可留存的记录，不需要清理。

17. **发 2 已于 2026-12-10 上线（与发 1、发 3 同批）**：① 排位结算统一到存储过程 `settle_ranked_match`——管理员手动结算（`POST /api/ranked/finish`）原来走 JS 写死的 +25/-20，现在与插件结算同口径（动态 Elo K=40/24/16/8、24h 重复对手倍率 1.00/0.60/0.30/0.00、AFK 判负 -30 / 被掉线方战胜 +10）；插件自动结算的路不变，历史数据不追溯。② 约战回合统一到 `report_challenge_round`——HTTP `finishRound` 改成事务内 CALL（校验在事务内 `FOR UPDATE`），并且**每局重新计时**（`started_at = NOW()`），修 BO3 第 2/3 局还在打就被超时清理误关房间（`time_limit_sec` 是单局上限）。③ 三个存储过程的唯一权威副本挪到 `server/sql/procedures/`，每次 migrate 重建（DROP + CREATE）、**不登记进 `schema_migrations`**；`sql/036/037/039/042` 只留注释，migrate 的「内容有变化，但已执行过，跳过」是预期噪音。④ 顺带修掉 `settle_ranked_match` 写 `ranked_win` 金币流水那条 SQL 的**不存在的表别名 `b.`**——只要有人押中整场结算就 `ER_BAD_FIELD_ERROR`（见 [[known-issues]] 第 12 条）；意味着线上「押中了却没到账」的排位场次是可能的，核查语句见 [[migration]] 同名小节与 `docs/FA2-ACCEPTANCE-RUNBOOK.md`。⑤ `total_earned` 口径：用户拍板**接受差异**——统一后管理员结算的场次不再累计 `total_earned`（过程只加 `coins`），**不改存储过程**，只在发版说明与 KB 写清楚；线上**钱包基线 = 57 个钱包 / `sum(total_earned)` = 12197**（口径 `SELECT COUNT(*) AS wallets, SUM(total_earned) AS sum_total_earned FROM esf_platform.wallets;`），发版说明已按此写明。**本地验证**：全新建库 57 张表 + 3 个过程且 `SHOW CREATE PROCEDURE` 与 `sql/procedures/*.sql` 逐字一致，`npm test` 171/171 全绿；真人回归清单（排位 1 场 + 约战 BO3 1 场 + 单局打满 15 分钟不被误关）见 `docs/FA2-ACCEPTANCE-RUNBOOK.md`——**真人部分仍待用户本人操作**。

18. **发 3 已于 2026-12-10 上线（与发 1、发 2 同批）**：① 新增 `server/sql/054_users_game_name_unique.sql`：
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
    2026-12-09 用户复查确认生产库查重返回 Empty set，发 3 上线前条件全部满足。**
    **上线后实测（2026-12-10）**：生产接口实点三项全部符合——同昵称注册 409、并发同昵称只建成 1 个、
    改昵称撞名 409、连续注销两个账号均 200 且注销昵称唯一（`已注销账号_<id>_<随机>`），
    发 3 前的「第二个注销账号 409」未复现；逐条证据见 `docs/kb/evidence/verify-nickname-api-2026-12-10.md`。

19. **迁移文件写死库名 → `DB_NAME` 覆盖无效（2026-12-10 定位，未修）**：13 个迁移文件
    （`001`–`009` 与 `044`–`047`）在 SQL 里写死 `USE esf_platform;`，所以改 `server/.env` 的
    `DB_NAME` 拦不住迁移跑错库——`migrate.js` 按 `env.db.name` 建库并 `USE` 之后，这 13 个文件的
    `USE esf_platform;` 又把会话切回去了。2026-12-09 发版准备演练踩过这个坑（一次迁移误跑进本机开发库，
    已逐行还原并复核）。**跑 migrate 指向别的库前必须注意这一点**，详见 [[known-issues]] 第 16 条。
    彻底修法（去掉文件里的库名，或让 migrate 每个文件前强制 `USE` 回 `env.db.name`）属产品代码改动，
    按「每批只改计划范围内的事」的约定并入下一批硬伤批次，本轮只记 KB。

20. **0.6.68 客户端已上线（2026-12-11 23:22），真机自动更新待实测**：只发了客户端（服务端 bundle 仍是 `v0.6.67` 那次，未重建、未迁移）。0.6.66 → 0.6.68 的差量已离线复算通过（需下载 8,741,064 B = 6.74%），但真机能否走差量取决于该机器更新缓存里有没有配套的 `installer.exe`（没有就回落 129 MB 全量）——**需用户在一台 0.6.66 真机上实测「检查更新 → 下载 → 立即重启安装」**。另：main push 的 CI 工作流（run 48807467348）失败原因未查，不阻塞 tag 触发的 release。

21. **线上客户端 0.6.68 的「忘记密码」走不通 + 没有自助绑定邮箱入口（2026-12-12 定位，2026-12-15 已并入 main，未发版）**：
    登录页点「忘记密码」能打开弹层，但点「发送验证码」会**整页刷新**（客户端把找回密码卡片的 `<form>`
    渲染在登录表单内部，触发原生表单提交），接口一次都没发、验证码页根本到不了；
    登录页也没有自助绑定邮箱的入口（只有设置 → 账号安全里有），所以「没绑邮箱」的账号（生产 107 个里 104 个）
    只能找管理员。修复已随 `feat/auto-20261212-35646dea` 于 2026-12-15 并入 main（客户端：表单结构、错误文案、重发倒计时、
    掩码邮箱、绑定邮箱入口与三步卡片；服务端：SMTP 投递失败 503、`deploy` 脚本 `.env` 补 `SMTP_*`），
    已实跑走通「绑定 → 找回密码 → 改密 → 登录」，**线上 0.6.68 仍需等 0.6.69 才带上修复**；
    **服务端那两处改动只进仓库、尚未部署到 217**。详见 [[forgot-password-flow-2026-12]]。

19. **架构修复 A 批（读路径放大与查询健康）5 条 + C2 迁移可逆约定（2026-12-10 完成；2026-12-15 已并入 main，待 0.6.69 发版）**：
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
    **本地验证**：分支阶段 `npm test` 196/197；2026-12-15 整合后主目录全新本地库实测 **197/198**（27 个测试文件，干净库上唯一失败项是既有的 `api.test.js:541`，与 A 批无关，见 [[known-issues]] 第 16 条；新增的 6 个测试文件均通过）；最坏态 `/api/servers` 端点查询数 8 条（旧口径约 35 条）、
    缓存命中 0 条；名次统计 EXPLAIN 命中 `idx_rp_rank`、1 万行下 P95 4ms；down 回滚后 migrate 自动补回结构。
    **2026-12-15 已并入 main（`122483f`），未 push、未打 tag、未发版、未部署 217**；
    发版脚本的「回滚含数据库」分支（mysqldump 备份/恢复）属 C 批，本次未做。

