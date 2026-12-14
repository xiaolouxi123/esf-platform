---
title: UI 打磨轮（2026-12-12 · 每个方向都可优化）
category: decision
tags: [design, ui, polish, 2026-12]
updated: 2026-12-15T04:15:00+08:00
---

# UI 打磨轮（2026-12-12）

用户 2026-12-12 拍板：**平台界面的每个方向都可以优化**——设置宫格、类别标签、
Toast、hero 这些不再当定稿不可动。**但打磨 ≠ 推翻已拍板的形态**：
深色舞台 + 琥珀微光、胶囊标签形状、3×3 宫格、Discord 风格成员栏、顶栏地图侧柜保留、
不用具象生物、静止不发光、减少动效可整体关掉——这些约定继续有效。

分支 `feat/ui-polish-20261212`，工作树 `.worktrees/ui-polish-20261212`。
2026-12-15 已并入 main（`f7f258d`），**未推送、未发版、版本号仍是 0.6.68**。

## 本轮边界（不碰）

| 文件 | 原因 |
|---|---|
| `Lobby.jsx`（匹配/候场按钮与等待动画） | 组件接入任务在做 |
| `ChallengePage.jsx` | 同上 |
| `AssetLibrary.jsx` 上传弹层 | 同上 |
| `ServerHall.jsx` / `DmPage.jsx` / 地图侧柜 | 修隐患任务在做 |
| `build-review.mjs` | 同上（本轮另写 `scripts/build-review-local.cjs`） |
| `LoginPage.jsx` 找回密码流程 | 找回密码验收任务在做（本轮**一字未改**该文件） |

## 六个方向的改动

### 1. 设置抽屉 3×3 宫格（`SettingsDrawer.jsx` + `App.css`）

- **卡片加「当前状态」行**：每张卡在描述下面多一行状态点 + 一句话，
  玩家不进二级页也能看出哪些没配好（游戏目录没设 / 邮箱没绑 / 2FA 没开）。
  状态是**从真实状态推导**的（`sectionStatus()`），不是写死的文案。
- **方向键游走**：←→ 移动一格，↑↓ 移动一整行（3 列），Home/End 到首尾；
  从二级页返回时焦点**还给原来那张卡**（键盘用户不用从头 Tab 一遍）。
- **详情页标题**：返回键旁边显示当前分区名（图标 + 名称）。
- **形态不变**：仍是 9 个分区、3×3 实测 3 行 3 列（`templateCols: 287.328px ×3`），
  原有字段与操作一个不少。

### 2. Toast 提示体系（`Toast.jsx` + `App.jsx` + `App.css`）

- 改前只有**一条** toast 状态，新提示直接把旧的顶掉——连着做两步操作时，
  前面的结果凭空消失，看着像「没反应」。**改成队列**：最多同时 3 条，超出顶掉最旧的。
- 每条自己计时、自己淡出，不影响其它条；语气补齐 `ok / error / info / loading`
  （原来 `loading` 是个静止的箭头图标，现在转起来）。
- **位置让开成员栏**：改前贴在窗口右下角，正好压住右侧成员栏底部；
  现在按工作区是否展开成员栏偏移（展开 356px / 收起 72px），
  实测 `toastRight=940 < panelLeft=966`，不再遮挡。

### 3. 右侧成员栏与在线状态（`MemberSidebar.jsx` / `PresencePanel.jsx`）

- **地图代号改中文名**：成员行原来直接显示 `ape_foreshadow`，
  现在走 `lib/maps` 的中文名（「猿影森林」），未登记的图也能生成可读名。
- **在线成员状态分布**：成员栏顶部加一行「在大厅 N · 游戏中 N · 比赛/约战 N」，
  原来头部只有「N 在线 · M 位」两个数，看不出大家都在干什么。
- Discord 式成员名单的形态（在线优先、离线折叠、详情浮层）**没动**。

### 4. 顶栏胶囊导航与左侧窄轨（`TitleBar.jsx` + `App.css`）

- 顶栏导航补 `aria-current="page"`；**未选中项也补聚焦环**
  （原来只有选中项有 `:focus-visible`，键盘 Tab 到未选中项看不出焦点在哪）。
