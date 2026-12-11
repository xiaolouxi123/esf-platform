---
title: 大厅对局 hero 卡换成 2K 场景素材（创意工坊 3751548282「未来 Gohan」）
updated: 2026-12-11T22:50:00+08:00
---

# 大厅对局 hero 卡：2K 场景素材 + 人像靠右 + 鼠标靠近视差（2026-12-11）

## 结论

- 素材来源：Steam 创意工坊 `431960/3751548282`（作品名「未来 Gohan（future gohan）2k」，Anime 标签）。
  条目目录**只读**，脚本只读取不写入；产出物落在工作树内。
- 落地的资源：`esf-launcher/src/assets/hero-stage-ruins-2k.webp`（2K 底图 2560×1440，628 KB）
  与 `hero-figure-goku17.webp`（人像 1658×1354 带 alpha，202 KB）。
- 代码改动：`src/components/Lobby.jsx` 加人像图层 + 指针跟随；`src/App.css` 大厅作用域覆盖 + `.hero-figure` 规则。
- 管线脚本：`esf-launcher/scripts/extract-workshop-scene.cjs`（解析 PKGV → 抽 PNG → Chromium 转 WebP）。

## 为什么换素材（取代上一轮的 gif 方案）

上一轮做的是把创意工坊 `2856190813` 的 `preview.gif`（240×240、99 帧、60ms/帧）帧序倒放后平铺到 hero 卡。
2026-12-11 用户更正方向：**换素材 + 2K 平铺 + 人像靠右 + 鼠标靠近 hero 触发动态**，
素材改为 `3751548282` 的 2K 场景。原 gif 方案整条作废（资源、工具、KB 页一并移除）。

## 素材抽取（PKGV）

`scene.pkg` 是 Valve 的 PKGV 包：`'PKGV' + 版本(4B) + 条目数(u32) + [名字长(u32) + 名字 + 偏移(u32) + 长度(u32)] × N + 数据区`。
贴图 `.tex` 里**内嵌 PNG**（不是 BC 压缩），按 PNG 签名切出即可，无需解码 DXT/BC7。

条目里的五个贴图图层（PNG 原图尺寸）：

| 图层 | 尺寸 | alpha 覆盖 | 用途 |
|---|---|---|---|
| `背景废墟图层_2K_2560x1440` | 2560×1440 | 无 alpha（RGB） | 场景底图 → hero 卡平铺底 |
| `02_17号_2K_原位透明图层` | 1658×1354 | 42.7% | 主角色（少年悟空）→ 人像靠右 |
| `01_悟饭_2K_原位透明图层` | 693×587 | 28.6% | 次角色（悟饭），本轮未用 |
| `03_右上角手_2K_原位透明图层` | 615×495 | 42.2% | 右上角手，本轮未用 |
| `04_血点_2K_原位透明图层` | 1808×665 | 0.5% | 血点特效，本轮未用 |

WebP 转换没有第三方图像库：借**客户端自带的 Chromium**（Electron + CDP）跑 `canvas.toDataURL('image/webp', 0.86)`。
未使用的三个图层不进仓库（避免死文件），需要时用抽取脚本可随时再出。

## 场景 json 的效果怎么落到 hero 卡上

`scene.json` 的关键参数（正交投影 2560×1440）：

```
cameraparallax = true,  cameraparallaxamount = 0.07
cameraparallaxdelay = 0.18,  cameraparallaxmouseinfluence = 0.27
camerashake = true (amplitude 0.44 / speed 0.25)
bloomstrength = 0.99,  bloomthreshold = 0.65
```

图层带各自的 `parallaxDepth`，天然有前后景分层：底图 `0.08/0.06`，主角色 `-0.77/-0.67`，血点 `-0.41/-0.41`。
映射到 hero 卡：

- **鼠标靠近触发动态**：`cameraparallax` + `mouseinfluence` → `Lobby.jsx` 按指针到 hero 卡中心的距离
  算一个 `--hero-near`（接近半径 = 半个卡宽 + 140px），同时写 `--hero-shift-x/y`；
  CSS 用这两个变量驱动位移与提亮。指针没进卡也能先起反应（就是「靠近」而不是「进入」）。
- **前后景分层**：底图位移用 `--hero-shift-*`（小），人像用 `calc(var(--hero-shift-x) * -2.2)`
  （更强、方向相反）→ 与场景里 parallaxDepth 的正负一致，鼠标一动就有纵深。
- 场景里的文字对象（Quicksand-Bold / Anurati 字体）与粒子（灰烬）**不取**：客户端有自己的文案与 `.hero-embers` 火星层，
  避免出现第三方字体排版与水印。

## 版面（2K 平铺 + 人像靠右）

- 底图 `.hero-art`：`background-size: auto 100%` + `background-repeat: repeat-x` → 2560×1440 的源
  按卡高贴一次、横向平铺铺满整卡（卡约 850×255 → 一个平铺单元 453×255，约 1.9 个单元）。
  源是 2K、落屏是缩小，细节不糊。
- 人像 `.hero-figure`：`position: absolute; right: -1.5%; bottom: -4%; height: 116%`（实测渲染盒 360×294 @ x=602），
  z-index 在底图（0）与压暗遮罩（2）之间 → 左侧被遮罩压暗自然融进背景，右侧保持亮。
- 遮罩/光效沿用既有 `.hero--dragon .hero-mask` / `.hero-glow` / `.hero-embers`，未改结构。

## 与「抽象不具象」旧决定的关系

[[hero-visuals-2026-12]] 记的是 2026-12-09 的决定：主视觉走抽象光影、**不用具象生物**。
2026-12-11 用户明确要求换成这张具象的 2K 场景并「人像靠右」，
因此**大厅 hero 卡**改为具象人像；登录 / 注册页与其他页面的抽象舞台底纹不变（该页已同步改口径）。

## 取证

- 用已打包审核版 exe 连**本地演示后端 3020 副本库**（不连生产、不登录生产、无任何写请求）实拍；
- 探针：底图 `background-size: auto 100%` / `repeat-x`、人像盒 360×294 @ x=602（卡 100→950，确实靠右）、
  指针移动时 `--hero-shift-*` 与 `--hero-near` 随之变化、渲染进程 **0 条 console error**；
- 截图目录：`esf-launcher/shots/local/hero-gif-2026-12-11/hero2k/`（shots/ 不入库）。

## 待用户拍板

- 人像用的是「少年悟空」图层；场景里还有悟饭、右上角手、血点三个图层，本轮未上，可按需加。
- 底图目前压到 `brightness(.6)` 才与深色舞台协调；亮度/对比是观感项，可继续调。
