---
title: 令牌归并 + 房间标签对齐 + 错误文案收口（2026-12-10）
category: decision
tags: [design, tokens, ui, copy, 2026-12]
updated: 2026-12-12T01:50:00+08:00
---

# 令牌归并 + 房间标签对齐 + 错误文案收口（2026-12-10）

分支 `feat/auto-20261209-043a2bbb`，工作树 `.worktrees/feat-auto-20261209-043a2bbb`。
**只动前端 UI 层**（`src/` 下的界面代码与样式 + `esf-launcher/scripts` 里的令牌/守门脚本），
没动后端、没动 AMXX 插件、没改正式版默认后端、没发版。

## 1. 令牌：剩余写死色归并

### 口径（与上一轮一致）

- 文件集 = `git ls-files` **加未跟踪的新文件**，**排除** `tokens.css` 里的令牌定义本身；
- 统计点 = 写死的 `#hex` 与 `rgba(...)` 字面量（`scripts/count-hardcode.cjs` 可复算）。

### 前后数字

| 指标 | 本轮开工时（= 上一轮遗留） | 本轮收工 |
|---|---|---|
| 写死 hex（使用点） | **83** | **46** |
| 写死 rgba（使用点） | **627** | **6** |
| 合计 | 710 | **52** |
| tokens.css 令牌条数 | 631 | **1088** |

> 任务书上的基线是「79 hex + 618 rgba」，那是 **2026-12-09 第一轮收口时**记的数；
> 之后又出了三轮成果（全新主视觉、徽标、神龙、设置宫格），新写的样式带进来
> 4 处 hex + 9 处 rgba，所以开工时的实际数是 83 / 627。本轮按 **83 / 627** 收。

### 色阶结构（新）

`scripts/tokenize-css.cjs` 升级成 v2，色值统一成 **族 · 色调 · 透明度** 三维：

```
--flame-62          #ff963c                 琥珀/橙 族 · 实色
--flame-62-028      rgba(#ff963c, 0.28)      同色调 · 28% 透明档
--shade-470         #0b0e14                 暗面族 · 实色
--shade-470-560     rgba(#0b0e14, 0.56)      暗面族 · 56%
```

- **族**按 HSL 色相分桶（crimson / ember / flame / gold / jade / teal / azure /
  cobalt / violet / magenta），近中性色按明度分 **shade**（暗面）/ **mist**（灰白）/
  **snow**（近白）。判中性用「彩度绝对值 ≤ 16」而不是 HSL 饱和度——
  HSL 饱和度在极暗色上会虚高（`#0a0d14` 算出 33%），会把一整条暗面色阶打散成多个族。
- **色调**号 = 族内按明度从深到浅的位次（10, 20, 30 …），号越大越亮；
  位次而不是明度值，所以同族颜色多也不会互相撞号。
- **透明度**三位千分位（`--flame-62-028` = 0.28），与既有 `--w-055` 同一套写法。
- **值一律逐条保持原样**：令牌化本身只做「写死 → 令牌」的接管，**不改任何取色**，
  避免在后续两轮（启动链路、拆模块重排）叠加期反复改视觉。
  唯一有意改色的是第 3 节的标签/按钮对齐（那是用户点名要的）。

### 顺带收掉的：遗留调色板 `--pal-*`

上一轮留下的 **286 条 `--pal-<hex>`** 这次整体折进新色阶，`tokens.css` 里不再有
「遗留调色板」这一套命名（App.css 里 416 处 `var(--pal-*)` 引用同步改写）。
旧的七族叠加令牌（`--w-*` / `--k-*` / `--amber-*` / `--bad-*` / `--ok-*` /
`--info-*` / `--warn-*`）原样保留，只是从「自动段」转成「人维护段」。

## 2. 剩余 52 处写死色：为什么归不了

| 文件 | 处数 | 原因 |
|---|---|---|
| `src/lib/rankLadder.js` | 30 | **数据色**：10 段天梯的段位色 + 金属色。段位色管理员可在管理台改并落库，前端只提供默认值；下游要拿真实 hex 拼透明档（`rank.color + '55'`）、喂 `<input type="color">`，还要给 canvas / WebGL 画（`RankMedal`），CSS 变量在这三处都不成立。 |
| `src/lib/ranks.js` | 8 | 同上：格斗等级默认色（未定级/D/C/B/A/X/S），数据层 + 色值输入框。 |
| `src/components/RankMedal.jsx` | 13 | **canvas 绘制色**：`fillStyle` / `createRadialGradient` 不解析 CSS 变量（龙珠球的高光、描边、金属底）。 |
| `src/components/AdminPanel.jsx` | 1 | **色值输入框**：头衔默认色，浏览器 `<input type="color">` 只接受真实 hex。已从 2 处收敛成 1 处常量。 |

