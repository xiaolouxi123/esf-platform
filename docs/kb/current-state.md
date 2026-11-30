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
| 启动器线上版本 | **0.6.62**（tag `v0.6.62` → `0fd8287`；安装包 129,201,013 B；2026-11-30 07:36 发布） |
| 服务端线上 bundle | 私聊 + 频道已读（046/047 迁移、`/api/dm`、`/api/chat/state`、`/api/chat/read`）已于 2026-11-30 部署：178,612 B / 91 文件 / 29 SQL / 20 路由，sha256 `e955f7b7…`；业务代码仍为 0.6.61 版 |
| AMXX 插件 | **0.67**（观战可切镜头；自动排队、观战保留、赛后不踢人；仅 114 `fcx-1v1-1` 为比赛服） |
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
| 当前源码 BUILD | **0.67**（`test_ranked.sma` r15：解除 `spec_mode` 拦截、强制 spectate 只发一次；`esf_platform_auth.sma` / `esf_ranked_lock.sma` 仍为 0.65 内容） |
| 受管插件 | esf_gamemode / esf_platform_auth / esf_ranked_lock / test_ranked |
| 分发 | `scripts\publish-amxx.ps1` → 217 `C:\esf\updates\amxx` → 114 `ESFAmxxUpdate` 计划任务 |
| 比赛服 | 仅 114 `fcx-1v1-1`；217 两台 EVM 为约战服/公开服，不参与排位 |
| 本地编译 | amxxpc 1.10.0.5392 + `-d1` + UTF-8 无 BOM（`amxx\tools\build-current.ps1`） |

## 当前待办

1. **0.6.62 已发布并验收**（2026-11-30 07:32 审核版通过、07:36 发布）：客户端默认后端改 `https://119.29.82.217`，两代明文默认值自动迁移（手填地址保留）；就地更新改为装前备份 `exe/app.asar/app-update.yml`、装后比对 `ProductVersion`、失败自动还原并弹窗告知。服务端未改（`-SkipServerDeploy`）。
2. **仍未关闭的真人项**：0.6.58→0.6.60 自动更新、0.6.59 覆盖安装、真实 FCX 模型包上传/审核/安装/游戏内验证、卸载恢复、1180×780 上传安装、真实网络资源库分页。按 `docs/ACCEPTANCE-DEFERRED-2026-11-22.md` **暂缓不等于通过**。
3. **P0-B-2 启动看门狗已完成**（0.6.63 未发布）：装后启动新版观察 20 秒，崩溃则还原备份、写 `reason=start-crash` 并重开旧版；单测 32 项 + 两条模拟通过。
4. **P0-C 收尾**：客户端默认已 HTTPS；217 的明文 3000 按用户决定**保持开放**；老 119 已于 2026-11-30 停机下线。IP 证书是 Let's Encrypt 6 天短周期，靠 `ESFCaddyWatch` 5 分钟自愈 + 自动续期。
5. **0.6.62 的已知限制**：候场只登记不自动进场；目标地图来自 A2S，最多滞后 15 秒；看门狗未做（见第 3 条）。
6. 217 Node 18 与 `engines>=20` 不一致；下次维护窗口评估升到 Node 20/22。MySQL 授权/安全组仍写着老 119（已无实例连接，可在下次维护时清掉）。
7. 文档入口已整理：新增 `docs/README.md` 单一入口，23 份历史交接/阶段设计/旧评估/旧发布清单移到 `docs/archive/`；`RELEASE.md` 仍是手工发布旧流程，待补 `-Approved`、缓存事故与自动部署说明。
8. UI 收尾见 `docs/HANDOFF-2026-11-30.md` 第 6.5 节。已完成（0.6.63 未发布）：私聊、频道三栏（服务端已读）、设置分区折叠 + 吸底保存、地图库「本地开图」CTA、1366×768/1180×780 横向溢出回归、字号 token 收敛（新样式区 + `npm run check:fonts` 基线守门）、频道/私聊错误态与重试、频道与私聊轮询合并、版面基线 `npm run check:layout`（关键容器 ±2px）。剩余：整站字号 token（历史样式仍有 1165 处写死，靠基线只降不升）、视觉截图基线（动态内容噪声大，暂以版面基线代替）。
9. **私聊与频道服务端已上线，客户端待用户验收**（2026-11-30 18:45）：`046/047` 已单独应用，生产 `/api/chat/state` 401 探针通过；含私聊/频道/设置的审核版已重出（桌面 `ESF 平台 - 审核版`）。用户明确：确认功能满足并验收后才发下一版。
10. **迁移已加记录表**：`schema_migrations` 只跑没执行过的 SQL；已有库首次运行自动进入 baseline（只登记不执行），`--baseline` 显式登记、`--force` 才重放。`006` 的 `assets.kind` 截断已修为超集枚举。生产下次部署会先自动登记，再正常跑增量。

