# 资源库真实封面（换掉占位圆环）· 第一轮盘点与候选（2026-12-20）

> 状态：**已随 0.6.73 发布上线（2026-12-20，tag `v0.6.73` → `c993bb4`）**；审核版 `ESF平台-审核版`（0.6.72）保留为验收留档。发布证据见 `docs/kb/decision/release-0-6-73-asset-library-2026-12-20.md`；第一轮盘点保留在 §1–§6 作为背景，本轮落地与验证见 §7。
> 预览入口：`design/asset-covers-2026-12-20/preview.html`（浏览器直接打开）
> 预览图：`design/asset-covers-2026-12-20/preview-00-current.png`、`preview-A-real-assets.png`、`preview-B-capture-spec.png`、`preview-C-editorial-poster.png`

## 1. 结论摘要

1. **「GOKU / MAP / SPR / SFX 占位圆环」不在运行时，只在审计截图脚本的模拟数据里**：`esf-launcher/scripts/audit-preload.cjs:229-234` 的 `cover()` 用 SVG data URI 画圆环，4 条模拟资源（悟空·超赛形态 GOKU、龟派气功·蓄力音效 SFX、气功波特效贴图 SPR、天下第一武道会·夜场 MAP，236-332 行）都指向它。0.6.72 的审计截图因此全显示圆环。
2. **217 线上没有占位圆环**：只读调用 `GET https://119.29.82.217/api/assets?limit=100` 返回 `total=2`；两条（id 1「GT大悟空模型」、id 3「pkwlz_9」）都有 `coverUrl`，取回是真实上传的 PNG（1,662,831 B / 1598×927 与 758,461 B / 1280×579，分别是角色选择画面与地图实景）。线上公开资源里无封面条目 = 0。
3. **封面数据来源是服务端字段 + 上传文件，不是前端生成**：`assets.cover_name / cover_mime / cover_size / cover_sha256` 四列（`server/scripts/migrate.js:1027-1036`），`publicAsset()` 只在 `cover_name` 存在时返回 `coverUrl: /api/assets/:id/cover`（`server/src/routes/assets.js:187-189`），由 `GET /assets/:id/cover` 读 `uploads/covers/` 文件返回（909-923 行）。前端运行时无封面时显示**首字字形**（新画报流）或**类型图标**（旧列表），不是圆环。
4. **0.6.72 的「封面画报 + 格斗技巧图鉴」覆盖范围有限**：`ResourceGallery` 只接管 `view === 'all' && !collection`（默认「全部资源」及其筛选结果）；已安装 / 精选 / 我的投稿 / 合集仍是旧列表。格斗技巧图鉴是独立标签页，4 条示例招式复用 3 张真 ESF 截图（带 HUD），不是资源条目的封面。
5. **真正的缺口**：① 审计样张 4 条 mock 仍用圆环，验收画面与线上真实观感脱节；② 运行时无封面只有裸首字/图标，没有设计过的兜底；③ 服务端没有「给已有资源换封面」的接口（`PATCH /assets/:id` 不接收封面，`POST /assets` 只在新建资源时写 cover），217 现有 2 条要换/重裁封面需补接口或走运维；④ 217 的 `featuredCount=0`，0.6.72 的「本期特辑」实际回落到 `assets[0]`（GT大悟空模型），不是真 featured。
6. 本轮给出 **A 真素材直替 / B 实拍封面规范 + 分类兜底 / C 品牌化编辑海报（真封面优先）** 三个候选方向与可打开预览图；**未下载任何第三方素材，未替用户定稿**。

## 2. 现状盘点

### 2.1 交接文档原话与位置

- `docs/HANDOFF-2026-12-16.md` P2 行 92（在主工作区 `C:\Users\Administrator\Desktop\esf-launcher\docs\HANDOFF-2026-12-16.md`，属于 main `1cd7f12` 的 12-16 留档；当前工作树 HEAD `8c879b8` 里没有这个文件）：「资源库封面：实拍仍是 GOKU/MAP/SPR/SFX 占位圆环，不是真封面；本期特辑是 `assets[0]` 不是真正 featured；0 计数筛选仍可点；四个 244/232px 固定横轨有滚动后首卡文字裁/大块留白。后面做的『缩卡 + 横向轮滚 + 详情弹层』是改进，但没有解决真封面/空状态/布局债。」
- 工作树内对应设计说明：`docs/design/asset-gallery-2026-12-16.md`（封面画报流，明确「只把默认『全部资源』切换为新封面画报流；已安装 / 精选 / 我的投稿 / 合集仍保留旧列表」）与 `docs/design/asset-technique-atlas-2026-12-16.md`（格斗技巧图鉴，「图集使用两张真实 ESF 启动截图 + 一张裁切，仅作视觉占位」）。

