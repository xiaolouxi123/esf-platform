---
title: 线上现状
category: state
tags: [state, versions, deployment]
updated: 2026-12-20T01:52:00+08:00
---

# 线上现状（2026-12-05）

> 2026-12-20 01:52 · **0.6.69 与四条线收口归档**：线上仍 0.6.72（`v0.6.72`=`de2a5b5`，12-17 发布）；0.6.69（21 条更新：交互与隐患 5、找回密码 4、组件 2、界面打磨 9、架构 1）于 12-15 上线，随后被 0.6.70（坏包，已下架）/0.6.71/0.6.72 取代，不再需要合或再发；四条线分支与架构线 `feat/auto-20261210-db9dd32d` 已并入 main、相对 main 未合并提交 0；两个 bug 的修复 `29bea9f` 在 v0.6.72 里、不在 v0.6.68 里；审核版 ESF平台-审核版（标 0.6.71 / 14c2d03）已移入 `ESF审核版\归档-0.6.71-2026-12-17\` 留档，已被 0.6.72 取代。详见 [[decision/wrap-up-0-6-69-2026-12-20]]。

> 2026-12-17 01:10 · **0.6.72 已发布（commit `de2a5b5`，tag `v0.6.72`）**：快速匹配双方都准备后大厅按同一份共享控制器 3→2→1 自动进入，切到排位页或回来不重启、不重复 `launch.join`（calls=1）；自动进入失败会停下并显示具体原因 +「进入比赛」重试。服务端 059 把 `ranked_mode_profiles.mode` collation 对齐全库，修复「退出对局（判负）/结算 500」和卡局 900010（已按 yun 认负结算：1v1 yun→840、XiaoMi→1010）；错误反馈链路带 status/code 且中文业务原因原样显示（contextBridge 改抛 plain object），`lobby-join-denied` 实拍见具体约战锁场理由；p4 成员资料关闭按钮 `z-index:3`，elementFromPoint 命中。资源库封面画报流/格斗图鉴和键盘焦点/读屏提示均随此版上线。门禁：client 55/55、server 204/204；`latest.yml` 0.6.72、安装包 132,930,684 B、sha512 `LZY2zjbAC2ceOhMyr5xD70WSZqrh7Zx9tdlHrEldYAV9MMbpKAAjYqGX/YPBJv3oXKFo8NTKF8i0xSlefL1hiA==`；/api/config latest=0.6.72、公告 162 字；公网 exe HEAD 200、Range 206/100；服务端 bundle 230,733 B/sha256 `419d5b39…` 已部署，API uptime 重新计数。发布脚本在备份 `C:\esf\server\scripts\_joblast.js` 时遇文件占用（Compress-Archive）退出码1，但远程已完成部署/迁移/重启，事后已手工补验所有公网端点。该次 pre-0.6.72 备份未生成；事后已补 `release.ps1` 备份容错（暂存副本排除旧 `_joblast.js`、`Compress-Archive -ErrorAction Stop` + 3 次重试、失败即 throw 在停 API 前中止，远程脚本块也设 Stop）。

> 2026-12-17 00:33 · **（历史）0.6.71 后工作树候选（未提交/未发版）· 实测匹配卡局修复（m10156）**：新增共享 `rankedAutoEntry` 单一控制器，大厅 allReady 3→2→1 秒自动 `launch.join` 一次；Lobby↔RankedPage 切换不取消/不重启/不重复进局，手动「进入比赛」claimManual 接管；失败后停止自动重试，页面内显示具体错误并保留「进入比赛」重试。探针：auto-done calls=1；cross 2→1→calls1→返大厅仍1；failed calls1 且 alert/toast 文案完整；1366/1180 倒计时与失败文案正常。服务端 059（线上 00:05 热修）：`ranked_mode_profiles.mode` collation 对齐全库，修复 `ER_CANT_AGGREGATE_2COLLATIONS 1267` 导致 `cancelMatch`/`settle` 500；原卡局 900010 已按 yun 认负结算（1v1→840，XiaoMi→1010），2v2 仍1000。错误反馈：main 带回 status；preload 抛可克隆 plain object（contextBridge 跨桥会丢 Error 的 code/status）；`errorText` 先返回中文业务原因，技术串仍分类；ranked `fail` 只把中文业务句当 400、无 status 技术异常交 500 中间件。`lobby-join-denied` 实拍显示具体约战锁场理由。p4 `.member-card-close` z-index:3，elementFromPoint 命中 isButton=true 且点击后弹层关闭。门禁：client 55/55、server 204/204、lint/build/check:fonts 0/0/check:release-log/git diff --check PASS、Impeccable detect `[]`。**线上客户端仍 0.6.71；未升版、未 commit/push/deploy。**

> 2026-12-16 04:22 · **Impeccable critique P1「对话框键盘焦点 + 错误播报」本地候选（未提交/未发版；线上仍 0.6.71）**：`Overlay.jsx` 的 Sheet/Drawer/Modal 共用焦点陷阱：Open 记录 opener → 可见的 dialog 内首选字段/正文首项聚焦（不用 display:none 的隐藏设置输入）→ Tab 顶层循环 → Esc/关闭后把焦点还给 opener；打开时背景 header/workspace/statusbar 入 `inert`，关闭和嵌套确认框只保留栈顶可操作；`.drawer-backdrop` 保留可点击。`LoginPage.jsx` 4 处 / `RegisterPage.jsx` 1 处 `.form-error` 加 `role="alert" aria-atomic="true"`。不改大厅排版/hero。`tests/dialog-focus-accessibility.test.cjs` 2 项；Electron 探针：settings 打开 active=settings-grid-card/workspaceInert=true，Esc 后焦点回设置 nav、inertCount=0；资源详情 Tab wrapsToFirst/wrapsToLast，Esc 后 focusRestored 到 res-card。门禁：client 46/46、lint/build/check:fonts 0/0/check:release-log/git diff --check PASS，Impeccable detector `[]`。等用户验收，不 commit/push/deploy。

> 2026-12-16 00:27 · **Timeline 报告上下文超限已修复**：先关闭 reportsEnabled 止住 119 次失败，再 patch 本机 dsh-timeline 0.3.0-rc.2 的 llm/stream 快照（360k chars 预算 + trim 后 prefixLength=0）。重开自动报告后生成 level 0/1/2 共 3 份成功报告；00:27:24 失败计数仍 119（无新增），request 122、report 3，reportsEnabled=true。详见 [[decision/timeline-report-context-2026-12-16]]。

> 2026-12-15 23:54 · **线上客户端 0.6.71（紧急修复）**。0.6.70（3d4fe8c）发布后实测它的安装包 app.asar 缺启动依赖 `game-window-probe.cjs`（main.cjs 顶层 require），新装/更新会启动失败。根因是 `scripts/release.ps1` 的 $files 白名单漏了该未跟踪文件。白名单已补该文件，并加 $requiredTracked 发版前守卫（Test-Path + git ls-files --error-unmatch）；commit `d937daa` / tag `v0.6.71`。0.6.70 的 tag 与资产保留不重打，已不是 latest。0.6.71 已上线：公网 latest.yml version 0.6.71、exe 132,688,053 B；sha512 qite/BeXVR0fXJbWkQq4cdzBggjhJZ135snuoQy6Vc40GE1ktuGiBD1rFLkm2+05eHMFIPSOQcAPdMNLlG/ukQ==；/api/config latestVersion=0.6.71，公告 103 字说明“0.6.70 漏启动文件、打不开的手动下载 0.6.71 覆盖安装”。已核验 0.6.71 安装包 app.asar（31,255,720 B，1281 files）顶层包含 /game-window-probe.cjs；解包 Electron 冒烟 6s 存活；并以 0.6.71 安装包静默安装到官方用户目录后默认参数启动成功：日志「启动器 v0.6.71 就绪，API=https://119.29.82.217」，MainWindowTitle=ESF 平台，Responding=True，8s仍存活（测试进程已清理）。草稿路径无 --no-sandbox 的 0x80000003 是启动环境沙箱差异，官方安装目录正常。。服务端 bundle 0.6.71（229,361 B / 112 files / sha256 5904bf7e…）已应用，备份 C:\esf\backups\server-src-pre-0.6.71-20261215-235357.zip，migrate 复核 40 已登记对象 / 58 表 / 4 服务器，health ok db=up。
> **已完成的服务端数据修复**：057 已将 2v2 复制自 1v1 的旧快照重置为初始 1000 分/0胜0负0场（live 53 行全 1000，1v1 与原 ranked_profiles 未动）；058 presence_mode 已上线；800ms 状态回退修复已在 0.6.70/0.6.71 客户端。详见 [[decision/presence-revert-fix-2026-12]]、[[decision/release-0-6-71-probe-hotfix-2026-12]]。
> **已验收内容（0.6.70/0.6.71 都包含）**：神龙登录/注册背景；三态图标+在线名单同步；雷达 7 项详情；设置 Steam 正解；Steam Half-Life windowsHide 启动修复与窗口监听；p2/p4 管理菜单恢复；p3/p5 圆角透明玻璃；1v1/2v2 独立积分（057）；窄屏修复。完整清单见 CHANGELOG 0.6.70。
> **注意**：已更到 0.6.70 且打不开的用户必须手动下载 0.6.71 安装包覆盖安装（坏包无法启动到自动更新）。其他用户等更新源即可。

## 版本
- 线上客户端 / 更新源：0.6.72（tag `v0.6.72` → `de2a5b5`；发布记录补充提交 465a0dd）
- 历史：0.6.71=d937daa；0.6.70=3d4fe8c（坏包，tag 保留，下架 latest）；0.6.69=9c03f0f
- 2026-12-16 00:22 P1/P2：server 全量 **203/203 pass**（修 api.test.js server_status 种子）；client **44/44 pass**（新增 release-whitelist 回归）；docs/REVIEW-WORKFLOW.md + design/rank-system-2026-12/ 已归档。
