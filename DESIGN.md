---
name: ESF 平台（ESF Platform Launcher）
description: 神龙擂台上的深场玻璃界面：琥珀色行动、段位氛围与有重量的按键
colors:
  stage: "#07090d"
  night: "#0b0e14"
  night-raised: "#121722"
  night-float: "#1a2130"
  night-sunken: "#222a3a"
  ink: "#f2f4f8"
  ink-2: "#bcc3d1"
  ink-3: "#8d95a7"
  hairline: rgba(255, 255, 255, 0.10)
  hairline-strong: rgba(255, 255, 255, 0.18)
  focus-ring: rgba(255, 255, 255, 0.45)
  amber-action: "#ff8a1f"
  ember: "#ff5d1f"
  amber-mid: "#ff9c33"
  amber-glint: "#ffd18f"
  amber-bright: "#ff9e45"
  stage-ink: "#1c0f03"
  success: "#3ddc97"
  danger: "#ff5f6d"
  warning: "#ffc861"
  info: "#3fd0ff"
  role-admin: "#ff7385"
  role-ops: "#58d9ff"
  role-creator: "#b79dff"
  role-user: "#d9e1f0"
  presence-online: "#52e0a1"
  presence-focus: "#ffbc57"
  presence-dnd: "#ff6a73"
  tier-villager: "#a87945"
  tier-apprentice: "#d59a45"
  tier-fighter: "#e65d28"
  tier-turtle: "#36a9ff"
  tier-crane: "#ff6333"
  tier-super: "#ffd54a"
  tier-divine: "#b66cff"
  tier-kaio: "#b9dfff"
  tier-destroyer: "#f0c56b"
  amber-deep: "#ff6a1f"
  shadow-ink-28: rgba(0,0,0,.28)
  action-halo-20: rgba(255,110,20,.2)
  shadow-ink-22: rgba(0,0,0,.22)
  warm-edge-42: rgba(255,214,153,.42)
  warm-on-glass: "#ffe8c6"
  warm-glass-top: rgba(100,67,40,.56)
  warm-glass-bottom: rgba(24,18,14,.68)
  shadow-ink-32: rgba(0,0,0,.32)
  cool-edge-42: rgba(134,205,255,.42)
  cool-on-glass: "#d5efff"
  cool-glass-top: rgba(32,77,112,.52)
  cool-glass-mid: rgba(18,42,64,.58)
  cool-glass-bottom: rgba(10,20,32,.68)
  amber-nav-top: "#ffb157"
  amber-nav-end: "#ff7a1f"
  shadow-ink-25: rgba(0,0,0,.25)
  shadow-ink-36: rgba(0,0,0,.36)
  online-on-glass: "#9deecb"
  dnd-on-glass: "#ffa0a6"
  avatar-indigo: "#4354cf"
  online-chip-on-glass: "#a7efd1"
  shadow-ink-45: rgba(0,0,0,.45)
  medal-top-light: "#fff2c9"
  tier-turtle-sky: "#5fd4ff"
  tier-turtle-deep: "#185f9d"
  tier-turtle-light: "#5fc4ff"
  tier-turtle-pale: "#9ce5ff"
  cover-glint: "#ffd45e"
  cover-amber-55: rgba(255,143,39,.55)
  cover-navy: "#12233d"
  cover-slate: "#243558"
  cover-brown: "#37241d"
  cover-edge-45: rgba(255,177,87,.45)