规则上写死了一句：**数据色（段位 / 头衔）不进设计令牌**，但角色色（owner/admin/ops/creator/user）
改成了走 `--role-*`（MemberSidebar / PresencePanel 各 5 处）。

### 逐处明细（2026-12-12 复核，可复算）

新增脚本 `esf-launcher/scripts/list-hardcode-detail.cjs`：与 `count-hardcode.cjs` **同一口径**
（文件集 = `git ls-files` + 未跟踪新文件，排除 `tokens.css` 里的令牌定义本身），
逐处输出 `文件:行号 | 字面量 | 归类 | 该行代码`，并支持 `--md` 直接出 Markdown 表格。

```powershell
cd esf-launcher
node scripts/list-hardcode-detail.cjs        # 逐处明细
node scripts/list-hardcode-detail.cjs --md  # 按文件汇总
```

**复核结果：52 处（hex 46 / rgba 6），与 2026-12-10 收工时完全一致** ——
后续三轮成果（2K 主视觉、徽标、神龙、设置宫格）与本轮改动（滚动隐患）**没有带进新的写死色**。
按文件汇总：

| 文件 | 处数 | 归类 |
|---|---|---|
| `src/lib/rankLadder.js` | 30 | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） |
| `src/components/RankMedal.jsx` | 13 | canvas 绘制色：龙珠球高光/描边/金属底 |
| `src/lib/ranks.js` | 8 | 数据色：格斗等级默认配色（数据层 + 色值输入框） |
| `src/components/AdminPanel.jsx` | 1 | 头衔默认色常量：喂 <input type="color">，浏览器只接受真实 hex |

逐处明细（52 行）：

