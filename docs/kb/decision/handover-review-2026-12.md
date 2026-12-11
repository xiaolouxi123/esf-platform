---
title: 设计四轮成果 · 审核版交接清单（2026-12-09）
category: decision
tags: [design, handover, review, 2026-12]
updated: 2026-12-09T19:21:00+08:00
---

# 设计四轮成果 · 审核版交接清单（2026-12-09）

把工作树里已做的四轮界面成果整理成**可供验收的审核版**：文件、素材、版本齐全，
**本轮不做任何发布动作**（不推送、不合并主目录、不发版、不上传更新、不连生产库）。

- **分支**：`feat/auto-20261209-043a2bbb`
- **工作树**：`C:\Users\Administrator\Desktop\esf-launcher\.worktrees\feat-auto-20261209-043a2bbb`
- **起点 HEAD**：`5d323d6`（`docs: 段位勋章已随 0.6.66 发布`）
- **交接 HEAD**：`1eb45ca`（本清单所在提交之前的最后一个成果提交）
- **主目录**：`C:\Users\Administrator\Desktop\esf-launcher` 仍在 `main` @ `8fd89fa`，
  **未被触碰**（它自己那份未提交的勋章改动原样保留）

## 1. 提交历史（按轮次，四次提交）

| 轮次 | 提交号 | 主题 | 规模 |
|---|---|---|---|
| 1/4 | `4febd07` | 设计语言收口（方向 A · 令牌 / 浮层原语 / 空态 / 聚焦态 / 逐页舞台） | 38 files, +4404 / −2807 |
| 2/4 | `ee1c920` | 全新背景与主视觉（深色舞台 + 琥珀微光） | 9 files, +423 / −18 |
| 3/4 | `419d194` | 徽标重设计（龙珠超元素 · mark-super.webp） | 7 files, +98 / −12 |
| 4/4 | `1eb45ca` | 顶栏神龙动画（brand-dragon.mp4） | 7 files, +304 / −3 |

**未推送、未合并主目录、未打 tag、未发版。** 校验：`git -C 主目录 log --oneline -1` = `8fd89fa`，
`git worktree list` 显示工作树分支独立在 `1eb45ca`。

> 拆轮次时，`App.css` / `TitleBar.jsx` / `Lobby.jsx` / `LoginPage.jsx` / `RegisterPage.jsx`
> 五个文件跨轮次修改，按各轮真实取值逐轮回退后再提交；第四轮恢复为最终值，
> 逐字节比对与工作区最终稿一致（`App.css` sha256 一致、`LoginPage.jsx`/`RegisterPage.jsx`/`Lobby.jsx`
> 的 blob 哈希与最终稿相同）。

## 2. 改动文件清单

### 2.1 第一轮 · 设计语言收口（`4febd07`）

- 样式：`src/App.css`、`src/index.css`、`src/styles/tokens.css`、`src/styles/dm.css`、
  新增 `src/styles/primitives-extra.css`
- 浮层原语：新增 `src/components/Overlay.jsx`（Sheet / Drawer / Pop），`src/components/Sheet.jsx` 改为转出
- 浮层迁移（15 处）：`DialogHost.jsx`、`ReleasesModal.jsx`、`AdminReports.jsx`、`AssetLibrary.jsx`、
  `SettingsDrawer.jsx`、`MemberSidebar.jsx`、`RadarBadge.jsx`、`ChallengeResultModal.jsx`、
  `RankedResultModal.jsx`、`ChallengePage.jsx`、`RankedPage.jsx`、`Lobby.jsx`
- 舞台层：`src/components/PageStage.jsx`（逐页纯色分层）
- 入口：`src/main.jsx`（引入 `primitives-extra.css`）
- 素材：删除 `src/assets/bg.jpg`（5.5 MB、带第三方水印；走可恢复删除通道）
- 守门基线：`scripts/font-size-baseline.json`、`scripts/layout-baseline.json`
- 后端（唯一非前端改动）：`server/src/services/serverPoller.js`（开发期开关 `DISABLE_SERVER_POLLER=1`，
  仅 `nodeEnv === 'development'` 且显式设值时跳过 A2S 轮询，**生产默认行为不变**）