### 2.2 哪些条目用占位圆环

| 场景 | 条目 | 封面实际是什么 | 证据 |
|---|---|---|---|
| 0.6.72 审计截图 mock | 悟空·超赛形态（模型）、龟派气功·蓄力音效（声音）、气功波特效贴图（特效）、天下第一武道会·夜场（地图） | `cover()` 生成的 SVG 圆环 data URI，标签 GOKU / SFX / SPR / MAP | `esf-launcher/scripts/audit-preload.cjs:229-234`、`:236-332`（248/274/297/320 行）；审计场景 `esf-launcher/scripts/audit-capture.cjs:89` |
| 0.6.72 线上公开库（217） | GT大悟空模型、pkwlz_9 | 真实上传封面（`/api/assets/1/cover`、`/api/assets/3/cover`） | 217 `/api/assets?limit=100` → total=2，两条 coverUrl 非空；本地留档 `design/asset-covers-2026-12-20/source/prod-cover-1.png`、`prod-cover-3.png` |
| 运行时无封面兜底（新画报流） | 任何 `coverUrl` 为空的资源 | `<span className="res-card__glyph">` 资源名首字（特辑位同；详情弹层同） | `esf-launcher/src/components/ResourceGallery.jsx:27`、`:52`、`:88` |
| 运行时无封面兜底（旧列表/旧侧栏） | 已安装 / 精选 / 我的投稿 / 合集等旧视图 | 类型图标打底，有封面时才盖 img | `esf-launcher/src/components/AssetLibrary.jsx:1251-1256`、`:1357-1362` |
| 死 CSS | `.asset-cover-fallback--model/sound/sprite/other` | App.css 里残留的旧占位样式，JSX 已无引用 | `esf-launcher/src/App.css:4451-4455`；全仓 grep 只在 `strip-dead-css.cjs:17` 出现 |

> 结论：用户/验收看到的「占位圆环」是 **审计样张的 4 条 mock**；线上 217 两个真实资源都已有真封面；运行时无封面回退是首字/图标。若下一版只说「换掉占位圆环」，最直接的落点是审计 mock + 无封面兜底，而不是线上现有两条资源。

### 2.3 封面数据从哪来（完整链路）

- **数据库**：`assets` 表由 `server/scripts/migrate.js:1027-1036` 补 `cover_name`、`cover_mime`、`cover_size`、`cover_sha256`（`cover_name VARCHAR(255) NULL` 等）。历史记录：`esf-launcher/src/data/releases.json:191` 0.6.52 提到「资源库封面图片从旧机同步到新机，封面正常显示」→ 封面上传文件在服务器侧持久化，不在 git（`.gitignore` 忽略 `server/uploads/`；`git ls-files` 无任何封面图片跟踪，`server/uploads` 在工作树不存在）。
- **接口返回**：`server/src/routes/assets.js:187-189` `publicAsset()` → `coverUrl: row.cover_name ? '/api/assets/' + row.id + '/cover' : null`、`coverMime`、`coverSize`。
- **取图**：`GET /api/assets/:id/cover`（`server/src/routes/assets.js:909-923`）校验资源存在与有 `cover_name` 后读 `UPLOAD_ROOT/covers/<cover_name>` 返回，带 `cover_mime`。
- **上传**：`POST /assets`（335 行起）multipart 接收 `cover` 文件；允许扩展名 `.png/.jpg/.jpeg/.webp/.gif`，上限 8MB（56-64 行）；**只在新建资源 INSERT 时写入 cover 四列**（500-501、551、569-572 行）。
- **已有资源换封面缺口**：
  - 同资源发新版本的分支（`existing`，507-544 行）UPDATE 不含任何 cover 列；
  - `PATCH /assets/:id` 只接受 `name / description / tags / compat`（1039-1044 行），没有封面；
  - 删除资源时才删除 cover 文件（1112 行）。
  → 要在 217 上给 id 1 / id 3 换封面，当前只能靠新增接口或直接运维改 DB/文件；用户端/作者端无入口。
- **前端展示**：`assetUrl()` 对 `data:` 或 `http(s):` 原样用，其余拼 `settings.apiBaseUrl`（`AssetLibrary.jsx:203-207`）；0.6.72 封面画报只是消费 `coverUrl`，不生成封面。

### 2.4 0.6.72「封面画报与格斗技巧图鉴」覆盖哪些条目

