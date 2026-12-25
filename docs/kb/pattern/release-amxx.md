---
title: 插件包发布手册
category: pattern
tags: [release, amxx, checklist]
updated: 2026-12-22T04:56:00+08:00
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

## 0.72 实操路径（2026-12-22）

- 版本号：`amxx/esf_platform_auth.sma` / `amxx/esf_ranked_lock.sma` 的 `BUILD` 0.71→0.72，`server/src/env.js` 默认值、`deploy/deploy-esf-server.ps1` 的 `$ExpectedPluginBuild`、`server/test/amxx-auth.test.js` 断言同步 0.72；提交 `e244029`（SQL 连接复用 + 心跳修复）+ `5fc92e2`（升版本号）。
- 打包：`scripts\publish-amxx.ps1 -Version 0.72 -SourceDir dist\amxx-0.72 -OutDir dist\release-0.72 -SkipUpload`；zip 43,076 B / sha256 `0b4ceba964de58ea81c0f18742d9a87f890f3e8f980c81654a010180d57b5445`，manifest 1,375 B / `2314687f…` 无 BOM；`esf_platform_auth.amxx` 6384 B / `6abe71c7…`、`esf_ranked_lock.amxx` 5210 B / `b30ecf1c…`，`esf_gamemode.amxx`/`test_ranked.amxx` 沿用 0.71 同哈希（更新器日志 `applied=4 unchanged=4`，未带入 HUD 新构建）。
- 上传与切换：先备份 217 旧 manifest（`C:\esf\backups\amxx-manifest-pre-072-20261222-044735.json`），用 WinRM 上传 zip + manifest；备份并改 217 `.env` 两行 expected 为 0.72（`C:\esf\backups\env-pre-072-20261222-044759.bak`），重启 ESFAPI 并确认 `/api/health`；ops job 122 执行 `schtasks /run /tn ESFAmxxUpdate`。04:49:02 应用、04:49:17 两房 `database connected ... build 0.72`；217 60 秒窗口 `Connections` 0/s、`Com_replace` 0.067/s、`Queries` 0.72/s（部署前约 39.5/s）。留档与回滚见 [[release/ops-20261222-114-072]]。

## 0.71 实操路径（2026-12-12）

- `scripts/publish-amxx.ps1` 的上传环节仍从 `%TEMP%\esf-newbox.pwd` 读口令，**该文件已不存在**（轮换后清理），所以 0.71 走的是：本地 `-SkipUpload` 只出包与 manifest，再用 WinRM（凭据管理器 `esf-deploy-217` 的 **Generic** 条目，口令块可读）把 `esf-challenge-plugins-0.71.zip` 与 `manifest.json` 传到 217 `C:\esf\updates\amxx`。
- manifest 必须**无 BOM**（0.71 的 manifest.json 首字节 = `{`）；114 的更新器对带 BOM 的会解析成字符串。
- 产物：zip 42,485 B / sha256 `e48b759c20c59870e53734d5f44ef85743f589ea43543a2a545fb55e2d4d8bba`；`esf_platform_auth.amxx` 6099 B / `878a0c…`、`esf_ranked_lock.amxx` 4916 B / `1cd7ba…`，`esf_gamemode.amxx` 与 `test_ranked.amxx` 与 0.70 相同（更新器日志 `applied=4 unchanged=4`）。
- **「改配置 + 发插件 = 一次停服」**：改 `amxx.cfg` 不影响在线玩家；插件更新器替换完二进制后会 `Stop-Process rehlds`、看护进程再拉起 —— 在同一个窗口里先改配置、再让更新器应用插件，房间重启时两者一起生效，**只停一次**（本次 00:23:02 → 00:23:12，约 10 秒）。
