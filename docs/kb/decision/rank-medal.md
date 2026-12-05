---
title: 天梯段位徽章（实时 3D 金属勋章）
category: decision
tags: [launcher, rank, medal, three, webgl]
updated: 2026-12-05T19:05:00+08:00
---

# 天梯段位徽章：实时 3D 金属勋章

状态：已随 **0.6.66**（2026-12-05 18:58）发布，线上段位徽章已换成 3D 金属勋章。
相关：`decision/ranked-challenge.md`、`current-state.md`

## 决定

- 段位徽章从「纯 SVG 扁平图形」改成**实时 WebGL 渲染的 3D 金属勋章**（`three` 0.187.0）。
  起因是扁平线稿与奖杯式两版都被用户否掉，要求「立体、炫酷、带人物」。
- 正面是该段位的人物立绘；边框取 `rankLadder.js` 的 `metal` / `color`；外圈是段位色辉光；
  底部 5 颗立体金星对应当前段位内的星数。
- 平时左右摆动（±35°），鼠标悬停转一整圈，转过去背面是一颗龙珠；
  `.is-static-motion` 与 `prefers-reduced-motion` 下冻结在固定角度。
- 立绘由图像模型生成，10 张 1024² JPEG 放 `src/components/assets/`。
- **没有使用任何官方素材文件，也没有出现神龙。** 超级赛亚人 / 龟仙人 / 界王神三档的官方角色
  被图像模型安全过滤器拒绝（`err_code: 451`），按用户决定换成原创形象
  （银发赤衣战士 / 龟甲老拳师 / 紫肤神官）。破坏神那张生成成功，但形象与官方破坏神接近。

## 实现位置

| 层 | 文件 | 要点 |
| --- | --- | --- |
| 组件 | `esf-launcher/src/components/RankMedal.jsx` | props 不变（`tier` / `stars` / `size` / `className`）；所有徽章共用**一个** WebGL 上下文（`getShared()`），各自 blit 到自己的 2D canvas；`IntersectionObserver` 只渲染可见的；WebGL 不可用时降级成 `<img class="rank-medal-fallback">` |
| 素材 | `esf-launcher/src/components/assets/esf-rank-*.jpg` | 10 张，单张 256–474 KB，合计 3,419,948 B |
| 样式 | `esf-launcher/src/App.css`（约 13738 行起） | `.rank-medal` / `.rank-medal canvas` / `.rank-medal-fallback` / `.rank-medal:hover` / `.is-static-motion .rank-medal:hover`；**旧的 `rm-*` 奖章动效块与 `.app-root.is-static-motion .rm-*` 列表已删除** |
| 段位表 | `esf-launcher/src/lib/rankLadder.js` | 顶部注释改成描述 3D 勋章 |
| 依赖 | `esf-launcher/package.json` | 新增 `three@^0.187.0`；electron-builder 的 `files` 清单不用改（three 由 Vite 打进 `dist`） |

## 调用点（5 处，尺寸都没变）

| 位置 | 尺寸 | 触发 |
| --- | --- | --- |
| `Lobby.jsx:1753` | 88px | 大厅「天梯段位」卡片 |
| `RankedPage.jsx:355` | 96px | 排位页「无战绩」空状态 |
| `RankedPage.jsx:965` | 148px | 排位页右上角当前段位 |
| `RankedResultModal.jsx:118` | 124px | 排位结算弹窗 |
| `RankTip.jsx:101` | 96px | 悬停/聚焦展开的段位说明卡 |

## 边界

- 所有徽章共用一个 512² 的 WebGL 画布：按 512 渲染后缩放 blit 到各自的 2D canvas。
  300px 以上的徽章会略微放大；46px 以下星数看不清（项目实际最小调用是 88px）。
- 破坏神立绘被图像模型烤进了「GOD OF DESTRUCTION / RANK」字样，**未处理**。
- `prefers-reduced-motion` 分支已写（`matchMedia`）但**没有触发验证过**；
  `.is-static-motion` 分支已验证（关掉后两帧像素完全一致）。
- 暂存目录 `design/rank-dragon-2026-12/`（含 `node_modules`、生成请求 JSON、临时验证脚本
  `verify-capture.cjs`、`shots/`）不参与打包。

## 验证

- `npm run lint` 0 error；`npm run build` 通过，10 张图作为独立资源输出（项目没设 `assetsInlineLimit`）。
- `node_modules\.bin\electron scripts/audit-capture.cjs --size=1366x768 --only=lobby,ranked,ranked-queue,ranked-history,ranked-result`：
  真实 `dist` + 假数据，lobby（88）、ranked（148）、ranked-result（124）截图确认渲染。
- 无战绩空状态（96px）与 RankTip（96px）不在审计场景里，用临时脚本
  `design/rank-dragon-2026-12/verify-capture.cjs`（加载 `?audit=lobby-newbie`，该场景的
  `ranked.history` 返回空列表）截图确认：canvas 96×96、有内容、`aria-label` 为「鹤仙传人 3 星」。
- 控制台只有 2 条既有环境消息（audit mock 的 `stub shell.openExternal`、Electron 的 CSP 警告），
  没有 three / WebGL 报错。
- **未验证**：结算弹窗只用 mock 数据跑过，没在真实对局里触发。