- 0.6.72 发布提交 `de2a5b5` 包含 `4106e77`（封面画报流）与 `14c2d03`（缩卡 + 横轨）；另有 `921c972`（格斗技巧图鉴）随同版上线（KB `docs/kb/log.md` 第 11、14-16 行）。
- **封面画报流 `ResourceGallery`**：`AssetLibrary.jsx:943-964`：
  - `view === 'techniques'` → `TechniqueAtlas`；
  - `view === 'all' && !collection` → `ResourceGallery`（包含默认全部资源 + 关键词/类型/标签筛选下的结果，因为筛选在 ResourceGallery 内部处理）；
  - 其余视图走旧版 `.assets-page.assets-v2` 列表 + 右侧详情：**已安装（installed）、精选（featured）、我的投稿（mine）、合集（collection 钻取）** 仍是旧 UI；0.6.72 画报流的有无封面兜底/卡片样式只作用在「全部资源」。
- **格斗技巧图鉴**：`TechniqueAtlas.jsx:3-5,18-82` 4 条示例（气弹压制 / 瞬移抢位 / 蓄力重击 / 格挡反击），每条 3 张图复用同一组 3 张仓库实拍：`arena-standoff.webp`（1920×1080）、`arena-impact.webp`（1920×1080）、`arena-close.webp`（1280×720），只换 object-position 裁切。它们是**图鉴示例内容**，不是资源条目封面，且带游戏 HUD（左上 FPS、底部网络/血量数值）。
- **特辑位**：`ResourceGallery.jsx:162` `featured = assets.find(a => a.featured) || assets[0] || null`；217 `featuredCount=0`，所以线上特辑实际是按更新时间排第一的「GT大悟空模型」（id 1 updatedAt 2026-12-11 晚于 id 3 2026-11-30）。
- **0.6.72 后仍残留**：
  - 审计 mock 4 条：仍是 GOKU/MAP/SPR/SFX 圆环；
  - 运行时无封面：新画报流只有首字字形，旧视图只有类型图标；
  - 旧视图（已安装/精选/我的投稿/合集）未迁移到封面画报流；
  - 217 线上只有 2 条公开资源（数量少不是占位，但画报流实貌只有 2 张卡 + 回落的特辑）；
  - 图鉴 4 条示例复用 3 张带 HUD 截图，且文案自述为视觉样稿占位；
  - 217 无 featured 资源，「本期特辑」名不副实。

## 3. 素材来源盘点（查到了什么 / 缺什么）

### 3.1 仓库现成封面图

- **查到**：
  - 3 张真 ESF 对局截图（图鉴用）：`esf-launcher/src/assets/techniques/arena-standoff.webp` 1920×1080 / 87,088 B、`arena-impact.webp` 1920×1080 / 93,222 B、`arena-close.webp` 1280×720 / 51,612 B；均为真实游戏画面，含 HUD 文字（左上 FPS、底部血量/网络）。
  - 品牌/背景类素材（非资源实拍，可用于海报/兜底）：`auth-login-shenron.webp`（1920×1308，神龙+寺庙）、`rank-themes/rank-06-super-saiyan.webp`（1920×1080，武道寺+能量环）、`stage-lobby-hero.webp`（1760×660，暗场能量球）、`hero-dragon.webp`（1470×630，蓝焰神龙）、`hero-stage-ruins-2k.webp`（2560×1440，黑白废墟线稿），另有 9 张 rank-themes、`auth-register-shenron.webp`、`dragon-ball.webp` 等；`docs/design/mockups/assets/` 下有 `bg.png`（2476×1693）等旧样稿素材。
  - 线上自有 2 张真实资源封面（不属于 git 仓库，本轮从 217 取回存 `design/asset-covers-2026-12-20/source/` 作为预览证据）：`prod-cover-1.png` 1598×927、`prod-cover-3.png` 1280×579。
- **缺**：
  - 仓库**没有**按资源条目归档的现成封面库（没有 sound/sprite 对应的真实资源实拍；git 未跟踪任何 `covers` 目录）；封面历史上随上传存 217 的 `uploads/covers/`，仓库内为空（工作树无 `server/uploads`）。
  - 现有 3 张图鉴截图带 HUD，不是干净封面；且题材是「对局画面」，直接配给模型/音效/贴图条目会出现名图不符（方向 A 预览里已标出）。
  - 缺 16:10 专用裁切版本与主体焦点标注（现有素材多为 16:9 或更宽）。

### 3.2 217 资源封面字段