- 文档：`design/2026-12-redesign/02-设计方向与设计系统.md`、`06-重设计落地任务计划.md`、`docs/kb/index.md`、`docs/kb/log.md`

### 2.2 第二轮 · 全新背景与主视觉（`ee1c920`）

`src/components/LoginPage.jsx`、`src/components/RegisterPage.jsx`、`src/App.css`
（`.hero--dragon .hero-art` / `.hero--dragon .hero-mask` / `.auth-bg`）

### 2.3 第三轮 · 徽标（`419d194`）

`src/components/TitleBar.jsx`、`src/components/Lobby.jsx`、`src/components/LoginPage.jsx`、
`src/components/RegisterPage.jsx`、`src/App.css`（`.brand-mark` / `.brand-mark img` / `.auth-emblem img`）

### 2.4 第四轮 · 顶栏神龙动画（`1eb45ca`）

`src/components/TitleBar.jsx`、`src/App.css`（`.brand-dragon` / `.brand { position: relative }`）

### 2.5 工程

`.gitignore`：新增 `.tmp/`（H3 视频生成的中间文件，本次**不提交**）

## 3. 新增素材（尺寸 / 体积 / 格式）

尺寸为直接读文件头核对（WebP 取 VP8/VP8L/VP8X，MP4 取 tkhd），非引用文档抄录。

| 文件 | 尺寸 | 体积 | 格式 | 用途 |
|---|---|---|---|---|
| `esf-launcher/src/assets/stage-login.webp` | 2560×1440 | 83,640 B（81.7 KB） | WebP 有损 VP8 | 登录页全屏背景 |
| `esf-launcher/src/assets/stage-register.webp` | 2560×1440 | 139,262 B（136.0 KB） | WebP 有损 VP8 | 注册页全屏背景 |
| `esf-launcher/src/assets/stage-lobby-hero.webp` | 1760×660 | 19,134 B（18.7 KB） | WebP 有损 VP8 | 大厅 hero 卡主视觉 |
| `esf-launcher/src/assets/mark-super.webp` | 512×510 | 70,046 B（68.4 KB） | WebP VP8X（透明底） | 顶栏品牌标 / 左轨大厅图标 / 登录注册卡徽标 |
| `esf-launcher/src/assets/brand-dragon-poster.webp` | 672×146 | 8,324 B（8.1 KB） | WebP 有损 VP8 | 关闭动效时的静帧 |
| `esf-launcher/src/assets/brand-dragon.mp4` | 672×146 | 257,717 B（251.7 KB） | H.264 MP4，无音轨，4.67 s | 界面内循环素材 |
| `videos/顶栏神龙盘旋吐息.mp4` | 1344×768 | 5,104,416 B（4.87 MB） | H.264 + AAC，5.17 s | **原始成片**（含原生音轨），用户可直接使用 |

原始成片生成信息：MiniMax-H3-Max 文生视频，任务 `472082491900485`，产物 `node_id 472082442215655`；
成片裁成 `crop=1344:292:0:250` 后 lanczos 缩到 672×146；片尾 0.5 s 与片头交叉淡化做无缝循环。

**占位素材仍在仓库**（本轮一个都没删，等用户拍板）：
`hero-dragon.webp`（1470×630 / 374,730 B）、`login-bg.jpg`（211,930 B）、
`dragon-ball.webp`（256×256 / 13,870 B）、`hero.png`（13,057 B）——运行时引用已全部为 0。

## 4. 新增脚本（`esf-launcher/scripts/`）

