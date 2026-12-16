---
title: 匹配卡局修复与自动进入收敛
category: decision
tags: [ranked, match, auto-entry, collation, errors, accessibility]
updated: 2026-12-17T00:33:00+08:00
---

# 匹配卡局修复与自动进入收敛（2026-12-17）

## 现象（m10156 / m10152–m10155）
- 两人快速匹配都准备后，大厅一直“已就绪”不自动进游戏；去排位页倒计时，切回再切又重复倒数/进游戏。
- 比赛 LIVE 后普通玩家“退出对局（判负）”不生效；管理员/owner 的 A胜/B胜也失败，只看到“操作没成功，请稍后再试”。
- EVM/锁场朋友加入没有明确原因；p4 资料弹层右上角 X 只有偏上才点得到。

## 根因与修复
1. **自动进入缺失 + 局部 ref 重置**：Lobby 根本没有 allReady→自动进游戏 effect；只有 RankedPage 的组件局部 `launchRef` 倒计时。新增共享模块 `src/lib/rankedAutoEntry.js`：RANKED_AUTO_ENTRY_SECONDS=3；eligibility=`id && live && allReady && server.serverKey && isParticipant!==false`；状态 counting→entering→entered/failed；同 match id 重复 arm 不重启不重复 launch；`claimManual(matchId)` 接管并清错；失败只报一次不自动重试；`useRankedAutoEntry` 是唯一共享实例，切页只退订不取消。Lobby/RankedPage 都用 hook，手动进入都先 claim。UI：大厅 `· N 秒后自动进入`；RankedPage 大圆环倒计时+失败 banner；失败保留「进入比赛」手动重试。计时器默认值必须箭头包装 `(fn,ms)=>setInterval(fn,ms)`，否则浏览器 this 是 controller → `Illegal invocation`。
2. **结算 500 collation**：线上 `ranked_mode_profiles.mode` 是 utf8mb4_unicode_ci，`ranked_matches.mode` 等是 utf8mb4_0900_ai_ci，存储过程 `settle_ranked_match` 里 `mode=v_mode` → `ER_CANT_AGGREGATE_2COLLATIONS 1267`，事务 rollback 后仍是 LIVE。`server/sql/059_ranked_mode_collation.sql` 只动态把 profiles.mode 的 collation 对齐 matches.mode（幂等，不改数据）。已在隔离临时库复现 1267，059 两次后 CALL settle 成功；已随 server bundle 230539B/sha d3744f51… 在 00:05 热修线上并手动以 yun 认负解卡 900010（yun 1v1 840，XiaoMi 1010；2v2 仍1000）。
3. **错误细节在途丢光**：server 的中文业务原因被 `BAD_REQUEST`/409 通用文案盖住；`main.cjs` IPC 回信封漏 status；preload 的原生 Error 跨 contextBridge 复制只保留 message（实测 keys=[]、name=Error），code/status 全丢。修：main handle 在 Number.isInteger(err.status) 时回传 status；preload `call()` 改为抛 `{name,message,code,status?}` plain object；`src/lib/errorText.js` 先原样返回中文业务短句（<=60 且排除网络/平台壳层技术文案），英文技术串还走分类；`server/src/routes/ranked.js` fail：有 status 原样 next、无 status 中文业务句→400、其余→500 errorHandler。`lobby-join-denied` 实拍显示「该服务器正在进行约战，只有参赛玩家或观战者可以进入」。
4. **p4 X 点不到**：`.member-card-head` 后绘制的定位层盖住 `.member-card-close` 中心；`.member-card .member-card-close { z-index:3 }`，elementFromPoint(中心) 返回按钮内 SVG（isButton:true），点 `.member-card-close` 后弹层消失。

## 回归 / 证据
- `tests/ranked-auto-entry.test.cjs` 6 tests；`tests/error-feedback.test.cjs` 3 tests；`server/test/ranked-collation.test.js` 1 test（临时库）；`server/test/presence-mode-sync...`/既有套件未破。
- Electron 探针：`ranked-auto-countdown` 显示大厅倒计时；`ranked-auto-done` calls=1/仅成功 toast；`ranked-auto-cross` t0 countdown 2 → 切排位 300ms ring 2 → 900ms ring 1 → 1300ms calls1/ring null → 回大厅后仍 calls1；`ranked-auto-failed` calls1 + 内联失败提示 + error toast；`req 1366/1180` 无溢出。
- 门禁（2026-12-17 00:33）：client 55/55、server 204/204、lint、build、check:fonts 0/0、check:release-log、git diff --check、Impeccable detect [] 全过。
- 在线环境：客户端/最新发布仍 0.6.71。059（collation）和上一轮 057/058 均已上线；客户端未 bump、未 commit/push/deploy。

## 边界 / 未做
- 没有开放“任一普通参赛者直接选 A/B 胜”，现有权限仍是管理员/owner 可 A/B 胜、普通玩家只能退出判负（走同一 059 settle）。
- 尚无独立的超时自动判负/自动结算任务；本轮只解决阻塞和取证，不增加新赛季规则。