- **查到**（只读公开接口，未登录、未用任何凭据、未改线上）：
  - `GET https://119.29.82.217/api/assets?limit=100` → `total=2`，`stats.counts = { map:1, model:1, sound:0, sprite:0, other:0 }`，`featuredCount=0`。
  - id 1：`name=GT大悟空模型`，`kind=model`，`slug=gt`，`authorName=lkyiu`，`coverUrl=/api/assets/1/cover`，`coverMime=image/png`，`coverSize=1662831`，`updatedAt=2026-12-11`；`GET /api/assets/1` 详情含 `files:[models/player/goku/goku.mdl 1,201,324 B]`、`versions: 1`。
  - id 3：`name=pkwlz_9`，`kind=map`，`slug=pkwlz-9`，`authorName=yun`，`coverUrl=/api/assets/3/cover`，`coverMime=image/png`，`coverSize=758461`，`updatedAt=2026-11-30`；`files:[maps/pkwlz_9.bsp 1,710,616 B]`。
  - 两张封面 HTTP 取回字节数与 `coverSize` 完全一致；图像尺寸 1598×927（角色选择界面）与 1280×579（地图场景俯视）。
  - 数据库字段与接口：见 §2.3（存在 `cover_name / cover_mime / cover_size / cover_sha256`；API 输出 `coverUrl / coverMime / coverSize`；上传仅限新建资源，已有资源不可改封面）。
- **缺 / 未验证**：
  - 公开列表只含 `status='approved' AND hidden_at IS NULL`（`assets.js:662`）；**待审/隐藏/下架资源未查询**（需要管理员鉴权，本轮不索要凭据、不登录，留给有权限时只读核对）。因此「217 全部资源是否都带封面」只对公开 2 条成立。
  - 217 现有两张封面的构图：cover 1 是整排角色选择界面（人物多、偏杂），cover 3 是地图全景（1280×579 偏宽，16:10 裁切会切掉左右约 28%）；是否要重裁/重拍需要用户决定。
  - 服务端没有已有资源换封面入口（见 §2.3 缺口）。

### 3.3 游戏内实拍

- **查到**：
  - 本机已安装 Steam 版 Half-Life ESF：`C:\Program Files (x86)\Steam\steamapps\common\Half-Life\esf` 存在（`Test-Path=True`）；平台 0.6.72 已修复 Steam 启动无窗口问题（`windowsHide:false` + `game-window-probe.cjs`，见 KB `docs/kb/current-state.md`）。
  - 已有真实游戏内画面来源：图鉴 3 张截图 + 217 两张封面（均为游戏内画面/场景）；说明实拍路线有先例、不是从零开始。
- **缺 / 未做**：
  - 本轮**没有启动游戏**、没有新拍任何截图（遵守「第一轮只盘点、不直接定稿」，也避免动到正在运行的平台/Steam 状态）。
  - 没有无 HUD 取景流程（现有截图带 FPS/网络/血量叠加；需要 `cl_*` 或裁切/遮罩方案，属实施阶段确认项）。
  - 音效类资源无法直接从游戏画面拍出「声音」本体，只能拍触发场景（如蓄力气功）或改用波形/主题海报；特效类需要抓到合适帧；模型类需要模型展示场景。
  - 即使拍好新图，要把 217 现有 2 条资源的封面换掉仍需先补换封面接口或运维操作（见 §2.3）。

## 4. 候选封面方向（交回用户选，不自定稿）

统一说明：预览均为 1300px 宽 PNG，同一组 4 条示例资源 + 1 条「无封面兜底」示例，卡片尺寸沿用 0.6.72（244px 宽、16:10 封面），不改 217 线上数据。`design/asset-covers-2026-12-20/source/` 保存了预览用到的本地素材副本（217 两张封面 + 仓库图鉴 3 张 + 品牌底图 4 张）。

### 方向 A · 真素材直替（不改 0.6.72 卡片样式）

- **预览**：`design/asset-covers-2026-12-20/preview-A-real-assets.png`
- **做法**：把 `audit-preload.cjs` 的 4 条 `coverUrl` 从 SVG 圆环换成真实图片：模型←217 的 GT大悟空模型封面；音效←`arena-standoff`；特效←`arena-impact`；地图←217 的 pkwlz_9 封面。线上两条真封面保持原样。无封面仍是当前首字字形（预览第 5 张）。
- **代价**：最低。只改 `scripts/audit-preload.cjs` 4 条 coverUrl 与素材引用（不改运行时 JSX/CSS、不改服务端、不改版本号）。
- **风险 / 局限**：
  - mock 名称与画面不完全对应（如「音效」配对局截图），3 张图鉴图带 HUD 且 16:10 裁切后更明显；
  - 只是把验收样张换真图，**运行时无封面仍只有裸首字**，未来真实上传无封面资源仍不好看；
  - 217 只有 2 条资源，画报流真实观感仍偏空；特辑位仍回落 assets[0]；
  - 不解决「已有资源换封面」缺口。

### 方向 B · 实拍封面规范 + 分类兜底海报

