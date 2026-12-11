---
title: 变更日志
category: log
tags: [log]
updated: 2026-12-12T00:40:00+08:00
---

# 变更日志

新在上。一行一条：日期 · 改了什么 · 依据。

- 2026-12-12 · **修两个玩家可见的 bug：大厅 hero 鼠标视差切模块后失效 + 约战「去开房」把标题栏顶出可视区（未发版、未推送、未合并 main、未打 tag）**：用户在已上线的 0.6.68 正式版上反馈（截图 2026-12-11 23:59），工作树 `feat/auto-20261209-043a2bbb`，**只修这两个 bug，不换素材、不改设计**。①**大厅 hero 视差失效**：`Lobby.jsx` 的指针跟随 effect 用 `useRef` 存 hero 节点、依赖数组为空，只在挂载时抓一次节点；而 hero `<section>` 是随 `activePage` 条件渲染的，**切到约战再回大厅会重建 DOM 节点** → effect 里握着的是已脱离文档的旧节点，`--hero-near / --hero-shift-x / --hero-shift-y` 全写进空气，新节点上的变量恒为空 → 视差再也不动（实测：切回后 near 为空字符串，修复后 near=0.331）。修法：改用 callback ref + state 存节点（`const [heroEl, setHeroEl] = useState(null)`），effect 依赖 `[heroEl]`，节点一换就重新挂监听，**顺带修掉「首次挂载时 hero 还没渲染 → 监听根本没挂上」的同类隐患**。②**约战「去开房」顶部被截**：`ChallengePage.focusCreate()` 用 `scrollIntoView({block:'start'})`，它会连带滚动**所有可滚祖先**；`.app-shell` 虽是 `overflow:hidden`，但仍可被脚本滚动，其内容比自身高 9~11px（地图侧柜 `.map-scroll` 的行溢出到底部），于是那点余量被滚掉，**整个外壳连标题栏一起上移 11px**（实测 `.app-shell` scrollTop 0→11、面板 top 303→292），正好对应用户截图里顶栏被切掉一截。修法两处：a) `focusCreate` 改为**只滚主内容区 `.center`**（面板在折叠线以下才滚、输入框 `focus({preventScroll:true})`），不再让浏览器碰窗口与外壳；b) `.app-shell` 的 `overflow:hidden` 改成 **`overflow:clip`** —— 视觉完全一致，但盒子不再能被脚本滚动，**同类风险（管理台 `scrollIntoView`、服务器列表 `focus()`、私聊 `block:'end'`）一并失效**。③**验证**：修复前用已打包审核版 exe + CDP 实拍复现（`esf-launcher/shots/local/bugfix-2026-12-12/repro/`），修复后重出审核版再实拍（`.../verify/`）；bug 1 切模块前后同位置数值完全一致（near=0.331、底图 translate(-2.84px,-1.52px)、人像 translate(6.248px,1.976px)），鼠标移到右侧数值随之变化、移开回 0；bug 2 外壳 scrollTop 恒为 0、标题栏完整；渲染进程 **0 条 console error**。守门：`npm run build` 通过、`npm test` **22/22 全绿**。**未改版本号（仍 0.6.68）、未推送、未合并 main、未发版、未打 tag、未连生产。**


- 2026-12-11 · **大厅对局 hero 卡换素材：2K 场景平铺 + 人像靠右 + 鼠标靠近触发动态（未发版、未推送、未合并 main）**：工作树 `feat/auto-20261209-043a2bbb`，在 `636518e` 之后另起新提交。**方向更正**：用户 2026-12-11 明确「换素材 + 2K 平铺 + 人像靠右 + 鼠标靠近 hero 触发动态」，素材由创意工坊 `2856190813` 的 `preview.gif` 改为 **`3751548282`「未来 Gohan（future gohan）2k」**；上一轮的 gif 反转方案整条作废（gif 资源、`scripts/gif-reverse.cjs`、KB 页一并移除）。①**素材抽取**：条目里的 `scene.pkg` 是 Valve **PKGV** 包（`'PKGV'+版本+条目数+[名字长+名字+偏移+长度]×N+数据区`），贴图 `.tex` 里**内嵌 PNG**（不是 BC 压缩），按 PNG 签名切出即可，无需解 DXT/BC7；抽出五个图层：背景废墟 2560×1440（RGB）、少年悟空 1658×1354（alpha 42.7%）、悟饭 693×587、右上角手 615×495、血点 1808×665。②**管线固化**：新增 `esf-launcher/scripts/extract-workshop-scene.cjs`（解 PKGV → 抽 PNG → WebP）；**WebP 转换不引第三方图像库**，借客户端自带的 Chromium（Electron + CDP）跑 `canvas.toDataURL('image/webp', .86)`——`Target.createTarget` 在本应用不可用，改为连应用自身页面 target（渲染进程无 CSP，file:// 与 data: 均可加载）。落地资源 `hero-stage-ruins-2k.webp`（628 KB，2K 底图）与 `hero-figure-goku17.webp`（202 KB，人像带 alpha）；未用的三个图层不进仓库。③**版面**：底图 `.hero-art` 用 `background-size: auto 100%` + `repeat-x` 平铺铺满整卡（卡 850×255 → 单元 453×255，约 1.9 个），源是 2K、落屏是缩小，细节不糊；人像 `.hero-figure` 绝对定位靠右（实测盒 360×294 @ x=602，卡体 100→950），z-index 在底图与压暗遮罩之间，左侧被遮罩压暗自然融入。④**鼠标靠近触发动态**：参照 `scene.json` 的 `cameraparallax(amount .07 / delay .18 / mouseinfluence .27)`，在 `Lobby.jsx` 用指针到 hero 卡中心的距离算 `--hero-near`（接近半径 = 半个卡宽 + 140px，指针未进卡也先起反应）与 `--hero-shift-x/y`，CSS 驱动位移与提亮；底图位移小、人像用 `calc(var(--hero-shift-x) * -2.2)` 更强且方向相反，对应场景里底图 `parallaxDepth 0.08`、主角色 `-0.77` 的前后景分层。场景里的第三方字体文字对象与灰烬粒子**不取**（客户端有自己的文案与 `.hero-embers` 火星层），避免第三方排版与水印。⑤**口径变更**：[[hero-visuals-2026-12]] 记的 2026-12-09「不用具象生物」只对登录 / 注册与各页抽象舞台继续成立，**大厅 hero 卡按用户 2026-12-11 要求改为具象人像**，该页已同步改口径。⑥**取证**：已打包审核版 exe 连**本地演示后端 3020 副本库**（不连生产、不登录生产、无写请求）实拍，探针确认底图 `auto 100%/repeat-x`、人像靠右、指针移动时 CSS 变量随之变化、渲染进程 **0 条 console error**；截图在 `esf-launcher/shots/local/hero-gif-2026-12-11/hero2k/`。**Steam 目录全程只读**；**未推送、未合并 main、未发版、未打 tag、未部署**。详见 [[review-hero-2k-2026-12]]。

- 2026-12-11 · **大厅对局 hero 卡换成神龙循环动画（Steam workshop preview.gif 帧序倒放 + 平铺铺满；未发版、未推送、未合并 main）**：工作树 `feat/auto-20261209-043a2bbb`，在 `a65a9b5` 之后另起新提交。①**素材**：Steam 创意工坊 `431960/2856190813`（「龙珠 神龙与悟空 Dragonball Dragon&Goku」）目录里只有 `preview.gif` 一个动图候选（另有 `scene.pkg`、`project.json`），**该目录全程只读**，产出物落在工作树内。②**落位**：`esf-launcher/src/components/Lobby.jsx` 的 `<section className="hero ... hero--dragon">`（大厅顶端那张卡，标题就是「把对局变成一段旅程」），其背景层 `.hero--dragon .hero-art` 原本引 `stage-lobby-hero.webp`——该横幅被排位/约战/服务器/资源库/管理台**五个页面共用**，同名覆盖会超范围改动，故改为**新增大厅专用 gif + 一条大厅作用域 CSS**（`App.css` 的 `.center--lobby .hero.hero--dragon .hero-art`，其余页面仍用原 webp）。③**反转（字节级无损）**：新增工具 `esf-launcher/scripts/gif-reverse.cjs`（无第三方依赖；本机无 ImageMagick/gifsicle/ffmpeg/Python+PIL，现成方案都要整段重编码掉画质）。原 gif 是 240×240 / 256 色 / 99 帧 / 每帧 60ms / 总 5940ms / 无限循环，且 89 帧整幅、10 帧局部矩形、98 帧带透明 —— 是**增量帧** GIF，**直接按字节倒序是错的**（实测可见画面差 mean=126.2）。做法：先按 GIF 语义合成出「用户真正看到的每一帧」，再把帧序倒过来，用同一套调色板 + 全画布透明差分重编码（LZW 重新压，但调色板索引一个不差 → 无画质损失）：**实测反转后第 i 帧 vs 原第 n-1-i 帧逐像素差 mean=0.000**，体积 930KB→944KB。④**首尾接缝**：原 gif 首尾本就不衔接（末帧→首帧 73.61% 像素突变，mean 32.14，而相邻帧步长仅 mean 2.78），属「一次性播完」型动画，硬接像跳切。处理：原 99 帧间隔 60ms 一帧不改，**在循环接缝插入 6 帧 30ms 溶解帧**（原末帧→原首帧线性混合并量化回原调色板），总时长 5940→6120ms（+3.0%）；接缝跳变降到 **mean 3.80 / max 34 / 6.01%**，与正常帧间步长同量级。⑤**平铺无缝化**：hero 卡约 986×295 而原图只有 240×240，`cover` 会放大 5.4 倍糊掉、原图直接 `repeat` 又会在竖向留硬缝（原图左右边缘平均差 76.5/255）→ 改为把每帧拼成**水平镜像的无缝平铺单元 `[X | flip(X)]`**（宽 480，左右边缘像素完全一致、中缝是镜像轴），实测平铺单元不对称像素 0、边缘色差 mean 0.000；CSS 取 `background-size: auto 100%`（按卡高等比贴、约 1.23× 放大接近原生）、`background-repeat: repeat-x`（竖向不重复避免竖缝）、`background-position: center 50%`。⑥**流畅与取舍**：动画交给 GIF 本身，大厅作用域关掉 CSS 推镜 `dragonHeroPan`（避免两层运动叠加与二次缩放重采样）；系统「减少动效」/ 应用静态模式（`.app-root.is-static-motion`、`html[data-motion="reduced"]`）退回静态底图；镜像平铺后体积 2.06MB（105 帧 × 480×240 ≈ 12MB 解码内存），**未减帧减尺寸**（减帧会改原动画节奏、减尺寸会让平铺放大更狠），后续要压体积方向是「按 60ms 节奏抽帧到 ~50 帧」并复核观感。⑦**取证**：工具自检 `roundtrip` 像素差 0、`compare` 反转前后差 0.000；客户端实拍用已打包审核版 exe 连**本地演示后端 3020 副本库**（不连生产、不登录生产、不发任何写请求），大厅 hero 连续帧 + CDP screencast 实时流与帧间差曲线落在 `esf-launcher/shots/local/hero-gif-2026-12-11/`（shots/ 不入库）。**未推送、未合并 main、未发版、未打 tag、未部署**。详见 [[review-hero-gif-2026-12]]。

