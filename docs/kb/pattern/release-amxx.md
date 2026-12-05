---
title: 插件包发布手册
category: pattern
tags: [release, amxx, checklist]
updated: 2026-12-05T12:00:00+08:00
---

# 插件包发布

## 前置

- 源码改动在 `amxx/*.sma`（UTF-8，无 BOM）。
- 编译器 `amxxpc.exe` 1.10.0.5392，固定 `-d1`；构建脚本 `amxx/tools/build-current.ps1`（自动去 BOM、UTF-8 直编）。`build-r14.ps1` 是历史脚本，会先转 GBK，编译出的二进制中文必乱码，不要用。

## 构建与打包

```powershell
cd C:\Users\Administrator\Desktop\esf-launcher
powershell -NoProfile -ExecutionPolicy Bypass -File .\amxx\tools\build-current.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\publish-amxx.ps1 `
  -Version <ver> -SourceDir <四件套所在目录> -Notes "<变更说明>"
```

- 产出：`esf-challenge-plugins-<ver>.zip` + `manifest.json`（无 BOM！），上传到新机 `C:\esf\updates\amxx`。
- 记录 sha256/size，便于回查。

## 版本号规则（必读）

- **包版本 = `amxx/esf_platform_auth.sma` 的 `BUILD` 常量**：`amxx/tools/build-current.ps1:45-51` 从它读版本并决定输出目录 `dist/amxx-<BUILD>/`。任何受管插件的二进制变了，都要一起把 `BUILD` 递增。
- **不升版本，114 不会拉取**：`ESFAmxxUpdate` 先比对 `amxx-version.txt` 与 manifest 的 `version`（见 [[amxx-plugins]]），同版本直接跳过；`scripts/publish-amxx.ps1:83-88` 对「远端同版本 + 内容不同」直接抛错，除非显式 `-AllowRebuild` —— 脚本注释写明这正是 0.53 事故的根因。
- **发版时同步期望构建号**，否则插件中心会显示 `drift`（正确的告警，不是故障）：`server/src/env.js` 的 `AMXX_EXPECTED_PLATFORM_AUTH` / `AMXX_EXPECTED_RANKED_LOCK` 默认值、`deploy/deploy-esf-server.ps1` 的 `$ExpectedPluginBuild`、以及生产 `.env` 里显式写的那两行。
- 只有 `esf_platform_auth` 与 `esf_ranked_lock` 会写 `amxx_builds` 心跳；`esf_gamemode`（VERSION 1.0.0）与 `test_ranked`（`register_plugin("FCX_BATTLE", "1.2.0-r16", ...)`）不写。
- `publish-amxx.ps1` 的构建自检会提示「二进制里找不到版本号」：只有那两个插件含 `BUILD`，另两个必然提示，脚本自己也标注为 advisory，属正常。

## 生效

- 114 上 `ESFAmxxUpdate` 每 10 分钟自动拉取：比对版本 → 校验 sha256 → 备份 → 替换两台服的 plugins → 杀 rehlds（HLSM 自动拉起）。
- 查看进度：`C:\esf-agent\amxx-update.log`、`C:\esf-agent\amxx-version.txt`。

## 验证（必做）

1. 日志出现 `update available: <旧> -> <新>`、`applied to FcxServer - ...`、`version recorded: <新>`。
2. 两台服插件文件大小/sha256 与包内一致（`Get-FileHash`）。
3. **构建心跳**：`SELECT * FROM amxx_builds ORDER BY updated_at DESC;` 应出现新 build。
4. 进服看控制台：插件加载无 error；中文 `client_print` 正常；排位锁不误踢。

## 回滚

- `C:\esf-agent\backups\<时间戳>\<服务器名>\` 下有上一版 .amxx；
  复制回 `esf\addons\amxmodx\plugins`，删 `amxx-version.txt`（或写回旧版本号）并让任务重跑即可。