- **预览**：`design/asset-covers-2026-12-20/preview-B-capture-spec.png`
- **做法**：统一 16:10 裁切与主体定位，封面底部加暗角 + 小字类型 + 资源名标题（卡片正文不再重复名称，只留作者/版本/下载/星级）；无封面资源按 kind 套**分类兜底海报**（深色网格 + 大号类型字 + 角落框线，如预览第 5 张「分类兜底 · 模型」），彻底去掉圆环和裸首字。前 4 张预览仍用现有真图示意，正式落地时为 217 两条及 mock 重裁/重拍无 HUD 实拍。
- **代价**：中。
  - 前端：`ResourceGallery.jsx` 卡片（封面标题层、正文精简）+ `asset-gallery.css` + 旧视图（AssetLibrary 1251/1357 附近）兜底同步；
  - 审计 mock 替换；
  - 服务端：补「已有资源换封面」接口（PATCH 接收 cover 或新端点），否则 217 两条现有资源无法换成重裁版；
  - 素材：2 条线上封面重裁/重拍；可配一份封面规范（16:10、主体、HUD 裁切、大小上限沿用 8MB/png/jpg/webp/gif）。
- **风险**：
  - 「标题进封面、正文精简」是对 0.6.72 卡片的小幅版式调整，需确认可接受；
  - 实拍需要启动本机 Steam ESF 取景（音效类仍只能拍触发场景，必要时退到分类模板）；
  - 补接口涉及服务端改动与发版，且要遵守发布白名单/必需文件规则；
  - 兜底模板按 kind 固定色/字，可能仍有「模板感」，但不至于误导为真实画面。

### 方向 C · 编辑主题画报 + 分类兜底（真封面优先）

- **预览**：`design/asset-covers-2026-12-20/preview-C-editorial-poster.png`
- **做法**：用仓库现有品牌底图（神龙 `auth-login-shenron.webp`、武道寺 `rank-themes/rank-06-super-saiyan.webp`、能量球 `stage-lobby-hero.webp`、蓝焰神龙 `hero-dragon.webp`）加大字排版与编号，做成编辑画报风格（预览四张：「超赛」「蓄力」「气功」「夜场」+ 第 5 张纯色分类模板「新作」）。**定位仅限特辑位、示例条目、无封面兜底；玩家上传的真实封面永远优先**，不用海报替代真实资源截图。
- **代价**：中高。
  - 前端：海报模板组件 / 类型与专题配置（每类一张底图 + 文案标题 + 编号）、卡片正文精简、旧视图兜底、审计 mock 替换；
  - 内容：为四类（及未来新类别）定标题/文案/许可边界；如需更多底图，下一步再决定用仓库素材还是图像生成（本轮未生成、未下载任何第三方图）；
  - 如同时要改 217 现有封面，仍需 §2.3 的换封面接口。
- **风险**：
  - **容易误导**：海报不是资源真实内容，若误用在真实条目上，玩家会以为「超赛」资源就是神龙图；必须硬性规定真实资源只走上传封面、海报只做特辑/示例/兜底；
  - 品牌风格强，可能与 0.6.72 资源库较克制的深炭蓝画报流有视觉冲突，需要调低饱和/统一暗角；
  - 内容维护成本高于 A/B，新增资源类型要补模板；
  - 若后续选用图像生成，还需评估风格一致性与 IP 形象风险（本轮不涉及）。

### 三方向对比（快速看）

| 维度 | A 真素材直替 | B 实拍规范 + 分类兜底 | C 编辑画报（真封面优先） |
|---|---|---|---|
| 预览 | `preview-A-real-assets.png` | `preview-B-capture-spec.png` | `preview-C-editorial-poster.png` |
| 改动量 | 低（只改 audit mock） | 中（前端 + 服务端换封面接口 + 素材） | 中高（模板组件 + 内容 + 前端） |
| 解决审计圆环 | 是 | 是 | 是 |
| 解决运行时无封面兜底 | 否（仍裸首字） | 是（分类海报模板） | 是（分类画报模板） |
| 适配 217 现有两条 | 直接用现有封面 | 需重裁/重拍 + 换封面接口 | 真封面优先，海报只做特辑/兜底 |
| 主要风险 | mock 名图不符、HUD、仍无兜底 | 小幅卡片调整、实拍依赖启动游戏、需补接口 | 误导真实资源、风格冲突、维护成本 |

## 5. 待你决定

