# ESF 平台 · 剩余工作参考交接（2026-12-05）

> 用途：接手后按这份清单继续。**每条都给落点、验收标准、依赖与风险**，证据用 `file:line`。
> 今天已完成的部分见 [HANDOFF-2026-12-05.md](HANDOFF-2026-12-05.md)（含线上现状、验证命令、坑）。
> 架构 / 代码地图 / 历史沿革看 [HANDOFF-2026-11-30.md](HANDOFF-2026-11-30.md)。

## 0. 怎么用这份文档

1. 先读 [HANDOFF-2026-12-05.md](HANDOFF-2026-12-05.md) 第 0 节（30 秒速览）与第 4 节（坑）。
2. 按优先级推进：**P0（发版前必须）→ P1（设计系统收尾）→ P2（其余页面与收口）→ P3（未拍板的大阶段）**。
3. 硬规则不变（`docs/REVIEW-WORKFLOW.md`）：自测全绿 → `npm run review:build` → 回复写清**改了哪些文件 / 看哪几页 / 旧问题哪条被修 / 还剩什么** → **等用户说「可以发」**；在此之前不改版本号、不打 tag、不部署。发版只由 owner 执行 `scripts/release.ps1 -Approved`。
4. 文档与代码冲突时以现场为准，并把文档改对（`docs/kb/index.md` 使用规则）。

## 1. P0 · 发版前必须做

### P0-1 用户验收当前审核版

- **范围**：登录注册（不动）+ 大厅重做 + 地图库抽屉 / 右侧成员栏精修 + 大厅后端三项（已部署）。
- **看哪几页**：大厅（天梯主区 + 右列收窄房间 + hero 无数字条 + 约战降级）、房间卡（地图中文名 / 约战地图与状态 / 顶层「观战 x/y」）、公告标签（管理员发布 / 平台默认 / 公开）、地图库抽屉、右侧成员栏与成员资料卡。设计对照窗口：审核版里 Ctrl+Shift+D。
- **通过后** → P0-2；**不通过** → 按反馈改，再出审核版。

### P0-2 确认「哪些改动进这一版」（发版前必答）

- **现状**：`HEAD=ca126c9`，**33 个已跟踪文件被改 + 12 个未跟踪项，未提交、未打 tag**。
- **风险**：`scripts/release.ps1 -Approved` 会 commit + tag + push，**整个工作树都会被卷进去**。
- **必须先分清**：
  - **必须进**：已上线的服务端代码（`server/src/routes/servers.js`、`services/tokenService.js`、`services/challenges.js`、`services/platform.js`、`routes/config.js`、`env.js`）、插件 `.sma`、部署包与 manifest —— 否则线上代码无法从仓库复现。
  - **要定**：`design/` 整目录（未跟踪，含 06 计划与 viewer）、今天新增的脚本（`token-scope-audit.cjs`、`token-scope-migrate.cjs`、`design-viewer-capture.cjs`、`review-capture.cjs`、`audit-*.cjs`、`design-viewer.cjs`）是否进仓库。
  - **不该进**：`shots/`（已 gitignore）、本地历史构建产物（`release/latest.yml`、`server/updates/latest.yml`）。
- **验收**：发版前 `git status` 干净且只含该进这一版的改动；`node scripts/check-versions.cjs` 12 PASS / 0 FAIL。

### P0-3 发版后收尾

- `docs/kb/current-state.md`（版本、服务端 bundle、插件）、`docs/kb/log.md`（发版条目）按现场更新。
- `CHANGELOG.md` 与 `esf-launcher/src/data/releases.json`（`release.ps1` 会自动同步 releases.json）。
- 官网版本展示由 `scripts/sync-versions.cjs` 处理；`check-versions` 应保持 12 PASS。

## 2. P1 · 设计系统收尾（B1 余量 / B2 / B3 / B5 / B6）

### P1-1 B1 余量：v2 六档之外的字号

