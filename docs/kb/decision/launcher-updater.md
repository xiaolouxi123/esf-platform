---
title: 启动器自动更新与版本策略
category: decision
tags: [launcher, updater, electron-builder, blockmap, release]
updated: 2026-11-30T06:40:00+08:00
---

# 启动器自动更新

## 当前实现（0.6.52 起，0.6.61 仍是这套）

- Electron + electron-builder（NSIS 安装包），下载由 `electron-updater` 6.8.3 驱动。
- `main.cjs:120-124`：`autoDownload = false`、`autoInstallOnAppQuit = false`。
  - 不自动下载：用户点“检查更新/下载”才下。
  - 不在退出时让 NSIS 自动安装：绿色整合包会被装到 `%LOCALAPPDATA%/Programs`，原目录永远不更新。
- 安装走 `applyUpdateInPlace()`（`main.cjs:304-330`）：
  1. `writeApplyUpdateScript()` 生成 PowerShell 5.1 脚本（UTF-8 BOM），校验安装包存在、`appDir` 可写；
  2. 用 `cmd.exe /c start "" /b powershell.exe ...` 分离启动（不能给 powershell 设 `detached:true`，实测会立刻死掉）；
  3. 脚本先写 `ready.txt`，启动器等 300ms 后 `app.quit()`；
  4. 脚本等启动器 PID 退出，执行安装器 `/S /D=<appDir>`；
  5. 等安装器退出，若 `appDir/<exe>` 存在且进程未运行，则重启启动器。
- `launcher-core.cjs:625-662` 生成脚本；`/D=` 必须最后一个参数且不能带引号，所以用 `ProcessStartInfo.Arguments` 原样拼，避免 Node 给含空格路径加引号导致安装器忽略 `/D`。
- 0.6.53 起**不再回退 `quitAndInstall()`**：回退等于把绿色包装到默认目录，用户会以为更新失败。
- 审核版（`IS_REVIEW_BUILD`）不参与自更新，避免就地覆盖正在审核的目录。

## 安装器如何避免删游戏

- `esf-launcher/build/installer.nsh:25-36` `customInit`：检测 `hw.dll` / `hl.exe` / `valve/liblist.gam` / `esf/liblist.gam`；存在游戏文件时删除旧卸载注册信息，跳过旧卸载器。
- `:38-74` `customRemoveFiles`：只删启动器自己的 Electron 文件；`RMDir` 对非空目录会失败，从而保留游戏目录。
- 这套逻辑是“防误删”补丁，不是完整事务：旧版卸载器、非标准目录、Electron 文件清单变化仍需实测。

## 差量下载与 blockmap

- `.exe.blockmap` 是 gzip 压缩 JSON；`checksums` 是 24 字符 base64 = blake2b-18（不是 sha256）。
- 分块是 Rabin 内容定义分块：min 8192 / avg 16384 / max 32768，window 64。
- 差量是否正确的判据：用 electron-updater 的 `downloadPlanBuilder.computeOperations` 复算，拼装结果 sha512 必须等于 `latest.yml` 的 `sha512`。
- 历史基线：0.4.8→0.4.9 下载 7,016,677 B；0.4.9→0.4.10 下载 3,283,667 B。新版本不要拿旧数字当承诺，按实际 blockmap 复算。

## 更新缓存自校验

- `sanitizeUpdaterCache()`：`%LOCALAPPDATA%/<app>-updater/current.blockmap` 与同目录 installer 不配套（sum(block size) 与 installer 实际大小不符）时就地清缓存。
- 原因：旧 blockmap + 新 installer 会让差量拼装 sha512 不匹配，electron-updater 静默回落全量；曾表现为“下载一半变全量”。
- `LOCALAPPDATA` 必须从 `process.env` 取，不能用 `app.getPath('localAppData')`（Electron 无此 key，缓存校验会整体失效）。

## 发布流程

`scripts/release.ps1`（PS 5.1，必须 `-Approved`）：

1. bump `esf-launcher/package.json` + lock；更新 `releases.json`、官网、部署脚本、KB；
2. 重建 `deploy/esf-server-bundle.zip`，校验 sha256/size/manifest，跑 `check-versions`（应 12 PASS）；
3. eslint、启动器测试、vite build；
4. commit + `git push --atomic origin main tag`；
5. 等 GitHub Actions，下载并校验 exe sha512；
6. WinRM 部署 217：客户端资产 + 服务端 bundle（备份 → 停 API → 解压 → `npm install` → `migrate.js` → 失败回滚）+ .env + 重启；
7. 验证 `latest.yml` / HEAD / Range / 双端 `/api/config`。

0.6.61 发布事故：旧 `latest.yml` 被缓存，导致误部署旧包；`release.ps1:201-230` 已加 cache-busting。新下载用户拿到修正包，已装 0.6.61 的用户不会自动重装。

## 版本策略

- 版本号是 semver 三段式（如 `0.6.61`），不是“两位小数”。发版脚本要求 `^[0-9]+[.][0-9]+[.][0-9]+$`。
- 0.6.x 只做功能/修复，不破坏配置；旧默认 API 迁移代码随版本保留。
- 发布前必须确认 `check-versions` 12 PASS；本地历史 `latest.yml` 的 2 条 WARN 需逐条确认不是新漂移。

## 已知限制

- **没有事务回滚**：安装器失败/覆盖一半，脚本只重启现有 exe；没有旧版快照恢复。
- 安装器依赖固定 Electron 文件清单；升级 Electron 大版本需同步维护 `customRemoveFiles`。
- PowerShell 5.1 必须 BOM；脚本路径含中文/空格已在 0.6.53 处理，但新机器仍要复验。
- 真实 `0.6.58 → 0.6.60` 自动更新仍未验收；`docs/ACCEPTANCE-DEFERRED-2026-11-22.md` 明确“暂缓不等于通过”。
- 绿色包/安装版混用时，旧 NSIS 卸载器仍可能误删；不要假设 `installer.nsh` 覆盖所有历史安装形态。

## 相关

- 发布命令与验收：`docs/ACCEPTANCE-0.6.61.md`
- 交接与风险：`docs/HANDOFF-2026-11-30.md`
- 历史手工流程：`docs/RELEASE.md`（已漂移，待更新）