typography:
  hero:
    fontFamily: Segoe UI, Microsoft YaHei UI, Microsoft YaHei, system-ui, sans-serif
    fontSize: clamp(48px, 5vw, 76px)
    fontWeight: 700
    lineHeight: 1.04
    letterSpacing: "-0.02em"
  display:
    fontFamily: Segoe UI, Microsoft YaHei UI, Microsoft YaHei, system-ui, sans-serif
    fontSize: 36px
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  score:
    fontFamily: Segoe UI, Microsoft YaHei UI, Microsoft YaHei, system-ui, sans-serif
    fontSize: 44px
    fontWeight: 700
    lineHeight: 1.05
  headline:
    fontFamily: Segoe UI, Microsoft YaHei UI, Microsoft YaHei, system-ui, sans-serif
    fontSize: 28px
    fontWeight: 700
    lineHeight: 1.2
  title:
    fontFamily: Segoe UI, Microsoft YaHei UI, Microsoft YaHei, system-ui, sans-serif
    fontSize: 20px
    fontWeight: 700
    lineHeight: 1.25
  body:
    fontFamily: Segoe UI, Microsoft YaHei UI, Microsoft YaHei, system-ui, sans-serif
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: Segoe UI, Microsoft YaHei UI, Microsoft YaHei, system-ui, sans-serif
    fontSize: 12px
    fontWeight: 600
    lineHeight: 1.4
  micro:
    fontFamily: Segoe UI, Microsoft YaHei UI, Microsoft YaHei, system-ui, sans-serif
    fontSize: 11px
    fontWeight: 600
    lineHeight: 1.35
  mono:
    fontFamily: ui-monospace, SFMono-Regular, Consolas, monospace
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.45
rounded:
  xs: 6px
  control: 9px
  sm: 10px
  field: 11px
  v2-md: 12px
  cta: 14px
  card: 16px
  v2-lg: 18px
  self-card: 20px
  pill: 999px
spacing:
  "1": 4px
  "2": 8px
  "3": 12px
  "4": 16px
  "5": 24px
  "6": 32px
components:
  button-primary:
    backgroundColor: "{colors.amber-action}"
    textColor: "{colors.stage-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: 9px 15px
  button-primary-hover:
    backgroundColor: "{colors.amber-bright}"
    textColor: "{colors.stage-ink}"
    rounded: "{rounded.sm}"
  button-ghost:
    backgroundColor: rgba(255, 255, 255, 0.035)
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: 9px 15px
  nav-item:
    textColor: "{colors.ink-2}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: 8px 15px
  nav-item-active:
    backgroundColor: "{colors.amber-action}"
    textColor: "{colors.stage-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: 8px 15px
  field:
    backgroundColor: rgba(0, 0, 0, 0.28)
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: 9px 12px
  status-chip:
    backgroundColor: rgba(255, 138, 31, 0.10)
    textColor: "{colors.ink}"
    typography: "{typography.micro}"
    rounded: "{rounded.pill}"
    padding: 2px 9px
  surface-card:
    backgroundColor: "{colors.night-float}"
    textColor: "{colors.ink}"
    rounded: 18px
    padding: 16px
  cover-card:
    backgroundColor: "{colors.night-float}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.card}"
    padding: 0px
  hero-cta:
    backgroundColor: rgba(100, 67, 40, 0.56)
    textColor: "#ffe8c6"
    typography: "{typography.body}"
    rounded: "{rounded.cta}"
    padding: 0px 16px
  member-self:
    backgroundColor: rgba(82, 224, 161, 0.08)
    textColor: "{colors.ink}"
    typography: "{typography.micro}"
    rounded: 20px
    padding: 8px 10px
---

# ESF 平台设计规范

> 神龙擂台上的深场玻璃界面：琥珀色行动、段位氛围与有重量的按键。

## Overview

ESF 平台是 Windows Electron 上的《龙珠》主题对战大厅。视觉根源是夜场擂台：深场黑、聚光一盏、极小的状态注记和极大的宣言字。2026-12 的界面已从单一橙色的「夜战」长成「场景戴灯」的版本——每个区域先给自己找一束环境光，再让按钮、筛选、成员状态都染上它。

界面有三层：外壳（顶栏、左轨、底栏、右成员栏）是冷的控制台；舞台（大厅 hero、排位 hero、资源库封面流）是情绪发生地；交互键帽是琥珀到玻璃的实体反馈。极简处只留标题与一条横向内容带；复杂处如成员侧栏，则把身份、状态和动作拆成可读的横条，不堆成表格。

这不是企业仪表盘，也不是一页海报。目标是游戏大厅的即时性：人一进来先看见「开始匹配 / 进入房间」，再看见自己的段位与在等谁。文字直接、动词体、少堆术语；装饰只为焦点服务。

### 两代形状，一套秩序

这套系统留着两代圆角与字阶的痕迹：P0 的 6 / 10 / 16 / 999px 与 v2 的 8 / 12 / 18px 在各自作用域共存（tokens.css 用一组 v2 alias 映射到 .titlebar、.game-rail、.statusbar、.rail--members、.center--lobby、.sidebar.map-drawer 等壳层）。它们不是任「混用」：面板、字段随所在区域走对应世代，胶囊和状态永远是 999px。此文件只定义现行值，不要求一次全量替换。