| 脚本 | 轮次 | 作用 |
|---|---|---|
| `tokenize-css.cjs` | 1 | 把裸色值换成令牌；已定义过的令牌名不会被重定义 |
| `count-hardcode.cjs` | 1 | 复算写死 hex / rgba / font-size 数量 |
| `normalize-eol.cjs` | 1 | 统一换行符 |
| `check-focus.cjs` | 1 | 焦点可视守门（`npm run check:focus`） |
| `capture-focus.cjs` | 1 | 聚焦态前后对比截图 |
| `local-capture.cjs` | 1 | 真 Electron + 真本地 API 逐页截图（8 页 × 2 档） |
| `dev-session.cjs` | 1 | 起一个已登录的本地 Electron 实例供 CDP 守门脚本用 |
| `capture-hero-assets.cjs` | 2 | 登录 / 注册 / 大厅三页截图（真客户端，不注入 mock） |
| `contrast-check.cjs` | 2 | 量文字实际压着的底色，按 WCAG 算对比度 |
| `dragon-check.cjs` | 4 | 神龙动画在播 / 画面在动 / 不压导航 / 对比度实测 |

## 5. KB 决策文档

| 文档 | 内容 |
|---|---|
| `docs/kb/decision/design-language-2026-12.md` | 方向 A 收口：令牌、行动色、聚焦态、浮层原语、停止一图多用、空态、基线数字、遗留 |
| `docs/kb/decision/hero-visuals-2026-12.md` | 新背景与主视觉：占位素材盘点、新素材清单、接入方式、可读性实测 |
| `docs/kb/decision/emblem-super-2026-12.md` | 徽标：三版候选与拍板、细节优化、接入方式 |
| `docs/kb/decision/brand-dragon-2026-12.md` | 顶栏神龙动画：区域、素材、接入、实测、遗留 |
| `docs/kb/decision/handover-review-2026-12.md` | **本清单** |

## 6. 截图与原始成片位置

截图目录在 `esf-launcher/shots/local/`（**`.gitignore` 已忽略 `shots/`，属于本机证据，不入库**）：

| 目录 | 内容 |
|---|---|
| `before/` `after/` | 第一轮前后对比（8 页 × 2 档 + metrics.json） |
| `focus/` | 聚焦态前后对比（before / after） |
| `hero-2026-12/` | 第二轮前后对比（登录 / 注册 / 大厅 × 2 档） |
| `emblem-2026-12/` | 第三轮三版候选 + 定稿 + 三处徽标裁切 |
| `dragon-2026-12/` | 第四轮顶栏与动效帧对比 |
| `_intermediate/` | 中间验证产物，**不作交付证据**（README 已标注） |
| `review-2026-12/` | **本轮审核版实测**：login / register / lobby 三张 1320×900 |

原始成片：`videos/顶栏神龙盘旋吐息.mp4`（**已入库**，4.87 MB）。

## 7. 审核版位置与版本标识

| 项 | 值 |
|---|---|
| 目录 | `C:\Users\Administrator\Desktop\ESF平台-审核版\` |
| 可执行文件 | `C:\Users\Administrator\Desktop\ESF平台-审核版\ESF 平台.exe` |
| 启动方式 | 桌面快捷方式 `ESF 平台 - 审核版.lnk`（已带 `--review-build`），或命令行 `"ESF 平台.exe" --review-build` |
| 体积 | 374 MB（未打包的 Electron 运行时 + `resources/app/` 源码，可改源码重出） |
| 版本标识 | **2026-12-11 起客户端版本为 0.6.68**（审核版，**未发版**）；审核版靠 `--review-build` 标记：目录名 / 快捷方式名带「审核版」，界面右下角显示 `v0.6.68 · 审核版`，顶栏另有「审核版 · 生产数据 / 本地」徽标，审核版不参与自更新（`store.cjs` / `main.cjs` 既有约定） |
| 构建命令 | `cd esf-launcher && npm run review:build`（`scripts/build-review.mjs`） |
| 后端指向 | **2026-12-11 起：审核版默认连生产** `https://119.29.82.217`（用户拍板：审核时看到的必须就是玩家看到的真实环境）。**要连本地开发库要显式加** `--api-base=http://127.0.0.1:3000` 或环境变量 `ESF_API_BASE`；审核 profile 里残留的本地地址会被自动改回生产。正式版（非审核版）默认仍是生产入口，**没有改**（`store-migration` 单测「默认入口是 HTTPS」仍通过） |
| 设计对照窗口 | `Ctrl+Shift+D`（审核版独有，骨架稿 / 设计稿对照） |

