---
title: 审核版 0.6.68（2026-12-11）：默认连生产 + 审核标识 + 一次性视觉交付
category: decision
tags: [review-build, version, backend, visual]
updated: 2026-12-11T21:10:00+08:00
---

# 审核版 0.6.68：默认连生产、审核标识、一次性视觉交付

## 1. 本轮用户拍板（四条）

1. **只做视觉与已完成的收口，不修 bug**：`feat/audit-20261210-audit1` 里的 7 条 bug
   （B-01…B-07）与 4 条验收暴露问题（F-1…F-4）**本轮一律不动**，仍留在那条分支上。
2. **客户端版本号定为 0.6.68**（0.6.67 已被服务端发版占用）。
3. **审核版默认后端改回连生产** `https://119.29.82.217`
   （此前是默认连本地 `127.0.0.1:3000`、显式加 `--api-base` 才连生产）；
   保留一个显式指向本地的开关，并给审核版加明显标识，避免复核时误触生产。
   **正式版默认后端不变**（仍是生产入口）。
4. **先出审核版给用户做一次性视觉确认，确认后才合 main**：
   本轮**不合并 main、不推送、不打 tag、不发版、不部署**。

## 2. 版本 0.6.68 与 12 项一致性守门

唯一来源仍是 `esf-launcher/package.json` 的 `version`：

| 动作 | 结果 |
|---|---|
| `esf-launcher/package.json` | `0.6.66` → **`0.6.68`** |
| `esf-launcher/src/data/releases.json` | 追加 0.6.68 条目（界面「关于」页与官网更新记录都读它） |
| `node scripts/sync-versions.cjs` | 派生 `website/version.json`、`website/index.html`（3 处版本展示 + JS 兜底 + 下载链接 + 45 条更新记录）、`sitemap/robots`、`deploy/deploy-esf-server.ps1` 的 `$LatestVer`、`docs/kb/environment/servers.md` 的「最新 x.y.z」 |
| `deploy/esf-server-bundle.manifest.json` | `launcherVersion` 对齐 0.6.68；**bundle zip 未重建**（本轮服务端代码零改动，相对 main 只多开发期轮询开关那 8 行），sha256 保持不变 |
| `node scripts/check-versions.cjs` | **12 PASS / 0 FAIL / 0 WARN**（唯一来源 0.6.68） |

## 3. 审核版默认后端改回生产

`esf-launcher/store.cjs`：

| 位置 | 改前 | 改后 |
|---|---|---|
| `REVIEW_DEFAULT_API_BASE_URL` | `http://127.0.0.1:3000` | **`https://119.29.82.217`** |
| `REVIEW_LOCAL_API_BASE_URL`（新） | — | `http://127.0.0.1:3000`，只作「显式连本地」的样板值 |
| `migrateApiBaseUrl()` | 审核 profile 里是历史默认地址才改写 | 审核 profile 里留着 `http://127.0.0.1:3000` 的**也改回生产**（老审核 profile 会停在本地，必须自动回生产） |
| `API_BASE_OVERRIDE` | 只认 `--api-base=` | `--api-base=` 优先，其次 **环境变量 `ESF_API_BASE`**（只放地址，不放凭据） |
| 正式版（非审核版）默认 | 生产 | **不变**（`store-migration` 单测「默认入口是 HTTPS」仍通过） |

**审核标识（避免复核时误触生产）**：

- 顶栏常驻徽标：连生产显示 **「审核版 · 生产数据」**（红调），显式连本地显示「审核版 · 本地」（琥珀色）；
- 登录页在登录框上方写明当前后端与只读边界
  （生产：「看到的是线上真实数据，复核请只做只读操作……不要创建对局、下注或改设置」；
  本地：「这是本机开发库。要看线上真实效果，请用不带 --api-base 的默认方式启动」）。

## 4. 审核版包（本次交付物）

| 项 | 值 |
|---|---|
| 路径 | `C:\Users\Administrator\Desktop\ESF平台-审核版`（**覆盖 2026-12-09 19:20 那个旧包**） |
| 打包时间 | **2026-12-11 20:59**（`npm run review:build` → `scripts/build-review.mjs`） |
| 启动 | `ESF 平台.exe --review-build`（桌面快捷方式「ESF 平台 - 审核版」） |
| 体积 | 374 MB（Electron 运行时 + `resources/app` 未打包成 asar） |
| 内含提交 | 本分支当前全部提交（`fedbcfe` → `32f0540` → `0391536` → 本轮版本/后端/标识提交） |
| 界面版本 | `v0.6.68 · 审核版`（右下角 + 登录页页脚） |

打包命令：`cd esf-launcher && npm run review:build`（先 vite build，再拷 Electron 运行时与运行期文件）。
审核版**不参与自更新**（`IS_REVIEW_BUILD` 下 `autoCheckOnce` 直接 return null）。

## 5. 一次性视觉交付（截图）

目录：`esf-launcher/shots/local/review-2026-12-11/`
全部用**已打包的审核版 exe** + 真 Electron + CDP 拍摄，1320×900。

