---
title: 0.6.73 发布：资源库封面与详情补全、hidden 过滤
category: decision
tags: [release, assets, covers, 0.6.73]
updated: 2026-12-20T03:35:00+08:00
---

# 0.6.73 发布记录（2026-12-20）

## 已上线
- commit `c993bb4`（`release: v0.6.73`）；tag `v0.6.73`；origin/main=c993bb4。功能提交 `7ae8e41`，合并提交 `7d600b8`（并入 main 上未推送的 `1cd7f12` 归档提交）。
- 安装包 `ESF-Platform-Setup-0.6.73.exe` 133,306,563 B，sha512 `HvvbPW/iioZCZRSO5puZunjWwfsJMnF6cEV3BOS1o5vxzonYzzVdcrY45zNid2R4coZ9ch6/KHCEV8fypCXydQ==`（与 latest.yml 一致）；blockmap 140,184 B（gzip）；latest.yml 356 B。
- 正式版验真：app.asar 1285 项，version=0.6.73；无 design-viewer.cjs、无 scripts/；含 game-window-probe.cjs、preload.js、dist/index.html；解包运行 `app.info()` 返回 packaged=true、version=0.6.73、review=false。
- 差量：0.6.72 → 0.6.73 `computeOperations` 116 段（59 COPY / 57 DOWNLOAD），需下载 11,680,207 B（11.14 MB），拼装 sha512 与 latest.yml 一致。
- 公网核对：`latest.yml` 200、version=0.6.73、`Cache-Control: no-cache, no-store, must-revalidate`、与本地逐字节一致；exe HEAD 200（133,306,563 B，`Accept-Ranges: bytes`）；Range 0-99 → 206/100；`/api/config` latest=0.6.73、downloadUrl 指向 0.6.73、notice/releaseNotes 230 字且与发布公告一致；`/api/health` ok=true db=up。
- 服务端 bundle 231,613 B / 113 files / sha256 `dadeb43eb533262d580b27975916f576889bfc53061809c02b29427d5e189a81`；`C:\esf\server-bundles\esf-server-bundle-20261220-032534.zip`；备份 `C:\esf\backups\server-src-pre-release-20261220-032534.zip`（395,162 B）、`esf_platform-pre-release-20261220-032534.sql`（1,072,283 B）、`.env` 备份（3,672 B）；migrate 41 已登记 / 58 表 / 4 服务器；服务端 03:25:52 成功，API 停服 03:25:42–03:25:51（9s）。
- 客户端发布：`deploy/deploy-client-update.ps1` 03:25:57–03:27:12；三件套上传并校验，保留旧文件 55 个；`.env` LATEST_VERSION=0.6.73、公告 230 字；`platform_settings` 四行更新（notice/release_notes/release_download_url/release_latest_version）；API 重启 03:27:10–03:27:12（2s）；公网 VERIFY OK。
- 备份容错加固（465a0dd）首次真实发布验证：服务端备份阶段退出码 0，src zip 成功生成，未再出现 `_joblast.js` 占用导致失败。

## 本版内容
- 资源库封面兜底：新增 `AssetCover`，真实封面优先，失败/缺失按 kind 显示地图/模型/音效/精灵/其他分类海报；卡片补状态、已安装、模板示例、评分、兼容版本与更新时间；无 featured 时特辑位显示「最新上架 / FRESH DROP」。
- 资源库画廊统一为 `ResourceGallery`：全部/已安装/精选/我的投稿/合集；搜索清除、类型计数、合集/标签 chips、冲突条、空态、加载更多；详情弹层 + `AssetDetailExtras`（评论分页每次 20 条、评分限制、举报状态、版本当前标记与审核意见）；作者可发布新版本、编辑（名称/标签校验）、下架或删除。
- 服务端 `server/src/routes/assets.js`：`GET /assets` 三处统计（kind 计数/作者数/精选数）排除 `hidden_at` 非空；封面、文件、下载、下载计数接口对已下架资源的非管理员请求统一 404。
- 样式修复：`.sheet.res-detail-modal` 压过全局 `.sheet` 级联、评论表单权重与输入框高度；补齐资源库交互控件 `aria-label`。

## 门禁与发布方式
- client：`npm.cmd run lint` 0 error、`npm.cmd test` 55/55、`npm.cmd run build` 成功；server：`npm.cmd ci` 后 `npm.cmd test` 204/204（使用已有完整 `.devdb` 数据副本，127.0.0.1:3307）；`check-versions.cjs` 12 PASS / 0 FAIL / 0 WARN。
- 本地新初始化开发库跑 `migrate` 在 056 因 `ranked_profiles` 尚不存在失败（该表由 migrate.js 后置创建）；改用主工作区完整开发库副本后测试通过，已记发布痛点 `test_failed`（low）。
- 本次未用 `scripts/release.ps1`：本机无 `%TEMP%\esf-newbox.pwd` 且工作树在功能分支（该脚本 push main 引用并读明文口令文件）；按 KB §4 使用仓库跟踪的 `deploy/deploy-server-bundle.ps1` + `deploy/deploy-client-update.ps1`（Windows 凭据管理器 Generic 条目 `esf-deploy-217`，未落明文口令）。
- 发布记录：`r-20261220-032823-0.6.73-7bb`（预检 1146s、备份 3s、停服 4s、迁移 74s〔含客户端资产拷贝/环境/落库 69s〕、起服 4s、核对 18s；downtimeSec=11〔9+2〕；痛点 1、失败 0）。
- 结论：0.6.73 已在公网提供服务。