- 左轨窄，图标与文字挤在一起（截图里「大厅」标签被龙珠图压住）：
  图标 36→30px、标签固定一行且不换行不截断；选中项加左侧竖条表示当前位置。
  实测图标底 121 / 标签顶 123（不重叠），`labelClipped: false`。

### 5. 登录 / 注册 hero 构图与素材

- **素材没换**：`stage-login.webp` / `stage-register.webp` 是 2026-12-09 拍板的
  「深色舞台 + 琥珀微光」独立构图，本轮只调**构图与节奏**，不换图。
- 五段（眉标/标题/正文/卖点/落款）之间间距统一，落款加一条分隔线，
  读起来像海报的落款而不是悬空的说明文字。
- **「减少动效」补全**：原来只关掉了背景漂移，登录/注册卡的龙珠徽标还在一直浮动、
  卖点图标还带琥珀外发光；约定是「减少动效可整体关掉」，这两处一起关掉。

### 6. 页面文案

- **错误文案表补齐**（`lib/errorText.js`）：补 `ACCOUNT_LOCKED` / `VALIDATION_FAILED` /
  `BAD_JSON` / `INTERNAL_ERROR` / `TIMEOUT` / `BACKEND_UNREACHABLE` / `UPLOAD_FAILED` /
  `DOWNLOAD_FAILED` / 密码错 / 验证码错等码，并加了三条正则兜底——
  这些原来都落到「未知错误」兜底，玩家不知道自己该改什么。
- **设置面板密码策略与后端对齐**：设置抽屉原来只校验「8 位」，
  但 `server/src/lib/password.js` 要求「至少 10 位 + 三类字符」，
  玩家填 8 位密码前端放行、后端打回。现在前端按同一套策略先挡一次，输入框提示也同步。
- 注册页那行说明改短（「账号注册后不可修改；游戏昵称每天可改 1 次，且不能与他人重名。」），
  字号提到 `--fs-micro`、行距放宽，原来那行挤在两个输入框之间。

## 顺带修的一个真 bug

`App.css` 里 Steam 目录那条提示的选择器写的是 `.drawer .field-warn`，
但设置面板 2026-12-09 已改成居中弹层（`.modal--settings`），**没有 `.drawer` 祖先**，
这条提示一直没匹配上样式（图标是裸的）。改成 `.drawer-section .field-warn`——
抽屉（Drawer）与弹层（Modal）两种外壳下都能命中。
账号安全区那行用的是该区块自带的 `.drawer-hint`，不受影响，没动。

## 审核版出包位置（2026-12-12 用户拍板桌面整理）

桌面只保留最后那一个审核版（等各条线合并后由协调侧统一放）。
**任务自己的审核版一律收进 `C:\Users\Administrator\ESF审核版\`，按提交号-时间建子目录**，
不再往桌面写，也不在桌面创建快捷方式。
本轮新增 `esf-launcher/scripts/build-review-local.cjs`（不碰 `build-review.mjs`），
出到 `C:\Users\Administrator\ESF审核版\ESF平台-审核版-95fdf2a-2026-12-12-0144\`，
版本号自检 0.6.68。

## 验证

- `npm run build` 通过；`npm test` **22/22 通过**；`npm run lint` 0 错。
- 真 Electron 截图（改前/改后各 8 个场景）：`esf-launcher/shots/ui-polish/{before,after}/`。
- 打包后的审核版真机启动截图（登录页 + 注册页）：`esf-launcher/shots/ui-polish/pkg/`。
- 硬指标（`scripts/measure-ui-polish.cjs`）：宫格 9 卡 3×3、状态行 9 条；
  提示条 `toastRight=940 < panelLeft=966`；左轨标签不重叠不截断；
  Steam 提示 `display:flex` + 1px 边框 + 琥珀底色。
- 键盘（`scripts/check-settings-kbd.cjs`）：→ 移到「平台连接」、↓ 移到「外观」、
  End→「关于」、Home→「游戏目录」；进分区后返回焦点回到「游戏目录」。

## 相关

- [[design-language-2026-12]] · [[hero-visuals-2026-12]] · [[tokens-tag-error-2026-12]] · [[current-state]]