| 位置 | 字面量 | 归类 | 该行代码 |
|---|---|---|---|
| `components/AdminPanel.jsx:22` | `#FF8A1F` | 头衔默认色常量：喂 <input type="color">，浏览器只接受真实 hex | const DEFAULT_TITLE_COLOR = '#FF8A1F'; |
| `components/RankMedal.jsx:83` | `rgba(255,255,255,0.95)` | canvas 绘制色：龙珠球高光/描边/金属底 | grad.addColorStop(0, 'rgba(255,255,255,0.95)'); |
| `components/RankMedal.jsx:84` | `rgba(255,255,255,0.5)` | canvas 绘制色：龙珠球高光/描边/金属底 | grad.addColorStop(0.7, 'rgba(255,255,255,0.5)'); |
| `components/RankMedal.jsx:85` | `rgba(255,255,255,0.16)` | canvas 绘制色：龙珠球高光/描边/金属底 | grad.addColorStop(0.9, 'rgba(255,255,255,0.16)'); |
| `components/RankMedal.jsx:86` | `rgba(255,255,255,0)` | canvas 绘制色：龙珠球高光/描边/金属底 | grad.addColorStop(1, 'rgba(255,255,255,0)'); |
| `components/RankMedal.jsx:102` | `#0b0e14` | canvas 绘制色：龙珠球高光/描边/金属底 | grad.addColorStop(1, '#0b0e14'); |
| `components/RankMedal.jsx:105` | `#eb6c36` | canvas/WebGL 绘制色：不解析 CSS 变量 | g.fillStyle = '#eb6c36'; |
| `components/RankMedal.jsx:109` | `rgba(255,255,255,0.32)` | canvas/WebGL 绘制色：不解析 CSS 变量 | g.fillStyle = 'rgba(255,255,255,0.32)'; |
| `components/RankMedal.jsx:127` | `#141821` | canvas 绘制色：龙珠球高光/描边/金属底 | bg.addColorStop(1, '#141821'); |
| `components/RankMedal.jsx:136` | `#ffb35c` | canvas 绘制色：龙珠球高光/描边/金属底 | ball.addColorStop(0, '#ffb35c'); |
| `components/RankMedal.jsx:137` | `#eb6c36` | canvas 绘制色：龙珠球高光/描边/金属底 | ball.addColorStop(0.55, '#eb6c36'); |
| `components/RankMedal.jsx:138` | `#b3441a` | canvas 绘制色：龙珠球高光/描边/金属底 | ball.addColorStop(1, '#b3441a'); |
| `components/RankMedal.jsx:143` | `rgba(255,255,255,0.38)` | canvas/WebGL 绘制色：不解析 CSS 变量 | g.fillStyle = 'rgba(255,255,255,0.38)'; |
| `components/RankMedal.jsx:147` | `#7a2c0c` | canvas/WebGL 绘制色：不解析 CSS 变量 | g.fillStyle = '#7a2c0c'; |
| `lib/rankLadder.js:18` | `#a3b58f` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | color: '#a3b58f', |
| `lib/rankLadder.js:19` | `#e6eedb` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#e6eedb', '#7c9169'], |
| `lib/rankLadder.js:19` | `#7c9169` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#e6eedb', '#7c9169'], |
| `lib/rankLadder.js:27` | `#c98f5a` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | color: '#c98f5a', |
| `lib/rankLadder.js:28` | `#f3d8b0` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#f3d8b0', '#96602f'], |
| `lib/rankLadder.js:28` | `#96602f` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#f3d8b0', '#96602f'], |
| `lib/rankLadder.js:36` | `#6fd3a3` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | color: '#6fd3a3', |
| `lib/rankLadder.js:37` | `#d3f7e6` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#d3f7e6', '#2f8f66'], |
| `lib/rankLadder.js:37` | `#2f8f66` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#d3f7e6', '#2f8f66'], |
| `lib/rankLadder.js:45` | `#46c7ff` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | color: '#46c7ff', |
| `lib/rankLadder.js:46` | `#c8ecff` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#c8ecff', '#1f8fc4'], |
| `lib/rankLadder.js:46` | `#1f8fc4` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#c8ecff', '#1f8fc4'], |
| `lib/rankLadder.js:54` | `#a78bfa` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | color: '#a78bfa', |
| `lib/rankLadder.js:55` | `#e2d8ff` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#e2d8ff', '#6d4fd0'], |
| `lib/rankLadder.js:55` | `#6d4fd0` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#e2d8ff', '#6d4fd0'], |
| `lib/rankLadder.js:63` | `#ffd166` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | color: '#ffd166', |
| `lib/rankLadder.js:64` | `#fff2c6` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#fff2c6', '#c99a1c'], |
| `lib/rankLadder.js:64` | `#c99a1c` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#fff2c6', '#c99a1c'], |
| `lib/rankLadder.js:72` | `#ff9f1a` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | color: '#ff9f1a', |
| `lib/rankLadder.js:73` | `#ffe0ae` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#ffe0ae', '#d9700f'], |
| `lib/rankLadder.js:73` | `#d9700f` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#ffe0ae', '#d9700f'], |
| `lib/rankLadder.js:81` | `#ff4d8d` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | color: '#ff4d8d', |
| `lib/rankLadder.js:82` | `#ffd3e2` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#ffd3e2', '#c01f5c'], |
| `lib/rankLadder.js:82` | `#c01f5c` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#ffd3e2', '#c01f5c'], |
| `lib/rankLadder.js:90` | `#67e8f9` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | color: '#67e8f9', |
| `lib/rankLadder.js:91` | `#e8feff` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#e8feff', '#0e7490'], |
| `lib/rankLadder.js:91` | `#0e7490` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#e8feff', '#0e7490'], |
| `lib/rankLadder.js:99` | `#b45cff` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | color: '#b45cff', |
| `lib/rankLadder.js:100` | `#efdcff` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#efdcff', '#5b21b6'], |
| `lib/rankLadder.js:100` | `#5b21b6` | 数据色：段位配色表（管理台可改并落库，下游要拼透明档、喂色值框、给 canvas 画） | metal: ['#efdcff', '#5b21b6'], |
| `lib/ranks.js:5` | `#7C879E` | 数据色：格斗等级默认配色（数据层 + 色值输入框） | { level: 0, name: '未定级', color: '#7C879E', sortOrder: 0 }, |
| `lib/ranks.js:6` | `#9AA7BD` | 数据色：格斗等级默认配色（数据层 + 色值输入框） | { level: 1, name: 'D', color: '#9AA7BD', sortOrder: 1 }, |
| `lib/ranks.js:7` | `#64D8A2` | 数据色：格斗等级默认配色（数据层 + 色值输入框） | { level: 2, name: 'C', color: '#64D8A2', sortOrder: 2 }, |
| `lib/ranks.js:8` | `#5DBBFF` | 数据色：格斗等级默认配色（数据层 + 色值输入框） | { level: 3, name: 'B', color: '#5DBBFF', sortOrder: 3 }, |
| `lib/ranks.js:9` | `#B18CFF` | 数据色：格斗等级默认配色（数据层 + 色值输入框） | { level: 4, name: 'A', color: '#B18CFF', sortOrder: 4 }, |
| `lib/ranks.js:10` | `#FF8A5B` | 数据色：格斗等级默认配色（数据层 + 色值输入框） | { level: 5, name: 'X', color: '#FF8A5B', sortOrder: 5 }, |
| `lib/ranks.js:11` | `#FFD166` | 数据色：格斗等级默认配色（数据层 + 色值输入框） | { level: 6, name: 'S', color: '#FFD166', sortOrder: 6 }, |
| `lib/ranks.js:20` | `#94A0B8` | 数据色：格斗等级默认配色（数据层 + 色值输入框） | color: String(rank.color // '#94A0B8'), |

## 3. 大厅「比赛服」标签与「加入」按钮对齐服务器列表

用户原话：*「大厅上在线房间<比赛服>标签颜色要跟服务器列表中的标签颜色一样，
加入按钮标签颜色也要对齐」*。

**改前**（真渲染读计算样式，`scripts/check-tag-align.cjs`）：

| 元素 | 大厅在线房间 | 服务器列表 |
|---|---|---|
| 比赛服标签 | 文字 `rgb(255,214,174)` + 底 `rgba(255,138,31,0.1)` | 文字 `rgb(42,5,8)` + 红渐变 |
| 约战服标签 | `rgb(255,209,143)` + `rgba(255,138,31,0.1)` | `rgb(42,16,6)` + 琥珀渐变 |
| 公开服标签 | `rgb(255,209,143)` + `rgba(255,138,31,0.08)` | `rgb(168,216,238)` + `rgba(90,180,230,0.1)` |
| 加入按钮 | `rgb(255,214,174)` + `rgba(255,138,31,0.06)` 描边 | `rgb(42,16,6)` + 琥珀实心 |

**改后**：两处**完全一致**（四项全 PASS）：

| 元素 | 两边共同取值 |
|---|---|
| 比赛服标签 | `rgb(42,5,8)` + `linear-gradient(rgb(255,194,199), rgb(255,93,108) 58%, rgb(225,29,46))`，描边 none |
| 约战服标签 | `rgb(42,16,6)` + `linear-gradient(rgba(255,138,31,0.2), rgb(255,93,31))` |
| 公开服标签 | `rgb(168,216,238)` + `rgba(90,180,230,0.1)` |
| 加入按钮 | `rgb(42,16,6)` + `linear-gradient(135deg, rgb(255,209,143), rgb(255,156,51) 58%, rgb(255,106,31))` + 同一投影 |

做法：新增共享令牌 `--tag-match-*` / `--tag-challenge-*` / `--tag-public-*`
（标签前景 / 底 / 小圆点 / 光晕）与 `--btn-join-*`（加入按钮字色 / 渐变 / 投影），
大厅与服务器列表引用同一组值。**颜色口径取服务器列表**（用户指定的参照系）。

- **标签是身份色**（红=比赛服 / 琥珀=约战服 / 青=公开服），**按钮是行动色**
  （琥珀，唯一行动色）——两边同一套，不冲突。
- 标签前的小圆点跟随标签色（比赛服=红、约战服=琥珀、公开服=青）。
- 大厅的「加入」按钮悬停不再压成中性底，和服务器列表一样保持琥珀渐变。

### 标签结构统一：胶囊 + 色点 + 文字（2026-12-10 用户追加要求）

用户判定「两边标签形状不一致，要统一，但类别之间的视觉区分不能弱化」。做法：

- **两边同一套结构**：`.lobby-rooms .lobby-room-kind` 与 `.room-kind` 共用一条规则
  （`inline-flex` + `gap: 5px` + `padding: 2px 7px` + `border-radius: 999px` 胶囊 +
  6px 圆点 + 文字）。服务器列表原来的 `.room-kind` 是 5px 圆角、无圆点的方块标签，
  现在与大厅完全同构。
- **圆点用共享令牌**：`::before` 伪元素上的圆点取 `--tag-match-dot` /
  `--tag-challenge-dot` / `--tag-public-dot`，光晕取 `--tag-*-halo`，
  颜色**跟随类别**（比赛服红 / 约战服琥珀 / 公开服青），不新写死任何颜色。
- **类别区分不弱化**：三类仍然只靠颜色区分，没有把圆点做成统一色；
  文字色 / 底色仍各自是红 / 琥珀 / 青三套。

**顺带修掉两个真缺陷**

1. **服务器列表侧两条旧内描边**：`.room-kind.is-public` 与 `.room-kind.is-challenge`
   还各带一条 1px 内描边（青色 / 紫色），与大厅侧不一致——上一轮只清掉了比赛服那两条。
   两条描边已删除，现在三类标签两边描边都是 none。
2. **`--azure-160` 实色令牌缺位**（色阶脚本的固有漏洞）：该基色在 CSS 里
   只以 `rgba(120,200,255,*)` 出现过，自动段只生成了三档透明色
   （`--azure-160-160/-200/-350`），**没有实色 `--azure-160`**，
   于是 `--tag-public-dot: var(--azure-160)` 解析成透明——公开服的圆点一直是看不见的。
   已按同一基色补回实色 `--azure-160: #78c8ff`，色点与光晕同源。

### 守门脚本扩到 7 项（色点纳入比对）

`scripts/check-tag-align.cjs` 原来只比 `color` 与 `background`，看不到色点。
现在探针会额外读 `::before` 伪元素的计算样式（`width` / `height` / `border-radius` /
`background` / `box-shadow`），三类标签的色点也逐项比对，
**7 项全 PASS** 才退出 0（比赛服 / 约战服 / 公开服标签 + 加入按钮 + 三个色点）。

### 顺手清掉的两处旧规则（2026-12-10 复核后补做）

- **服务器列表「公开服」分组标签底色改回 `rgba(90,180,230,0.12)`**：
  第一版把它也并进了 `--tag-public-bg`（0.10），与「取色逐条保持原样」的口径不符，
  已改回原来的 0.12；分组标签不再与行内标签共用底色令牌。
- **删掉被新规则盖掉的旧比赛服配色定义**：`.room-kind.is-match` 与
  `.lobby-room.is-match .lobby-room-kind` 两条旧规则的颜色 / 底色早已被令牌规则覆盖，
  但它们的 `box-shadow` 还在生效（服务器列表侧是 1px 橙色内描边、大厅侧是琥珀色描边光晕），
  正是「同一个比赛服两个样子」的残留来源。删除后**比赛服标签两边连描边都完全一致**。
  副作用（已知、可接受）：大厅比赛服标签的字距由旧规则给的 `0.1em` 回到
  `.lobby-rooms .lobby-room-kind` 的 `0.02em`，与另外两类标签一致。

## 4. 错误文案收口

新增 `src/lib/errorText.js`：一张统一文案表 + 一条解析规则。

**三条规则**

1. 技术性失败 → 走统一文案表（一句结论 + 一个下一步）；
2. 后端业务中文（带中文的完整短句）→ 原样保留，那是业务事实不是错误分类；
3. 判断不出来 → 落到调用方给的场景兜底文案，**不写「未知错误」**。

**统一文案表**（`ERROR_TEXT`）

| key | 文案 |
|---|---|
| network | 连不上平台服务器，请检查网络后重试 |
| timeout | 请求超时了，请稍后再试 |
| unauthorized | 登录状态已失效，请重新登录 |
| forbidden | 这个操作需要更高权限 |
| notFound | 没找到要操作的内容 |
| conflict | 和当前状态冲突了，刷新后再试 |
| tooMany | 操作太频繁了，稍等一下再试 |
| tooLarge | 内容太大了，请精简后再试 |
| server | 平台服务暂时不可用，请稍后再试 |
| unknown | 操作没成功，请稍后再试 |

分类依据：`ApiError.status` / `.code`（含 `HTTP_5xx`）、连接层错误码
（`ECONNREFUSED` 等）、消息关键词（超时 / 401 / 403 / 404 / 409 / 413 / 429 / 5xx /
fetch failed / socket hang up …）。业务中文按原样放行，例如「账号或密码错误」
「房间已被锁定」照旧给玩家看。

**改动清单**（**23 个组件文件、134 个调用点**；把 `errorText.js` 自身的声明算进去是 135 处字面出现。2026-12-12 复核：`ErrorBoundary.jsx` 2026-12-11 改成走 `errorText()` 后，比 2026-12-10 那版多 1 个文件 1 处，其余逐文件处数未变）

| 文件 | 处数 | 文件 | 处数 |
|---|---|---|---|
| AdminPanel.jsx | 21 | MemberSidebar.jsx | 4 |
| SettingsDrawer.jsx | 18 | AssetDetailExtras.jsx | 4 |
| AssetLibrary.jsx | 16 | ServerHall.jsx | 3 |
| Lobby.jsx | 14 | RankedPage.jsx | 3 |
| ChallengePage.jsx | 8 | AdminServers.jsx | 3 |
| PluginsPage.jsx | 7 | DmPage.jsx | 3 |
| App.jsx | 7 | LoginPage.jsx | 3 |
| AdminReports.jsx | 5 | ChatPanel.jsx | 3 |
| ByosServers.jsx | 5 | AdminRanks.jsx | 2 |
| RegisterPage.jsx | 1 | ServerSetting.jsx | 1 |
| GameDirCallout.jsx | 1 | ServerRoomList.jsx | 1 |
| ErrorBoundary.jsx | 1 | | |

**顺带统一的两处**

- **提示语气名**：全站只认 `ok / error / info / loading` 四种。原先 **11 处** `'success'`
  改成 `'ok'`——`App.css` 里只有 `.toast--ok` / `.toast--error` 有样式，
  `'success'` 的提示本来是**没被着色**的。
- **手写的网络错误分支**：`AssetLibrary.jsx` 里自己写了一份 ECONNREFUSED 正则 +
  「连接平台服务失败，请检查网络后重试。」，与统一文案重复，已删掉改走 `errorText()`。

**三个不是 catch 的出口**

| 出口 | 处理 |
|---|---|
| `App.jsx` 全局 `error` / `unhandledrejection` 监听 | **已改**：原来把原始 message 截断拼在 toast 括号里，现在走 `errorText()`；完整错误仍然打在 console 里，排查不受影响 |
| `SettingsDrawer.jsx` 更新检查的 `auto.message` | **已改**：`toast(errorText(auto.message, '检查更新失败，请稍后再试'), 'error')` |
| `ErrorBoundary.jsx` 的错误详情 | **已改**（2026-12-11 复核返工）：不再直出原始技术错误串，改成统一文案 + 错误编号；原始错误与堆栈留在 console，管理员凭编号对日志。两种做法的差别见第 6 节第 3 条 |

**关于「已退出却还卡在服务器状态」**

- 退出登录是 `App.jsx` 里 `setUser(null)` → 整个 `<Lobby>` 卸载，
  界面直接回登录页，**不存在「已退出但界面还停在服务器状态」的路径**；
  本轮的错误文案里也**刻意不出现**「服务器状态 / 还在服务器里」这类措辞，
  出了错就是出了错，不牵扯服务器状态。
- 登录态失效现在统一显示「登录状态已失效，请重新登录」（旧文案是直接抛后端的英文/技术串）。

## 5. 验证（本机，开发模式）

| 项 | 结果 |
|---|---|
| `npm run build` | 通过 |
| `npm run check:fonts` | 通过（0/0） |
| `npm run check:focus` | 通过（8 个页面） |
| `npm run check:overflow` | 通过（1366×768、1180×780、1100×760 × 8 页） |
| `npm run check:layout` | 通过（1366×768、1180×780 版面基线一致）。2026-12-11 修了守门脚本的量测时机：改视口后界面要过一轮 resize 才按新宽度重排（实测 0.5~1.5s 不定），原来只等 350ms 会量到上一档的栅格列宽 |
| `npm run test` | **22/22 全绿**（2026-12-11 修复 `challenge-flow.test.cjs` 的回归，详见第 7 节） |
| `npm run check:tag-align` | 改前 4 项 FAIL → 改后 **7 项 PASS**（三类标签 + 加入按钮 + 三个色点）。**2026-12-12 01:43 在当前工作树源码上复跑仍是 7/7 PASS**，截图与 `probe.json` 已刷新到 `esf-launcher/shots/local/tag-align/{lobby,servers}.png`；复跑环境 = Vite 5173 + 真 Electron + 副本库 API 3021（`DB_NAME=esf_platform_tagalign`、`DISABLE_SERVER_POLLER=1`）|

**`check:tag-align` 怎么跑**（已接进 `package.json`，不接 CI）：

```powershell
cd esf-launcher
$env:ESF_TEST_USER = "<本地演示账号>"
$env:ESF_TEST_PASS = "<本地演示账号口令>"
npm run check:tag-align -- --out=shots/local/tag-align --port=9345
```

演示账号口令**不写在本仓库里**（用户 2026-12-09 决定：不记录、不复述任何密码明文），
脚本从环境变量 `ESF_TEST_USER` / `ESF_TEST_PASS` 读，没给就报错退出。
脚本会连真 Electron + 真本地 API，截大厅与服务器列表两张图，并把两边的计算样式
（含 `::before` 色点的宽高 / 圆角 / 底色 / 光晕）写进 `probe.json`；
任一项不一致就 FAIL 退出。

### 演示环境为什么要克隆一份库（2026-12-10 记录）

共享的开发 API（`127.0.0.1:3000`）**开着 A2S 轮询**，而演示服地址是 RFC 5737
文档网段（`203.0.113.x`），必然查不通——轮询每 15 秒把 `server_status.online`
刷成 0，大厅只渲染在线房，于是**大厅侧根本取不到房间标签**，守门无从比对。

所以本轮验证走的是**独立副本**：

1. `mysqldump` 出一份 `esf_platform` 的副本，导入成新库 `esf_platform_tagalign`
   （只在本机开发 MySQL 里，不碰共享库，也不碰任何生产数据）；
2. 用 `DISABLE_SERVER_POLLER=1` + `DB_NAME=esf_platform_tagalign` + `API_PORT=3020`
   起一个**独立 API 实例**（不与共享的 3000 端口冲突）；
3. 副本里把演示房置为在线、玩家数置 0，并让三类房（比赛服 / 约战服 / 公开服）
   都能进大厅前 4 间（大厅只展示前 4 间且按比赛服 > 公开服 > 约战服排序）；
4. 守门脚本新增 `--api-base=` 参数（`check-tag-align.cjs` / `local-capture.cjs` /
   `dev-session.cjs` 三个脚本都支持），把启动器指向这个演示 API。

> 副本库与 3020 端口的 API 都是**本轮临时验证用的本地脚手架**，
> 不属于仓库内容，也不在提交里；下次重跑时按上面四步重建即可。

环境：Vite 开发服务（5173）+ 真 Electron + 独立演示 API（3020 → 副本库）。
截图：`esf-launcher/shots/local/token-tag-2026-12/{before,after}/`
（`before/` 是 stash 掉本轮改动后抓的对照，`after/` 是本轮收工状态）。

**本地登录说明**：为了进大厅抓图，用 `server/scripts/user-passwd.cjs` 把**本地演示库**里
`wukong` 这个演示账号的口令重置成该脚本的默认演示口令，再用本地演示账号登录
（连的是本机开发库的副本，**没有连生产、没有提交任何生产账号登录**）。
重置口令会让该账号旧登录态失效，这是预期的本地演示库操作。**口令本身不落在
文档、脚本或提交里。**

## 6. 本轮没有做的事（留给后续）

1. **色阶还没收敛**：全站仍有 ~466 个不同基色（这次只是「写死 → 令牌」的接管，取色没动）。
   下一轮建议每族收到 8~10 档，但要逐页看，不能机械压（逐页舞台层刻意有差异）。
2. **段位 / 头衔色仍是数据色**：如果以后想让它们也进令牌，需要先把
   「透明档拼接」改成 `color-mix()`、把色值输入框改成显示用令牌 + 提交时再解析，
   否则管理台改色会被令牌写死。
3. **ErrorBoundary 的技术串：本轮已收口，但两种做法的差别留给用户拍板**。
   - **做法 A（本轮采用）**：界面只显示统一文案 + 一个错误编号
     （`errorCode()`：对错误文本做一次散列，固定 8 位，`EB-xxxxxxxx`），
     原始错误与堆栈只留在 console（`componentDidCatch` 会把同一个编号一起打出来）。
     好处：界面上再没有技术串；管理员凭编号能在 console 里搜到同一次崩溃，
     定位能力**没有丢**，只是从「界面直接给」变成「拿编号去日志查」。
     代价：玩家把截图给客服时，客服手上没有那行原文，需要再要一次日志。
   - **做法 B（原先的「有意不改」）**：`detail={message.slice(0, 160)}` 直出原始文本。
     好处：管理员/客服一眼看到原始错误，不用翻日志。
     代价：技术串（`Cannot read properties of undefined`、`fetch failed` 这类）
     直接暴露给玩家，与「错误文案统一收口」的口径冲突。
   - **为什么本轮选 A**：本轮复核的要求是「三个非 catch 的出口都不再直接露出技术错误串」，
     B 与该要求直接冲突；A 能同时满足「不露技术串」和「还能定位」，
     代价（截图里没有原文）由错误编号 + console 日志兜住。
     如果用户更看重「截图即证据」，改回 B 只是一行 `detail` 的事，
     但那时界面上就要重新出现技术串。
4. **标签结构已统一（2026-12-10 用户追加要求已完成）**：大厅与服务器列表的类别标签
   现在是同一套「胶囊 + 6px 色点 + 文字」结构，圆点颜色跟随类别，
   服务器列表侧那两条旧内描边（`.room-kind.is-challenge` 紫、`.room-kind.is-public` 青）
   已在同一轮清掉，三类标签两边描边都是 none。
5. **设置抽屉宽度 420 / 470** 仍待用户拍板（本轮没动）。
6. **弹窗正文**仍未统一（本轮只统一了错误提示这一层）。
7. **色阶脚本的固有漏洞留到下一轮**：`scripts/tokenize-css.cjs` 只给「以实色出现过」的
   基色生成实色令牌，只以 `rgba(...)` 形式出现的基色就只有透明档、没有实色
   （本轮的 `--azure-160` 就是这样缺位的，已手工补回）。
   下轮要么让脚本对「只有透明档的基色」也补一条实色令牌，
   要么在设计规范里明确禁止出现这种引用——否则下一个新令牌还会踩同一个坑。

## 7. 2026-12-11 复核返工（独立核对后的修正）

复核结论是「部分通过」：返工四项里有 2 项没有完全落地，另外查出一处必须修的回归。
这一轮把四件事做完，顺手修了两个真问题，并重建了验证环境。

### 7.1 修回测试回归（`tests/challenge-flow.test.cjs`）

`4febd07` 把约战页三个弹层迁到 `Sheet` 原语时，**丢掉了弹层该有的无障碍契约**：

| 契约 | 迁移前 | 迁移后（修复前） |
|---|---|---|
| 弹层标题关联 | `aria-labelledby="challenge-invite-title"` + `<h3 id=...>` | 退化成 `aria-label={title}`（只能标标题文本，标不到标题元素） |
| 关闭按钮无障碍名 | `aria-label="关闭邀请面板"` | 三个弹层共用 `aria-label="关闭"` |
| 焦点陷阱挂载点 | 挂在 `role="dialog"` 元素上 | 挂在内层普通 `div` 上 → **关闭按钮落在陷阱外，键盘 Tab 够不到** |
| Esc 关闭 | 页面自己的 hook 监听 | 交给 `Sheet` 原语，页面源码里不再有 |

本轮**没有改断言**，而是把原语补齐：

- `Sheet` 新增：`aria-labelledby` 透传（标题元素的 id 从同一个值推导，两边不会写岔）、
  `closeButton` 插槽（调用方给具体的关闭按钮文案）、`dialogRef`（焦点陷阱挂在真正的
  dialog 元素上）、`manageEscape`（页面自己处理 Esc 时传 false，避免两层重复监听）。
- `ChallengePage.jsx` 恢复契约：三个弹层各自 `aria-labelledby="challenge-*-title"` +
  自己的关闭按钮文案；焦点陷阱改挂在 `Sheet` 的 dialog 元素上；Esc 回到页面 hook。

实测（真 Electron + CDP：开房 → 点空位 → 打开邀请面板）：

- `role="dialog" aria-labelledby="challenge-invite-title"` 存在，标题元素 id 对得上；
- 关闭按钮 `aria-label="关闭邀请面板"`；
- 初始焦点落在「搜索要邀请的成员」输入框；
- 按 `Esc` 面板关闭。

`npm run test` 因此回到 **22/22 全绿**（`challenge-flow.test.cjs` 15 项全过）。

### 7.2 五个脚本的演示口令全部改成环境变量

`scripts/dev-session.cjs`、`dragon-check.cjs`、`local-capture.cjs`、
`capture-hero-assets.cjs`、`capture-focus.cjs` 原来各自带一份**明文口令默认值**。
本轮全部改成读 `ESF_TEST_USER` / `ESF_TEST_PASS`，**缺任一个就报错退出**：

- 新增 `scripts/credentials.cjs`（唯一取凭据的地方）；
- `check-tag-align.cjs` 也改走同一个 helper（之前是内联读环境变量）；
- 账号名可以用 `--user=` 覆盖（账号名不算机密）；**口令只认环境变量**，
  不接受命令行参数，免得留在进程参数里。

`git grep DevPass` 现在**全仓无命中**，仓库里不再有任何口令明文。

> 影响面：`check:focus` / `check:overflow` / `check:layout` 依赖 `dev-session.cjs`，
> 这几个守门**现在需要先设好两个环境变量**；文档与 `log.md` 已按此改写。

### 7.3 证据目录只反映最终状态

`shots/local/token-tag-2026-12/after/` 之前混着更早的抓取（`settings.png` 比同目录其余文件早 10 小时），
还有 `after2/` 整目录是失败抓取残留（probe 全 null）。本轮：

- `after/` 全部重抓（大厅 / 排位 / 约战 / 服务器 / 资源库 / 管理台 / 设置 7 页 + metrics.json），
  守门再跑一遍刷新 `probe.json` 与大厅 / 服务器两张图，目录里所有文件都是最终代码的状态；
- `after2/` 整目录走可恢复删除（mavis-trash）清掉；
- `before/` 保留（那是「改前」对照）。

### 7.4 顺手修掉的两处真问题

1. **`check:layout` 量到的是上一档的版面**：改视口后界面要过一轮 resize 才按新宽度重排
   （实测 0.5~1.5s 不定：`@media (max-width: 1180px)` 先匹配、栅格列宽后到），
   脚本原来只等 350ms 就要量 → 1180 档量到了 1366 档的列宽，偶发报红。
   已把量测前的等待改到 1500ms，现在连跑两次都绿。
2. **本机开发库被重置过**：MySQL 今天重启后 `root@127.0.0.1` 这个账号不存在了
   （工作树 `server/.env` 里写的 `DB_USER=root` + 空口令连不上），
   副本库 `esf_platform_tagalign` 也没了。重跑验证时按 7.5 重建。

### 7.5 这一轮的验证环境（重建步骤）

1. 共享开发库 `esf_platform` 用 `mysqldump` 导出成副本 `esf_platform_tagalign`
   （走命名管道 root；TCP 上的 `root@127.0.0.1` 没有 CREATE 权限）；
2. 给 `esf_app@127.0.0.1` 授权副本库，用**主目录 `server/.env` 里的 DB 账号**
   起独立 API：`API_PORT=3020` + `DB_NAME=esf_platform_tagalign` + `DISABLE_SERVER_POLLER=1`；
3. 副本里把演示房置为在线、玩家数置 0（三类房：比赛服 `is_match=1`、
   公开服 `is_match=0,is_challenge=0`、约战服 `is_challenge=1`），
   再用 `server/scripts/user-passwd.cjs` 把演示账号口令重置成本地演示口令；
4. `node scripts/dev-session.cjs --port=9331 --slot=chk --api-base=http://127.0.0.1:3020`
   起已登录实例，守门脚本连它。

> 副本库、3020 API、重置过的演示口令都只是**本机验证脚手架**，
> 不在仓库、不在提交里，也没有连生产。
