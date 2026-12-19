---
target: esf-luncher项目平台
total_score: 29
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 3
timestamp: 2026-12-15T19-53-44Z
slug: esf-launcher-src-app-jsx
---
Method: dual-agent (A: design-review-a · B: detector-browser-b)

# ESF 平台设计批评 / Impeccable Critique

评审目标：esf-luncher 项目平台（App shell + 登录/注册、大厅、排位、资源库、设置五个代表视图）。主要证据为当前 1440×900 实拍，另核对了 1366×768 与 1180×780 的大厅。

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | 排队、雷达、同步等状态清楚；但在线数有 3 台在线 / 8 人在打 / 3 间房 / 4 在线·6 位 / 3/4 在线五种口径，已就绪又挨着离线 1 台。 |
| 2 | Match System / Real World | 3 | 天梯、龙珠雷达、气功等语言很贴；原始地图 slug（ape_foreshadow）和未解释的缩写漏进主界面。 |
| 3 | User Control and Freedom | 3 | 可取消匹配，Esc/返回齐全；设置编辑关闭后静默丢弃，没有未保存提示。 |
| 4 | Consistency and Standards | 3 | Token 系统扎实；同一概念叫排位 / 天梯排位 / 排位竞技场，青色本地对局与琥珀主行动同样抢眼。 |
| 5 | Error Prevention | 3 | 注册规则、禁用态、备份与回滚做得好；不登录直接进游戏一键启动并收进托盘，设置也没有离开保护。 |
| 6 | Recognition Rather Than Recall | 3 | 下一段差值、星数和提示都在当下；左轨 8 个图标靠 hover 才知道名字，Ctrl+F / Ctrl+M 没有入口。 |
| 7 | Flexibility and Efficiency | 3 | 有 Ctrl+F/M、方向键设置宫格、←→ 与滚轮横滚；全站只露出两个快捷键，也没有快捷键表。 |
| 8 | Aesthetic and Minimalist Design | 2 | 精致但不克制：1440 大厅同时叠 7 个导航、4 个 chip、4 个统计、3 个 CTA、两 promo、房间列表、成员栏和公告。 |
| 9 | Error Recovery | 3 | 空/载入/错误与重试整体不错；登录错误仅是普通 p，没有 role=alert / aria-live。 |
| 10 | Help and Documentation | 3 | 有赛季规则、九段图鉴、怎么约战、雷达读数；帮助中心只有 11px 角落链接，没有首次使用引导。 |
| **Total** | | **29/40** | **Good（28–35），刚过线** |

## Design Specificity Verdict

**LLM assessment：有自己气质的边缘，核心还是可替换的平台壳（3/5）。**

- ** unmistakably this product（不可替换）**：神龙降临登录、武印注册、九段天梯（龟仙弟子→界王神→破坏神）、发光徽章、龙珠雷达 7/7、带真游戏帧的格斗技巧图鉴，以及「把对局变成一段旅程」「发群就能进，不用报房号」这些文案。
- **整体一致**：深场 + 余烬橙、中文展示字、受控圆角与动效、focus 样式是一套真系统，读起来是认真做的高端启动器。
- **但壳层仍是标准的游戏平台 dashboard**：7 个顶栏、300px 角色分组好友栏、hero + 两个 promo、列表、公告、状态条。每种块都是同一张深色圆角面板、同一种眉题（DRAGON BALL · ESF / COMMUNITY LIBRARY / TECHNIQUE ATLAS / CURRENT TIER）；结构身份来自内容，不是来自布局行为。
- **错过的产品专属机会**：大厅 hero 就是登录 slogan，老玩家每次回来先被重新推销一次而不是马上找局；2v2 房间只有 4/12 没有队伍形状，地图只是 slug 不是猿影森林；九段只在弹层里；资源库封面是 GOKU/MAP/SPR/SFX 的圆环占位；最强的自家比喻龙珠雷达只是左轨一个无文案图标。

**Deterministic scan（Assessment B）：** 对 src 全树（189 个文件）运行 detect.mjs，exit code 2，386ms，共 **20 findings**（19 warning / 1 advisory；category：slop 12、quality 8）——hit 全在 CSS，无 JSX hit：

- gradient-text 7：App.css 的 4271 / 4653 / 5210 / 5221 / 5430 / 7876 / 8565。
- layout-transition 8：App.css 4121 / 4190 / 5936 / 14481 / 14913 / 20608 / 21023 与 rank-theme.css 178。
- side-tab 3：App.css 5727、App.css 21484、dm.css 224。
- codex-grid-background 1：App.css 12329（plugins-hero）。bounce-easing 1：tokens.css 101 的 --ease-pop。