- **现状**：作用域内仍有 **47 处**写死字号（11.5 / 12.5 / 13.5 / 14.5 / 15 / 17 / 21 / 24 / 26 / 34 / 36 / 38 / 40 / 44px），分布在 hero、房间表、公告、大厅 deck 等处；另有左轨 `.game-tile--tool small` 9px（`App.css:4384`）。
- **工具**：`node scripts/token-scope-migrate.cjs --ranges=a-b,c-d`（预览）→ 加 `--apply` 写盘。它只处理「<11px → `--fs-micro`」与「11/12/14/16/20/28 → 对应 token」，**六档之外一律保持原值并列出**，需人工判断。
- **验收**：`npm run check:fonts` 继续下降（当前 633/704）；1366×768 首屏不溢出、字号不出现低于 11px 的值。
- **注意**：不要用 `check-font-tokens.cjs --update` 降基线来「过关」。

### P1-2 B2 舞台（02 §2.2 / §2.3）

- **大厅**：`hero-dragon.webp` 62% 28% + 暖光晕 + 三层压暗。
- **工具 / 聊天页安静舞台**：去掉 200px 装饰 hero —— `App.css:9823`（challenge-hero）、`:10444`（servers-hero）、`:10722`（admin-hero）现在都是 `min-height: 200px` 的同一套骨架。
- **`--surface` 冲突**：P0 的 `--surface` 是卡片渐变（`styles/tokens.css`），v2 要扁平浮层表面 `rgba(14,17,24,0.78)`；与舞台一起处理，本轮没动。
- **登录页舞台**：现在与注册页共用 `login-bg.jpg`（`LoginPage.jsx:117`），02 §2.2 要求登录用 `hero-dragon.webp` 72% 42%。
- **验收**：审计截图 + 审核版实点；1366×768 与 1100×760 都不回退（02 §3.8）。

### P1-3 B3 大厅页头

- 三行动已在（`Lobby.jsx:1658` 容器 / `:1667` 换地图 / `:1677` 本地对局 / `:1709` 快速匹配），本轮要核的是**唯一主行动**与次要动作降级。
- **验收**：一屏一个主行动；橙色只承担三类语义（可点主动作 / 当前选中 / 我的进度标识，02 §3.1）。

### P1-4 B5 举报按钮常驻

- **现状**：`App.css:21153-21167` 默认 `opacity: 0`，靠 `.chat-row:hover .chat-report { opacity: 1 }`；自己的消息 `display: none`（这条保留）。
- **验收**：不 hover 也能看到举报入口。

### P1-5 B6 音效映射（02 §3.6）

- **现状**：`hover` 与 `match` 两个音效**没有任何调用点**；`click` / `tab` 是「点哪响哪」（11 处字面量）。
- **目标**：hover → 悬停可点元素（60ms 内去重）；match → 匹配成功 / 进房；click / tab 按交互类型收敛。
- **验收**：7 个音效都有调用点；设置里的音效开关仍生效。

## 3. P2 · 其余页面与收口

### P2-1 C / D / E 页面切片（每片都能单独出审核版）

| 阶段 | 页面 | 主要差异（02 §4） | 落点 |
|---|---|---|---|
| C | 排位 + 约战 | 段位轨（10 段 × 5 星）与格斗等级（D/C/B/A/X/S）彻底分开，含成员卡「段位」文案；约战「接受邀请」降次按钮；结算主角复核 | `RankedPage.jsx`、`ChallengePage.jsx`、`MemberSidebar.jsx:939`、`lib/rankLadder.js`、`lib/ranks.js` |
| D | 服务器 + 资源库 + 管理台 | 服务器页第二支行动色收掉；资源卡片只给封面、文字不压图；管理台页头紧凑 + 安静舞台 + 补 `ACTION_LABELS` 治理动作 label | `ServerHall.jsx`、`ServerRoomList.jsx`、`AssetLibrary.jsx`、`AdminPanel.jsx:29` / `:1541` |
| E | 频道 / 私聊 + 设置 + 登录注册 | 安静舞台；私聊自己气泡用行动色（现在 `styles/dm.css:232-235` 是蓝 `rgba(122,162,255,…)`）；举报常驻；登录注册共用卡片、两页不同裁切 | `ChatPanel.jsx`、`DmPage.jsx`、`styles/dm.css`、`SettingsDrawer.jsx`、`LoginPage.jsx`、`RegisterPage.jsx` |