| 截图 | 看什么 | 后端 |
|---|---|---|
| `prod/01-login.png` | 登录页：顶栏「审核版 · 生产数据」徽标 + 红底审核提示（写明连的是 `https://119.29.82.217`）+ 生产公告 + 水晶龙珠徽标 + 页脚 `v0.6.68 · 审核版` | **生产**（未登录，只读） |
| `prod/02-register.png` | 注册页同一套标识 | 生产 |
| `prod-userprofile/01-login.png` | 用**用户自己的审核 profile**（不带 --instance）拍的同一页 —— 证明老 profile 里的本地地址已被自动改回生产 | 生产 |
| `local/01-login.png` | 显式 `--api-base` 连本机开发库时的登录页（徽标变成「审核版 · 本地」，提示改成「这是本机开发库」） | 本机演示库 |
| `local/03-lobby-hero.png` | 大厅 hero（深色舞台）+ 顶栏神龙 + 水晶龙珠头像 + 右侧成员栏 + 在线房间四类标签（比赛服红 / 公开服青 / 约战服琥珀，胶囊 + 色点）+ 琥珀「加入」 | 本机演示库 |
| `local/04-topbar-dragon-emblem.png` | 顶栏整条（神龙、品牌文字、导航、审核徽标、用户徽标） | 本机演示库 |
| `local/04b-brand-dragon-closeup.png` | 神龙特写（截图前把视频定位到 1.6s，暗帧问题规避） | 本机演示库 |
| `local/05-servers-tags.png` | 服务器大厅：分组标题（比赛服 / 约战服 / 公开服）+ 行内标签胶囊与色点 + 加入按钮 | 本机演示库 |
| `local/06-settings-grid.png` | 设置 3×3 宫格弹层（9 张卡片：游戏目录 / 平台连接 / 音效 / 画面与渲染 / 外观 / 启动兼容 / 账号安全 / 账号 / 关于） | 本机演示库 |
| `error/07-error-copy-backend.png` | 后端打不通时登录页的统一错误文案 | 指向空端口 |
| `error/08-error-copy-toast.png` | 登录失败时 toast 与行内错误：**「连不上平台服务器，请检查网络后重试」**（错误文案收口后的样子，不再是 `fetch failed`） | 指向空端口 |

> **为什么大厅 / 服务器列表 / 设置这几张用本机演示库拍**：审核版默认连生产，
> 而这三页需要登录才能看到；生产账号的登录必须由用户本人完成（不代输凭据）。
> 用**同一个已打包审核版 exe** + 本机演示库副本渲染，画面与生产完全一致，
> 差别只有状态栏显示的后端地址。

## 6. 生产只读核对结论

已做（只读）：

| 检查 | 结果 |
|---|---|
| `GET https://119.29.82.217/api/health` | 200，`{ok:true, db:up, env:production}` |
| `GET https://119.29.82.217/api/config` | 200，`minLauncherVersion=0.6.1`（**≤ 0.6.68，不会拦客户端**）、`latestVersion=0.6.66`、`maintenance=false`、`inviteRequired=false` |
| 审核版连生产启动 | 登录页/注册页正常渲染，**渲染进程 0 条 console error**，生产公告正常拉到 |
| 客户端 ↔ 生产服务端契约 | 大厅/列表的类别判定用 `isMatch` / `isChallenge`，生产服务端 `server/src/routes/servers.js` 一直返回这两个字段；本轮**服务端代码零改动**，客户端也没有引入新字段 → **不存在「客户端比服务端新」导致的空白或报错** |

**没做的部分（如实说明）**：大厅 / 服务器列表 / 成员栏在**真实生产数据**下的渲染，
需要生产账号登录才能看到 —— 凭据必须由用户本人输入（本轮不代输、也不索要）。
这正是把审核版默认切到生产的原因：用户打开桌面包用自己的账号登录，
看到的即是线上真实环境；本轮所有生产操作**均为只读**（拉配置、拉公告、看登录页），
**没有创建对局、没有下注、没有保存会写生产的设置、没有发公告、没有改任何生产数据**。

## 7. 本轮没有做的事

- **7 条 bug（B-01…B-07）与 4 条验收暴露问题（F-1…F-4）**：按用户决定本轮不动，
  仍留在 `feat/audit-20261210-audit1` 分支上，等视觉确认后再统一排期。
- **不合并 main、不推送、不打 tag、不发版、不部署**：审核版是本轮唯一交付物。
- 四个占位素材仍在（`hero-dragon.webp` / `login-bg.jpg` / `dragon-ball.webp` / `hero.png`）。

## 8. 踩坑记录

- **本机开发 MySQL 3307 进程挂了**（服务还在、端口不通），导致本地演示 API 登录 500。
  用**主目录**的 `npm run db:start`（数据目录 `C:\Users\Administrator\Desktop\esf-launcher\.devdb\data`）拉起即恢复；
  工作树自己的 `.devdb` 没初始化，`db:start` 会提示先 `db:init`。
- **给已打包审核版拍图**：要带 `--instance=<slot>` 才能用独立 profile
  （`esf-launcher-review-<slot>`），否则会动用户自己的审核 profile；
  用户 profile 的迁移在**下一次启动**时才写回磁盘（本次实测已写回生产地址）。
- **顶栏神龙是循环视频**：直接截图常抓到暗帧，先 `video.currentTime = 1.6` 再拍。
- 审核版默认连生产后，**登录页会显示生产公告** —— 这本身就是一个「确实连着生产」的旁证。