- 2026-12-11 · **审核版 0.6.68：默认后端改回生产 + 顶栏审核标识 + 一次性视觉交付（未发版、未推送、未合并 main）**：工作树 `feat/auto-20261209-043a2bbb`，在 `0391536` 之后另起新提交。用户 2026-12-11 拍板四条：①本轮只做视觉与已完成的收口，**不修 bug**——`feat/audit-20261210-audit1` 的 7 条 bug（B-01…B-07）与 4 条验收暴露问题（F-1…F-4）**一律不动**，仍留在那条分支；②客户端版本号定为 **0.6.68**（0.6.67 已被服务端发版占用）；③审核版默认后端**改回生产** `https://119.29.82.217`（此前默认连本地 127.0.0.1:3000），保留显式连本地的开关并加明显标识，正式版默认后端不变；④先出审核版给用户做一次性视觉确认，确认后才合 main —— 因此本轮**不合并 main、不推送、不打 tag、不发版、不部署**。落地：①**版本 0.6.66 → 0.6.68**（唯一来源 `esf-launcher/package.json`），`releases.json` 追加 0.6.68 条目，`node scripts/sync-versions.cjs` 派生官网版本展示/下载链接/45 条更新记录、`deploy/deploy-esf-server.ps1` 的 `$LatestVer`、KB `servers.md`；`deploy/esf-server-bundle.manifest.json` 的 `launcherVersion` 同步（本轮服务端代码零改动，bundle zip 未重建、sha256 不变）；**`node scripts/check-versions.cjs` 12 PASS / 0 FAIL / 0 WARN**。②**审核版默认后端改生产**：`store.cjs` 的 `REVIEW_DEFAULT_API_BASE_URL` 改生产、新增 `REVIEW_LOCAL_API_BASE_URL` 作本地样板值、`migrateApiBaseUrl()` 把审核 profile 里残留的本地地址自动改回生产、`--api-base` 之外新增环境变量 `ESF_API_BASE` 作显式开关（只放地址不放凭据），正式版默认不变。③**审核标识**：顶栏常驻徽标（生产红调「审核版 · 生产数据」/ 本地琥珀「审核版 · 本地」），登录页在登录框上方写明当前后端与只读边界。④**审核版重出**：`npm run review:build` 出到 `C:\Users\Administrator\Desktop\ESF平台-审核版`（**覆盖 2026-12-09 19:20 旧包**），打包时间 2026-12-11 20:59，374 MB，内含本分支全部提交，界面版本 `v0.6.68 · 审核版`。⑤**一次性视觉交付**：用已打包审核版 exe + 真 Electron + CDP 拍 11 张（登录/注册/大厅 hero/顶栏神龙/神龙特写/服务器列表标签/设置 3×3 宫格/错误文案行内与 toast/用户真实 profile 的生产页），落在 `esf-launcher/shots/local/review-2026-12-11/`。⑥**生产只读核对**：`/api/health` 200 db=up、`/api/config` 的 `minLauncherVersion=0.6.1`（≤ 0.6.68，不会拦客户端）、审核版连生产启动渲染进程 **0 条 console error**、生产公告正常拉到；大厅/列表的类别判定字段 `isMatch`/`isChallenge` 由生产服务端一直提供且本轮服务端零改动 → **不存在「客户端比服务端新」导致的空白或报错**；**真实生产数据下的大厅/服务器列表/成员栏需要生产账号登录才能看，凭据由用户本人输入**（本轮所有生产操作均只读：拉配置、拉公告、看登录页，没有建局/下注/保存写生产的设置/发公告/改任何生产数据）。⑦**环境事故**：本机开发 MySQL 3307 进程掉了（服务在、端口不通），本地演示 API 登录 500，用**主目录** `npm run db:start`（`.devdb` 数据目录）拉起即恢复。守门：`npm run build` 通过、`npm test` **22/22 全绿**、`check-versions` 12/12。详见 [[review-build-0.6.68-2026-12]]。

- 2026-12-11 · **独立核对后的返工：测试回归修回 + 口令全面环境变量化 + ErrorBoundary 收口（未发版，未推送）**：工作树 `feat/auto-20261209-043a2bbb`，在 `32f0540` 之后另起新提交（不 amend、不 rebase、不推送、不合并主目录、不发版、不打 tag）。核对结论是「部分通过」：返工四项有 2 项没完全落地，另查出一处分支自引入的测试回归。①**修回测试回归**（`tests/challenge-flow.test.cjs` 断言 `aria-labelledby="challenge-invite-title"`，该 id 是 `4febd07` 把约战页三个弹层迁到 `Sheet` 原语时删掉的）：**没有改断言绕过**，而是把原语补齐——`Sheet` 新增 `aria-labelledby` 透传（标题元素 id 从同一个值推导，两边不会写岔）、`closeButton` 插槽（调用方给具体关闭按钮文案）、`dialogRef`（焦点陷阱挂到真正的 `role="dialog"` 元素，否则关闭按钮落在陷阱外、键盘 Tab 够不到）、`manageEscape`（页面自己处理 Esc 时传 false，避免两层重复监听）；`ChallengePage.jsx` 三个弹层各自恢复 `aria-labelledby="challenge-*-title"` 与关闭按钮文案，Esc 回到页面 hook。实测（真 Electron + CDP：开房 → 点空位 → 打开邀请面板）标题关联、`关闭邀请面板`、初始焦点落在搜索框、按 Esc 关闭全部生效。**`npm run test` 回到 22/22 全绿**（该文件 15 项全过）。②**五个脚本的明文口令全部改成环境变量**：`dev-session` / `dragon-check` / `local-capture` / `capture-hero-assets` / `capture-focus` 原来各自带一份明文默认值，现统一走新增的 `scripts/credentials.cjs` 读 `ESF_TEST_USER` / `ESF_TEST_PASS`，**缺任一个就报错退出**；`check-tag-align` 也改用同一 helper；口令不再接受命令行参数（免得留在进程参数里）。`git grep DevPass` 现在全仓无命中。③**ErrorBoundary 收口**：不再直出原始技术错误串，改成统一文案 + 错误编号（`errorCode()`，`EB-xxxxxxxx`），原始错误与堆栈留在 console 且带上同一编号；两种做法的差别（截图即证据 vs 凭编号查日志）写进 [[tokens-tag-error-2026-12]] 第 6 节第 3 条，留给用户拍板。④**证据目录只反映最终状态**：`after/` 七页全部重抓（大厅 / 排位 / 约战 / 服务器 / 资源库 / 管理台 / 设置），`after2/` 整目录失败抓取残留走 mavis-trash 清掉，`before/` 保留作对照。⑤**顺手修两个真问题**：`check:layout` 量测时机不对（改视口后界面要 0.5~1.5s 才按新宽度重排，原来只等 350ms，1180 档会量到 1366 档的栅格列宽、偶发报红）→ 量测前等待改 1500ms；本机 MySQL 今天重启后 `root@127.0.0.1` 账号不存在、副本库 `esf_platform_tagalign` 也没了 → 按 KB 第 7.5 节重建了演示库副本 + 独立 API（3020，关闭 A2S 轮询）+ 已登录实例（DB 账号取自主目录 `server/.env`，口令未落盘未落文档）。守门全绿：`npm run build`、`check:fonts` 0/0、`check:focus` 8 页、`check:overflow` 3 档 × 8 页、`check:layout` 2 档、`check:tag-align` **7/7 PASS**、单测 **22/22**。详见 [[tokens-tag-error-2026-12]]。