## Colors

frontmatter 的 colors 除下表核心色外，还收录了 3D 键帽、玻璃描边、渐变与封面示例用到的 alpha 阶（shadow-ink-*、warm-glass-*、cool-glass-*、*-edge-* 等）：它们仅附着在对应材质里，不另立品牌主色。名字是实现无关的规范名；实现里的 CSS 变量可能不同（例如 --stage、--ink、--amber、--accent、--role-owner、--fs-*）。`tokens.css` 是唯一色板源，下面只列现行有效值，不列废弃的中间稿。

### 中性色 — 从深场到浮面
| Token | Value | 名称 | 用在哪 |
| --- | --- | --- | --- |
| stage | #07090d | 深场黑 Obsidian Stage | 舞台背景与窗口最底 |
| night | #0b0e14 | 夜场底 Night Ground | 无背景时的窗体底 |
| night-raised | #121722 | 抬升夜面 Raised Night | 抬升层与输入底 |
| night-float | #1a2130 | 悬浮夜面 Floating Night | 玻璃卡片与列表浮面 |
| night-sunken | #222a3a | 凹槽墨 Sunken Slot | 凹槽与轨道底 |
| ink | #f2f4f8 | 亮面字 Bright Ink | 主文字、可操作文本 |
| ink-2 | #bcc3d1 | 次面字 Mist Ink | 次文字与未选中标签 |
| ink-3 | #8d95a7 | 弱面字 Dim Ink | 辅助说明、占位、眉标 |
| hairline | rgba(255, 255, 255, 0.10) | 夜色发丝线 | 发丝分隔线 |
| hairline-strong | rgba(255, 255, 255, 0.18) | 强发丝线 | 强调边界与浮层外框 |

### 行动色与语义色
| Token | Value | 名称 | 用在哪 |
| --- | --- | --- | --- |
| amber-action | #ff8a1f | 熔金行动 Amber Action | 主按钮底、当前导航 Tab |
| ember | #ff5d1f | 火山余烬 Ember | 主动作渐变末端与徽章火核 |
| amber-mid | #ff9c33 | 暖金中光 Golden Mid | 暖色玻璃中段 |
| amber-glint | #ffd18f | 暖金高光 Amber Glint | 暖玻璃顶部高光 |
| amber-bright | #ff9e45 | 亮琥珀 Amber Bright / 所有者橙 | 悬停高亮、所有者色 |
| stage-ink | #1c0f03 | 舞台墨 Stage Ink | 琥珀主按钮上的深色字 |
| success | #3ddc97 | 元气绿 Ki Green | 成功、已连接、可开始 |
| danger | #ff5f6d | 警戒红 Danger Red | 错误、危险、不可逆 |
| warning | #ffc861 | 警示金 Warning Gold | 待处理与升级提醒 |
| info | #3fd0ff | 气功青 Ki Cyan | 链接、信息与辅助确认 |
| role-admin | #ff7385 | 管理员红 Admin Rose | 管理员身份色 |
| role-ops | #58d9ff | 运营蓝 Ops Azure | 运营身份色 |
| role-creator | #b79dff | 作者紫 Creator Violet | 作者身份色 |
| role-user | #d9e1f0 | 玩家白 User Mist | 普通玩家身份色 |
| presence-online | #52e0a1 | 在线·翠绿 Presence Online | 在线·翠绿状态光 |
| presence-focus | #ffbc57 | 专注·琥珀 Presence Focus | 专注·琥珀准星 |
| presence-dnd | #ff6a73 | 请勿打扰·玫红 Presence DND | 请勿打扰·玫红封印 |

