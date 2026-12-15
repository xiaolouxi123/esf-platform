---
title: 线上现状
category: state
tags: [state, versions, deployment]
updated: 2026-12-16T00:27:30+08:00
---

# 线上现状（2026-12-05）

> 2026-12-16 00:27 · **Timeline 报告上下文超限已修复**：先关闭 reportsEnabled 止住 119 次失败，再 patch 本机 dsh-timeline 0.3.0-rc.2 的 llm/stream 快照（360k chars 预算 + trim 后 prefixLength=0）。重开自动报告后生成 level 0/1/2 共 3 份成功报告；00:27:24 失败计数仍 119（无新增），request 122、report 3，reportsEnabled=true。详见 [[decision/timeline-report-context-2026-12-16]]。

> 2026-12-15 23:54 · **线上客户端 0.6.71（紧急修复）**。0.6.70（3d4fe8c）发布后实测它的安装包 app.asar 缺启动依赖 `game-window-probe.cjs`（main.cjs 顶层 require），新装/更新会启动失败。根因是 `scripts/release.ps1` 的 $files 白名单漏了该未跟踪文件。白名单已补该文件，并加 $requiredTracked 发版前守卫（Test-Path + git ls-files --error-unmatch）；commit `d937daa` / tag `v0.6.71`。0.6.70 的 tag 与资产保留不重打，已不是 latest。0.6.71 已上线：公网 latest.yml version 0.6.71、exe 132,688,053 B；sha512 qite/BeXVR0fXJbWkQq4cdzBggjhJZ135snuoQy6Vc40GE1ktuGiBD1rFLkm2+05eHMFIPSOQcAPdMNLlG/ukQ==；/api/config latestVersion=0.6.71，公告 103 字说明“0.6.70 漏启动文件、打不开的手动下载 0.6.71 覆盖安装”。已核验 0.6.71 安装包 app.asar（31,255,720 B，1281 files）顶层包含 /game-window-probe.cjs；解包 Electron 冒烟 6s 存活；并以 0.6.71 安装包静默安装到官方用户目录后默认参数启动成功：日志「启动器 v0.6.71 就绪，API=https://119.29.82.217」，MainWindowTitle=ESF 平台，Responding=True，8s仍存活（测试进程已清理）。草稿路径无 --no-sandbox 的 0x80000003 是启动环境沙箱差异，官方安装目录正常。。服务端 bundle 0.6.71（229,361 B / 112 files / sha256 5904bf7e…）已应用，备份 C:\esf\backups\server-src-pre-0.6.71-20261215-235357.zip，migrate 复核 40 已登记对象 / 58 表 / 4 服务器，health ok db=up。
> **已完成的服务端数据修复**：057 已将 2v2 复制自 1v1 的旧快照重置为初始 1000 分/0胜0负0场（live 53 行全 1000，1v1 与原 ranked_profiles 未动）；058 presence_mode 已上线；800ms 状态回退修复已在 0.6.70/0.6.71 客户端。详见 [[decision/presence-revert-fix-2026-12]]、[[decision/release-0-6-71-probe-hotfix-2026-12]]。
> **已验收内容（0.6.70/0.6.71 都包含）**：神龙登录/注册背景；三态图标+在线名单同步；雷达 7 项详情；设置 Steam 正解；Steam Half-Life windowsHide 启动修复与窗口监听；p2/p4 管理菜单恢复；p3/p5 圆角透明玻璃；1v1/2v2 独立积分（057）；窄屏修复。完整清单见 CHANGELOG 0.6.70。
> **注意**：已更到 0.6.70 且打不开的用户必须手动下载 0.6.71 安装包覆盖安装（坏包无法启动到自动更新）。其他用户等更新源即可。

## 版本
- 线上客户端 / 更新源：0.6.71（tag `v0.6.71` → `d937daa`，main=origin/main=7dbf9b9）
- 历史：0.6.70=3d4fe8c（坏包，tag 保留，下架 latest）；0.6.69=9c03f0f
- 2026-12-16 00:22 P1/P2：server 全量 **203/203 pass**（修 api.test.js server_status 种子）；client **44/44 pass**（新增 release-whitelist 回归）；docs/REVIEW-WORKFLOW.md + design/rank-system-2026-12/ 已归档。