1. **封面方向选哪个**：A（最小改动直替）/ B（实拍规范 + 分类兜底）/ C（编辑画报仅特辑与兜底），或组合（例如 A 先消圆环 + B 的分类兜底；或 B 的实拍规范 + C 只做特辑/兜底）？
2. **217 现有两条资源**（GT大悟空模型、pkwlz_9）这一版是否要重裁/重拍封面？如果要，允许同时补「已有资源换封面」接口吗（当前 PATCH/POST 都改不了已有 cover，需服务端改动）？
3. **是否允许下一轮启动本机 Steam ESF 做游戏内实拍**（只取景截图、不下载第三方素材）？若不允许，B/C 的封面画面只能用现有仓库素材/线上两张封面做裁切与合成。
4. **审计样张用真实数据还是保留 4 条 mock**：可保留 4 条虚构示例（但封面换真图/模板），也可改成 217 真实 2 条 + 补充模板示例，验收画面更贴近线上。

## 6. 证据索引与自检

- 交接文档：`C:\Users\Administrator\Desktop\esf-launcher\docs\HANDOFF-2026-12-16.md` 行 92（主工作区只读）。
- 占位圆环实现：`esf-launcher/scripts/audit-preload.cjs:229-332`；审计场景：`esf-launcher/scripts/audit-capture.cjs:89`。
- 运行时兜底/特辑：`esf-launcher/src/components/ResourceGallery.jsx:27,52,88,162`；旧视图：`esf-launcher/src/components/AssetLibrary.jsx:943-964,1251-1256,1357-1362`。
- 视图分流：`esf-launcher/src/components/AssetLibrary.jsx:943-964`；图鉴素材：`esf-launcher/src/components/TechniqueAtlas.jsx:3-5,18-82`。
- 封面字段/接口：`server/scripts/migrate.js:1027-1036`；`server/src/routes/assets.js:56-64,187-189,500-501,507-544,569-572,909-923,1039-1044,1112`。
- 217 只读证据：`GET https://119.29.82.217/api/assets?limit=100`、`/api/assets/1`、`/api/assets/3`、`/api/assets/1/cover`（1,662,831 B）、`/api/assets/3/cover`（758,461 B）；本地副本 `design/asset-covers-2026-12-20/source/prod-cover-1.png`、`prod-cover-3.png`。
- 预览：`design/asset-covers-2026-12-20/preview.html` 与四张 PNG（1300×792 / 1300×487 / 1300×467 / 1300×466）；素材副本在 `design/asset-covers-2026-12-20/source/`。
- 约束核对：`git status --short` 仅 `?? design/asset-covers-2026-12-20/` 与 `?? docs/design/asset-covers-2026-12-20.md`；分支 `feat/auto-20261220-3ce9b94f`，HEAD `8c879b8`；主工作区 HEAD `1cd7f12` 未动、无改动；`esf-launcher/package.json` 版本仍 `0.6.72`；未 commit/push/merge/发版；未下载第三方素材（仅从自有 217 取回 2 张封面、复制仓库内素材）。

## 7. 本轮落地（A+B 组合，2026-12-20 审核版）

### 7.1 用户拍板与本轮边界

- 封面走 **A+B 组合**：审计样张用真素材直替；运行时无封面/封面加载失败时按地图/模型/声音/特效/其它显示分类兜底海报；底图只用仓库内 ESF 实拍/品牌素材，不下载第三方。
- 217 现有两条（id 1 `GT大悟空模型`、id 3 `pkwlz_9`）**不重裁、不重拍、保持原封面**；本轮不补已有资源换封面接口。
- 允许启动本机 Steam ESF 实拍（已尝试并成功取到 1280×720 客户区画面；用完已关闭游戏与 Steam）。
- 不发布不推送不合并 main、不改版本号（仍 `0.6.72`）；不把资源库改成 AI 对话界面。

### 7.2 客户端改动（资源库补全，按重要性排序）

