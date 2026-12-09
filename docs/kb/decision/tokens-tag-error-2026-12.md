---
title: 令牌归并 + 房间标签对齐 + 错误文案收口（2026-12-10）
category: decision
tags: [design, tokens, ui, copy, 2026-12]
updated: 2026-12-10T01:30:00+08:00
---

# 令牌归并 + 房间标签对齐 + 错误文案收口（2026-12-10）

分支 `feat/auto-20261209-043a2bbb`，工作树 `.worktrees/feat-auto-20261209-043a2bbb`。
**只动前端 UI 层**（`src/` 下的界面代码与样式 + `src/scripts` 里的令牌/守门脚本），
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
- **值一律逐条保持原样**：本轮只做「写死 → 令牌」的接管，**不改任何取色**，
  避免在后续两轮（启动链路、拆模块重排）叠加期反复改视觉。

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
| `src/components/AdminPanel.jsx` | 1 | **色值输入框**：头衔默认色 `#FF8A1F`，浏览器 `<input type="color">` 只接受真实 hex。已从 2 处收敛成 1 处常量 `DEFAULT_TITLE_COLOR`。 |

规则上写死了一句：**数据色（段位 / 头衔）不进设计令牌**，但角色色（owner/admin/ops/creator/user）
改成了走 `--role-*`（MemberSidebar / PresencePanel 各 5 处）。

## 3. 大厅「比赛服」标签与「加入」按钮对齐服务器列表

用户原话：*「大厅上在线房间<比赛服>标签颜色要跟服务器列表中的标签颜色一样，
加入按钮标签颜色也要对齐」*。

**改前**（真渲染读计算样式，`scripts/check-tag-align.cjs`）：

| 元素 | 大厅在线房间 | 服务器列表 |
|---|---|---|
| 比赛服标签 | 文字 `rgb(255,214,174)` + 底 `rgba(255,138,31,0.1)` | 文字 `rgb(42,5,8)` + 红渐变 |
| 约战服标签 | `rgb(255,209,143)` + `rgba(255,138,31,0.1)` | `rgb(42,16,6)` + 琥珀渐变 |
| 公开服标签 | `rgb(255,209,143)` + `rgba(255,138,31,0.08)` | `rgb(168,216,238)` + `rgba(90,180,230,0.1)` |
| 加入按钮 | `rgb(255,214,174)` + `rgba(255,138,31,0.06)` 描边 | `rgb(42,16,6)` + 琥珀渐变 |

**改后**：两处**完全一致**（四项全 PASS）：

| 元素 | 两边共同取值 |
|---|---|
| 比赛服标签 | `rgb(42,5,8)` + `linear-gradient(rgb(255,194,199), rgb(255,93,108) 58%, rgb(225,29,46))` |
| 约战服标签 | `rgb(42,16,6)` + `linear-gradient(rgba(255,138,31,0.2), rgb(255,93,31))` |
| 公开服标签 | `rgb(168,216,238)` + `rgba(90,180,230,0.1)` |
| 加入按钮 | `rgb(42,16,6)` + `linear-gradient(135deg, rgb(255,209,143), rgb(255,156,51) 58%, rgb(255,106,31))` |

做法：新增共享令牌 `--tag-match-*` / `--tag-challenge-*` / `--tag-public-*`
（标签前景 / 底 / 小圆点 / 光晕）与 `--btn-join-*`（加入按钮字色 / 渐变 / 投影），
大厅与服务器列表引用同一组值。**颜色口径取服务器列表**（用户指定的参照系）。

- **标签是身份色**（红=比赛服 / 琥珀=约战服 / 青=公开服），**按钮是行动色**
  （琥珀，唯一行动色）——两边同一套，不冲突。
- 标签前的小圆点跟随标签色（比赛服=红、约战服=琥珀、公开服=青）。
- 大厅的「加入」按钮悬停不再压成中性底，和服务器列表一样保持琥珀渐变。

**新增守门**：`esf-launcher/scripts/check-tag-align.cjs`
（真 Electron + 真本地 API 读计算样式比对两边；不一致就 FAIL 退出），
后面两轮改动时可以直接拿来守。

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

**改动清单**（23 个文件，共 **144 处** catch 改为走 `errorText()`）

| 文件 | 处数 | 文件 | 处数 |
|---|---|---|---|
| AdminPanel.jsx | 21 | MemberSidebar.jsx | 4 |
| SettingsDrawer.jsx | 17 | AssetDetailExtras.jsx | 4 |
| AssetLibrary.jsx | 16 | ServerHall.jsx | 3 |
| Lobby.jsx | 14 | RankedPage.jsx | 3 |
| ChallengePage.jsx | 8 | AdminServers.jsx | 3 |
| PluginsPage.jsx | 7 | DmPage.jsx | 3 |
| App.jsx | 6 | LoginPage.jsx | 3 |
| AdminReports.jsx | 5 | ChatPanel.jsx | 3 |
| ByosServers.jsx | 5 | AdminRanks.jsx | 2 |
| RegisterPage.jsx | 1 | ServerSetting.jsx | 1 |
| GameDirCallout.jsx | 1 | ServerRoomList.jsx | 1 |

**顺带统一的两处**

- **提示语气名**：全站只认 `ok / error / info / loading` 四种。原先 9 处 `'success'`
  改成 `'ok'`——`App.css` 里只有 `.toast--ok` / `.toast--error` 有样式，
  `'success'` 的提示本来是**没被着色**的。
- **手写的网络错误分支**：`AssetLibrary.jsx` 里自己写了一份 ECONNREFUSED 正则 +
  「连接平台服务失败，请检查网络后重试。」，与统一文案重复，已删掉改走 `errorText()`。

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
| `npm run check:layout` | 通过（1366×768、1180×780 版面基线一致） |
| `npm run test` | 21/22 —— `challenge-flow.test.cjs` 一条**既有**失败（约战邀请弹层缺 `aria-labelledby="challenge-invite-title"`），与本轮改动无关（上一轮同样记录在案） |
| `scripts/check-tag-align.cjs` | 改前 4 项 FAIL → 改后 4 项 PASS |

环境：Vite 开发服务（5173）+ 真 Electron + 本地开发栈
（MySQL `127.0.0.1:3307/esf_platform` + API `127.0.0.1:3000`，`server/.env` 指本地）。
截图：`esf-launcher/shots/local/token-tag-2026-12/{before,after}/`
（`before/` 是 stash 掉本轮改动后抓的对照，`after/` 是本轮收工状态）。

**本地登录说明**：为了进大厅抓图，用 `server/scripts/user-passwd.cjs` 把**本地演示库**里的
`wukong` 演示账号口令重置成脚本默认的 `DevPass_2026!`，然后用本地演示账号登录
（连的是 `127.0.0.1:3000` 的开发库，**没有连生产、没有提交任何生产账号登录**）。
重置口令会让该账号旧登录态失效，这是预期的本地演示库操作。

## 6. 本轮没有做的事（留给后续）

1. **色阶还没收敛**：全站仍有 ~466 个不同基色（这次只是「写死 → 令牌」的接管，取色没动）。
   下一轮建议每族收到 8~10 档，但要逐页看，不能机械压（逐页舞台层刻意有差异）。
2. **段位 / 头衔色仍是数据色**：如果以后想让它们也进令牌，需要先把
   「透明档拼接」改成 `color-mix()`、把色值输入框改成显示用令牌 + 提交时再解析，
   否则管理台改色会被令牌写死。
3. **设置抽屉宽度 420 / 470** 仍待用户拍板（本轮没动）。
4. **弹窗正文**仍未统一（本轮只统一了错误提示这一层）。