### 段位色（九段各一束光）
| Token | Value | 名称 | 用在哪 |
| --- | --- | --- | --- |
| tier-villager | #a87945 | 村民·青铜微光 | 村民·青铜微光 |
| tier-apprentice | #d59a45 | 拳王·金铜气旋 | 拳王·金铜气旋 |
| tier-fighter | #e65d28 | 武者·赤焰气场 | 武者·赤焰气场 |
| tier-turtle | #36a9ff | 龟仙弟子·蓝色气功 | 龟仙弟子·蓝色气功 |
| tier-crane | #ff6333 | 龟仙传人·烈焰强化 | 龟仙传人·烈焰强化 |
| tier-super | #ffd54a | 超级赛亚人·超赛金焰 | 超级赛亚人·超赛金焰 |
| tier-divine | #b66cff | 神之境·紫色神气 | 神之境·紫色神气 |
| tier-kaio | #b9dfff | 界王神·苍白神辉 | 界王神·苍白神辉 |
| tier-destroyer | #f0c56b | 破坏神·破坏级光环 | 破坏神·破坏级光环 |

### 语言
- 主色不是纯黑：舞台用 #07090d，窗体底是 #0b0e14，抬升层 #121722，再上来 #1a2130、#222a3a。
- 主行动只用 #ff8a1f；渐变由 #ffd18f 高光 → #ff9c33 → #ff6a1f 收尾。渐变里的暖色要跟上一段自己的环境色：大厅暖金、本地冷蓝、排位段位色。
- 状态：成功/在线 #3ddc97 / #52e0a1，警示 #ffc861，错误 #ff5f6d，信息 #3fd0ff。身份角色色分别是 owner #ff9e45、admin #ff7385、ops #58d9ff、creator #b79dff、user #d9e1f0。
- 普通在线只留身份色；专注与请勿打扰才有琥珀/玫红底纹。
- 段位色（村民 → 破坏神）：#a87945, #d59a45, #e65d28, #36a9ff, #ff6333, #ffd54a, #b66cff, #b9dfff, #f0c56b。

### Focus and accessibility
- 焦点环是白色描边：0 0 0 1px rgba(255,255,255,.45)，实色橙按钮用 1px 黑内环 + 2px 白外环；不要拿橙黄 glow 当 focus。
- 深底上的主文字用 #f2f4f8，次文字 #bcc3d1，弱文字 #8d95a7；弱色不承载唯一关键信息。状态除了颜色还要有文字和图标（武字气旋/准星/封印铃）。
- 最小可读字号 11px；禁用状态不能只靠降低透明度。

## Typography

全站中文为主，系统字体：Segoe UI → Microsoft YaHei UI → Microsoft YaHei → system-ui。没有在线字体；等宽只给版本号、路径、哈希与诊断原值。

| Role | Size | Weight / line-height | 用途 |
| --- | --- | --- | --- |
| hero | clamp(48px, 5vw, 76px) | 700 / 1.04 | 大厅宣言主标题 |
| display | 36px | 700 / 1.15 | 页面或面板的大标题 |
| score | 44px | 700 / 1.05 | 分数与核心数字 |
| headline | 28px | 700 / 1.2 | 主要区块标题 |
| title | 20px | 700 / 1.25 | 卡片标题 |
| body | 14px | 400 / 1.5 | 正文、输入与列表主行 |
| label | 12px | 600 / 1.4 | 按钮、导航、表单标签 |
| micro | 11px | 600 / 1.35 | 状态、眉标与小注 |
| mono | 12px | 400 / 1.45 | 版本号、路径、诊断原值 |

### 写法
- 只有九档：11 / 12 / 14 / 16 / 20 / 28 / 36 / 44 / clamp(48px, 5vw, 76px)。半像素字号会被 `check:fonts` 拦下。
- 标题 700–800，标签 600，正文 400；大字用负字距（-0.02em），微字不随意拉宽字距。
- 眉题用英文全大写 + 宽字距（DRAGON BALL · ESF、CURRENT TIER、SEASON 1），只做定位，后面必须接真实标题或读数。
- 中文正文行长约 65–75 字符；按钮用动词开头，不堆感叹号。
- 数值用 score 档，进度星与百分比仍用 micro/label。

## Layout

