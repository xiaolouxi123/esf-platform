---
title: 设计语言收口（方向 A · 2026-12-09）
category: decision
tags: [design, tokens, ui, overlay, 2026-12]
updated: 2026-12-09T16:05:00+08:00
---

# 设计语言收口（方向 A · 2026-12-09）

把「平台设计师」盘点里那条**界面层问题 = 执行层没收口**的结论真正执行到位：
设计规范不再只写在文档里，而是落到代码里的一套设计系统。

分支 `feat/auto-20261209-043a2bbb`，工作树 `.worktrees/feat-auto-20261209-043a2bbb`。
**主改动全在前端视觉与样式**：没改后端业务逻辑、没改 AMXX 插件、没改接口行为、没发版。

**唯一的非前端改动**：`server/src/services/serverPoller.js`（+8 行）加了开发期开关
`DISABLE_SERVER_POLLER=1`——只有 `env.nodeEnv === 'development'` 且显式设了这个环境变量时
才跳过 A2S 轮询（`serverPoller.js:91`），**生产默认行为完全不变**。
**为什么需要它**：本地验收环境用的服务器地址是 RFC 5737 文档地址（`192.0.2.x`），
A2S 必然查不通，轮询会把 `server_status` 刷成「离线」，演示数据就没了；
不设这个开关时行为与生产一致。

验证用的是本地开发环境（127.0.0.1:3307 开发库 + 本地 API + 真实 Electron 渲染截图）。

## 1. 令牌层：字号 / 颜色不再写死

以前 `src/App.css` 里有 37 处写死的 `font-size: NNpx`、784 处写死的 hex、
1581 处写死的 rgba——设计规范等于没有落地。

现在：

- **字号统一成 6 档 + 3 档展示例外**（`src/styles/tokens.css`）：
  `--fs-micro 11 / --fs-sm 12 / --fs-base 14 / --fs-md 16 / --fs-lg 20 / --fs-xl 28`，
  展示例外 `--fs-display 36 / --fs-score 44 / --fs-hero clamp(48px,5vw,76px)`。
  旧名（`--fs-2xs` / `--fs-caption` / `--fs-label` / `--fs-body` / `--fs-h1` / `--fs-h2`）
  保留兼容，但一律只指向上面这些值，不再各占一个数值。
- **真实内容最小 11px**。原来 `--fs-2xs` 是 10px、全站 212 处引用，
  这是「小于 11px」的唯一来源；改到 11px 后全站 0 处。
- **色阶令牌 502 条 + 语义名**（自动生成段在 tokens.css 里，另有 `--pal-*` 遗留调色板）：
  白叠加 `--w-NNN` / 黑叠加 `--k-NNN` / 琥珀 `--amber-NNN` /
  危险 `--bad-NNN` / 成功 `--ok-NNN` / 信息 `--info-NNN` / 警告 `--warn-NNN`，
  语义名 `--text` `--muted` `--dim` `--ink-2/3/4` `--ink-bright` `--amber-hi-100..700` …
  tokens.css 目前共 631 条令牌定义。
- **规则**：`scripts/tokenize-css.cjs` 重跑即可把新写的裸色值换成令牌；
  令牌名已在 tokens.css 里定义过的**不会被自动段重新定义**，避免同名不同值悄悄改掉既有取值。
  审计脚本 `scripts/count-hardcode.cjs` 可随时复算写死值数量。
- **审计口径**：hex / rgba 数字按「使用点」统计——文件集 = `git ls-files` **加未跟踪的新文件**
  （`Overlay.jsx` / `primitives-extra.css`），并排除 tokens.css 里的令牌定义本身。

## 2. 行动色唯一

琥珀（`--accent #ff8a1f`）是**唯一行动色**：按钮填充、主行动、进度条都用它。
本轮**真正改色**的元素（逐条比对 HEAD 与工作区的 CSS 规则得出）：