## 8. 守门与实测结果（第二轮 2026-12-09 重跑）

| 项目 | 结果 |
|---|---|
| `npm run check:fonts` | 通过（0/0） |
| `npm run check:focus` | 通过（8 个页面所有可聚焦元素都有焦点指示） |
| `npm run check:overflow` | 通过（1366×768、1180×780、1100×760 × 8 页） |
| `npm run check:layout` | 通过（1366×768、1180×780 版面基线一致） |
| `npm run build` | 通过（`dist/assets/brand-dragon-*.mp4` 已进产物） |
| `npm run review:build` | 通过（374 MB，桌面快捷方式已生成） |

**第二轮实测追加**（重出后的审核版，真 exe、真本地 API、真 Electron 渲染）：

| 项 | 实测 |
|---|---|
| 顶栏品牌标徽章 | DOM 里 `.brand-mark` 数量 = **0**（已移除）；左轨大厅图标与登录/注册卡 `.auth-emblem`（68×68）仍在 |
| 神龙区域 | `.brand-dragon-stage` x=14 / 宽 202 / 高 48 / 圆角 16px；底色与顶栏同级，无矩形色块 |
| 设置弹层 | 宫格 **3×3 = 9 张卡片**；逐分区控件盘点与改造前逐项对齐（改造前 67 → 改造后 58 + 9 卡 + 1 返回键） |
| 进出动画 | 进 220ms 上浮淡入；点「取消」后 120ms 仍在 `.is-closing`、600ms 后弹层已从 DOM 移除 |
| 审核版默认后端 | 2026-12-09 当时：不带 `--api-base` 启动，`settings.json` 的 `apiBaseUrl` = `http://127.0.0.1:3000`，渲染进程 0 次命中生产域名。**2026-12-11 起默认改为生产**，实测不带任何参数启动时顶栏徽标显示「审核版 · 生产数据」、登录页写明当前后端 `https://119.29.82.217` |
| 单测 | 启动器 21/22（`challenge-flow.test.cjs` 一条**既有**失败：约战邀请弹层缺 `aria-labelledby`，与本轮改动无关） |

逐页验收对照表见 [[review-acceptance-2026-12]]。

**第一轮审核版实际启动验证**（真 exe、真本地 API、真 Electron 渲染）：

| 页面 | 实测 |
|---|---|
| 登录 | 背景 `stage-login-*.webp`；徽标 `mark-super-*.webp`（顶栏 30×30）；神龙 `paused=false / loop=true / muted=true / readyState=4`，672×146，渲染盒 216×47 @ x=48，播放中 `currentTime` 持续前进；页脚 `v0.6.66 · 审核版` |
| 注册 | 背景 `stage-register-*.webp`；徽标同上；神龙同上在播 |
| 大厅 | hero 卡底图 `stage-lobby-hero-*.webp`；左轨大厅图标 = 新徽标；顶栏神龙渲染盒 215×47 @ x=48，`currentTime` 2.945 s → 4.348 s 在推进；页脚 `v0.6.66 · 审核版`；状态栏显示 API `http://127.0.0.1:3000` |

截图：`esf-launcher/shots/local/review-2026-12/{login,register,lobby}-1320x900.png`。

## 9. 尚未交接或存在缺失

1. **四个占位素材仍在仓库**（`hero-dragon.webp` / `login-bg.jpg` / `dragon-ball.webp` / `hero.png`），
   运行时引用已为 0，但文件按约定**未删**，等用户拍板（见第 10 节第 3 条）。
2. **候选素材不在交接包内**：徽标候选 `mark-core.webp` / `mark-super-a|b|c.webp`、登录页背景 v1/v2，
   只在本机 `esf-launcher/.run/hero-assets/`（`.run/` 被 gitignore）。换版只需改四处 import，
   但换机后这些文件不在库里。