- 窗口：标准 1440×900，必须支持 1366×768，最小 1180×780；不是移动产品。
- 外壳：顶栏 64px、左轨约 64px、底部状态条约 28px、右侧成员栏约 300px（可折叠到约 56px）。
- 大厅：顶部 hero 是开赛台（标题、状态胶囊、统计、三动作区）；下面是天梯排位/约战两卡和在线房间双列；右栏是成员。
- 排位：标题、段位 hero（背景、九段主题、当前徽章）；其下是「我的战绩」+右侧 HUD 与规则按钮；再下是榜单或历史 Sheet；1180–1200 时让页面滚动，不要裁列表。
- 资源库：默认 view 是封面画报流——极简标题 + 搜索/类型胶囊/排序；本期特辑 164px 横幅；单行横向轨道，卡宽 244px（≤1200 为 232px），16:10 封面，滚轮 deltaY → scrollLeft；点卡开 720×557 的居中 Sheet。其它视图仍是列表。
- 格斗技巧图鉴：01–04 等分索引，56/44 两栏舞台，左图集右解读，外链保留在 B 站。
- 断点：max-width 1400 / 1280 / 1200 / 900，max-height 800；减少动效用 prefers-reduced-motion 与 .app-root.is-static-motion。
- 间距阶梯 4 / 8 / 12 / 16 / 24 / 32px。125% 缩放不是目标。

## Elevation & Depth

- **舞台平面**：背景艺术图 + 暗角渐变 + 低对比 party，深度靠图本身而不是外阴影。登录/注册用神龙图，暗角 + 8s 呼吸光层，文字压在其上一级。
- **浮面（surface）**：深色半透明底（#121722 → #1a2130）、1px 白色发丝线；卡片圆角 16–18px，内高光 0 1px 0 rgba(255,255,255,.1)。
- **胶囊（pill）**：999px；状态逐 presence 色混成玻璃，输入焦点不用暖光。
- **键帽（tactile）**：可变阴影 --lbx-shadow：顶内高光 0 1px 0 rgba(255,255,255,.24)、内底影 0 -2px 0 rgba(0,0,0,.25)、实底脚 0 3px 0 rgba(0,0,0,.36)、外落影 0 6px 13px rgba(0,0,0,.22)。hover 上浮 1px，active 下沉 2px 并 scale(.975)、brightness(.94) saturate(.96)。
- **描边**：1px 发丝线（alpha .10）是常规，重点外框 alpha .18；大弹窗再叠 el3 阴影。
- **模糊**：顶栏 backdrop-filter blur(20px)；胶囊 blur(12–16px)；不把整屏模糊当背景。
- **层级顺序**：底层图 → 遮罩 → 信息；浮层 × 背景之间没有“第三个装饰柱”。用 token 的 --el-1/2/3 与 --shadow，不临场造 8px 浓重描边。
- `--el-1`: 0 2px 8px rgba(0,0,0,.25)；`--el-2`: 0 12px 32px rgba(0,0,0,.35)；`--el-3`: 0 24px 64px rgba(0,0,0,.5)；`--shadow`: 0 18px 48px rgba(0,0,0,.45)；`glow-accent`: 0 0 0 1px rgba(255,138,31,.35), 0 8px 24px rgba(255,138,31,.18)。

## Shapes

- 圆角阶梯：6px（小标记）、9px（按钮）、10px（小表面）、11px（输入框）、12px（v2 md）、14px（hero CTA）、16px（卡片）、18px（v2 lg 面板）、20px（自身成员卡）、999px（状态/筛选/导航胶囊）。
- 输入与表格沿用各自世代；不要把所有东西都圆成药丸。
- 斜切只属于已移除的旧 hero CTA，不是标准形状。玻璃控件以 1px 描边 + 圆角表达边界。
- 徽章是用户验收过的 9 枚透明 2D PNG，从中心核心、气焰、云气、粒子四层 rig 播放；不要重画形状或退回 3D 立绘。
- 段位图鉴与奖励徽章尺寸可缩放，但保持 1:1 原比例；不使用外发光贴图当新徽章。

## Components

规范值与状态见上方 frontmatter + 下方故事；实现的 class 命名可不同。所有 `button[class]` 的可点控件，除 link / select-menu-option / select-menu-trigger / 菜单区 / 列表分组头 / 资源卡 / 技巧索引与缩略图 / 图库箭头 / 边框 overlay / 深色遮罩以外，都带上键帽按压反馈。