| 元素 | 选择器 | 改前 | 改后 |
|---|---|---|---|
| 大厅房间「加入」· 比赛服 | `.lobby-join--match` / `.room-join--match` | 红渐变 `#ffb4bb→#e11d2e` | 琥珀渐变 |
| 大厅房间「加入」· 约战服 | `.lobby-join--challenge` / `.room-join--challenge` | 紫渐变 `#ded0ff→#7c3aed` | 琥珀渐变 |
| 大厅房间「加入」· 公开服 | `.lobby-join--public` / `.room-join--public` | 青蓝渐变 `#d7f6ff→#2fa9e8` | 琥珀渐变 |
| 房间「排队」· 排位锁服 | `.room-queue-btn.is-ranked`（+hover） | 紫 `#b79dff` | 琥珀 `--amber-300` |
| 大厅 hero 模式切换圆点 | `.hero .mode-switch button:first-child i` | 青 `--cyan` | 琥珀 `--amber-300` |
| 本地对局弹窗模式切换圆点 | `.local-modal .mode-switch button:first-child i` | 青 | 琥珀 |
| 约战 / 排位 1v1 切换选中态 | `.challenge-mode-switch button[data-mode="1v1"].is-active` | 青 | 琥珀 |
| 排位 2v2 圆点 | `.rank-mode-btn:nth-child(2) i` | 青 `#7de6ff` | 琥珀 |
| 排位页 eyebrow 圆点 | `.ranked-hero .eyebrow::before` | 青 | 琥珀 |
| 资源库 eyebrow 圆点 | `.plugins-hero-copy .eyebrow i` | 青 | 琥珀 |
| 大厅 hero 队伍标签（含圆点） | `.tag--team` / `.tag--team i` / `.hero-tags .tag--team i` | 青 `#a5ecff` | 琥珀 |
| 约战「我」标签 | `.challenge-self-tag` | 青 | 琥珀 |
| 约战房间列表 1v1 标签 | `.challenge-row-mode--1` | 青 `#9fe6ff` | 琥珀 |
| 大厅房间类别标签与左侧色条 | `.lobby-room.is-challenge::before` / `.lobby-room-kind` / `.room-kind.is-challenge` / `.room-group--challenge .room-group-label` | 紫 | 琥珀 |

**没改的（别把话说满）**：

- **大厅「快速匹配」主按钮不是本轮改的**：`.btn.btn-primary.hero-cta--quick` 是一条**死规则**
  （改前改后都没有任何 JSX 引用）；实际按钮用的是 `.btn.btn-primary.btn-lg.hero-cta`，
  改前就是琥珀，before / after 截图该区域**像素逐值相同**。
- 其余蓝色 / 青色 / 紫色大多是**同色系 token 化**（如 `#3fd0ff` → `var(--cyan)` / `var(--info-*)`），
  颜色没变，只是换成令牌写法——不是「行动色唯一」的改动。
- **仍保留但不算行动色的**：状态色（绿 / 红 / 黄：胜负、危险、警告）与角色色
  （`--role-owner/admin/ops/creator/user`）——它们是身份与状态标识，不是行动。
- **成员栏**（右侧 Discord 风格）里的在线 / 在打 / 约战小点保持原样：
  用户明确要求保留这块的风格与形态。

## 3. 聚焦态：去掉琥珀黄发光

原来输入框聚焦是「琥珀黄描边 + 3px 黄色发光」（`--amber-120` / `--amber-450`），
在暗底上非常刺眼，而且和「行动色唯一」冲突——聚焦不是行动。
现在统一成克制的白描边环（tokens.css 的 `--focus-ring` / `--focus-ring-solid` /
`--focus-border` / `--focus-outline` / `--focus-bg`），共改了 51 处聚焦规则。
前后对比见 `esf-launcher/shots/local/focus/before.png` 与 `after.png`（设置抽屉里聚焦输入框）。

## 4. 浮层原语收口

以前全站 8 套各写各的弹窗实现（不同的遮罩类名、关闭按钮位置、页脚按钮位置）。
现在统一到 `src/components/Overlay.jsx` 的三个原语：

| 原语 | 用途 | 结构 |
|---|---|---|
| `Sheet` | 居中弹层（sm 420 / md 560 / lg 720 / result 640） | `.sheet-overlay > .sheet > .sheet-head/-body/-foot` |
| `Drawer` | 右侧抽屉（设置抽屉） | `.drawer-root > .drawer > .drawer-head/-body/-foot` |
| `Pop` | 锚定浮层（成员菜单、雷达面板、成员资料卡） | `.pop-backdrop + .pop.pop--<placement>` |

三个原语共享 Esc 关闭、点遮罩关闭与 z-index 层级规则。
`src/components/Sheet.jsx` 保留成转出，避免旧引用失效。

