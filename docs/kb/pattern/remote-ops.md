---
title: 远程运维手法与 PowerShell 陷阱
category: pattern
tags: [remote, winrm, rdp, powershell]
updated: 2026-12-11T23:35:00+08:00
---

# 远程运维

## 三台机器的通道

| 机器 | 可用通道 | 备注 |
|---|---|---|
| 119.29.82.217（新） | WinRM（administrator）+ RDP | `New-PSSession -ComputerName 119.29.82.217 -Credential ...` |
| 119.91.99.176（老） | WinRM（esfops）+ RDP | `LocalAccountTokenFilterPolicy=1` 才允许本地管理员远程 |
| 114.132.84.150（游戏服） | **只有 RDP** | 5985 在监听但云安全组不放行；用 `\\tsclient\C` 队列代理 |

## 114 的队列代理

- `%TEMP%\esf-114\agent114.ps1` 在 RDP 会话里循环：读 `cmd-*.txt` → `cmd.exe /d /c "chcp 65001>nul & <cmd>"` → 写 `out-*.txt`。
- **mstsc 断开或关闭，代理就死**（它活在交互会话里）。要长期跑必须保持 RDP 连接（可最小化）。
- 启动代理：在远端提权 cmd 里执行
  `powershell -NoProfile -ExecutionPolicy Bypass -File "\\tsclient\C\Users\Administrator\AppData\Local\Temp\esf-114\agent114.ps1"`
- 投命令：本地写 `cmd-<id>.txt`（单行、无中文），等 `out-<id>.txt` 出现。

## RDP 自动化（Windows 到 Windows）