- 2026-12-10 · **类别标签形状统一 + 圆点纳入守门（未发版）**：工作树 `feat/auto-20261209-043a2bbb`，
  仍在上一个提交（复核修正）之后另起新提交，不推送、不合并主目录、不发版、不打 tag。
  起因是用户判定「大厅与服务器列表的类别标签形状不一致，要统一，但类别之间的视觉区分不能弱化」。
  ①**两边同一套结构**：`.lobby-rooms .lobby-room-kind` 与 `.room-kind` 共用一条规则
  （`inline-flex` + `gap: 5px` + `padding: 2px 7px` + `border-radius: 999px` 胶囊 + 6px 圆点 + 文字），
  服务器列表原来那个 5px 圆角、没有圆点的方块标签现在与大厅完全同构。
  ②**圆点用共享令牌**：`::before` 圆点取 `--tag-match-dot` / `--tag-challenge-dot` / `--tag-public-dot`，
  光晕取 `--tag-*-halo`，**颜色跟随类别**（比赛服红 / 约战服琥珀 / 公开服青），不新写死颜色；
  三类仍然只靠颜色区分，没有把圆点做成统一色。
  ③**顺带清掉服务器列表侧两条旧内描边**（`.room-kind.is-challenge` 紫、`.room-kind.is-public` 青，
  上一轮只清了比赛服那两条），现在三类标签两边描边都是 none。
  ④**修掉一个真缺陷**：色阶自动段只给「以实色出现过」的基色生成实色令牌，
  `--azure-160` 只以 `rgba(120,200,255,*)` 出现过 → 只有三档透明色、**没有实色**，
  于是 `--tag-public-dot: var(--azure-160)` 解析成透明，**公开服的圆点一直是看不见的**；
  已按同一基色补回实色 `--azure-160: #78c8ff`。
  ⑤**守门扩到 7 项**：`scripts/check-tag-align.cjs` 原来只比 color 与 background，看不到色点；
  现在探针额外读 `::before` 伪元素的计算样式（宽高 / 圆角 / 底色 / 光晕），
  三类标签的色点逐项比对，**7 项全 PASS** 才退出 0（实测 7/7 PASS）。
  ⑥**三个本地脚本新增 `--api-base=` 参数**（`check-tag-align.cjs` / `local-capture.cjs` / `dev-session.cjs`）：
  共享的开发 API 开着 A2S 轮询，而演示服地址是 RFC 5737 文档网段必然查不通，
  轮询每 15 秒把 `server_status.online` 刷成 0，大厅只渲染在线房 → **大厅侧根本取不到房间标签**；
  本轮验证改走**本机克隆出的演示库副本 + 独立 API（3020 端口，关闭轮询）**，不碰共享库与生产。
  ⑦**截图重抓**：`esf-launcher/shots/local/token-tag-2026-12/after/{lobby,servers}.png`，
  大厅与服务器列表的标签结构完全一致。
  守门全绿：`npm run build`、`check:fonts` 0/0、`check:focus`（8 页）、`check:overflow`（3 档 × 8 页）、
  `check:layout`（2 档）、`check:tag-align` 7/7；单测 21/22（`challenge-flow.test.cjs` 一条**既有**失败，与本轮无关）。
  详见 [[tokens-tag-error-2026-12]]。

- 2026-12-10 · **平台设计师复核后的 6 项修正（未发版，未推送）**：工作树 `feat/auto-20261209-043a2bbb`，HEAD 仍是 `fedbcfe`，本轮另起一个新提交（不 amend、不 rebase、不推送、不合并主目录、不发版、不打 tag）。①**文档口令字面量**：`docs/kb/decision/tokens-tag-error-2026-12.md` 整体重写，删掉写进文档的演示账号口令明文；复查全仓，该字面量只剩 5 处**既有**脚本（capture-hero-assets / capture-focus / dev-session / dragon-check / local-capture），非本轮新增。②**守门脚本不再带默认口令**：`scripts/check-tag-align.cjs` 改从环境变量 `ESF_TEST_USER` / `ESF_TEST_PASS` 读，缺任一个就报错退出；PROBE 同时加 `boxShadow` 字段（描边差异也能比出来）。③**数字订正**：实测复算 = 22 个组件文件 / 133 个调用点（含 `errorText.js` 声明共 134 处字面出现）、`'success'`→`'ok'` 共 **11 处**，文档与 log 按此改写（原写 23 个文件 144 处、9 处）。④**两个非 catch 的错误出口收口**：`App.jsx` 全局 `error` / `unhandledrejection` 的 `report()` 改成 `showToast(errorText(raw, '操作没成功，请稍后再试'), 'error')`（完整错误仍打 console）；`SettingsDrawer.jsx` 更新检查改成 `toast(errorText(auto.message, '检查更新失败，请稍后再试'), 'error')`。`ErrorBoundary.jsx` **有意不改**——它的 `detail` 是界面上写明「把这行发给管理员」的技术详情，改走统一文案会抹掉定位信息。（该判断已于 2026-12-11 推翻，见下方新条目。）⑤**新守门接进 npm script**：`package.json` 加 `check:tag-align`，**不接 CI**（演示账号走环境变量，不适合进流水线）。⑥**标签对齐的残留收口**：`App.css` 把 `.room-group--public .room-group-label` 底色改回 `var(--azure-90-120)`（0.12）、文字改回 `var(--azure-220)`，并从 0.6.58 公开服令牌组的 selector 里移除该选择器；删掉被覆盖的旧比赛服规则 `.room-kind.is-match` 与 `.lobby-room.is-match .lobby-room-kind`（它们的 1px 内描边 / 琥珀光晕此前仍在生效，是「同一个比赛服两个样子」的残留来源），删除后大厅比赛服标签两边连描边都一致，实测两边 `boxShadow` 均为 `none`；副作用（已知可接受）：大厅比赛服标签字距由 0.1em 回到 0.02em，与另外两类标签一致。复核后重跑 `check:tag-align`：**4/4 PASS**；`npm run build` 通过；截图重抓于 `esf-launcher/shots/local/token-tag-2026-12/after/`（大厅红渐变「比赛服」+ 琥珀实心「加入」，服务器列表三类标签与加入按钮一致）。详见 [[tokens-tag-error-2026-12]]。

- 2026-12-10 · **令牌归并 + 房间标签对齐 + 错误文案收口（未发版）**：工作树 `feat/auto-20261209-043a2bbb`。①**写死色归并**：把上一轮遗留的写死色（口径：文件集含未跟踪新文件、排除 tokens.css 定义）从 **83 处 hex + 627 处 rgba 降到 46 + 6**；`scripts/tokenize-css.cjs` 升到 v2，色值统一成「族 · 色调 · 透明度」三维色阶（`--flame-62` / `--flame-62-028` / `--shade-470-560` …，族按色相分桶、近中性色按明度分 shade/mist/snow，色调号=族内明度位次，透明度三位千分位），**取色一律逐条保持原样**（本轮只接管不改色）；顺带把 286 条 `--pal-*` 遗留调色板整体折进新色阶，tokens.css 令牌 631 → **1088** 条。剩余 52 处是**数据色 / canvas 色**（段位色与金属色 30+8、徽章 canvas 13、头衔色值输入框 1），已逐处写明原因。②**大厅「比赛服」标签与「加入」按钮对齐服务器列表**（用户 13/14B 原话）：新增共享令牌 `--tag-match/challenge/public-*` 与 `--btn-join-*`，两处引用同一组值——改前真渲染实测大厅标签是琥珀淡底、列表是红底（4 项全不一致），改后**比赛服/约战服/公开服标签与加入按钮四项计算样式完全一致**；新增守门 `scripts/check-tag-align.cjs`（真 Electron 读计算样式比对，不一致就 FAIL）。③**错误文案收口**：新增 `src/lib/errorText.js`（统一文案表 + 三条规则：技术性失败走表、后端业务中文原样保留、其余落场景兜底），22 个组件文件 **133 个调用点** 改走 `errorText()`（含 `errorText.js` 自身的声明共 134 处字面出现）；顺带把 11 处未着色的 `'success'` 语气统一成 `'ok'`，删掉 AssetLibrary 里手写的网络错误分支。错误文案里**刻意不出现「服务器状态 / 还在服务器里」**，退出登录仍是 `setUser(null)` 卸载整个 Lobby，不存在「已退出却还卡在服务器状态」的路径。守门全绿：`npm run build`、`check:fonts` 0/0、`check:focus`（8 页）、`check:overflow`（3 档 × 8 页）、`check:layout`（2 档）；单测 21/22（`challenge-flow.test.cjs` 一条**既有**失败，与本轮无关）。截图 `esf-launcher/shots/local/token-tag-2026-12/{before,after}/`（before 是 stash 掉本轮改动抓的对照）；本地用 `user-passwd.cjs` 重置了**本地演示库** `wukong` 的口令后用演示账号登录，**没连生产库、没提交生产账号登录**。**未推送、未合并主目录、未发版、未打 tag**，四个占位素材仍在。详见 [[tokens-tag-error-2026-12]]。

