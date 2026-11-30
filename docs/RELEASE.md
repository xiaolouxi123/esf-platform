# 发布流程

一键脚本：`scripts/release.ps1`。手工步骤只作兜底。

## 1. 前置

- 审核版已由用户实际点过并明确同意发版（脚本要求显式 `-Approved`）。
- `CHANGELOG.md` 里对应版本的「未发布」改成发布日期。
- 密钥就绪：`%TEMP%\esf-newbox.pwd`（生产机）、`%TEMP%\esf-jump\esfops.pwd`。

## 2. 发布

```powershell
# 先清掉继承的 ELECTRON_RUN_AS_NODE
Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

# 脚本是 UTF-8 带 BOM；中文 notes 用单引号包住
.\scripts\release.ps1 -Version 0.6.65 -Notes $notes -Approved
```

脚本依次执行：

1. bump `esf-launcher/package.json` + `package-lock.json`
2. `scripts/update-releases.js`、`scripts/sync-versions.cjs`、`scripts/build-server-bundle.cjs`
3. `scripts/check-versions.cjs`（必须 12 PASS / 0 FAIL）
4. `eslint` + `node --test tests/` + `vite build`
5. commit `release: vX` + tag + push（触发 GitHub Actions 打安装包）
6. 等 GitHub release 资产，校验大小与 sha512
7. WinRM 部署：上传 `updates/` 三件套、跑服务端 migrate、按需重启 API
8. 校验公网 `latest.yml`、安装包 Range、`/api/config`、3000 端口

## 3. 参数

- `-SkipServerDeploy`：只发客户端。服务端代码不动，**API 不重启**（版本/公告来自数据库 `platform_settings`，由 `launch-verify` 写入）。
- `-SkipWait`：不等 GitHub 资产（一般不要用）。

## 4. 注意

- 发版重启 API 会有约 1 分钟窗口；`-SkipServerDeploy` 时已避免。
- `C:\esf\updates` 只保留最近 3 版安装包（每版约 129 MB），其余删除，blockmap 全留。
- 老机 `119.91.99.176` 已于 2026-11-30 下线，不在部署与校验范围内。
- 发布前确认缓存：若曾出现客户端拿到旧 `latest.yml`，先验证 CDN/运营商缓存再发。

## 5. 兜底（脚本失败时）

1. 确认 `server` 已部署并迁移（`npm run migrate`）
2. `esf-launcher/package.json` 版本号
3. `CHANGELOG.md` + `docs/release-<version>.md`
4. `cd esf-launcher && npm run lint && npm test && npm run build`；`cd ../server && npm test`
5. `npm run dist`
6. 上传 `latest.yml`、`*.exe.blockmap`、`*.exe` 到 `C:\esf\updates`
7. `node scripts/launch-verify.cjs`（写 `platform_settings` 的版本/下载地址/公告）
8. Git commit / tag / push