**False positives / 误读：** side-tab 三处都是语义性的（blockquote、聊天气泡、A/B 两队席位），可豁免；gradient-text 里 .hero-stat--rooms b、.hero-stat--ping b、.member-profile-stats b 已无 JSX 引用，.hero h1 还有两条重复定义（4653 被 7876 覆盖），实际可见的渐变字只有 .auth--cinematic h1 em、最终 .hero h1、.ranked-title；8 条 layout-transition 里 3 条是死选择器，5 条是真实进度条宽度过渡；--ease-pop 已无使用点；codex-grid 的 advisory 最低优先。检测器还漏报了同规则的 .rank-seat--b（5728）。这些都是代码卫生项，不改变下面的体验排序。

**Visual overlays：不可用。** cua.getCapabilities() 报告 browser:false，没有浏览器 tab 或 mutation/injection API，因此没有启动 live server，也没有用户可见的 overlay。Fallback signal：BROWSER VISUALIZATION: SKIPPED — no browser/tab automation; evidence is read-only Electron audit-harness screenshots。实拍 console 只有 audit-mock 的 shell.openExternal stub 和 Electron CSP 安全警告；工具没有 pageerror 监听，不能证明零未捕获异常。

## Overall Impression

第一眼是精致的，绝对是懂 Dragon Ball、也懂玩家状态的人做的；但核心任务「找一局、开一局」被宣传式 hero、同权重面板和大量小字抢走。**最大的机会是把大厅从宣传页改成开赛台**：让房间列表 / 快速匹配成为首屏的地标，其他系统退成有区分的二级层。当前认知负荷评估 5/8 项失败，是这次评分卡在 Good 下沿的主要原因。

## What's Working

- **世界观来自玩法，而不是贴图**：武印、九段徽章、龙珠雷达 7/7、格斗技巧里的「不要追着人打。先用短点射，封住他会去的位置。」都直接帮助玩家理解，不只是装饰。
- **高风险状态做得可信**：排队计时和取消、雷达逐项读数与「更换」、状态选择器只影响可见状态且写明不改变资料/战绩/匹配、设置宫格的方向键提示、安装前备份与 SHA 说明。
- **是真设计系统**：暗场 + 琥珀主行动、克制的圆角/字阶/动效 token、大量 :focus-visible，aria-current、已标注的输入与 reduced-motion。修层级不需要重新换皮。

## Priority Issues

### 1. [P1] 大厅像宣传册，不像找局大厅
**What：** hero 复用登录 slogan，带 4 chip、4 统计、3 CTA；天梯排位和约战 promo 排在在线房间前面；1366 第三个房间被裁；1180 的 tagline / chip 消失。
**Why it matters：** 回访玩家的首要任务是找局，而 5/8 条认知负荷清单失败，眼睛没有明确第一落点。
**Fix：** 把 hero 收成紧凑的地图/就绪条，只留一个快速匹配主行动；排位和约战降为紧凑二级块；1366×768 首屏能看到在线房间；≤1280px 考虑收起成员栏。**Suggested command:** /impeccable distill（随后 /impeccable layout）

### 2. [P1] 11px 是全站日常字体，不是脚注
**What：** App.css 中 --fs-micro（11px）被引用 681 次，覆盖状态条、hero 文案、房间 meta、成员标签、底部链接；资源库还新增 #68788e / #6f7e94 这类约 4.2–4.3:1 的低对比字。
**Why it matters：** 1366 上需要眯眼才能扫读，低视力用户被直接挡在信息之外；检测器抓不到这个设计问题。
**Fix：** 把 13–14px 设为真实内容的下限，11–12px 只留给眉题与非关键元信息；把暗字提到 ≥4.5:1，并减少标签数量让大字放得下。**Suggested command:** /impeccable typeset

### 3. [P1] 模态层声明了 aria-modal，却没有管焦点
**What：** 设置的 Modal 和资源详情 Sheet 是 role=dialog aria-modal=true，但没有初始焦点、没有 focus trap、关闭后不归还焦点、背景没有 inert；Tab 能跑到遮罩后面。登录错误也没有 aria-live；全站只露出 Ctrl+F / Ctrl+M 两个快捷键，没有快捷键帮助。
**Why it matters：** 键盘用户和读屏用户无法可靠完成设置/看资源/理解错误；Alex 也缺少被系统承诺的效率入口。
**Fix：** 打开时把焦点放到第一个字段，Tab 循环、关闭归还焦点，打开时把主应用设 inert；form-error 加 role=alert；加 ? 快捷键清单和页面切换键。**Suggested command:** /impeccable harden

