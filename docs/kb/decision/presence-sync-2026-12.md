---
title: 状态跨端同步与显示优先级
category: decision
tags: [presence, multiplayer, ui]
updated: 2026-12-15T22:56:20+08:00
---

# 状态跨端同步与显示优先级

## 痛点与根因
- 手动头像状态只存 localStorage；心跳只发 state/serverKey，别的客户端看不到。
- 服务端 presence 表没有 presence_mode 字段，/api/presence 与 /api/members/presence 也不返回它。
- activityOf 先读 statusText，导致手动状态/旧状态文案压过房间与游戏进程；普通在线与忙碌的底色没有区分。

## 规则（不变量）
- 显示优先级：离线 > 进程游戏中(state==='ingame') > 约战房间 > 排位房间 > 手动状态 > 在大厅。
- presenceToneFor 只在 online && state!=='ingame' && 无 challenge/ranked && presenceMode 为 focus/dnd 时返回该 tone；其他情况 null。普通在线保留身份色，只有 focus 用琥珀(#ffbc57)、dnd 用玫红(#ff6a73) 给成员行底色。
- 旧客户端心跳不带 presenceMode 时不能清空已保存的手动状态；非法值被校验/忽略。
- activityWeight：ingame/live=2，waiting=3，queued=4，手动/有 tone=1，普通=0，离线=9；challenge 非进行中沿用旧权重（无 statusText 时 0）。

## 证据
- server/sql/058_presence_mode.sql，server/src/routes/presence.js，server/src/routes/members.js，server/scripts/migrate.js
- esf-launcher/main.cjs（presence:ping 白名单透传）、preload.js、src/lib/presenceDisplay.js、src/lib/presenceMode.js、src/components/Lobby.jsx、MemberSidebar.jsx、src/styles/lbx-polish.css
- esf-launcher/tests/presence-priority.test.cjs（优先级检查 + 576 组合属性测试）、tests/main.test.cjs、server/test/presence-mode-sync.test.js、members-pagination.test.js
- 本地 dev DB 已 migrate 058（40 登记、58 表）；真实 API 测试：A focus/dnd → B GET /api/members/presence?limit=500 与 /api/presence 可见；legacy ping 保留原值；非法400；online 恢复。
- 截图：shots/audit/{1440x900,1366x768,1180x780}/{presence-remote-focus,presence-remote-dnd,member-status-focus,member-status-dnd,lobby}.png

## 当前待办
本地改动全部保留在工作树，未 commit/push/deploy。线上仍 0.6.69，缺 057 与 058；待用户确认审核版后发下一版并部署。
