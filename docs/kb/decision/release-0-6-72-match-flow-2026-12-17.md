---
title: 0.6.72 发布：匹配自动入场、059 结算、错误反馈
category: decision
tags: [release, ranked, presence, error-feedback]
updated: 2026-12-17T01:07:43+08:00
---

# 0.6.72 发布记录（2026-12-17）

## 已上线
- commit `de2a5b5`；tag `v0.6.72`；main=origin/main=de2a5b5。
- 安装包 `ESF-Platform-Setup-0.6.72.exe` 132,930,684 B，sha512 `LZY2zjbAC2ceOhMyr5xD70WSZqrh7Zx9tdlHrEldYAV9MMbpKAAjYqGX/YPBJv3oXKFo8NTKF8i0xSlefL1hiA==`（与 latest.yml 一致）。
- 公网 latest.yml 0.6.72；exe HEAD 200；Range 206/100；/api/config latest=0.6.72，releaseNotes/notice 162 字；/api/health ok=true db=up，重启后 uptime 从 2 递增。
- server bundle 230,733 B，sha256 `419d5b39f11a236cb8a14a0debc08b20269716cee8bed1bba6c24a2158c53687`；远程 bundle hash=本地 manifest；API 进程启动 01:05:18；migrate 复核 41 个已登记对象 / 58 表 / 4 servers。

## 本版内容
- 匹配 allReady 3→2→1 秒自动 `launch.join`（共享 controller；跨 Lobby/RankedPage 不重复；失败停一次并显示原因，可手动重试）。
- 059：ranked_mode_profiles.mode 与库内其它表 collation 对齐，修复 `ER_CANT_AGGREGATE_2COLLATIONS 1267`；卡局 900010 已按 yun 认负结算（1v1 840 vs XiaoMi1010）。
- 错误反馈：main 带 status；preload `call()` 抛 plain object，保留 code/status；errorText 中文业务原因优先；ranked fail 技术异常→500。
- p4 member-card-close z-index:3，关闭按钮中心点击命中。
- 资源库封面画报流、格斗技巧图鉴、键盘焦点陷阱和读屏错误提示。

## 发布过程告警（已补强）
- `scripts/release.ps1` 的远程 Deploy-NewBox 在 `Compress-Archive` 备份时因 `C:\esf\server\scripts\_joblast.js` 被另一进程占用报 IOException；remote EAP 未继承 Stop 语义，部署继续并成功，但外层 PowerShell 退出码1，未执行其尾部 verify。
- 事后人工补验 latest.yml / HEAD / Range / config / health 全通过，并核对远程 bundle hash。
- 本次没有生成 `C:\esf\backups\server-src-pre-0.6.72-*.zip`；最近备份为 00:05 的 collation 热修前包。事后已补 `scripts/release.ps1`：暂存副本排除旧 `_joblast.js`、`Compress-Archive -ErrorAction Stop` + 3 次重试、失败即 throw 在停 API 前中止；远程脚本块新增 `$ErrorActionPreference = 'Stop'`。Parser syntax OK，release-whitelist 2/2 仍过（未再重跑一次真实发布）。
- 结论：0.6.72 已在公网提供服务；发布脚本退出码非0的收尾问题需下一次处理。
