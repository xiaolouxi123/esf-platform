---
title: 启动器发布手册
category: pattern
tags: [release, launcher, checklist]
updated: 2026-12-11T23:35:00+08:00
---

# 启动器发布

## 1. 版本与变更

- 改 `esf-launcher/package.json` 与 `package-lock.json` 的 `version`（用 node 改 JSON，别手抖）。
- 在 `CHANGELOG.md` 顶部加一节（Added / Changed / Fixed）。
- `esf-launcher/src/data/releases.json` 顶部加一条（`version` / `date` / `summary` / `items`）——**公告与 `release_notes` 的文案就取自这里**（`summary` + 各 `items` 用「；」连接、末尾补「。」，与 0.6.66 的线上口径一致），不要另外手写一份。

## 2. 本地验证（必须全绿再提交）

```powershell
cd C:\Users\Administrator\Desktop\esf-launcher\esf-launcher
npx.cmd eslint src main.cjs api.cjs launcher-core.cjs preload.js
node --test tests/
npm.cmd run build
```

## 3. 提交与发版

```powershell
git add -A
git commit -m "feat(launcher): <一句话>"
git push origin main
git tag v<ver>
git push origin v<ver>
```

- tag 触发 GitHub Actions `release.yml`，产出 exe + blockmap + latest.yml；随后 `Carry all historical blockmaps forward` 会把**所有历史 release 的 blockmap 补传**到新 release（GitHub 源上的差量更新靠它）。
- 等 release 变成 published，再下载资产复核 sha512。
- 资产下载：GitHub 直连在本机常 SSL 失败（curl exit 35）；小文件与分块都走 `ghfast.top` / `gh-proxy.com` 镜像，带 `?t=<epoch>` 破缓存，逐块校验大小、整包校验 sha512。

## 4. 部署到 217（老机 119.91.99.176 已于 2026-11-30 下线）

- **只发客户端**：仓库跟踪的 `deploy/deploy-client-update.ps1`（2026-12-11 新增，ASCII-only、免交互）：
  `powershell -NoProfile -ExecutionPolicy Bypass -File deploy\deploy-client-update.ps1 -Version <ver> -NotesFile <utf8 公告文本>`
  流程 PRECHECK → BACKUP → ASSETS → ENV → SETTINGS → STOP → START → VERIFY（远端 + 公网）。
  它只动三样：`C:\esf\updates` 里的三个资产文件（**旧文件全留**）、`C:\esf\server\.env` 的 `LATEST_VERSION` / `DOWNLOAD_URL` / `RELEASE_NOTES`、`platform_settings` 的四行（`release_latest_version` / `release_notes` / `release_download_url` / `notice`）；**不重建、不上传、不迁移服务端 bundle，除 `.env` 外不碰 `C:\esf\server`**。
- **发服务端 bundle**：`deploy/deploy-server-bundle.ps1`（见 [[remote-ops]]）。
- `-SelfCheck` 只做本地校验（凭据、三个资产、latest.yml 版本、installer sha512、blockmap gzip、公告文本），不建 WinRM 会话、不发任何远端命令。
- 旧版文件一律保留：`C:\esf\updates` 里的历史 `.exe.blockmap` 是老版本客户端做差量更新的**必要条件**（更新器按「把新版本号换成本机版本号」去拼旧 blockmap 的 URL）。
- 停服/起服：先临时禁用 `ESFAPIWatch` → 按端口杀 3000 → `schtasks /run /tn ESFAPI` → `/health` `db=up` → 恢复 `ESFAPIWatch`（脚本已固化，异常路径在 `finally` 里兜底恢复）。
- 公告与 `release_notes` 同文（`notice` 行）；`.env` 里的 `RELEASE_NOTES` 会压成单行，避免多行破坏 dotenv 解析。

## 5. 外网复核（脚本已自动做，缺一不可）

- `https://119.29.82.217/updates/latest.yml` 返回新版本、`Cache-Control` 含 `no-cache`、与本地那份**逐字节一致**。
- exe HEAD 200、`Accept-Ranges: bytes`、`Content-Length` 等于本地大小；`Range: bytes=0-99` 返回 206 且 100 字节。
- `/api/config` 的 `latestVersion` / `downloadUrl` / `notice` 都是新值。

## 6. 发版前两项确认（必须实测）

### 6.1 正式版不是审核版（`appInfo.review === false`）