### 4. [P2] 「封面画报」还没有真正的封面
**What：** 四个资源卡是无换行的 244px 横向轨：滚轮被改写成 scrollLeft，有滚动箭头、滚动条，滚动后第一张卡文字被裁，1440 下下方约 180px 空；封面只是 GOKU / MAP / SPR / SFX 的描边圆环，「本期特辑」其实是 assets[0]，「其它 0」仍可点。
**Why it matters：** 卖点是一眼看封面，但封面没有信息，四个条目让轮播的成本高于网格；空筛选和假特辑削弱可信度。
**Fix：** 条目不溢出时用响应式 auto-fill 网格；只有溢出才横滚；真封面或明确的插画式占位；隐藏零计数筛选，没有 featured 时不要写 EDITOR'S PICK。**Suggested command:** /impeccable layout

### 5. [P2] 「在线」有五个口径，已就绪和离线 1 台同屏
**What：** 3 台在线 / 8 人在打 / 3 间房 / 4 在线·6 位 / 3/4 在线同时出现；已就绪旁边是离线 1 台；界面混用 ape_foreshadow 和猿影森林；排位 / 天梯排位 / 排位竞技场、1v1·单排 与 1v1 单排（空格不同）、进入比赛 / 排队 / 查看排位也不是一套动词。
**Why it matters：** 第一次用的人无法形成稳定心理模型；相互矛盾的状态 chip 会让人怀疑到底能不能开。
**Fix：** 每个数只用一个名词（在线玩家 4 / 在线房间 3 / 服务器 3/4），改成「1 台服务器离线」；隐藏 slug；统一段位模式和房间动作动词。**Suggested command:** /impeccable clarify

## Persona Red Flags

- **Sam（可访问性）**：设置与资源详情的 modal 没有 trap/restore/inert，Tab 能跑出遮罩；登录错误没有实时播报；资源库 11px 低对比说明约 4.3:1，不到 AA 的 4.5:1；左轨名称只有 hover tooltip。
- **Jordan（第一次用）**：已就绪 + 离线 1 台无解释；ape_foreshadow 是调试泄漏；进入比赛 / 排队 / 查看排位 要猜；「BO1/BO3 不计分」「1v1·单排」假设格斗游戏常识；最像新手引导的格斗技巧被藏成资源库第 5 个视图。
- **Riley（压力测试）**：1366/1180 是被挤压过的状态（1366 房间 3 被裁，1180 hero 文案消失），资源库滚动裁掉第一张卡；「其它 0」仍启用，无 featured 仍显示本期特辑，还有「首批视觉样稿」占位文案；关设置直接丢编辑内容。

## Minor Observations

- 登录卡片里的 0.4.13 更新 log（11px、截断、展开）和底部重复的 0.4.13 公告把发布说明放到了门口；应该进关于/更新，登录后再以可关闭的 toast 出现。
- 顶部品牌第二行 DRAGON BALL · ONLINE 在最新实拍中会被龙焰盖住一部分（源码注释说这是有意的动态覆盖），属于随帧波动的文字可读性风险。
- 帮助中心是 11px 的角落链接，龙珠雷达只靠左轨图标发现；它们应该更容易被找到。
- 换地图后 chip 出现原始 map slug；地图叫法没有统一。
- 本地对局的青色描边亮度和琥珀填充相近，主次不清；可以降低对比度或删它的边框，只做次级行动。
- 值得保留的细节：安装前自动备份原文说明、SHA 校验说明、「不改变平台资料、战绩或匹配」的限定、设置的方向键提示、状态选择器的 3 选项 + 说明。

## Questions to Consider

- 如果玩家打开大厅只为找一局，把在线房间上方的所有东西删掉，会不会反而更好？
- 封面画报是一个编辑下注，还是四条数据下的横滚权宜之计？如果真实封面是屏幕上最大的东西，资源库会是什么样？
- 一个大厅里「在线」到底应该有几个数？能不能让龙珠雷达成为唯一的系统真相，而不是藏在图标后的 7 行？
- 11px 是刻意的桌面游戏密度，还是 token 下限变成了默认值（681 次）？如果正文下限移到 13px，哪些东西会真的放不下？