- 重连：`mstsc %TEMP%\esf-114-fs.rdp`（文件里含 `keyboardhook:i:2`、`redirectclipboard:i:1`、`drivestoredirect:s:C:\`）。
- 截图：先 `ShowWindow(hwnd, 9)` + `SetForegroundWindow`，再 `PrintWindow(hwnd, hdc, 2)`；整屏用 `CopyFromScreen`。
- 输入：点客户区内坐标（如 `r.Left+400, r.Top+300`）让远端获得焦点 → `SendKeys` 或剪贴板 `Ctrl+V`；
  直接 Win+R 常常落到本机（本地也弹"运行"框）。

## 217 服务端 bundle 部署（操作侧脚本）

- **唯一来源：仓库跟踪的 `deploy/deploy-server-bundle.ps1`**（2026-12-11 新增，2026-12-30 扩展值班台前端）。流程 PRECHECK → BACKUP → STOP → MIGRATE（服务端源码 + 管理台前端）→ START → VERIFY，失败自动回滚服务端源码 zip 与管理台前端目录。
- 部署包构成（2026-12-30 起）：`deploy/esf-server-bundle.zip` 根目录仍是 `server/` 源码；`admin-web/dist/*` 在同一 zip 的 `admin-web/dist/` 前缀下。manifest 记录 `sourceCommit`、`sourceDirty`、`adminWeb.sha256` 与逐文件哈希；工作树必须干净、源码已提交后再重建包。
- 发版前构建与落地步骤（在发版机仓库根执行）：
  ```
  cd admin-web
  npm run build
  cd ..
  node scripts/build-server-bundle.cjs
  node scripts/check-versions.cjs
  powershell -NoProfile -ExecutionPolicy Bypass -File deploy\deploy-server-bundle.ps1 -SelfCheck
  powershell -NoProfile -ExecutionPolicy Bypass -File deploy\deploy-server-bundle.ps1
  ```
  `npm run build` 产出 `admin-web/dist`（含能力指纹与正式产物门禁）；`build-server-bundle.cjs` 把它一并打进 zip 并写 manifest。部署脚本 BACKUP 先把现有前端打包到 `C:\esf\backups\admin-web-pre-release-<stamp>.zip`；MIGRATE 将服务端解到 `C:\esf\server`、前端解到 `C:\esf\admin-web\dist`（按 manifest 逐文件校验哈希后目录切换）；失败回滚时恢复旧前端或移除该目录（首次部署前不存在）。
- 217 生产 `.env` 部署前置（不满足则 PRECHECK 拒绝继续，不碰主机）：
  - `JWT_LEGACY_ACCEPT_UNTIL=<Unix 秒>`：旧 Token（无 iss/aud）宽限截止时间，必须显式设置为正整数且早于 2100-01-01；空值、非数字、0/负数或永久值（如 `9007199254740991`）都会被拒。建议值 = 上线时间 + 客户端最长 Token 寿命（默认 7 天 = 604800 秒）。代码里留空/非正数实际等于永久接受，不是「不宽限」。
  - `ADMIN_WEB_DIR=C:\esf\admin-web\dist`（设置时必须等于该目录；留空则用代码默认的同路径）。
  - `ADMIN_CONSOLE_URL=https://119.29.82.217/admin/`（留空时 `/api/config` 按请求 Host 推导为 `/admin/` 地址）。
- VERIFY 断言：`/api/health` ok；`/api/config` 的 `adminConsoleUrl` 非空且以 `/admin/` 结尾（若 `.env` 配了 `ADMIN_CONSOLE_URL` 必须与之一致）；`/admin/` 返回 200 且页面含 `id="root"`；`migrate.js` 哈希与 post-deploy 数据库核对。任一项不满足会触发自动回滚并以非 0 退出。
- 凭据：Windows 凭据管理器条目 `esf-deploy-217`（账号 `administrator`），脚本免交互；读不到即明确报错并 exit 2。位置与录入方式见 [[accounts-secrets]]。
- 读取方式：`CredRead` 按 `CRED_TYPE_GENERIC` 与 `CRED_TYPE_DOMAIN_PASSWORD` × 两种名字（`esf-deploy-217` / `LegacyGeneric:target=` / `Domain:target=`）共 4 种组合查找。**2026-12-11 实测：本机所有 Domain Password 凭据都读不到口令块**（`CredentialBlobSize=0`），只有 Generic 类型返回口令块；域凭据命中时 `-SelfCheck` 以 `win32=-1 / the stored credential has an empty password blob` 干净退出，不提示、不连 217。
- 发版前先自检（**不连 217**）：
  `powershell -NoProfile -ExecutionPolicy Bypass -File deploy\deploy-server-bundle.ps1 -SelfCheck`
  只做本地校验：凭据是否可读、bundle 与 manifest 的 sha256、本地 `server/` 与 `admin-web/dist/` 文件哈希；不建 WinRM 会话、不发任何远端命令。
- 正式执行去掉 `-SelfCheck`。日志落 `logs/deploy-server-bundle-<stamp>.log`，临时核对脚本落 `.run/release-check-<stamp>.js`（两者都 gitignore）。
- 被 gitignore 的 `.run/deploy-server-bundle.ps1` **不应再有独立逻辑**：改成转发到仓库脚本（或删除后直接调用仓库脚本）。否则参数修复会再次只落在无版本留痕的文件里（2026-12-11 复盘记录的回归风险）。
- 已固化进仓库脚本的陷阱：`New-PSSession` 的超时用 `New-PSSessionOption -OperationTimeout / -IdleTimeout / -OpenTimeout`（`New-PSSession` 没有 `-OperationTimeoutSec`）。

## 217 客户端更新部署（操作侧脚本）

- **唯一来源：仓库跟踪的 `deploy/deploy-client-update.ps1`**（2026-12-11 新增）。流程 PRECHECK → BACKUP → ASSETS → ENV → SETTINGS → STOP → START → VERIFY（远端 + 公网）。
- 范围：只发客户端。拷三个资产到 `C:\esf\updates`（旧文件全留）、改 `C:\esf\server\.env` 的 `LATEST_VERSION` / `DOWNLOAD_URL` / `RELEASE_NOTES`、写 `platform_settings` 四行（`release_latest_version` / `release_notes` / `release_download_url` / `notice`）、重启 API。**不重建、不上传、不迁移服务端 bundle；除 `.env` 外不碰 `C:\esf\server` 任何文件。**
- 凭据读取与 `deploy/deploy-server-bundle.ps1` 完全一致（Windows 凭据管理器 `esf-deploy-217`，4 种类型/名字组合，缺失即 exit 2，口令不落日志）。
- 公告文本用 `-NotesFile` 传 UTF-8 文件；脚本转 base64 传给远端 node，远端解码后写库；`.env` 里的 `RELEASE_NOTES` 压成单行（`; ` 连接），避免多行破坏 dotenv 解析。
- 落库用的 node 脚本写到远端 `%TEMP%\esf-release-settings-<stamp>.js`（**不放 `C:\esf\server`，更不能放 `C:\esf\updates`——后者是公网可下载目录**），跑完即删；改前先把四行旧值备份到 `C:\esf\backups\platform_settings-<stamp>.json`，`.env` 备份到 `C:\esf\backups\env-<stamp>.bak`。
- `-SelfCheck` 只做本地校验（凭据、三个资产、latest.yml 版本、installer sha512、blockmap gzip、公告文本），不建 WinRM 会话。
- 公网复核用 `HttpWebRequest`（带 `Cache-Control: no-cache` + `?t=<epoch>` 破缓存）取 latest.yml 原始字节与本地比 sha256，再做 HEAD / `AddRange(0,99)` / `/api/config`。

## PowerShell 5.1 陷阱（踩过的坑）

1. **UTF-8 脚本被按 ANSI/GBK 读**：中文变量会变成乱码/解析错误。
   → 远程脚本一律 ASCII-only；中文用 base64 传参后 `[Text.Encoding]::UTF8` 解码。
2. **`Get-Content -Raw | Set-Content -Encoding utf8` 会把 UTF-8 源码双重转码并加 BOM**。
   → 文本编辑只用 edit/read 工具；构建脚本读文本后 `TrimStart([char]0xFEFF)` 再写无 BOM 副本。
3. **`Invoke-RestMethod` 遇到带 BOM 的 JSON 会返回字符串**，`$obj.version` 为空。
   → 生成端写无 BOM；消费端加 `if ($s -is [string]) { $s = ($s -replace '^\uFEFF','') | ConvertFrom-Json }`。
4. `npm` 用 `npm.cmd`；`npm.ps1` 被执行策略拦。
5. `Start-Job` 的结果跨 `pwsh` 调用不存在，别指望"后台作业"能跨命令存活。
6. `schtasks /end` 不会杀掉 node 进程；要按端口杀（`Get-NetTCPConnection -LocalPort 3000`）。
7. **`Start-Job -ArgumentList` 传数组会被压成一个字符串**：子作业里 `[string[]]$UrlList` 收到的是空格连接的整串，curl 直接 `exit 3 URL malformed`。要并行拉分块别用 `Start-Job`，用 `Start-Process -FilePath curl.exe -PassThru` 起多个进程再 `WaitForExit()`，或把数组 `-join` 成字符串传进去再 `-split`。
8. **NSIS 安装包不用装也能解**：`C:\Users\<用户>\AppData\Local\electron-builder\Cache\7zip@1.0.0\7zip-win-x64-*\bin\7za.exe`（electron-builder 缓存里的 7-Zip 24.09）能直接把 `ESF-Platform-Setup-<ver>.exe` 当 7z 打开，解出 `resources\app.asar` 与 `ESF 平台.exe`；本机没有独立安装的 7-Zip。
9. **在 `tools.bash` 里用 JS 拼多行 PowerShell（含 `@()` 数组字面量与 `+` 续行）会被解析坏**；改成先用 `tools.write` 写 `.run\*.ps1` 再 `-File` 执行。

## 通过 ops 队列在 114 上改配置，并只停一次服（2026-12-12 实操）

- 217 → 114 只有 ops 队列（`ops_jobs`）这一条自动通道：`ops-agent.ps1` 每分钟领一条任务执行并回传 stdout/stderr。
- 排队要**直接写 `ops_jobs` 表**（平台侧有 DB 连接），不要指望 `/api/ops`（管理端 API 需要管理员 JWT）。做法：把「读 `C:/esf/server/.env` 连 MySQL、INSERT ops_jobs」的 node 脚本放到 217 `C:\esf\tmp` 跑；脚本在 `C:\esf\tmp` 下时 `require('mysql2/promise')` 会解析不到，要写绝对路径 `C:/esf/server/node_modules/mysql2/promise`。
- **载荷长度上限**：任务命令行是 `powershell -NoProfile -EncodedCommand <UTF-16LE base64>`，base64 后必须 < 8191 → **载荷源码控制在 3000 字符以内**，超了直接报 `cmd too long`。
- **载荷里不要写带冒号的正则**：跨脚本传递时容易丢字符导致校验误判（本次踩过一次，manifest 校验把 `:` 吃掉后误报「不是 0.71」）；改用 `-like` 或逐字符比较。载荷里避免中文，房间名用 base64 输出。
- 改 114 两台房配置：房间→端口的权威映射来自**运行中 rehlds 命令行的 `-port`**（`Get-CimInstance Win32_Process` 的 `CommandLine`，如 `-port 27017`），不要靠目录名猜；改前把 `amxx.cfg` 备份到 `C:\esf-agent\backups\cfg-114-<时间戳>\`；写回时**保持原编码与换行**（UTF-8 / GBK 都可能出现）。
- 看护进程：114 上是 **HL Server Monitor（进程名 `hlsm`）**；更新器只有检测到看护才会停 rehlds，停掉后约 10 秒被拉起。