用设计对照窗口逐页确认「改哪里」，再动代码。

### P2-2 F 收口（02 §5 四条 + §6 两条 + §1 两个真实 bug）

| 项 | 类型 | 落点 | 说明 |
|---|---|---|---|
| 成员卡把格斗等级标成「段位」 | §5 照实保留，建议修 | `MemberSidebar.jsx:939` / `:454` | 与天梯段位同名不同义 |
| 审计表 `moderation.mute` 显示原键 | §5 照实保留，建议修 | `AdminPanel.jsx:29` / `:1541` | `ACTION_LABELS` 没有治理动作 label |
| 竞猜面板只在「已匹配」聚焦态出现 | §5 照实保留 | `RankedPage.jsx:895` | 保持现状即可 |
| 「重试自动更新」只在非 manualOnly 出现 | §5 照实保留 | `Lobby.jsx:1483` | 保持现状即可 |
| 关房二次确认 | §6 建议补充 | `ChallengePage.jsx:450` | 走现成 `DialogHost` + `lib/dialog.js`，不要新造弹窗 |
| 退出登录二次确认 | §6 建议补充 | `App.jsx:214-216` | 同上 |
| 更新失败弹窗按钮被裁 | §1 真实 bug | `Lobby.jsx:1547-1580` | hint 与按钮同处一个 flex 行；**需在审核版里看** |
| 约战结算缺局数（「第局 4:2」） | §1 真实 bug | `ChallengeResultModal.jsx:127` | 现状已有 `roundNo`，**先复核再决定要不要改** |

### P2-3 G 后端剩余（可选，不是发版必需）

- **段 + 星**：服务端只有 `rating` + 5 档 `tier`（`ranked.js:12-18,39`），客户端用 `rankOf()`（`lib/rankLadder.js`）；要跨端一致需服务端补 `tierIndex` / `stars`。
- **平台级延迟**：现在「平均延迟」是客户端对各房间 ping 求平均（`Lobby.jsx:586-590`），服务端只有单房间 ping（`servers.js:81`）。
- 其余缺口与可利用字段见 `design/2026-12-redesign/06-重设计落地任务计划.md` §7。

## 4. P3 · 04 阶段 2 / 3 / 4（未拍板，**不要先做**）

| 阶段 | 内容 | 阻塞于 |
|---|---|---|
| 阶段 2 契约规范 | 建 `docs/MODULE-STANDARD.md`、`MODULE-BOUNDARY.md`、`API-CONTRACT.md`、`ERROR-CODES.md`、`GLOSSARY.md`、`SWITCHES.md`；收敛 5 处跨模块直连表；统一错误响应与游标分页；迁移纪律（`ensureColumn` 逐步迁到 `.sql`） | **Q1**（模块标准基线与落点）、**Q6**（接口版本策略） |
| 阶段 3 性能与并发 | 第一梯队：连接池超时、请求超时、traceId、`/metrics`、限流 keyGenerator、服务器列表去 N+1；第二梯队：成员名册查询重写、`requireAuth` 合并、降级开关；压测校准 04 §5.5 预算 | **Q5**（是否引入 WebSocket） |
| 阶段 4 玩家反馈 + AI 检索 | `fb_` 三张表 + 7 个端点 + 独立限流；客户端反馈面板（替换 `Lobby.jsx:2062-2067` 占位按钮）；管理台反馈处理页；15 个 `module_id` YAML 全套；分类正确率 > 90% | **Q4**（本轮是否产出全套 YAML） |

