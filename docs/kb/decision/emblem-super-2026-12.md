---
title: 徽标重设计（龙珠超元素 · 2026-12-09）
category: decision
tags: [design, emblem, logo, dragon-ball-super, 2026-12]
updated: 2026-12-09T17:55:00+08:00
---

# 徽标重设计（龙珠超元素）

用户拍板：徽标重新设计，**带龙珠超元素**，这一块重点重新设计。
第一版新徽标（`mark-core.webp`：琥珀环 + 暗色多面核心的抽象能量核心）
不带任何龙珠辨识度，用户在顶栏截图上点名要重做；
随后用户在三版候选里**明确拍板采用 A 版**，并要求做细节优化。

分支 `feat/auto-20261209-043a2bbb`，工作树 `.worktrees/feat-auto-20261209-043a2bbb`。
**只改徽标素材与它的底座样式**：没动背景/主视觉、没动后端、没动 AMXX 插件、
**没发版、没 push、没合并主目录、没连生产库**。

## 1. 候选与拍板

三版都由图像模型按「龙珠超」方向出图（水晶龙珠四星 + 铬银/金色能量环），
都做了去白底、裁切、压成透明 WebP，并在真实 Electron 渲染里按实际显示尺寸比对：

| 候选 | 造型 | 28px 顶栏 | 36px 左轨 | 56px 登录卡 | 结论 |
|---|---|---|---|---|---|
| **A（采用）** | 琥珀水晶龙珠 + 四颗红星 + 铬银缺口环 | 星星原版糊成点，优化后清晰 | 清晰 | 清晰 | **用户拍板转正** |
| B | 铬银水晶龙珠 + 四颗红星 + 金色齿轮环 | 最清晰（星星最大） | 清晰 | 清晰 | 留作候选 |
| C | 六边形铬框 + 琥珀龙珠 + 四星 + 光刺 | 轮廓清晰、星星偏小 | 清晰 | 清晰 | 留作候选 |

**A 版细节优化**（用户要求）：以 A 版原图为参考图走图像模型的编辑路径，
只改两处——四颗红星放大约 40%、边缘加粗；铬银环略加厚。
颜色、构图、居中与比例保持不变。优化后顶栏 28px 下星星从「四个点」变成可辨认的星形。

## 2. 素材

| 文件 | 尺寸 | 体积 | 用途 | 生成方式 |
|---|---|---|---|---|
| `src/assets/mark-super.webp` | 512×510 | 68 KB | 顶栏品牌标 / 左轨大厅图标 / 登录注册卡徽标 | 图像模型（参考 A 版原图做细节优化）→ 专用去背工具去白底 → sharp `trim` + `resize 512` + WebP q90/alpha 95 |

候选与旧版不在产品目录里，留在 `esf-launcher/.run/hero-assets/candidates/`
（`mark-core.webp` / `mark-super-a.webp` / `mark-super-b.webp` / `mark-super-c.webp`），
需要时可换回去。

## 3. 代码接入

| 文件 | 改动 |
|---|---|
| `src/components/TitleBar.jsx` | 品牌标 `mark-core.webp` → `mark-super.webp` |
| `src/components/Lobby.jsx` | 左轨大厅图标 → `mark-super.webp` |
| `src/components/LoginPage.jsx` | 卡徽标 → `mark-super.webp` |
| `src/components/RegisterPage.jsx` | 卡徽标 → `mark-super.webp` |
| `src/App.css` | ① 顶栏 `.brand-mark` 底座从琥珀渐变改深色径向 + 琥珀细描边（琥珀龙珠压在琥珀底上会糊，与登录页 `auth-shell` 的圆形深色底座统一）；② `.brand-mark img` 26px → 30px；③ `.auth-emblem img` 的琥珀外发光从 `0 6px 18px .45` 收敛到 `0 4px 12px .3`，避免把铬环糊掉 |

**没有改的**：顶栏地图侧柜（`.map-drawer`）、右侧 Discord 风格成员栏（`MemberSidebar.jsx`）、
背景与主视觉三件套、聚焦态、行动色、内页纯色舞台。

## 4. 验证

真实 Electron 渲染截图（`scripts/capture-hero-assets.cjs`，真本地 API，不注入 mock），
放在 `esf-launcher/shots/local/emblem-2026-12/`（新子目录，未碰收口那一轮的 before/after）：

| 目录 | 内容 |
|---|---|
| `cand-a-1320x900/` `cand-b-1320x900/` `cand-c-1320x900/` | 三版候选的 login / register / lobby |
| `final-1320x900/` `final-1180x780/` | 定稿 A 版（细节优化后）的 login / register / lobby |
| `crops/` | 三处徽标按真实显示尺寸放大的裁切（顶栏 28px / 左轨 36px / 登录卡 56px） |

- **可读性实测**（`scripts/contrast-check.cjs`）：登录页正文对比度 7.00–16.23，
  输入框框体 4.54:1（AA 门槛 3:1），背景不压字；
  输入框聚焦仍是 `rgb(238,241,247)` 白描边环；可见按钮里只有主按钮有填充且全是琥珀族。
- **守门**：`check:fonts` 0/0、`check:focus` 8 页、`check:overflow`（1366×768 / 1180×780 / 1100×760 × 8 页）、
  `check:layout` 基线一致（1366×768、1180×780）全绿；`npm run build` 通过。

## 5. 遗留 / 待拍板

1. **候选 B / C** 仍在 `.run/hero-assets/candidates/`，要换版只需改四处 import。
2. **龙珠 IP 边界**：徽标用的是「水晶球 + 四颗红星 + 金属环」这一层辨识度，
   没有使用《龙珠超》的官方标志造型，也没有文字。是否可接受由用户判断。
3. **顶栏品牌标底座改成深色**属于顶栏外观变化（只动品牌标这一格），
   地图侧柜与成员栏未动；如需保留琥珀底座，需另出一版浅底徽标。

## 相关

- [[hero-visuals-2026-12]] · [[design-language-2026-12]] · [[current-state]]
