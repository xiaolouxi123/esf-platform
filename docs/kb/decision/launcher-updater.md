---
title: 启动器自动更新与版本策略
category: decision
tags: [launcher, updater, electron-builder, blockmap, release]
updated: 2026-12-11T23:35:00+08:00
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

- **差量实际怎么走（2026-12-11 按 0.6.68 产物核实）**：本项目是完整 NSIS 包（`nsis` 目标、没开 `webInstaller`），所以走 `AppUpdater.differentialDownloadInstaller` + `GenericDifferentialDownloader`，**不是** `FileWithEmbeddedBlockMapDifferentialDownloader`（那条是 nsis-web 用的：读安装包尾部内嵌 blockmap + 缓存里的 `package.7z`）。
  - 新旧 blockmap 都按更新源解析：`Provider.getBlockMapFiles` 用 `<exeUrl>.blockmap` 取新版，再把 URL 里的新版本号换成**本机当前版本号**取旧版（`https://119.29.82.217/updates/ESF-Platform-Setup-<旧版本>.exe.blockmap`）。所以**更新源必须留着历史 blockmap**，缺一个旧版就必然全量。
  - 旧 blockmap 先读本机 `%LOCALAPPDATA%\<app>-updater\current.blockmap`，没有才去下载；**旧安装包只从本机缓存 `%LOCALAPPDATA%\<app>-updater\installer.exe` 读**，没有这个文件（这台机器从没经更新器下过包）就整段回落全量，日志写 `Cannot download differentially, fallback to full download`。
  - 因此「服务端把新旧 blockmap 都备好」只是必要条件：**真机能否差量，还取决于那台机器的更新缓存里有没有配套的 `installer.exe`**。
  - `latest.yml` 里**不需要** `blockMapSize`（那是 nsis-web 才用的字段）。
- **复算判据的一个坑**：`DIFFERENTIAL_DOWNLOAD_PLAN_BUILDER_VALIDATE_RANGES=true` 这个可选开关会对 COPY 操作在**旧文件空间**的重叠误报（同一段旧字节被多个新块复用是合法的），报 `operation ... overlaps previous operation`。生产环境不启用它，复算时也不要开；判据仍是「拼装结果 sha512 == `latest.yml` 的 sha512」。
- **0.6.66 → 0.6.68 离线复算（2026-12-11）**：blockmap 版本两边都是 2；28 个操作（15 拷贝 + 13 下载），拷贝 120,927,515 B、需下载 **8,741,064 B（6.74%）**，拼装 sha512 与 `latest.yml` 完全一致。真机是否真的走差量仍待用户实测。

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