### 主按钮（button-primary）
规格：圆角 9px，pad 6px 11px，label 11px/600；渐变 linear-gradient(135deg,#ffd18f 0%,#ff9c33 48%,#ff6a1f 100%)，文字 stage-ink #1c0f03。悬停到 amber-bright、active 下沉。

使用：表单提交、模态确认、资源安装。一个视口最多一个实色主按钮；英雄区不使用此小号，用 hero-cta 玻璃。

### 幽灵按钮（button-ghost）
透明深底 rgba(255,255,255,.035)、1px 白线、圆角 9–11px。留作次级操作：取消、返回、关闭、查看详情。不要把 ghost 做成第二个实色主按钮。

### 场景英雄按钮（hero-cta）
圆角 14px，高约 34–42px（视区适配），14px/600，暖金基底 rgba(100,67,40,.56) → rgba(24,18,14,.68) 的暖玻璃（大厅快速匹配）或冷蓝玻璃（本地对局/组队）。颜色贴合该 hero 背景的亮部；按下走键帽规律。

不放在 hero 以外的普通表单里；排位同位置使用当前段位 accent 的玻璃。

### 导航项（nav-item）
高 34px，pad 8px 15px，12px/600，999px；未选中文字 ink-2，hover 变亮，active 用 amber-action/amber-bright 渐变底 + stage-ink 文字。顶栏的圆角胶囊叠在深色 titlebar 上，不用下划线。

### 输入与选择（field / select-menu）
底 #0b0e14 偏黑透明，圆角 10–11px，边线发丝；focus 用白色描边，placeholder 用 ink-3。下拉的选项 34px 高、12px 字、leading 1.35；不要继承成 11px 挤压。

错误文字用 danger 并在输入下方；不要只靠红边。

### 状态胶囊与头像状态选择器（status-chip）
999px；pad 2px 9px，11px/600。默认在线 #52e0a1，专注 #ffbc57，请勿打扰 #ff6a73；底色是 presence 的 6–15% 染色 + 玻璃边缘。图标分别是武字气旋、聚能准星、封印铃（PresenceGlyph）。只有专注/勿扰给成员行背景染色；普通在线仍用身份色。

点击自己头像打开选择器；选择立即生效并同步在线名单。优先级：游戏进程 > 房间状态 > 手动状态。

### 自身成员卡（member-self）
圆角 20px，pad 8px 10px，1px presence 色与白线混边，backdrop blur(16px) saturate(1.14)，内高光 + 外暗影。第一行：头像 + 名字 + 状态胶囊 + 齿轮；第二行：所有者/角色色小胶囊 + 战绩金币。左上径向染存在色 15%。

### 表面卡（surface-card）
背景 #1a2130 或 night-float 的玻璃，圆角 16–18px，pad 16px，1px 发丝；标题 20px，正文 14px，metadata 11–12px。排位 hero card 用段位 accent 做边框光，内部允许大徽章与分数。

静态卡不要套键帽底脚；只有可点卡整卡时才用按压反馈或轻微抬升。

### 资源封面卡（cover-card）
圆角 16px，无永久白底；16:10 封面图占满；底部压黑色渐变，文字叠在图上的标题、作者与类型只保留两行。244×?（≤1200 232px）一张，点击整卡开详情 Sheet。滚轮横向，箭头与键盘 ←→ 等价。

### 三态图标与九段徽章 rig
三态徽记用 32×32 内联 SVG，currentColor 跟随状态；外圈虚线环以 9–18s 线性旋转（在线武字气旋、专注准星 reversed、勿扰封印铃慢转）；静动设置下停转。九段徽章渲染 4 层：aura（外焰+光晕）、cloud（云气）、core（本体）、particles（碎屑粒子），名字各自变形并带延迟；中心本体轻浮。徽章与边框光不能拆散。

## Do's and Don'ts

### Do
- 先找当前舞台的环境色；按钮、高亮和状态玻璃从它派生，不用一套纯色打天下。
- 用 tokens.css 的变量或本章键名取色；旧 token 名是活别名，不另建重复色板。
- 按钮用动词、短句，先写玩家能做的事：「开始匹配」「再来一场」「返回大厅」。
- 每个舞台留一个主动作；次要动作是 ghost 或玻璃胶囊，不跟主按钮抢实色底。
- 玻璃先有深色底，再加 1px 发丝线、顶高光和按键盘帽脚。
- 状态至少三重冗余：图标 + 文字 + 颜色；不要拿红绿当唯一信号。
- 字号守住 11px 地板与九档。徽标可以大写，中文不要全角疏排凑字距。
- 所有动效都写 prefers-reduced-motion 与 .is-static-motion 的静止版本。
- 段位主题保留既定九段名、分数与徽章；换背景可以，不要改意义。

### Don't
- 不要做企业仪表盘：不要满屏小边框、KPI 大数字墙和摘要统计条堆叠。
- 不要整屏玻璃拟态，也不要把卡片、列表头、分段标题通通加凸起阴影。
- 不要用橙色 glow 当焦点环；键盘焦点是白色描边。
- 不要把普通在线成员染成黄/红，也不要让手动状态盖住游戏进程或房间状态。
- 不要为手机另做断点——这不是移动产品；也不要在窄窗直接裁字。
- 不要低于 11px、不用半像素字号、不用系统外的在线字体与重型 UI 框架。
- 不要把已过时的旧 32px 标题阶或「全站只有一个橙色」写回规则。
- 不要改用户验收过的九枚透明 2D 徽章，不要换回旧 3D 立绘，不要改九段名或分数。
- 不要给普通链接与菜单项套按键帽；它们不该像按钮一样隆起。
- 不要在没有草稿的情况下用 3D 视差或 WebGL 替换已通过的 CSS/SVG 段位 rig。

### 规则（决策速查）

### The Scene-Led Action Rule

每个舞台的主动作借当前场景的环境色：大厅快速匹配用暖金玻璃，本地对局与组队用冷蓝玻璃，排位「开始匹配」用当前段位的 accent；同类按钮与标签同色。不要再让一套固定橙色打全站。

### The Identity-Colour Protection Rule

普通在线成员保留身份色与原底色；只有专注（#ffbc57 琥珀）与请勿打扰（#ff6a73 玫红）让头像状态卡和成员行染上淡玻璃。显示优先级固定为 游戏进程 > 房间状态 > 手动状态，并同步到在线名单。

### The Tier Atmosphere Rule

排位每一段有自己的背景、边框光、徽章和强调色；九段主题不得换掉段名、分数、徽章或门槛。段位装饰只从该段色彩里取色。

### The Eyebrow Rule

全大写英文眉标（DRAGON BALL · ESF、CURRENT TIER、SEASON 1）只做定位，字距拉开，用最小一级字号；它后面必须接一句真正的大标题或一个真实读数，不能只当装饰。

### The 11px Floor & No-Half-Pixel Rule

中文界面不小于 11px；字号只用 11 / 12 / 14 / 16 / 20 / 28 / 36 / 44 / clamp(48px,5vw,76px) 这九档，不写半像素字号。check:fonts 是守门员。

### The Single-Focus Funnel Rule

每个舞台只留一个视觉主焦点：先看清现在能不能打，再给次要入口。竞技数据与装饰排在开赛之后，不能把 CTA 压成第四个等权按钮。

### The Compress-Don’t-Clip Rule

窄窗先压缩列宽、间距和卡片尺寸，再降列数；仍放不下就让整页滚动并保留可达性。禁止用裁切换一屏：11px 的字也要读完。

### The Two-Generation Radius Rule

标签、状态与工具条用 999px 胶囊；表面卡沿 6 / 10 / 16 / 999（P0）或 8 / 12 / 18（v2）的世代取整；大圆角玻璃是外壳，不把表单和表格一起圆成气泡。

### The Glass-with-a-Ledge Rule

玻璃层只出现在有层次的控件上：深色透明底 + 1px 发丝线 + 顶部白高光 + 底部 3px 阴影脚；静止就是键帽，按下时下沉。不要给扁平列表标题套同样的凸起。

### The Press-Release Rule

所有可点按钮都有实体按压正反馈（hover translateY(1px)、active translateY(2px) scale(.975) brightness(.94)）；文字按钮和版本记录也做成贴合环境的圆角透明玻璃胶囊；禁用、菜单项和纯链接例外。

### The Motion-Fade Rule

过渡只在 120–360ms 区间：交互态 120ms，面板 220/240ms，进入 360ms，缓动用 cubic-bezier(.2,.7,.2,1) 系；减少动效开关或 prefers-reduced-motion 下关闭所有位移、旋转、呼吸与粒子。
