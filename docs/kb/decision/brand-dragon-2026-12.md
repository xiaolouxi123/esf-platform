---
title: 顶栏神龙动画（红框区域 · 2026-12-09）
category: decision
tags: [design, animation, titlebar, dragon, 2026-12]
updated: 2026-12-09T17:45:00+08:00
---

# 顶栏神龙动画（红框区域）

用户在顶栏截图上用红框圈出品牌文字区，要求补一段渲染动画：
**一条黑暗神龙在该区域内盘旋飞绕，并做出吐射（龙息/火焰）动作**；
画风、色调、光影与原图一致，动画与周围衔接自然，
**不遮挡或破坏边框外的原有内容**；并要求给出时长、循环方式、分辨率等参数与可用格式。

用户在问卷里拍板：视频模型生成 · `MiniMax-H3-Max` · 768P · 16:9 · 5 秒 · **龙在品牌文字前面**；
随后确认计费并授权提交 1 条。

分支 `feat/auto-20261209-043a2bbb`，工作树 `.worktrees/feat-auto-20261209-043a2bbb`。
**只改顶栏这一块**：没动背景/主视觉、没动地图侧柜与成员栏、没动后端与插件、
**没发版、没 push、没合并主目录、没连生产库**。

## 1. 区域与素材

红框（用户截图，1:1）≈ x 43–258、y 11–57，即 **216×47 px**，是徽标右侧的品牌文字区
（`ESF PLATFORM` / `DRAGON BALL · ONLINE`）。

| 产物 | 规格 | 体积 | 用途 |
|---|---|---|---|
| `videos/顶栏神龙盘旋吐息.mp4` | 1344×768 · 24fps · 5.17 秒 · H.264 + AAC | 5.10 MB | 原始成片（含原生音轨），用户可直接使用 |
| `esf-launcher/src/assets/brand-dragon.mp4` | **672×146 · 24fps · 4.67 秒 · H.264 · 无音轨** | 258 KB | 界面内循环素材 |
| `esf-launcher/src/assets/brand-dragon-poster.webp` | 672×146 | 8 KB | 关动效时的静帧 |

- **生成方式**：MiniMax-H3-Max 文生视频（无参考素材），任务 `472082491900485`，
  产物 `node_id 472082442215655`。提示词按官方三段式写（`integrated_multimodal_description` /
  `overall_soundscape` / `non_diegetic_music`），要求纯黑底、龙保持在画面中部横带、
  结尾回到起始姿态以便循环。
- **裁切**：成片 1344×768 裁成 `crop=1344:292:0:250`（正好 4.6:1，与红框比例一致），
  再 `lanczos` 缩到 672×146（约 3× 余量）。
- **循环**：**无缝循环**。做法是把片尾 0.5 秒与片头交叉淡化（`xfade`，tail→body 起点），
  输出 4.67 秒，首尾帧实测几乎一致。
- **音轨**：H3-Max 带原生音轨（龙吟 + 火焰声），界面里静音（`muted`），原片保留声音。

## 2. 接入方式

`src/components/TitleBar.jsx` 在 `.brand` 里加一层 `.brand-dragon`：

- `position: absolute`，左缘 = 徽标右缘实测值，高度 47px，
  **宽度由 JS 实测「徽标右缘 → 导航左缘 − 8px」后内联给出，上限 216px**；
  1320×900 下实测 215px（距导航 8px），1180×780 下自动收窄，**不压导航按钮**。
- `object-fit: cover` + `object-position: 78% 50%`：窗口变窄时保留右侧龙头与火焰。
- `mix-blend-mode: screen` + 纯黑底素材：只留龙与火光，不给顶栏加色块；
  龙按用户选择放在文字**前层**（`z-index: 3`），但 screen 混合不会把白字压暗。
- `pointer-events: none`：不影响顶栏拖拽。
- **关闭动效**：设置开关（`.app-root.is-static-motion`）、系统 `prefers-reduced-motion`、
  调用方 `reduceMotion` prop 三条来源任一命中，就换成静帧 `<img>`（`brand-dragon-poster.webp`）。

## 3. 验证

脚本 `scripts/dragon-check.cjs`（真 Electron + 真本地 API）实测：

| 项 | 1320×900 实测 |
|---|---|
| 动画在播 | `paused=false`、`loop=true`、`muted=true`、`readyState=4`，1.2 秒内 `currentTime` 前进 **1.302 秒** |
| 画面在动 | 相隔 1.2 秒两张截图像素差异 **29.56%** |
| 素材规格 | `videoWidth×videoHeight = 672×146`，`duration = 4.667` |
| 不压导航 | 龙右缘 263px，导航左缘 271px，**留 8px** |
| 品牌标题对比度 | 14.20:1（12px 白字压在含龙的底色上） |
| 品牌副标题对比度 | 6.07:1（11px） |

1180×780 下龙被自动收窄，截图确认未压到导航按钮。
登录页可读性复测无回归（正文 7.01–16.27，输入框框体 4.20:1，
聚焦仍是 `rgb(238,241,247)` 白描边环，可见按钮只有琥珀主按钮有填充）。
守门 `check:fonts` 0/0、`check:focus` 8 页、`check:overflow` 8 页、`check:layout` 基线一致全绿；
`npm run build` 通过。截图在 `esf-launcher/shots/local/dragon-2026-12/`。

## 4. 遗留 / 待拍板

1. **「盘旋飞绕」偏弱**：成片里龙是滑翔 + 展翼 + 吐息，没有真正绕圈。
   要更强的盘旋需要再出一条（会产生新的视频费用），由用户决定是否值得。
2. **龙在前层会短暂压住副标题**：已实测对比度仍 6.07:1 可读，
   若觉得干扰，可改回「龙在文字后面」（只需把 `.brand-dragon` 的 `z-index` 降到 1）。
3. **登录/注册页顶栏也会出现这条龙**：它是同一个 `TitleBar` 组件，
   用户圈的是大厅顶栏；如需只在已登录界面出现，可在 `minimal` 模式下不渲染。
4. **本地环境副作用**：为处理视频装了 `ffmpeg-static`（`--no-save`，只在 `node_modules`），
   该次安装把 `node_modules` 里的 `sharp` 与 `electron/dist` 裁掉了，
   已分别重装/重新下载修复；`package.json` 与 `package-lock.json` **未被改动**。

## 相关

- [[hero-visuals-2026-12]] · [[emblem-super-2026-12]] · [[design-language-2026-12]]
