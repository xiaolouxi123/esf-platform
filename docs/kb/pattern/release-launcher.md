---
title: 启动器发布手册
category: pattern
tags: [release, launcher, checklist]
updated: 2026-11-08T04:45:00+08:00
---

# 启动器发布

## 1. 版本与变更

- 改 `esf-launcher/package.json` 与 `package-lock.json` 的 `version`（用 node 改 JSON，别手抖）。
- 在 `CHANGELOG.md` 顶部加一节（Added / Changed / Fixed）。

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

- tag 触发 GitHub Actions `release.yml`，产出 exe + blockmap + latest.yml（并把上一版 blockmap 补传）。
- 等 release 变成 published，再下载资产复核 sha512。

## 4. 部署到两台服务器

用 `%TEMP%\esf-deploy-<ver>.ps1`（ASCII-only + 公告 base64）：
1. 拷 exe / exe.blockmap / latest.yml 到 `C:\esf\updates`（两台机）。
2. 改 `.env`：`LATEST_VERSION` / `DOWNLOAD_URL` / `RELEASE_NOTES`。
3. 杀 3000 端口进程 → `schtasks /run /tn ESFAPI` → `/health` 应为 `db=up`。
4. 更新 `platform_settings.notice`（DB 写入，走 node 脚本）。

## 5. 外网复核（缺一不可）

- `https://119.29.82.217/updates/latest.yml` 返回新版本、`Cache-Control: no-cache`。
- exe HEAD 200、`Accept-Ranges: bytes`；`Range: bytes=0-99` 返回 206。
- 两台 `/api/config` 的 `latestVersion` / `downloadUrl` / `notice` 都是新值。

## 6. 差量自检（可选但推荐）

用 electron-updater 的 `computeOperations` 复算上一版 → 本版，拼装 sha512 必须等于 `latest.yml` 的 sha512。
参考基线见 [[launcher-updater]]。

## 7. 一条命令发布（`scripts/release.ps1`）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\release.ps1 -Version 0.5.2 -Notes "0.5.2 ..."
```

- 自动完成 bump → eslint / tests / build → commit + tag + push → 等 GitHub Release → 下载校验 → 双机部署（资产、`.env`、notice、重启）→ 公网校验。
- 中文 Notes 必须来自 UTF-8 的 `%TEMP%\esf-notes-<ver>.txt`（脚本只读字节，ASCII-only）。
- **资产下载已改造**：GitHub 直连经常 0 字节卡死；现在小文件（latest.yml / blockmap）先走镜像，exe 走 `ghfast.top` / `gh-proxy.com` / 直连三源分块并发（每 10MB 一块、2 路并发、逐块 sha512 汇总校验），单块失败自动换源重试。
- 已知剩余瓶颈：仍是「本地下载 128MB → WinRM 推两台（约 4–5 分钟/台）」。下一步目标：只推新机，老机从 `https://119.29.82.217/updates/` 自取并校验，省一半时间。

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
- 格式校验：`npm run check:release-log`（在 `esf-launcher/` 目录下）。