1. **统一五种视图到同一套封面画廊**：`AssetLibrary.jsx` 重构后统一把「全部资源 / 已安装 / 精选 / 我的投稿 / 合集」交给 `ResourceGallery.jsx`；已安装/精选/我的投稿/合集不再走旧列表（旧 hero/列表/侧栏 UI 删除），合集支持进入与返回全部；所有弹层（作者、编辑、上传）在统一返回中渲染，修复旧画廊视图下上传 Sheet 不渲染的问题。
2. **封面与分类兜底海报**：新增 `AssetCover.jsx`。有 `coverUrl` 且加载成功展示原图；无封面或加载失败按 kind 显示 `.asset-poster--{map|model|sound|sprite|other}` 海报（底图分别用仓库 `arena-standoff.webp`、`arena-close.webp`、`hero-dragon.webp`、`arena-impact.webp`、`stage-lobby-hero.webp`）。线上两条真实资源原封面保持不变。
3. **卡片/特辑规范与诚实状态**：卡片展示类型、已安装/可更新、审核中/已驳回/已下架、模板示例等标记；模板资源显示「示例资源」而非下载数；特辑位有 `featured` 才叫「本期特辑」，没有时回落最新真实资源并标「最新上架 / FRESH DROP」，不再拿普通资源冒充特辑。
4. **详情弹层补齐完整交互**：详情展示封面/海报、状态提示（审核中/已驳回原因/已下架/模板示例/待审新版本）、安装/更新/恢复/卸载、作者主页入口；作者/管理员管理区提供「发布新版本、编辑信息、下架/重新上架、删除资源」。编辑信息从旧 `askText` 改为独立 Sheet 表单（名称/说明/标签/兼容整合包），复用已有 `PATCH /api/assets/:id`，含前端校验（名称非空、标签≤6 个且每个≤16 字）；并注明本轮已有资源不支持换封面。
5. **评分/评论/举报完善**：`AssetDetailExtras.jsx` 评论改分页（每页 20 + 加载更多，用户名兼容 `userName` 与旧 `user` 结构），评论输入加 0/300 字数与无障碍标签；自己的资源禁止评分并提示，未上架资源禁用评分/评论/举报并提示；举报成功后按钮变「已举报」并提示 24 小时内不重复；文件 tab 兜底展示 `targetPath/fileName`，版本 tab 标记当前版本与审核意见。
6. **筛选/排序/空态/图标补全**：排序新增「评分最高」；搜索带清除按钮；类型胶囊带计数；新增合集 chips 与标签 chips（点击筛选/清除）；冲突条；各视图定制空态与行动按钮；加载更多与分页；`Icon.jsx` 增补 `edit / upload / trash / tag / layers`；`asset-gallery.css` 追加海报/卡片/详情/编辑表单/评论表单/版本等样式（含 1200px 与 reduced-motion）。
7. **样式级联修正**：构建后 `App.css` 的 `.sheet` 排在资源画廊样式之后，改用 `.sheet.res-detail-modal` 权重保证详情弹层背景不透明；评论表单改用 `.asset-comments .asset-comment-form` 权重避免被后加载的旧规则覆盖。

### 7.3 服务端改动（需随下次发版上线，217 本轮未部署）

- `server/src/routes/assets.js`：`GET /assets` 的统计 3 处 SQL（kind/downloads、authorCount、featuredCount）补 `hidden_at IS NULL`，避免已下架资源仍计入统计。
- `server/src/routes/assets.js`：`GET /assets/:id/cover`、`GET /assets/:id/files/:fileId`、`GET /assets/:id/download`、`POST /assets/:id/downloads` 对 `hidden_at` 已下架资源的非管理员访问按 404 处理（与列表/详情一致）。
- 客户端「编辑资源信息」使用既有 `PATCH /assets/:id`，本轮未新增换封面接口。
- 服务端只做了 `node --check` 语法检查；本地无 `server/node_modules` 与测试数据库，未跑后端集成测试。

### 7.4 审计样张与脚本

- `esf-launcher/scripts/audit-preload.cjs`：审计资源改成 217 真实 2 条（id 1 `GT大悟空模型`、id 3 `pkwlz_9`，字段与公开接口对齐，原封面 PNG 从 `design/asset-covers-2026-12-20/source/prod-cover-*.png` 以 data URI 读入）+ 3 条公开模板示例（sound/sprite/other，标 `template: true`，展示分类兜底海报）+ 1 条我的待审投稿模板示例（pending，`authorId: 2`）；列表/统计/详情/评论分页/作者/回执/评分/评论/编辑/下架接口返回值一并补齐。
- `esf-launcher/scripts/audit-capture.cjs`：旧 `asset-detail` 场景从已删除的 `.asset-row-main` 改为画廊卡片；新增 `assets-fallback-probe`、`assets-mine-probe`、`assets-installed-probe`、`assets-collection`、`assets-featured-empty`、`assets-comments`、`assets-comments-probe`、`assets-edit-sheet` 场景；指标文件名截断到 80 字符避免 Windows 路径过长写不出 metrics。
- 217 只读复核（本轮）：id 1 与 id 3 公开字段未变，`/api/assets/1/comments` 与 `/api/assets/3/comments` 均 `total: 0`，作者 `/api/authors/4`（lkyiu/Y）与 `/api/authors/1`（yun）与列表一致；stats 仍 `total 2 / map 1 / model 1 / totalDownloads 21 / authorCount 2 / featuredCount 0`。

### 7.5 验证结果（1366×768）

