# ESF 平台工程树与分层阶梯

> 结构事实来源：`server/src`、`esf-launcher/src`、`amxx/`、`server/sql/`（HEAD `0752190`）。
> 这份文件回答「东西在哪、归哪一层、缺什么」，不替代 `docs/ARCHITECTURE.md` 的接口清单。

## 1. 顶层目录

| 目录 | 职责 | 入口 |
|---|---|---|
| `esf-launcher/` | Electron 启动器（前端 UI + 主进程 + 更新链） | `main.cjs`、`src/main.jsx` |
| `server/` | 平台 API（Express + MySQL） | `src/app.js`、`src/server.js` |
| `amxx/` | SourceMod/AMXX 插件源码（游戏侧） | `*.sma` |
| `server/sql/` | 数据库结构与迁移（34 个文件） | `scripts/migrate.js` |
| `website/` | 官网（静态） | `index.html`、`version.json` |
| `scripts/` | 发布/构建/校验流水线 | `release.ps1` |
| `deploy/` | 服务端 bundle 产物 | `esf-server-bundle.zip` |
| `docs/` | 规范、KB、评审、交接 | `README.md`、`kb/` |
| `.github/workflows/` | CI：发布、Pages、uptime、PR 通知 | `release.yml` |

## 2. 前端子树（`esf-launcher/src`）

```
main.jsx            React 挂载 + 全局样式导入（tokens.css → dm.css → App.css）
App.jsx             路由外壳 + 登录态恢复 + 处罚提示 + Toast
components/         35 个组件
  ├─ 页面级        Lobby / RankedPage / ChallengePage / ServerHall / AssetLibrary
  │                PluginsPage / AdminPanel / ChatPanel / DmPage / LoginPage / RegisterPage
  ├─ 面板级        SettingsDrawer / MemberSidebar / PresencePanel / ReleasesModal
  │                AdminRanks / AdminReports / AdminServers / ByosServers / ServerRoomList
  ├─ 局部          LobbyRooms / RankMedal / RankTip / AssetDetailExtras / RadarBadge
  │                ChallengeResultModal / RankedResultModal / InfoPopover / SelectMenu
  └─ 基础          Icon / Avatar / TitleBar / Toast / DragonHeroBackdrop
lib/                format.js / maps.js / rankedCache.js / rankLadder.js / ranks.js / sfx.js
styles/             tokens.css（颜色/字号/圆角/缓动）· dm.css · App.css（约 2.1 万行）
data/               静态数据（地图、等级）
```

**交互系统现状（结构层）**：`sfx.js` 提供点击/成功/失败音效；过渡依赖 CSS `transition`；无统一动效编排层（无 `motion` 上下文、无 enter/exit 生命周期抽象）；状态矩阵（hover/active/focus/disabled/loading/error/empty）分散在各组件。

## 3. 后端子树（`server/src`）

```
app.js              中间件装配 + 21 个路由挂载（/api/*）
server.js           启动 + 定时任务（serverPoller 15s）
routes/    21 个    admin assets auth challenges chat config dm economy favorites health
                    launch me members ops plugins presence pullEvents ranked ranks servers titles
services/  14 个    arena audit challenges dm economy invites mail moderation platform
                    ranked serverPoller sessions tokenService totp
middleware/         auth（JWT + 封禁 + 冷却）· roles · rateLimit · securityHeaders · errorHandler
lib/                errors · password · query-guard
```

**数据访问形态**：路由直写 SQL（`one/all/q` 工具函数）为主，`services/` 承载跨表事务（约战/排位/私聊/治理）。**没有 ORM、没有仓储层**，SQL 分散在 21 个路由 + 14 个 service。

## 4. 插件子树（`amxx/`）

| 文件 | 角色 | 与平台的关系 |
|---|---|---|
| `esf_platform_auth.sma` | 登录/身份识别/观战者标记 | 读 `launch_tokens`（purpose=join/spectate） |
| `esf_ranked_lock.sma` | 排位/约战锁服 | 读 `ranked_matches`、`challenge_rooms` |
| `test_ranked.sma` | 对局主逻辑（战斗/结算/强制观战） | 调存储过程 `settle_*`、写 `play_sessions` |
| `esf_gamemode.sma` | 游戏模式 | 无平台直连 |

**关键事实**：插件**不走 HTTP**，用 `esf_amxx` 最小权限账号直连 MySQL。平台侧只通过 A2S 轮询拿在线状态。这是「插件框架内容对应平台 API」的断点——插件依赖的是**表结构**，不是 `/api/*` 契约。

## 5. 分层阶梯（L0–L5）

| 层 | 内容 | 状态 | 缺口 |
|---|---|---|---|
| **L0 地基** | 数据库（57 表）、迁移记录表、Caddy/HTTPS、发布流水线、CI | 完成 | migrate 全量重放已幂等；002 已修 |
| **L1 身份** | 注册/登录/2FA/JWT/封禁/处罚/角色 | 完成 | 无（治理闭环已上） |
| **L2 对局** | 约战/排位/擂台、锁服、结算、观战、BYOS 认领 | 主体完成 | 插件认领码消费未做；社区服标签/举报未做 |
| **L3 内容** | 资源库（多文件/ZIP/下架）、频道、私聊、未读、已读 | 完成 | 频道三栏已上；私聊 180 天保留已实现 |
| **L4 运营** | 管理台、举报工单、审计、协作者动态、公告/版本 | 完成 | 管理台信息密度过高（B 检测 155 元素级 finding） |
| **L5 体验** | 动效/音效/状态矩阵/排版刻度/一致性 | 部分 | 无动效编排层；9–10px 文本；状态矩阵不统一 |

## 6. 体验子系统（待 critique 补录）

| 子系统 | 载体 | 现状 |
|---|---|---|
| 动效 | CSS transition + tokens `--ease-*` | 有缓动 token，但无「进入/退出/弹性/编排」层 |
| 音效 | `lib/sfx.js` | 有开关与基础音；覆盖不完整（无悬停/错误/结算差异化） |
| 状态矩阵 | 各组件 `:hover/:focus-visible/:disabled` | 分散；无统一 focus ring 规范 |
| 排版刻度 | `styles/tokens.css` `--fs-*` 9 档 | 守卫脚本基线 1165 处写死；小字 9–10px 偏多 |

---

维护：结构性改动（新增路由/服务/页面/迁移）时同步本文件与 `FILES.md`；评审结论写入 `docs/CRITIQUE-*.md` 后，把「缺口」列表回填到第 5 节。