## 5. 遗留验收与风险

- **真人验收未做**（`docs/ACCEPTANCE-DEFERRED-2026-11-22.md`，**暂缓不等于通过**）：观战真人双开（排位 / 擂台 / 约战）、0.6.58→0.6.60 自动更新、0.6.59 覆盖安装、真实模型包上传/审核/安装/游戏内验证、卸载恢复、1180×780 上传安装、真实网络资源库分页。游戏侧步骤见 `docs/GAME-ACCEPTANCE-RUNBOOK.md`，**不能脚本代跑**。
- **`check:layout` 从未跑通**：需要已登录的、带 `--remote-debugging-port=9333` 的实例（`scripts/layout-baseline.cjs:5`）。
- **服务端测试并行竞态**：`server/test/api.test.js:644` 偶发失败（多文件并行共用库）；单独跑 `node --test test/api.test.js` 为 40/40。
- **审核版目录被占用** → `review:build` 第 2 步 `EPERM`；先关实例再重出。
- **审计 mock 不带 `noticeSource`**：mock 截图里公告标签显示「公开」，别当成 bug。
- **抽屉首行被顶掉一截**：`Lobby.jsx:645-649` 的「选中地图滚进可视区」既有行为。
- **工作树未提交**：见 P0-2。

## 6. 决策点清单

**已答（2026-12-05）**

- 大厅首屏主角 = 天梯段位；hero 保留海报、去掉四个数字。
- 地图库抽屉 + 右侧成员栏 = **精修，不是重做**。
- 大厅后端三项都改；**先部署服务端、不发客户端**。
- 状态栏：保留现状（管理员的 数据库 / 待审 / API 地址 只对 `staff` 显示）。
- 上传弹窗「这个版本改了什么」：保留（它是真字段，落库 `asset_versions.changelog`）。
- 发版：一次性做完、验收后发版。

**未答（会阻塞对应阶段）**

- **Q1** 模块分类演进标准的基线与落点 → 阻塞阶段 2。
- **Q4** 本轮是否产出全套 15 个 YAML → 阻塞阶段 4。
- **Q5** 是否引入 WebSocket → 阻塞阶段 3。
- **Q6** 接口版本策略（`/api/v1` 还是响应头）→ 阻塞阶段 2。
- **提交范围**：哪些改动进这一版 → 阻塞发版（P0-2）。

## 7. 常用命令速查

```powershell
# 客户端自测（cwd = esf-launcher）
npm.cmd run lint; npm.cmd test; npm.cmd run build; npm.cmd run check:fonts

# 服务端自测（cwd = server；需要本地 dev MySQL）
npm.cmd run db:start; npm.cmd run migrate; npm.cmd test; npm.cmd run db:stop

# 审计截图（mock 数据，只验版面与样式，不能当审核版验收证据）
& '.\node_modules\.bin\electron.cmd' scripts/audit-capture.cjs --size=1366x768 --only=lobby,lobby-map-drawer,member-profile

# 拍审核版真图（连生产后端）
node scripts/review-capture.cjs --slot=b --name=login-ready --size=1366x768
node scripts/design-viewer-capture.cjs --slot=c --name=viewer-lobby --pick=03-lobby

# 字号 token 迁移
node scripts/token-scope-audit.cjs --ranges=61-234,433-582
node scripts/token-scope-migrate.cjs --ranges=61-234 --apply

# 版本一致性与部署包
node scripts/build-server-bundle.cjs; node scripts/check-versions.cjs

# 出审核版
npm.cmd run review:build
```

部署与远程运维手法见 `docs/kb/pattern/release-amxx.md`、`docs/kb/pattern/remote-ops.md`、`docs/RELEASE.md`；**远程脚本一律 ASCII-only**，本机 PowerShell 5.1 无 `&&` / `||`。