- `npm run lint`（eslint .）：通过，0 error。
- `npm test`（前端 node --test）：55 条全部通过。
- `npm run build`（vite build）：成功。
- 审计探针（`esf-launcher/shots/audit/1366x768/`）：
  - 封面：`assets-fallback-probe` 显示两条真实资源 `img: true, imgLoaded: true`，三条模板 `poster: asset-poster--sound/sprite/other`，`flag: 模板示例`。
  - 已安装：`assets-installed-probe` cards=2、均标「已安装」、无特辑位；我的投稿：`assets-mine-probe` cards=1、状态「审核中」；合集：`assets-collection` cards=2；精选：`assets-featured-empty` cards=0 + 空态文案。
  - 评论分页：`assets-comments-probe` before=20、按钮「加载更多评论（还有 3 条）」；点击后 after=23、按钮消失。
  - 编辑弹层：`assets-edit-sheet` 标题「编辑资源信息」、名称回填 `GT大悟空模型`、说明回填 `自主替换`、提示已有资源本轮不支持换封面。
  - 可访问性：`a11y-asset-sheet-probe` dialogGone=true、focusRestored=true（焦点回到 `.res-card`）、Tab 首尾循环、inertCount 回到 0；各资源库场景 `unnamedButtons=0 / unnamedInputs=0 / overflowX=false`。

### 7.6 本机 Steam ESF 实拍

- 已启动本机 Steam（原本未运行，登录态有效）并直接启动 Steam Half-Life 的 `hl.exe -game esf -windowed -w 1280 -h 720 +map esf_cell_games`，进程 `hl` 窗口标题 `ESF:FCX` 正常响应；用客户端区截图/`PrintWindow` 取到 1280×720 画面，存于 `design/asset-covers-2026-12-20/capture/`（`esf-after-key1.png` 为地图画面、`esf-printwindow.png` 为选队界面、`esf-map-1.png` 为选人界面）。
- 截图仍带 HUD（FPS/网络/服务器消息），未做去 HUD 取景；本轮 217 现有两条不换封面，实拍仅作能力验证与后续 B 规范素材参考，未接入运行时。
- 用完已结束 `hl` 与本次启动的 Steam 进程，复查无 `hl/esf/steam/steamwebhelper` 残留。

### 7.7 OpenUI 技能使用记录（本地试验，不接入运行时主 UI）

- 使用技能部分：阅读 `SKILL.md` 与 `references/` 下 quickstart / existing-app / component-library / theming / openui-lang / dashboards；使用 `@openuidev/react-lang` 的 `createLibrary` + `defineComponent` + `Renderer` + `createParser` 做「资源库样张」自定义组件库，手写 OpenUI Lang 静态渲染，不调用模型。
- 安装包（在工作树单独目录 `design/openui-trial-2026-12-20/`，未改 `esf-launcher/package.json`）：`@openuidev/react-lang@1.3.1`、`@openuidev/react-ui@0.20.6`、`@openuidev/lang-core@1.3.1`，以及本地试验用 `react@19 / react-dom@19 / zod / vite / @vitejs/plugin-react`。
- 产出：`design/openui-trial-2026-12-20/openui-trial.png`（5 张卡片：217 真实 2 条 + 模板 3 条）与 `openui-trial-result.json`（解析 `ok: true, errors: 0, unresolved: 0, orphaned: 0`，Renderer parse ok，5 张卡片）。
- 缺什么：没有 `THESYS_API_KEY`（按约束未自行申请、生成或猜测任何密钥）；若要试模型生成 OpenUI Lang，需要用户本人到 `https://console.thesys.dev/keys/create?from=agent` 创建后在本机 `.env` 配置，再由后端走 Gateway。
- 冲突与取舍：OpenUI 是「模型输出 → UI」的生成式界面，资源库是确定性功能模块，强行接入会变成 AI 对话/不可控卡片，因此本轮只做离线样张验证，不替换现有 React 资源库。

### 7.8 本轮改动文件与产物

- 客户端：`esf-launcher/src/components/AssetCover.jsx`（新增）、`ResourceGallery.jsx`、`AssetLibrary.jsx`、`AssetDetailExtras.jsx`、`Icon.jsx`、`styles/asset-gallery.css`。
- 服务端：`server/src/routes/assets.js`。
- 审计：`esf-launcher/scripts/audit-preload.cjs`、`esf-launcher/scripts/audit-capture.cjs`。
- 试验/取景：`design/openui-trial-2026-12-20/`、`design/asset-covers-2026-12-20/capture/`。
- 审核版：`C:\\Users\\Administrator\\ESF审核版\\ESF平台-审核版`（唯一固定目录，`review:build` 原地重建）与 `C:\\Users\\Administrator\\ESF审核版\\验收说明.md`。
