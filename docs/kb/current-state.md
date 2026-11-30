---
title: 线上现状
category: state
tags: [state, versions, deployment]
updated: 2026-11-30T07:45:00+08:00
---

# 线上现状（2026-11-30）

只放"现在是什么"，决策理由见 [[migration]]、[[launcher-updater]]、[[ranked-challenge]]、[[amxx-plugins]]、[[lobby-presence-sound]]、[[account-security]]、[[maintenance-channel]]。
任何数字变化后**直接改这里**，不要留下旧值。

## 版本

| 项 | 值 |
|---|---|
| 启动器线上版本 | **0.6.65**（tag `v0.6.65` → `754025b`；安装包 129,212,674 B；2026-12-01 03:32 发布；举报治理、上传多文件/进度、资源下架、协作者动态、成员抽屉加入/观战） |
| 服务端线上 bundle | 治理闭环 + 上传/下架 + 协作者动态（049/050/051 迁移）：191,324 B / 95 文件 / 33 SQL / 21 路由，sha256 `7b448cac…`；2026-12-01 03:15 部署，`health: up`，57 张表 |
| AMXX 插件 | **0.69**（观战可切镜头；非平台局与人数不齐的混合局都不踢人、回落 legacy；比赛中后来者不能分队；每场结束恢复 1v1 10 头） |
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
| 当前源码 BUILD | **0.69**（`test_ranked.sma` r16：非平台局/混合局不踢人、回落 legacy、中途不能分队、BattleLimt 每场复位 10） |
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
10. **迁移已加记录表**：`schema_migrations` 只跑没执行过的 SQL；已有库首次运行自动进入 baseline（只登记不执行），`--baseline` 显式登记、`--force` 才重放。`006` 的 `assets.kind` 截断已修为超集枚举。生产下次部署会先自动登记，再正常跑增量。
11. **治理闭环与 0.6.65 已发布（2026-12-01 03:32）**：`049_moderation.sql`（举报工单 + 处罚表）；频道/私聊举报进同一队列；管理台「举报处理」支持警告/禁言/封禁/驳回，审计留痕；禁言拦截频道与私聊发送，永久封禁拦截登录与请求；管理员仍不能读私聊正文，只看被举报那条快照。同版本还带：上传多文件（≤8）与流式进度、资源下架（作者/管理员）、协作者动态（PR/推送，需仓库 secret `ESF_PULL_SECRET`）、成员抽屉加入/观战。