**已迁移的浮层（全部）**：

| 原外壳 | 新原语 | 位置 |
|---|---|---|
| dialog-overlay / dialog-card | Sheet sm | DialogHost.jsx |
| release-backdrop / release-modal | Sheet md | ReleasesModal.jsx |
| admin-report-modal / admin-report-card | Sheet md | AdminReports.jsx |
| asset-upload-backdrop / asset-upload-modal | Sheet lg | AssetLibrary.jsx |
| asset-author-backdrop / asset-author-card | Sheet sm | AssetLibrary.jsx（作者主页） |
| drawer-root / drawer-backdrop / drawer | Drawer 420 | SettingsDrawer.jsx |
| member-menu-backdrop / member-menu | Pop menu | MemberSidebar.jsx |
| member-card-layer / member-card | Pop bare | MemberSidebar.jsx（成员资料卡，透明遮罩，形态不变） |
| radar-backdrop / radar-popover | Pop rail | RadarBadge.jsx |
| challenge-result-backdrop / challenge-result-modal | Sheet result | ChallengeResultModal.jsx |
| ranked-result-modal | Sheet result | RankedResultModal.jsx |
| update-modal（版本更新） | Sheet md | Lobby.jsx |
| local-backdrop / local-modal | Sheet md | Lobby.jsx |
| challenge-modal-backdrop / challenge-modal | Sheet md | ChallengePage.jsx |
| history-modal-backdrop / history-modal | Sheet lg | RankedPage.jsx |

**迁移约定**：只换外壳，弹窗正文的内容 class 原样保留。
旧外壳类名继续挂在 `.sheet` 上当选择器钩子（`Sheet` 支持 `className`），
旧外壳自己的盒子属性（内边距、滚动）由 App.css 末尾的**兼容层**交回给 `.sheet` 统一管。
`Pop` 另有 `variant="bare"`（不自带底色盒子）与 `dim={false}`（透明遮罩）两个变体，
供成员资料卡这类「要保留原样」的锚定卡片使用。

**设置抽屉宽度变窄了（待用户拍板）**：`Drawer` 原语默认宽 **420px**，
而原设置抽屉是 **470px**（App.css:11248 的 `.drawer` 规则）。
原语用内联 `width: min(420px, …)` 覆盖了那条规则，实测
before `x=850 / w=470` → after `x=900 / w=420`，**抽屉窄了 50px**。
本轮按约定**先不动宽度**（只如实记录 + 修正代码注释）：
要保持原宽需在调用处显式传 `width={470}`。

**有意保留的例外**：左轨地图库（`.map-drawer`）不是浮层，而是外壳层里的常驻侧柜，
用户明确要求保留它的风格与形态，本轮没动它的形态。

## 5. 停止一图多用

以前只有两张照片，靠换 `background-position` 裁到四个位置，
分别当排位 / 约战 / 服务器 / 资源库的页面背景——同一张图裁四刀冒充四个页面。
另外 `bg.jpg`（5.5MB，带第三方水印）还铺在 app 与 auth 的底纹上。

现在：

- **照片退出页面背景层**：每个页面一套自己的纯色分层
  （`--quiet` 大厅 / `--arena` 排位 / `--versus` 约战 / `--hall` 服务器 /
  `--vault` 资源库 / `--desk` 管理台），位置、角度、色温都不同，互不复用。
- **app 级底纹也换成纯色分层**，不再靠一张照片铺满全站。
- 照片只留在品牌位：登录页全屏主视觉（`hero-dragon.webp`）与注册页（`login-bg.jpg`）。
- **`.hero--dragon .hero-art` 仍用龙图**（大厅 hero 卡），
  与登录页共用同一张品牌素材——这是本轮唯一保留的跨页复用，列为遗留项。

## 6. 空态统一

散在 4 个文件里的 9 处手写 `empty--inline` 空态块，统一到
`src/components/EmptyState.jsx`（图标 + 一句结论 + 一句下一步 + 最多两个行动）：
Lobby 1 处、ChallengePage 5 处、RankedPage 1 处、ServerRoomList 2 处。
App.css 里的 `.empty--inline` 规则随之删除。

## 7. 基线数字（改前 → 改后）