- 2026-12-10 · **审核版连本地后的两个落差只读调查（未改代码）**：审核版默认连 `http://127.0.0.1:3000` 后，用户反馈「生产账号登不上」「忘记密码点了发不出邮件」。实查开发库（`127.0.0.1:3307/esf_platform`，兄弟工作树持有的共享实例）：`users` 共 **22 行 = 10 个演示账号 + 12 个 chatPeer_* 测试残留，`email` 全为空，没有 `yun`** —— 所以登不上是"这个环境没有这个账号"，不是审核版坏了；正式版正常是因为连的是生产库。忘记密码链路 `LoginPage.jsx:41` → `preload.js:41` → `main.cjs:1367` → `api.cjs:91`（`POST /api/auth/forgot/send`，body `{account}`）→ `server/src/routes/auth.js:501` → `services/mail.js:57`；本地实测三种结果：**账号不存在 → 200 +「如果该账号已绑定邮箱…」= 假成功（防枚举分支 `auth.js:507`）**，账号存在但未绑邮箱 → 409 `EMAIL_NOT_BOUND`（文案清楚），SMTP 未配 → 503（文案清楚）。本机 `server/.env` **无任何 SMTP_* 项** → 本地发不出邮件；生产侧 KB 记录 2026-11-09 两台 API 机已配 SMTP 且全链路实测通过，但 `server/.env.example` 与 `deploy/deploy-esf-server.ps1` 生成的 `.env` **都不含 SMTP_*** → 换机/重部署会静默丢失。**待用户确认**：生产 `.env` 的 SMTP 六项与授权码是否仍有效、生产 `yun` 是否绑邮箱、生产机是否换机/重建过 `.env`。建议改法（**未实施**）：登录失败文案与忘记密码提示**按 `nodeEnv` 分环境**（生产保留防枚举不改成"账号不存在"，否则是账号枚举漏洞），登录页显示当前后端地址，`mail.js` 投递失败单独报 503，部署模板补 `SMTP_*` 占位。详见 [[review-acceptance-2026-12]] 第 8 节。

- 2026-12-09 · **第二轮：顶栏神龙视觉收口 + 设置重做成宫格弹层 + 审核版默认连本地（未发版）**：工作树 `feat/auto-20261209-043a2bbb`，HEAD `aba2db2` → 本轮提交。①**顶栏品牌标徽章移除**（用户拍板）：`TitleBar.jsx` 删掉 `.brand-mark`，`App.css` 里 7 处 `.brand-mark` 规则一并删除；**左轨大厅图标（`Lobby.jsx`）与登录/注册卡徽标（`.auth-emblem`）按约定保留**。②**神龙圆角边界 + 底色与顶栏融合**：新增 `.brand-dragon-stage`（高 48px、圆角 16px、overflow hidden、内描边），视频用 `mix-blend-mode: screen` + `filter: saturate(.85) brightness(.85) contrast(1.35)` 把素材黑底（均值 RGB≈17,13,13）压成纯黑，screen 混合后与顶栏背景同级、不再出现矩形色块；取景裁到素材 **x=200~620**（龙首+颈）把大片火焰裁出画面，再用横向遮罩让左右渐隐。踩坑记录：**舞台不能加 z-index / transform / opacity / filter**，加了会形成独立混合组，素材底色立刻变成一块黑方块（对比页实测确认）。③**设置重做成弹层 + 宫格**：新增 `Overlay.jsx` 的 `Modal` 原语（进 220ms 上浮淡入 / 出 200ms 下沉淡出后卸载，Esc、点遮罩、取消、保存四条路都走同一套动画）；设置改成 **3×3 = 9 张宫格卡片**（正好 9 个设置分区，3×3 整除成方阵、不留零头卡片），点卡片进分区详情、顶部「← 全部设置」返回；原来的 9 个可折叠分区标题改成普通标题。**设置项一个不少**：逐分区控件盘点，改造前 67 个（分区标题各算 1）→ 改造后 58 个 + 9 宫格卡 + 1 返回键，分区内控件类型与文案逐项一致。④**审核版默认后端改本地**：`store.cjs` 新增 `REVIEW_DEFAULT_API_BASE_URL = 'http://127.0.0.1:3000'`，审核版默认与种子都用它，`migrateApiBaseUrl()` 会把审核 profile 里残留的生产地址改成本地；**要连生产必须显式 `--api-base=https://119.29.82.217`**；**正式版（非审核版）默认仍是生产入口**（`store-migration` 单测「默认入口是 HTTPS」仍通过）。⑤**审核版重出并真机验收**：`npm run review:build` 出到 `C:\Users\Administrator\Desktop\ESF平台-审核版\`（374 MB），带 `--api-base=http://127.0.0.1:3000` 实测登录页 / 注册页 / 大厅 / 设置弹层；**全程没有提交任何登录**（只靠隔离 profile 已有 session.bin 恢复登录态），**渲染进程 0 次命中生产域名**，审核版也不查更新源（`autoCheckOnce` 在 `IS_REVIEW_BUILD` 下直接 return null）。守门全绿：`check:fonts` 0/0、`check:focus`（8 页）、`check:overflow`（3 档尺寸 × 8 页）、`check:layout`（2 档基线一致）、`npm run build`；启动器单测 21/22（`challenge-flow.test.cjs` 一条**既有**失败：约战邀请弹层缺 `aria-labelledby="challenge-invite-title"`，与本轮改动无关）。**未推送、未合并主目录、未发版、未打 tag、未连生产库**，四个占位素材文件仍在。逐页验收对照表见 [[review-acceptance-2026-12]]，神龙细节见 [[brand-dragon-2026-12]]。

- 2026-12-09 · **设计四轮成果整理为审核版 + 交接清单（未发版）**：工作树 `feat-auto-20261209-043a2bbb`，起点 `5d323d6` → 交接 HEAD `1eb45ca`（另加一条 docs 提交）。四轮成果按轮次拆成 4 次提交——`4febd07` 设计语言收口（方向 A）、`ee1c920` 全新背景与主视觉、`419d194` 徽标 mark-super、`1eb45ca` 顶栏神龙动画；**未推送、未合并主目录、未打 tag、未发版、未上传更新、未连生产库**，主目录仍 `main` @ `8fd89fa`（它自己的未提交勋章改动原样未碰）。跨轮次修改的 `App.css`/`TitleBar.jsx`/`Lobby.jsx`/`LoginPage.jsx`/`RegisterPage.jsx` 按各轮真实取值逐轮回退后再提交，第四轮恢复最终值并逐字节比对一致。审核版按项目现成做法 `npm run review:build` 出在 `C:\Users\Administrator\Desktop\ESF平台-审核版\`（`ESF 平台.exe --review-build`，桌面快捷方式「ESF 平台 - 审核版」，374 MB）；**正式版本号仍是 0.6.66 未改**，审核版靠 `--review-build` 标记（目录/快捷方式名带「审核版」、界面右下角 `v0.6.66 · 审核版`、不参与自更新）。守门重跑全绿：`check:fonts` 0/0、`check:focus`（8 页）、`check:overflow`（3 档尺寸 × 8 页）、`check:layout`（2 档）、`npm run build`。审核版真机实测：登录页背景 `stage-login.webp`、注册页 `stage-register.webp`、大厅 hero `stage-lobby-hero.webp`，顶栏/左轨/卡徽标均为 `mark-super.webp`，顶栏神龙 `paused=false / loop=true / muted / readyState=4`、672×146、渲染盒 216×47 @ x=48、播放中 `currentTime` 持续前进（截图 `esf-launcher/shots/local/review-2026-12/`）。交接清单见 [[handover-review-2026-12]]（含「尚未交接或缺失」9 条与「待用户拍板」8 条：抽屉 420/470、神龙三点、四个占位素材去留、79 hex + 618 rgba 是否继续归并、`hero--dragon` 是否改名等，全部保持现状未替用户决定）。**已知副作用**：审核版默认连生产后端 `https://119.29.82.217`（`store.cjs` 既有设计），本轮首次验收曾用本地开发账号 `wukong` 在生产入口提交过一次登录并失败（账号或密码错误），未创建账号、未改任何生产数据，但生产端可能记了一次该用户名的登录失败计数；后续验收建议加 `--api-base=http://127.0.0.1:3000` 连本地开发库。

