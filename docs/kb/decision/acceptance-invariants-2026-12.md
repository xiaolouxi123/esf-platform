---
title: 验收反馈不变量与属性测试（2026-12）
category: decision
tags: [acceptance, invariants, property-test, ranked-2v2, overlay]
updated: 2026-12-15T21:45:00+08:00
---

# 验收反馈：不变量 / 痛点 / 回归证据

用户 m06928 要求把这次“验收反馈修复”的痛点记录进可复用记忆：每个 bug 变通用属性测试；找隐含不变量；留下证据。用户选 A（最近这批：浮层 open、p3/p5、Steam 文案、2v2 迁移），不做全仓性能或删代码审计。

## 已落地测试
- `esf-launcher/tests/acceptance-invariants.test.cjs`（无新依赖，node:test，5 tests）
- `server/test/ranked-2v2-initial.test.js` 追加属性测试（同一文件内避免多个进程同时对全库执行 057）
- 结果：client 38/38（原33 + 5）、server 202 tests / 201 pass / 1 known fail（`api.test.js:541` 200!==409，known-issues §16，修前既有）；lint 0、check:fonts 0/0、build OK、impeccable detect 0。

## 痛点 → 根因 → 不变量（复发会被测试挡住）

### 1. p1 雷达点击没反应、p2 三点菜单无效、p4 管理成员按钮无效
- 现象/根因：`Overlay.Pop({open=false,...})` 首行 `if(!open) return null`。三个调用点中有两个（`RadarBadge` 雷达、`MemberSidebar` 成员管理菜单）把 state 写入但在调用 `<Pop>` 时忘了传 `open`，所以 createPortal 执行了、DOM 永远为空。成员资料 Pop 一直有 open。
- 不变量：所有 `<Pop>` 调用必须显式传 `open`，并且仍受各自 state 守卫（雷达 `{open && createPortal`；成员资料 `{profile &&`；管理菜单 `{menu &&`）。当前共3个 Pop 调用。
- 证据：源级测试 openingTags + `{open && createPortal(` 等守卫断言；真实点击截图 `radar-open`、`member-menu-other`、`member-manage-other`。
- 教训：只看到 `setOpen(true)`、`createPortal` 不够，要验证最终渲染分支的默认参数合并。

### 2. p1 只有“正常/异常”，要显示真实详情
- 不变量：`buildRadarNodes` 输出正好7个 key（api,db,dir,mod,servers,presence,update），每个节点 label 和 detail 都是非空字符串，detail 不得含 undefined/null/NaN；okCount === 7项中 ok 为 true 的个数。
- 属性测试：固定种子 0x7ad4a，250 组随机 backend/db/version/message/目录/模组/在线数/presence/update；验证每条 detail 与输入一致（例如在线数、版本）。纯函数已抽到 `src/lib/radarNodes.js`，`RadarBadge` 与测试共用。

### 3. p3 / p5 的硬边长方块，按钮颜色与背景不搭
- 不变量：`.feed .feed-history` 圆角999px、半透明玻璃含 backdrop-filter、用公告暖金 `var(--amber)` 做环境色；`.member-self.member-self--v2` 圆角20px + backdrop-filter + `--member-presence` 混色；`data-presence=online/focus/dnd` 必须映射 #52e0a1/#ffbc57/#ff6a73（与 presenceMode.js 一致）；状态与角色胶囊 999px，背景含 var(--member-presence) 或 currentColor 混色。
- 证据：CSS 文本块断言 + 1440/1366/1180 截图（online 绿 / focus 琥珀）。
- 教训：全局 button 的 `box-shadow !important` 曾误选成员分组折叠行（member-group-head），必须从全局 selector 排除，不能靠低 specificity 去覆盖。

### 4. 设置里的旧 Steam 文案
- 不变量：SettingsDrawer 的 游戏目录 hint 必须是支持性表述：“Steam 正版目录可以直接启动，不需要换整合包；选到含 hl.exe 和 esf 的 Half-Life 文件夹即可”；src 的 jsx/cjs/css 与 main/preload/api 中不得再出现“Steam 正版目录打不开 / 不支持 Steam / 需要整合包自带引擎”等旧负句。
- 证据：源码断言 + `settings-game.png`（1440/1366/1180）实际游戏目录面板。

### 5. p6 2v2 初始分错误（最高价值数据不变量）
- 现象：056 迁移把旧 ranked_profiles 的 rating/wins/losses/matches 同时 INSERT 到 1v1 和 2v2，线上线下 53/53 行一样（yun 两个池都870）。这不是前端串池。
- 修复：057 UPDATE 仅 mode=2v2 且：①该用户有 legacy 行；②2v2 四元组与 legacy 完全相同；③2v2 不是默认 1000/0/0/0；④该用户不存在任何 mode=2v2 的 ranked_match_players 记录。满足才 SET 1000/0/0/0。1v1、legacy、已有真实2v2记录不动；migrate.js fresh DB 只复制1v1，2v2缺行默认1000。
- 属性测试（seed 0x57c0ffee，28 用户=7类×4）：copy(056抄) / 只改过1v1 / 有真实2v2 / 只有1v1比赛记录 / 2v2与legacy不同 / 已是默认 / 无legacy。黄金答案是独立算出的集合（非硬编码快照）；断言只有12个符合指纹行归零，全体样本其他行不变，legacy 快照不变，第二次执行整张快照不变（幂等）。
- 边界：真实2v2比赛存在或2v2非复制值时不得重置；仅2v2比赛的排除条件必须 JOIN ranked_matches 的 mode=2v2，不可用“有任意比赛”。
- 线上状态：057 只在本地 dev DB 已执行验证；生产仍未部署，要等用户验收后发布才生效（不可谎称线上已修）。

### 6. 新登录/注册美术接入
- 不变量：Login/Register 根节点含 auth-screen--login/register；import 到 auth-login-shenron.webp / auth-register-shenron.webp 且不再引用旧 stage-*.webp；文件 RIFF/WEBP 头且 >250KB；auth-art.css 有遮罩/呼吸动画/reduced-motion 与 is-static-motion 禁动效；sizes 1440/1366/1180 已实拍无文字遮挡。

## 没做（不冒充）
- 未做全仓性能基线、未删一半代码、未动发版/审核版，也未部署057到线上。当前只是本地验收候选的测试护栏。