| 指标 | 改前 | 改后 |
|---|---|---|
| 写死 `font-size` 处数 | 37 | **0** |
| 写死字号的像素种类 | 11 种（23/24/32/…/52） | **0**（全走令牌） |
| 字号档位数（令牌） | 11 个旧名各占一个值 | **9**（11/12/14/16/20/28 + 36/44/hero） |
| 写死 hex 处数（使用点） | 784 | **79** |
| 写死 rgba 处数（使用点） | 1581 | **618** |
| 令牌定义条数 | — | **631** |
| 真实渲染下 < 11px 的文字占比 | 登录 0.83% / **大厅 0%** / 排位 1.14% / 约战 0.67% / 服务器 0.99% / 资源库 2.25% / 管理台 0.10% / 设置 0.25% | **全站 0%** |
| 每页字号种类数 | **6 ~ 9**（登录 6、大厅 8、其余 9） | **5 ~ 6**（登录/管理台/设置 5，其余 6） |

### 守门脚本

| 脚本 | 结果 |
|---|---|
| `npm run check:fonts` | 通过（0/0，基线已从 37 更新到 0，属预期变化） |
| `npm run check:focus` | 通过（8 个页面所有可聚焦元素都有焦点指示） |
| `npm run check:overflow` | 通过（1366x768、1180x780、1100x760 × 8 页） |
| `npm run check:layout` | 通过（见下） |

**`check:layout` 的一次修正**：初次跑是红的，差异为全站外壳三行（content / rail / members）
统一下移 18px，x、宽、高完全不变。查实是**基线数值本身有误**，不是「基线过期」：
`--shell-top: 64px` 与 `grid-template-rows: var(--shell-top)` 自 3dba9dc（v0.6.51，2026-11-17）
起从未改过，而基线里记的是 content y=46 / rail y=60——**当时就与代码对不上**。
本轮 diff **没有改动任何外壳偏移量**：`--shell-top`、`.workspace`、`.game-rail`、`.rail--members`
四条规则 HEAD 与工作区逐条一致，所以这 18px 与本轮无关。
已按当前实测重录基线（`capturedAt` 2026-12-09T07:04:30Z，diff 只有 y +18 与时间戳）。

**这个守门现在的局限（别当成「布局有回归保护」）**：重录后的基线等于当前状态，
那 18px 偏移已经成为基线本身，所以它对「外壳整体偏移」这一类历史漂移不再报——
只对重录之后的改动敏感。

## 8. 遗留 / 待拍板

1. **设置抽屉宽度 470 → 420**：新 `Drawer` 原语默认值比原抽屉窄 50px，
   本轮按约定先不改。要保持原宽需在 `SettingsDrawer.jsx` 传 `width={470}`。
2. **龙图跨页复用**：登录页与大厅 hero 卡仍共用 `hero-dragon.webp`。
   要彻底一图一用需要给大厅 hero 卡单独出一张素材（美术或图像生成），本轮没做。
3. **`bg.jpg` 已删除**：断引用后确认全仓无引用（5.5MB、带第三方水印），
   本轮从 `src/assets/` 移除，走可恢复删除通道（mavis-trash，误删可还原）。
4. **残余写死颜色 79 处 hex + 618 处 rgba**：hex 主要在段位色（`lib/rankLadder.js` 30 处、
   `lib/ranks.js` 8 处）与角色色（`MemberSidebar.jsx` 7 处、`RankMedal.jsx` 7 处），
   这些是**数据里的身份色**，下一步要么进令牌、要么明确写成「数据色例外」；
   618 处 rgba 主要是 App.css 里的自定义混色（琥珀 / 白叠加的中间调），后续可再归并。
5. **弹窗内部内容**仍沿用各页面自己的 class（只统一了外壳）；
   彻底统一需要再一轮逐页重写弹窗正文样式。
6. **其它手写空态**（`.admin-empty` `.asset-empty` `.rank-board-empty` `.asset-extra-empty` 等）
   不在「9 处 `empty--inline`」范围内，本轮没动。
7. **导航重排、模块拆分**属于后续方向 D，本轮按约定没动。

## 相关

- [[current-state]] · [[ranked-challenge]] · [[rank-medal]]
- 设计文档：`design/2026-12-redesign/02-设计方向与设计系统.md`（§3 令牌 / §3.4 原语）