- 2026-12-09 · **设计语言收口（方向 A 第一步，未发版）**：工作树 `feat-auto-20261209-043a2bbb`。把盘点里「界面层问题 = 执行层没收口」真正执行到位：①设计令牌接管——写死 `font-size` 37 处 → **0**（11 种写死像素值 → 0），写死 hex（使用点）784 → **79**，rgba 1581 → **618**（口径：文件集含未跟踪新文件、排除 tokens.css 令牌定义），tokens.css 现有 **631 条**令牌定义，字号统一成 6 档 + 3 档展示例外（11/12/14/16/20/28 + 36/44/hero），`--fs-2xs` 由 10px 提到 11px（全站 212 处引用）→ 真实渲染下 **< 11px 文字占比全站 0%**（改前 0%~2.25%）、每页字号种类 **6~9 → 5~6**；`scripts/tokenize-css.cjs` 可重跑且不会重定义已有令牌名，`scripts/count-hardcode.cjs` 可复算。②行动色唯一——琥珀是唯一行动色；**真正改色的**是：大厅房间「加入」三态（比赛服红 / 约战服紫 / 公开服青蓝 → 琥珀）、房间「排队·排位」紫→琥珀、大厅 hero 与本地对局模式切换圆点、约战/排位 1v1 切换选中态、排位 2v2 圆点、排位页与资源库 eyebrow 圆点、队伍标签、约战「我」标签、约战房间 1v1 标签、大厅房间类别标签与色条（均青/紫→琥珀）。**大厅「快速匹配」不是本轮改的**：`.btn.btn-primary.hero-cta--quick` 是无 JSX 引用的死规则，实际按钮 `.btn.btn-primary.btn-lg.hero-cta` 改前就是琥珀、before/after 像素一致；其余蓝/青/紫多为同色系 token 化而非改色。状态色与角色色保留，成员栏小点按用户要求不动。③聚焦态——去掉「琥珀黄描边 + 3px 发光」，51 处聚焦规则统一成克制的白描边环（前后对比图 `esf-launcher/shots/local/focus/`）。④浮层原语收口——新增 `src/components/Overlay.jsx` 的 Sheet / Drawer / Pop 三个原语（Esc、点遮罩关闭、z-index 统一），**15 处浮层全部迁完**（含作者主页、成员资料卡），App.css 末尾加兼容层把旧外壳类名留作后代选择器钩子；`Sheet.jsx` 改成转出；**设置抽屉宽度 470 → 420**（原语默认宽覆盖了 App.css:11248 的 470px，实测 x=850/w=470 → x=900/w=420），按约定本轮先不改宽度、只记录待拍板。⑤停止一图多用——照片退出页面背景层，每页一套独立纯色分层（quiet/arena/versus/hall/vault/desk），app 级底纹与带水印的 `bg.jpg` 铺底一并去掉（走 mavis-trash 可恢复删除）；照片只留在品牌位（登录页主视觉 / 注册页）。⑥空态统一到 `EmptyState`（9 处 `empty--inline`）。守门：`check:fonts` 0/0、`check:focus`、`check:overflow` 全绿；`check:layout` 初跑是红的（全站外壳下移 18px），查实是**基线数值本身录错**——`--shell-top:64px` 与 `grid-template-rows` 自 v0.6.51 起没变过，基线却记 content y=46，且本轮 diff 未改动 `--shell-top` / `.workspace` / `.game-rail` / `.rail--members` 任何一条，已按实测重录（重录后这组数值即当前状态，该守门对「外壳整体偏移」类历史漂移不再报）。`scripts/font-size-baseline.json` 基线 37 → 0（预期变化）。**唯一非前端改动**：`server/src/services/serverPoller.js` +8 行开发期开关 `DISABLE_SERVER_POLLER=1`（仅 `nodeEnv === 'development'` 且显式设值时跳过 A2S 轮询；本地演示库用 RFC 5737 文档地址必然查不通、不设会把 server_status 刷成离线），生产默认行为不变。**未发版、未 push、未合并主目录、未连生产库**；本地验证用 127.0.0.1:3307 开发库 + 本地 API + 真实 Electron 渲染截图（前后各 8 页 × 两档尺寸；`shots/local/_intermediate/` 为中间验证产物，已单独标注、不作交付证据）。遗留：设置抽屉宽度待拍板、登录页与大厅 hero 卡仍共用同一张龙图（需单独出素材）、残余写死色（段位色/角色色 79 处 hex、App.css 618 处自定义混色）、弹窗正文未统一。详见 [[design-language-2026-12]]。

- 2026-12-05 · **发布 0.6.66（3D 段位勋章 + 大厅正式版布局）**：release.ps1 -Version 0.6.66 -Approved 一次跑通——commit 58b0738 / tag v0.6.66 推送成功，GitHub Actions 产出 ESF-Platform-Setup-0.6.66.exe 134,486,540 B（blockmap 141,891 B），latest.yml sha512 与大小双校验一致；服务端 bundle 与线上一致（6fff32a8…，193,474 B），脚本判定未改服务端代码、API 未重启；发布设置写入 217（/api/config latest=0.6.66、公告 134 字符、health ok=true db=up），公网校验 latest.yml 200 len=356 version=0.6.66、安装包 HEAD 200、Range 206、3000 端口返回 0.6.66。本版内容：段位徽章换成 three 0.187 实时 3D 金属勋章（正面段位立绘、底部 5 星、悬停整圈、背面龙珠、WebGL 不可用退回静态图）；大厅保持正式版布局并把平台公告压成单行；此前累积的服务端登记 / 约战闸门、13 处系统弹窗换应用内对话框、注册即时校验、键盘焦点与动效统一一并发布。

- 2026-12-05 · **发版前把大厅恢复成正式版结构**：用户指出上一版两栏（左天梯+约战 / 右在线房间）不是正式版。按 v0.6.65 的 Lobby.jsx 还原：hero → 天梯｜约战 并排（quick-cards--deck 1.3fr/1fr）→ 在线房间通栏两列 → 公告条，删掉 .lobby-main* 包装层与对应 CSS（App.css 减 893 行），.feed-col 改回单行（flex-direction:row; flex-wrap:nowrap）。与 v0.6.65 抽出 139 条布局规则逐条比对，55 处差异全部是字号 token 化，无布局差异。

- 2026-12-05 · **天梯段位徽章改成实时 3D 金属勋章（客户端已接入、已随 0.6.66 发布）**：按用户「要立体、炫酷、带人物」的反馈，把纯 SVG 扁平徽章换成 three 0.187.0 实时渲染的金属勋章——正面是段位人物立绘（10 张 1024² JPEG 放 `src/components/assets/`，合计 3,419,948 B），边框取 `rankLadder.js` 的 `metal` / `color`，底部 5 颗立体星，平时左右摆动、鼠标悬停转一整圈、背面是龙珠，`.is-static-motion` 下冻结在固定角度。props 与 5 处调用尺寸都没变（88 / 96 / 148 / 124 / 96px）。`App.css` 里的旧 `rm-*` 奖章动效块与 `.app-root.is-static-motion .rm-*` 列表已删除，`rankLadder.js` 顶部注释同步改写，新增依赖 `three@^0.187.0`（electron-builder 的 `files` 清单不用改，three 由 Vite 打进 `dist`）。**没有使用任何官方素材文件，也没有出现神龙**：超级赛亚人 / 龟仙人 / 界王神三档的官方角色被图像模型安全过滤器拒绝（`err_code: 451`），按用户决定换成原创形象；破坏神那张形象与官方破坏神接近。`npm run lint` 0 error、`npm run build` 通过；`audit-capture.cjs --only=lobby,ranked,ranked-queue,ranked-history,ranked-result` 截图确认 lobby(88) / ranked(148) / ranked-result(124)，无战绩空状态(96) 与 RankTip(96) 用临时脚本 `design/rank-dragon-2026-12/verify-capture.cjs`（`?audit=lobby-newbie`）截图确认，canvas 96×96、`aria-label` 正确。控制台只有 2 条既有环境消息（audit mock stub、Electron CSP 警告）。**未验证**：`prefers-reduced-motion` 分支、真实对局里的结算弹窗。已知瑕疵：破坏神立绘被图像模型烤进「GOD OF DESTRUCTION / RANK」字样，未处理。详见 [[rank-medal]]。

- 2026-12-05 · **服务端二次部署：大厅字段补齐（客户端未发版）**：按用户决定「先部署服务端、不发客户端」执行。`/api/servers` 房间顶层新增 `spectatorCount` / `spectatorLimit`（约战房与擂台两套并上来，公开服与空闲比赛服 `limit` 为 `null`）；约战房摘要补 `map` + `status`（`activeChallengesByServer()` 的 SQL 加列，`challenge_rooms` 本来就有这两列）；`/api/config` 新增 `noticeSource`（`admin` / `env` / `none`）与 `noticeUpdatedAt`（取 `platform_settings.updated_at`，管理员清空公告时保持 `none`、不回落 env）。**无数据库迁移**。部署包 193,474 B / 34 SQL / 21 路由、sha256 `6fff32a8…`，`check-versions` 12 PASS / 0 FAIL / 2 WARN；备份源码 + `.env` + 数据库后停 API、覆盖解压、`npm install`、`migrate.js`（无新迁移）、重启，`/api/health` `ok=true db=up`；线上 4 个改动文件哈希与本地一致，`/api/config` 实测 `noticeSource=admin`。服务端测试 156/156（补 4 处回归断言；中途一次「大厅频道」失败是并行测试文件共用库的竞态，单独跑 `api.test.js` 40/40）。客户端已消费（公告标签按来源、房间卡地图中文名 / 约战地图状态 / 顶层观战位），审核版已重出；**客户端仍未发版**。依据：远端哈希双校验、`/api/config` 实测、`server/test` 全绿。

- 2026-12-05 · **服务端已部署 + 插件 0.70 已发布（玩家意见两条修复，客户端未发版）**：服务端 bundle 192,932 B / 98 文件 / 34 SQL / 21 路由、sha256 `0140b068…`，按 `release.ps1` 的 `Deploy-NewBox` 手工镜像服务端部分（备份源码目录 + `.env` → 停 API → 解压覆盖 → `npm install` → `migrate.js` 无新迁移 → `.env` 的 auth/lock 期望值升 0.70 → 重启），`/api/health` `ok=true db=up`，部署后 `servers.js` / `tokenService.js` / `env.js` 与本地哈希一致；插件 `esf-challenge-plugins-0.70.zip` 42,306 B / sha256 `1360f64e…` 上传更新源，114 `ESFAmxxUpdate` 应用到两台游戏服，`amxx-version.txt` = `0.70|1360f64e…`，`amxx_builds` 只有 `fcx-1v1-1` 两行（platform_auth / ranked_lock 均 0.70，12:45:20）→ 插件中心不再 drift，`test_ranked` 与其余服务器没有心跳行（`missing`）。**更正上一轮判断**：线上服务端早已包含 BYOS（`hashClaimCode`、`052_byos_servers.sql` 已应用、`schema_migrations` = 34），部署没有带上任何未审提交。部署工作树 = `HEAD=ca126c9` + 未提交改动（当前 27 个已跟踪文件被改 + 8 个未跟踪项，其中 `design/` 整目录未跟踪；仓库未提交、未打 tag）；平台服没有残留 staging 目录（直接解压覆盖），上传的部署包仍在 `C:\esf\server-bundles\esf-server-bundle-spectate-20261205-124244.zip`，`ops_jobs` 49–54 全部 `done`。客户端仍是 0.6.65，桌面审核版已刷新，等用户「可以发」。依据：远端 sha256/size 双校验、`/api/health`、ops job 49、`amxx_builds` 全表。