- **结构验法**：`7za` 解包安装器（本机没有独立 7-Zip 时用 electron-builder 缓存里的 `C:\Users\<用户>\AppData\Local\electron-builder\Cache\7zip@1.0.0\7zip-win-x64-*\bin\7za.exe`，它能直接把 NSIS 里的 7z 载荷解出来）→ 读 `resources/app.asar`：包内**没有** `design-viewer.cjs`、没有 `scripts/`、`package.json` 的 `version` 是本次版本、`main.cjs` 里 `app:info` 仍返回 `review: IS_REVIEW_BUILD` 且判据是 `process.argv.includes('--review-build') || process.env.ESF_REVIEW_BUILD === '1'`。
- **运行验法**：把解包目录里的 `ESF 平台.exe` 起起来（`--test-profile --instance=<slot> --remote-debugging-port=<port>`，并把 `APPDATA` / `LOCALAPPDATA` 指到临时目录，避免碰真实配置与更新缓存），再用 Node（≥22 自带全局 `WebSocket`）走 CDP `Runtime.evaluate` 读 `window.electronAPI.app.info()`，要求 `packaged=true`、`version=<ver>`、`review=false`。
  - `--test-profile` 只改 API 基址（`http://127.0.0.1:3000`）与配置目录，**不影响 `review` 判据**；跑完 kill 掉主进程与 `Path` 在解包目录下的子进程。
  - 注意：Electron 仍会按 `--instance` 在 `C:\Users\` 下建一个 `esf-launcher-test-<slot>` 缓存目录，验完要清掉。

### 6.2 产物与差量

- 本地：`latest.yml` 版本 = 本次版本；installer 大小与 sha512 与 `latest.yml` 一致；blockmap 是 gzip。
- 差量：用 `electron-updater/out/differentialDownloader/downloadPlanBuilder.js` 的 `computeOperations` 复算上一版 → 本版，按操作顺序拼装（COPY 段读旧文件、DOWNLOAD 段读新文件），**拼装 sha512 必须等于 `latest.yml` 的 sha512**；顺带记录需下载字节数。
  - **不要**设 `DIFFERENTIAL_DOWNLOAD_PLAN_BUILDER_VALIDATE_RANGES=true`：它会对 COPY 操作在旧文件空间的重叠误报（同一段旧字节被多个新块复用是合法的），生产环境也不启用它。
- 差量能否在真机生效还取决于那台机器的更新缓存里有没有配套的 `installer.exe`（详见 [[launcher-updater]]）。

## 7. 一条命令发布（`scripts/release.ps1`）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\release.ps1 -Version 0.5.2 -Notes "0.5.2 ..."
```

- 自动完成 bump → eslint / tests / build → commit + tag + push → 等 GitHub Release → 下载校验 → 部署（资产、`.env`、notice、重启）→ 公网校验。
- 中文 Notes 必须来自 UTF-8 的 `%TEMP%\esf-notes-<ver>.txt`（脚本只读字节，ASCII-only）。
- **它会自己 bump / commit / tag / push，并且总是重建服务端 bundle**：只发客户端时不要用它，改用 §4 的 `deploy/deploy-client-update.ps1`。
- **资产下载已改造**：GitHub 直连经常 0 字节卡死；现在小文件（latest.yml / blockmap）先走镜像，exe 走 `ghfast.top` / `gh-proxy.com` / 直连三源分块并发（每 10MB 一块、2 路并发、逐块 sha512 汇总校验），单块失败自动换源重试。
- 已知剩余瓶颈：仍是「本地下载 128MB → WinRM 推 217」。

## 8. 记录发布耗时（`scripts/release-log.cjs`）

每次发布顺手记一笔，耗时统计与时间窗口建议见 [[release-log]]。

```powershell
# 开始（拿到 id）
node scripts\release-log.cjs start --version 0.6.67 --content "启动器修复" --env prod --operator 心雨

# 阶段：能自动打点就自动打点，取不到再人工填
node scripts\release-log.cjs stage <id> 预检            # 开始计时
node scripts\release-log.cjs stage <id> 预检 --end      # 结束（自动算耗时）
node scripts\release-log.cjs stage <id> 迁移 --duration-sec 720   # 人工补填
node scripts\release-log.cjs run <id> --stage 预检 -- npm run build  # 包住命令自动计时

# 痛点 / 失败
node scripts\release-log.cjs pain <id> --stage 预检 --code build_failed --title "构建失败" --severity high --cost-sec 300 --resolution "修依赖重跑"
node scripts\release-log.cjs fail <id> --stage 迁移 --reason "迁移脚本报错" --error "ER_DUP_ENTRY" --handling "改脚本重跑" --result "已恢复"

# 收尾 + 统计
node scripts\release-log.cjs finish <id> --status success
node scripts\release-log.cjs list --last 20
node scripts\release-log.cjs analyze
```

- 记录落在 `docs/kb/release/releases.jsonl`（追加式，一行一条）；痛点 code 必须在 `docs/kb/release/pain-points.json` 词表内，词表外用 `custom` 并带 `--category`。
- 固定阶段：预检 / 备份 / 停服 / 迁移 / 起服 / 核对 / 实点。
- 客户端发版没有数据库迁移：把「资产拷贝 + `.env` + `platform_settings` 落库」记在 **迁移** 阶段，并在记录里写清口径（固定阶段名里没有「部署/落库」这一档）。
- 格式校验：`npm run check:release-log`（在 `esf-launcher/` 目录下）。