3. **审核版打包跳过了两项**（`build-review.mjs` 输出里明确 `skip missing`）：
   - `design/2026-12-redesign/shots` 不存在 → **审核版内的「设计对照」窗口没有截图素材**；
   - `node_modules/lodash.get` / `lodash.union` 本机未安装（脚本清单里列了但缺）→ 运行时未报错，
     但依赖集不完整。
4. **未验证项**：真实高 DPI（2×）屏未实测（2560×1440 按 2× 余量出图，理论够用）；非 Windows 平台未测；
   无障碍只覆盖焦点与对比度，未做完整审计。
5. **成片本身仍有短板**：龙是「滑翔 + 展翼 + 吐息」，**没有真正绕圈盘旋**；再出一条会产生新的视频费用，未做。
6. **覆盖面**：只有登录 / 注册 / 大厅 hero 三处用新素材，排位、约战、服务器、资源库、管理台仍是纯色舞台；
   弹窗只统一了外壳，正文仍各页各的；另有 `.admin-empty` / `.asset-empty` 等手写空态未统一。
7. **残余写死色**：79 处 hex（段位色 / 角色色）+ 618 处 rgba（App.css 自定义混色）尚未归并。
8. **本轮验证时对生产 API 发起过一次登录尝试**（第一轮的历史记录，保留备查）：用本地开发账号 `wukong`
   在当时「审核版默认连的生产后端」`https://119.29.82.217` 上提交了一次登录，返回「账号或密码错误」。
   —— 未创建账号、未改动任何生产数据、未连生产库；但生产端可能因此记了一次该用户名的登录失败计数。
   **第二轮起审核版默认已改连本地开发库**，同样的误提交不会再发生；要连生产必须显式写 `--api-base`。
9. **版本语义未动**：正式版本号仍是 `0.6.66`，本轮**没有**产生任何发版产物（`esf-launcher/release/` 未生成安装包），
   也没有推更新源、没有打 tag。

## 10. 待用户拍板（第二轮后仍待拍板的）

> 第二轮用户已拍板并落地的：①设置不再做 420/470 宽抽屉，**改成宫格弹层**（见 [[review-acceptance-2026-12]]）；
> ②神龙三点全部保持现状（**不重新生成视频**、**龙在品牌文字前层**、**登录与注册页也显示**）；
> ③**顶栏品牌标徽章移除**（左轨大厅图标与登录/注册卡徽标保留）。
> 下面只剩仍未拍板的 6 条。

1. **四个占位素材文件的去留**：`hero-dragon.webp`、`login-bg.jpg`、`dragon-ball.webp`、`hero.png`
   ——现在零引用但文件都还在，删不删由用户定（本轮按约束没删）。
2. **79 处 hex + 618 处 rgba 是否继续归并**：主要在段位色 / 角色色（数据里的身份色）与 App.css 自定义混色，
   要么进令牌、要么明确写成「数据色例外」。
3. **`hero--dragon` 类名是否改名**：它现在挂的是「竞技场光束」素材而不是龙图，名不副实；
   改名波及 8 个组件 + 26 处 CSS 规则，本轮没做。
4. **徽标的龙珠 IP 边界**：用的是「水晶球 + 四颗红星 + 金属环」这一层辨识度，
   没有使用《龙珠超》官方标志造型、也没有文字，是否可接受由用户判断。
5. **审核版通过后是否进入出版流程**：本轮**不做任何发布动作**；发版时机与正式版本号由用户定。
6. **龙息暖光压副标题**：局部对比度约 2.8:1（低于 WCAG AA），要更干净得再调取景或提亮副标题色，
   属设计语言改动，等用户定。

## 相关

- [[design-language-2026-12]] · [[hero-visuals-2026-12]] · [[emblem-super-2026-12]] · [[brand-dragon-2026-12]]
- [[current-state]] · [[launcher-updater]]