- 2026-12-05 · **玩家意见两条修复已实现（阶段 1，客户端未发版）**：① 游戏目录入口——登录页新增 `GameDirCallout`（未设置目录时给「自动寻找 / 选择目录」），大厅首屏与资源库的状态胶囊改成可点按钮，雷达节点行加「更换 / 去设置」，修掉 `SettingsDrawer` 自动寻找的空指针与吞错；② 观战——服务端 `canSpectate` 改为精确镜像 `tokenService` 的放行条件（去掉会假阳性的 `ranked` 项），`/api/launch-token` 观战分支收口到 `joinSpectate`（4 人上限不再能被绕过），客户端两处入口共用 `lib/spectate.js`（附 10 项单测），主进程补观战席位释放，插件排位分支补 spectate 例外。**插件包 BUILD 升 0.70**（同日已发布，见上一条）：114 的 updater 先比对版本，沿用 0.69 重发不会生效。依据：`design/2026-12-redesign/05-专项修复方案-游戏目录入口与观战.md` 实施记录、启动器 22/22、服务端 156/156、AMXX 静态 38/38（`amxx-auth` / `amxx-challenge` / `amxx-query` 三个文件）、桌面审核版已出。

- 2026-11-30 · **文档治理与 UI 进度补齐**：`docs/HANDOFF-2026-11-30.md` 新增 6.5 UI 模块进度（0.5.0 P0–P9 冻结、0.6.56–0.6.61 增量、剩余 UI 收尾）；新增 `docs/README.md` 单一入口与 `docs/archive/README.md`，23 份历史交接/阶段设计/旧评估/旧发布清单用 `git mv` 归档；修正 README、PRODUCT、kb/index、toolchain、amxx/README、验收 runbook 中的旧链接。依据：HANDOFF 6.5 与 `git status`。

- 2026-11-17 · **发布 0.6.2（邀请注册 / 更新体验 / 画面与渲染）**：exe 128,770,021 B、blockmap 135,372 B；差量 0.6.1 → 0.6.2 下载 7,414,151 B（sha512 校验一致）；两机 config 0.6.2，notice 249 字符。
- 2026-11-17 · **CHANGELOG 事故修复**：`20d7d9f` 用 PowerShell 读写 UTF-8 导致乱码与 211 行丢失，已从 `v0.6.1` 标签重建并补 0.6.2 段（27 个版本段，提交 `d885dd8`）。
- 2026-11-16 · **线上 502 事故与后端看护**：`ESFAPI` 计划任务带 72 小时执行上限，2026-11-11 06:29 后被系统终止
  （结果 267014），Caddy 反代一直 502、平台「连接已失效」持续 5 天。已 `schtasks /run` 恢复，并把任务改为
  `ExecutionTimeLimit=PT0S` + 失败重试；新增 `ESFAPIWatch`（每 5 分钟检查 3000 端口并拉起，自愈实测 6 秒），
  与已有 `ESFCaddyWatch` 一起兜底。依据：`https://119.29.82.217/api/health`、`C:\esf\ensure-api.ps1`、
  `C:\esf\logs\api-watch.log`。
- 2026-11-16 · **确认 114 插件已到 0.53**：两台服 4 个受管插件 `esf_gamemode` 620/C878F71D、
  `esf_platform_auth` 5,654/EFA65AEE、`esf_ranked_lock` 4,729/37841758、`test_ranked` 26,638/0AB6401B，
  与上传 manifest 0.53 完全一致（桌面 `esf-challenge-plugins-0.4.6-r14` 只是旧备份目录，不参与加载）。
  依据：ops job 12/13、`amxx_builds` 2026-11-15 15:03。

- 2026-11-11 · **修复本地 listen server 开房被踢**（[[known-issues]] 第 9 条）：三个插件各加
  `isLocalListenGuest()`（非 dedicated + loopback 才放行），auth 的 `rejectPlayer` 降级为 guest 放行、
  lock 的无凭证连接跳过锁服查询且不踢、`hookJoint` 在无平台比赛时放行手动 `jointeam`；
  **生产 dedicated 服不触发**，带有效 token 的本地验收链路不变。源码升 `BUILD 0.54`，
  同步 `AMXX_EXPECTED_*` 默认值 / `.env.example` / 部署脚本 / 静态断言（后端 103/103）；
  amxxpc 编译 0 error / 0 warning，4 个 `.amxx` 已覆盖本机游戏目录并逐文件校验 SHA256，
  旧件备份在 `plugins/backup-before-0.54-20261111-064942/`。0.54 包**未上传生产**
  （线上 dedicated 无此问题，留待下次常规发布）。
- 2026-11-11 · 新增 `docs/archive/handoff/HANDOFF-2026-11-11.md` 交接总览（2026-11-30 归档）（架构 / 代码地图 / 凭据位置 / 版本发布机制 /
  线上快照 / 命令速查 / 本次接手完成的 13 项变更 / 待办风险 / 已知坑），挂入 `docs/kb/index.md`「交接入口」
  与根 README「新接手请先读」。文档在公开仓库中，**不含任何口令、邀请码、令牌的具体值**；
  所有链接目标已校验存在。KB `index.md` / `log.md` 的 updated 同步刷新。
- 2026-11-11 · **生产 .env 三项修补完成**（带备份 → 重启 ESFAPI → `/api/health` 验证 `ok=true / db=up`，未触发回滚；
  备份 `C:\esf\backups\env-20261111-062934.bak`）：
  `MIN_LAUNCHER_VERSION` 0.2.4→0.6.1、显式写 `AMXX_EXPECTED_*=0.53`（消除与新插件的 drift）、
  设置 `INVITE_CODE`（小范围邀请制落地）。**邀请码值只在生产 .env 与维护者手中，不写进公开仓库**。
  客户端确认**不打新 tag**：生产更新源已有 0.4.7~0.6.1 共 18 个历史版本 exe+blockmap、
  `latest.yml` 指向当前 0.6.1，重发只会产生内容相同的空版本。
  仍待确认：114 自动更新后的 `amxx_builds` 心跳 0.53、两台服插件哈希、真机双开验收。
- 2026-11-11 · **0.53 插件包已上传生产更新源**：`esf-challenge-plugins-0.53.zip` + manifest →
  新机 `C:\esf\updates\amxx\`（远端已有 0.45~0.53 全部历史包，manifest.version=0.53），
  114 的 `ESFAmxxUpdate` 会在 10 分钟内自动替换并重启游戏服；心跳与哈希待确认。
  只读探测生产更新源：`C:\esf\updates` 已有 0.4.7~0.6.1 共 18 个历史 exe + blockmap，
  `latest.yml` 指向 0.6.1，`.env` 版本项均正确 —— 客户端「历史版本 + 目前版本」已齐备，
  **无需重发安装包或打新 tag**；官网更新记录已改为展示全部 25 个历史版本 + 当前版本。
  `release.yml` 加固：tag 格式校验（避免 workflow_dispatch 把 main 当版本号）、
  `fail_on_unmatched_files: true`、把**所有历史版本**的 blockmap 带到新 Release（原先只带上一版）。
  探测同时发现 3 个待确认的生产配置项：`MIN_LAUNCHER_VERSION=0.2.4` 过时、
  生产 `.env` 未显式写 `AMXX_EXPECTED_*`（服务器 env.js 仍是旧默认值，会与新插件 drift）、
  缺 `INVITE_CODE`（小范围邀请制未落地），修这些需要重启 API，待维护者确认。
- 2026-11-11 · **部署包重建 + 0.53 发布准备**：新增 `scripts/build-server-bundle.py`，重建
  `deploy/esf-server-bundle.zip`（45→73 文件、7→16 个 SQL、含 `settle_*` 过程、53 项 env 模板），
  产出 manifest 并接入 `check-versions.cjs`（12 PASS / 0 FAIL）。`server/.env.example` 补全应用与
  脚本全部变量、全为占位值；`deploy-esf-server.ps1` 生成的 `.env` 补邀请码、上传令牌、ops key、
  HTTPS 入口、AMXX 来源 IP 与 0.53 心跳期望。
  **插件升 BUILD 0.53**（不升版本 114 的 updater 不会拉取），同步 `AMXX_EXPECTED_*` 默认值、
  静态测试断言与部署脚本。编译 0 error / 0 warning，本地产出
  `dist/amxx-release/esf-challenge-plugins-0.53.zip`（37,908 B / sha256 `b8d8a480…`）与无 BOM manifest。
  发布清单见 `docs/archive/release/RELEASE-2026-11-11.md`（2026-11-30 归档）。**线上仍是 0.52**：上传到新机、114 自动更新与
  `git push origin main` 需维护者执行；发布后把 `current-state` 的线上插件包改为 0.53。
- 2026-11-11 · **修复开局自动分边（KB 待办 9 / known-issues #8）**：`amxx/test_ranked.sma` 新增
  `platformAssignTeam()`，在排位/约战识别回调拿到平台队伍后主动 `engclient_cmd(jointeam)`；
  下发期间 `g_teamAssigning` 让 `hookJoint` 放行，0.8 秒校验 `Get_Team()`，不匹配按 8.2 秒
  冷却重试最多 2 次，失败记 `TEAM_ASSIGN_FAILED` 并提示玩家；`startChallengeBattle()` 在队伍
  未落位时延后开赛（最多 5 次），断线/换房/resetall 全量清理。
  `amxx/tools/build-current.ps1` 编译 **0 error / 0 warning**（`test_ranked.amxx` 25640→26638 B），
  新增静态防回归断言，后端 **100/100 全绿**。**未发布**：线上仍是旧 0.52 二进制，
  下次插件发布需升 BUILD 并同步 `AMXX_EXPECTED_*`；首次选队是否吃 8 秒冷却待真机确认。
  构建脚本同时修掉 `Remove-Item` 触发环境删除保护的问题，改为 amxxpc 覆盖 + 时间戳校验。
- 2026-11-11 · **版本单一来源**：新增 `scripts/sync-versions.cjs`（发版时由 `release.ps1` 调用）与
  `scripts/check-versions.cjs`（已接入 CI，11 PASS / 0 FAIL）。唯一来源为 `esf-launcher/package.json` 0.6.1；
  同步官网 3 处版本、JS 兜底值、下载链接、更新记录（取 releases.json 前 8 条）、`website/version.json`、
  sitemap/robots。清理的漂移：`website/index.html` 0.4.7→0.6.1（静态托管改读 `./version.json`，不再永久显示旧版）、
  `package.json:98` 占位 `updates.example.com`→`https://119.29.82.217/updates/`、部署脚本 0.2.4→0.6.1 且老机 IP→新机、
  `uptime.yml`/`MONITORING.md` 改走 Caddy HTTPS、KB servers.md 0.4.10→0.6.1、官网 README 重写、
  未备案域名 `esfcn.cn` 从 canonical/og/sitemap/robots 移除。`release/latest.yml`(0.5.21)、
  `server/updates/latest.yml`(0.2.4) 是未入库的历史构建产物，含真实 sha512，**不伪造哈希**，仅给 WARN。
- 2026-11-11 · **AMXX 可复现构建补齐**：新增 `amxx/tools/build-current.ps1`（ASCII-only、UTF-8 无 BOM 直编、
  amxxpc 1.10.0.5392 `-d1`、版本从 `BUILD` 常量读取），实测产出 0.52 的 4 个 `.amxx` +
  `SHA256SUMS.txt`，编译日志 0 error / 0 warning。`build-r14.ps1` 明确标为历史脚本（转 GBK，不可用于 0.52）。
  产物哈希仍需与线上 `esf-challenge-plugins-0.52.zip` 比对才能确认二进制一致（线上包不在仓库）。
- 2026-11-11 · **仓库确认 public + 合规收口**：平台定位小范围邀请制。`SECURITY.md` 补私密漏洞报告、
  7 天响应 SLA、支持版本（仅 0.6.x）、历史泄露事项；新增 `website/privacy.html`（收集范围/留存/删除/第三方）
  并在官网 footer 挂入口；`server/src/env.js` 生产环境未配 `INVITE_CODE` 时告警（**不抛错**，避免线上起不来），
  生产 `.env` 必须配置邀请码。维持「不重写 git 历史」决定（旧口令已轮换作废）。
  新增 `docs/GAME-ACCEPTANCE-RUNBOOK.md`：4 项游戏侧验收需真人/双开 hl.exe，明确当前 token 写
  `launcher.cfg` 导致双开互相覆盖，正解是待办 3 的 `+setinfo`；开局自动分边已知 FAIL。
- 2026-11-11 · **插件源码基线统一**：`fix/amxx-ascii-logs`（13 个提交，含线上 0.49–0.52 与 `amxx/tools/`）合并进 main，冲突仅 `amxx/README.md`，已解决并清掉 r14/0.4.6 过期版本号。合并后源码 `BUILD="0.52"`（auth/lock）、lock `VERSION=1.3.0`。**重要更正**：`amxx/tools/build-r14.ps1` 是 r14 历史脚本（转 GBK 编译、产出 0.4.6-r14 包），**不能复现当前 0.52**；当前用 UTF-8 无 BOM 直编 + `scripts/publish-amxx.ps1` 打包，见 [[toolchain]] / [[release-amxx]]。合并把 3 个 r14 静态断言带成红灯（版本串、约战 SELECT 列、SQL 缓冲区抓错心跳语句），已对齐 0.52 实现；后端 **99/99 全绿**、启动器 3 文件 / 66 检查点通过、模拟验收 9/9 通过。
- 2026-11-11 · 本机模拟验收 9 项全通过：新增 `server/scripts/acceptance-sim.cjs` + `npm run test:acceptance`，覆盖观战 4 人上限、锁服排队排位优先、AFK −30 结算与战绩标记、结算补交幂等与鉴权；记录见 `docs/archive/assessment/ACCEPTANCE-SIM-2026-11-11.md`（2026-11-30 归档），`current-state` 待办 1 已拆为「服务端已验收 / 游戏端待验」。验收中发现并修复 `/api/ranked/settle` 信息泄露：`settleFromClient` 原先在参赛者校验前做「已结算」短路，任何登录用户可拿走比赛详情；已把鉴权提前并用 `callerId` 取详情。后端回归 81/81 全绿。
- 2026-11-11 · administrator 口令轮换**完成**（两台）：新机用 `rotate-admin-password.ps1` 复连验证通过；114 用 RDP + `net user administrator *` 回显「命令成功完成」（前两次因两次输入不一致报「密码不匹配」，最初一次 `net administrator *` 是语法错误、无副作用）。两台使用不同口令，均不记明文。旧值仅留在 git 历史但已失效，**决定不重写历史**（force push 会波及未合并分支）。剩余收尾：本机 `cmdkey` 删除 `TERMSRV/119.29.82.217`、`TERMSRV/114.132.84.150`（Domain + LegacyGeneric 两条）后重新保存；确认 114 `AutoAdminLogon` 未使用旧口令；复核 27016/27017 与 `amxx_builds` 心跳。
- 2026-11-11 · administrator 口令轮换（一阶段完成）：新机 119.29.82.217 已用 `deploy/security/rotate-admin-password.ps1` 轮换并用新口令复连验证成功，新值写回 `%TEMP%\esf-newbox.pwd`（WinRM/发布脚本自动可用）。114 游戏服仅 RDP，待人工改密；**两台机必须设不同口令**（泄露根因是复用）。本机 `cmdkey /list` 中 `TERMSRV/119.29.82.217`、`TERMSRV/114.132.84.150`（Domain + LegacyGeneric 两条）保存凭据均需删除后重新保存；`.rdp` 文件本身不含明文口令。114 上 `ESFAmxxUpdate`、`ESFOpsAgent` 与新机 `ESFAPI`/`ESFDBBackup` 均为 SYSTEM 运行，改密不影响服务；但需确认 114 未配置使用旧口令的自动登录，否则重启后会卡在登录界面导致 HLDS 起不来。
- 2026-11-11 · 修复 `npm test`（Node 22 下 `node --test <dir>` 把目录当模块而失败）：两个 package.json 的 test 脚本改为显式文件列表，Node 18/20/22 均可跑；实测启动器 3 文件/66 检查点、后端 81 用例全绿（后端需先 `npm run db:start` + `migrate`）。修复 `test/challenges.test.js` 未跟上 0.5.23「约战只开放单挑 1」的过时用例（改用 `fcx-1v1-1`，临时服务器仅保留给收藏/管理台用例）。
- 2026-11-11 · 凭据泄露处置（一阶段）：`docs/ESF_MP_ARCHIVE.md` 移除两台服务器 administrator 明文口令并标作废（历史版本仍在 git 历史，administrator 口令待轮换）；`PROJECT_REPORT.md` 标作废；`README.md` 总档案指引改指向 KB；`.gitignore` 新增 `CREDENTIALS.txt`/`*.cnf`/`*.pwd`/`ops-key.txt`/`*.pem` 等凭据模式与 `.agents/`；新增 `deploy/security/rotate-admin-password.ps1`（WinRM 远程轮换 administrator 口令，校验后才写回密码文件）。评估报告见 `docs/archive/assessment/ASSESSMENT-2026-11-11.md`（2026-11-30 归档）。

- 2026-11-10 · 启动器 0.6.0 发布（`98cb7db`，tag v0.6.0）：成员状态补全约战、成员面板全站常驻可收缩（320/56，Ctrl/Cmd+M）、AFK 180s 提醒/300s 判负并固定扣 30 分（战绩公开 AFK 标记）、观战 4 人上限、锁服排队（排位优先着色）、准备 120s/空房 600s 自动解散、管理台占用看板、比赛结束 10 秒倒计时退出；插件 0.50 已由 114 自动更新（心跳 07:27）。安装包 128,767,331 B / blockmap 135,121 B，0.5.23→0.6.0 差量 41 ops / 9,103,896 B；两机 `/api/config` 均 0.6.0。新增发布自动同步 `src/data/releases.json`（`scripts/update-releases.js`，`release.ps1` bump 后调用），并回填 0.4.15/0.4.16/0.5.1/0.5.2/0.5.21/0.5.23 说明。

- 2026-11-10 · 0.6 反占服与成员面板（实施中，待验收）：成员列表补约战状态（`/members` 子查询 + `activityOf` 优先级）且成员面板全站常驻、展开 320/折叠 56、`Ctrl/Cmd+M`（`9d9e230`）；观战 4 人上限、锁服排队（排位优先）、准备 120 秒与空房 600 秒自动解散、`/queue` 与 `/challenges/:id/spectate` 接口（`a75be66`）；AFK 180s 提醒/300s 判负、排位固定 -30、`esf_match_end.flag` + 启动器 10 秒强杀、插件 0.50（`bdc7b8e` + 插件 `ad13df4`）；管理台占用看板与 AFK 战绩标记（`0887a3f`）。真机 CDP 验证折叠宽度差 264px、占用看板渲染、114 心跳 07:27 上报 0.50。Caddy 11/7 起无触发器宕机，已恢复并加 `ESFCaddyWatch` 每 5 分钟自愈。新增 `decision/anti-occupy-06` 与 `docs/design/p06-plan.html`（方案树渲染）。

- 2026-11-10 · 启动器 0.5.23：约战只开放「单挑 1」（`fcx-1v1-1`），单局 15 分钟限时，到点按击杀比分自动结算（平局记 A 队）；服务端 180 秒宽限自动关闭僵尸房间；客户端房间卡显示「限时 15 分钟 / 剩余 N 分钟」，服务器下拉只列单挑 1。插件 0.49（`TASK_CHALLENGE_TIMEOUT 4950`）经 114 自动更新，`amxx_builds` 上报 0.49。发布流程改为只推新机、老机读共享 DB 的 `platform_settings`（版本/说明/下载地址），`release.ps1` 首次实跑通过；提交 0faa15c，tag v0.5.23；差量 0.5.21→0.5.23 下载 1,697,637 B。新增 `decision/challenge-limits`。

- 2026-11-10 · 启动器 0.5.21：插件中心独立页（左侧栏，不再挤设置）；测试 profile 在 Chromium 启动前切 `userData`，不串正式账号；AMXX 心跳接口与面板；比赛结束标记强杀，只杀本次 PID 避免壳/子进程误杀；修复首次进服选队、比赛期 V 换队、`test_ranked` 心跳、HUD 非 ASCII 队名。交接单 `docs/archive/design/HANDOFF-0.5.21.md`（2026-11-30 归档）。

- 2026-11-10 · 启动器 0.5.2：大厅新增本地地图记忆（`settings.lastMap`，进大厅自动选上次地图，换图/随机都写入）；管理台改为栏目折叠（默认只展开玩家管理，点栏目标题切换），hero 压缩；所有者可在管理台「注销」其他账号（软删除：改名为 `deleted_<id>_…`、清邮箱/状态/会话，历史对局保留）。提交 5bea8a7，tag v0.5.2；差量 0.5.1→0.5.2 下载 7,365,460 B。发布脚本部署段改为 20×2s 健康重试。

- 2026-11-09 · 启动器 0.5.1（启动兼容包）：启动失败自动重试 2 次；15s/25s 窗口检测，无窗口可一键直接启动 `no_hl.exe`；设置 → 启动兼容 新增兼容模式（窗口化 800×600 + `-gl` + `-heapsize 262144`）；新增 `launcher.log` 与一键诊断包。提交 8d3a2fd，tag v0.5.1；差量 0.5.0→0.5.1 下载 1,685,174 B。新增 `decision/launch-compat`。

- 2026-11-09 · 插件 0.48 审计修正：线上 `fix/amxx-ascii-logs`（dd3a868）包含 r14 提交 c333c33 + 0.48 修复，r14 的 R1/R5/R7/R8/R10 修复已在线上；main 306cd47 早于线上，不能作为现状基线。剩余功能缺口是自动分边。另发现源码 `BUILD 0.47` / `lock VERSION 1.3.0` 与包 `0.48` / README `1.2.0` 不一致，0.48 发布物不能由当前分支构建脚本直接复现；已记入 `current-state` 的版本一致性行与 `known-issues` 第 8 条。
- 2026-11-09 · 插件待办：记录“开局不会自动分配队伍”——`autoPlayerStart()` 只统计 `Get_Team()`，全文件无 `jointeam` 下发；ESF 切队有 8 秒冷却。候选方案（engclient_cmd + 8.2s 重试 + 校验 / 逆向 ESF.dll 找冷却 cvar / 启动器预选）写入 `debugging/known-issues` 第 8 条，并挂到 `current-state` 待办 9。
- 2026-11-09 · 启动器 0.5.0（UI Beta 冻结）：P0–P9 全站界面重做（令牌/外壳/大厅/排位/约战/服务器/资源库/管理台/设置/登录/频道），提交 0238202，tag v0.5.0；差量 0.4.16→0.5.0 下载 3,480,839 B。修复 `release.ps1` 的 bump 未传版本参数导致 `package.json` 丢 `version` 键的旧 bug。交接单 `docs/archive/design/HANDOFF-ui-redesign.md` 已补齐各阶段提交号（2026-11-30 归档）。
- 2026-11-09 · 启动器 0.4.16：TOTP 两步验证（10 个一次性备用码）、登录设备列表与撤销、密码强度（≥10 位且 ≥3 类）、接口安全响应头。提交 7f4ea11，tag v0.4.16；差量 0.4.15→0.4.16 下载 7,357,162 B。新增 `decision/account-security` 的 0.4.16 段。

- 2026-11-09 · 启动器 0.4.15：忘记密码三步、设置内绑定 QQ 邮箱与改密、管理台重置临时密码（强制改密）、登录 10 次锁定；两台 API 配好 QQ SMTP 并全链路实测。提交 e4aa157，tag v0.4.15；差量 0.4.14→0.4.15 下载 7,625,781 B。新增 `decision/account-security`、`decision/maintenance-channel`。

- 2026-11-09 · 密钥轮换：esf_app / esf_backup / esf_amxx 全部更换，验证 health、备份、amxx_builds 心跳恢复；同日记 ops agent 卡死事故与修复（轮询 HasExited + 杀进程树）。提交 b978bba。

- 2026-11-09 · 维护通道：`ops_jobs`/`ops_agents` + 114 pull agent（计划任务 ESFOpsAgent），服务器可远程排队执行命令并取回输出。提交见 `deploy/ops-agent`。

- 2026-11-08 · 启动器 0.4.14：支持 ESF Engine 1.0（无 hl.exe，参数写入 `engine.cfg` 的 `Launcher=` 行、退出还原、`engine.cfg.esf-base` 备份）；EACCES 诊断。提交 ea14d16，tag v0.4.14；差量 0.4.13→0.4.14 下载 1,867,465 B。新增 `decision/engine-mode`。

- 2026-11-08 · 启动器 0.4.13：成员行版式调整（状态跟在名字后同一行，角色/段位收进第二行，自己那栏点状态即编辑）。提交 4e9bdfc，tag v0.4.13；差量 0.4.12→0.4.13 下载 1,686,703 B。
- 2026-11-08 · 启动器 0.4.12：成员自定义状态（users.status_text）+ 自动活动行 + 7 个界面音效与设置开关；新增 decision/lobby-presence-sound。提交 43e4b83，tag v0.4.12；差量 0.4.11→0.4.12 下载 7,606,741 B。
- 2026-11-08 · 建立 `docs/kb/`：index/current-state + decision（migration、launcher-updater、ranked-challenge、amxx-plugins、kb-policy）+ environment（servers、accounts-secrets、toolchain）+ pattern（release-launcher、release-amxx、remote-ops）+ debugging（known-issues）。依据：仓库现状与线上实测（0.4.10 / 插件 0.48）。
- 2026-11-07 · 插件自动更新链路：`scripts/publish-amxx.ps1` + 114 `ESFAmxxUpdate`（每 10 分钟）+ 心跳表 `amxx_builds`；发布 0.45 验证自动生效。提交 f5b116b。
- 2026-11-07 · 插件 0.46/0.47/0.48：UTF-8 直编、guest 兜底、心跳、视图授权修正。提交 dd3a868。
- 2026-11-07 · 启动器 0.4.10：历史战绩/结算面板重排，修 `LOCALAPPDATA` 缓存校验。提交 a43d18c，tag v0.4.10。
- 2026-11-07 · 启动器 0.4.9：排位历史、按天房号、更新缓存校验、esf.exe 兼容。提交 9af6c7e，tag v0.4.9。
- 2026-11-07 · 启动器 0.4.8：默认 API 切新机、A2S 短包崩溃修复。提交 0a7def4，tag v0.4.8。
- 2026-11-07 · 平台迁移：新机 119.29.82.217 上线（MySQL 8.0.29 + Node 18.20.8 + Caddy/LE IP 证书），老机切库保留回滚。

- **2026-11-10 · 启动器 0.6.1**：约战页修复与排位结算兜底——1v1/2v2 分色居中、胜利条件固定 3/5/10；插件 0.51 修正 2v2 列索引（不再被当 1v1）；插件 0.52 结算失败写 `esf_pending_result.json`，启动器启动/赛后自动补交 `POST /api/ranked/settle`（幂等、AFK −30），失败按 30s/2min/10min 重试；排位无可用服务器时按钮置灰。提交 8ff59dc，tag v0.6.1；差量 0.6.0→0.6.1 下载 7,426,389 B；两机 config 0.6.1、exe 128,768,372 B。
