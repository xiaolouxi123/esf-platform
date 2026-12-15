---
title: 状态选择回退修复与服务端热修
category: decision
tags: [presence, bugfix, hotfix]
updated: 2026-12-15T23:17:00+08:00
---

# 状态选择回退修复与服务端热修

- **痛点（m08144）**：选「专注/请勿打扰」后 top 自身状态栏与自身成员行先显示新状态，约 800ms 后变回「在大厅」，但外框仍保留粉/琥珀色。
- **根因（两条）**：① 线上 API 仍是旧 0.6.69：`presence` 没有 `presence_mode` 列，`/api/members/presence` 不返回 `presenceMode/statusText`；`loadPresence` 的 800ms 轮询将 undefined normalize 为 online 并清空旧 statusText，于是乐观 UI 被覆盖。② `activityOf` 旧顺序把自定义 statusText 放在 focus/dnd 前，旧值「苦逼的程序员」会盖住已选状态。
- **修复**：`presenceDisplay.mergePresenceFields(previous,incoming)` 对旧服务端缺失字段沿用前值，只有 `online:false` 才重置；`activityOf` 仍遵守 进程 ingame > 约战/排位房间 > 手动 focus/dnd > 旧 statusText > 在大厅；`MemberSidebar` 的 self/top/row 都以合并后的 Presence 为准；乐观选择后仍心跳同步。
- **回归**：`tests/presence-priority.test.cjs` 覆盖旧服务端缺字段的 800ms 轮询不得回退、focus/dnd 盖过旧 statusText、576 组合优先级属性；audit mock `presence-legacy` 保留 statusText 但去掉 presenceMode，点 dnd/focus 等 1800ms 后仍持久。
- **服务端热修**：部署 server bundle 229,361 B / sha256 `5904bf7eb13653a7cfbd70ea2f5d4a7c256d0ee7ded6ac9c5500044fe3c47622` / 112 files（备份 `C:\esf\backups\server-src-pre-presence-hotfix-20261215-231542.zip`），migrate 057（2v2初始1000）与 058（presence_mode）→重启 API→health ok uptime 2→13s，config 0.6.69 223字未变。DB：`presence_mode` enum default online，现存行 online；2v2 53行全部1000/0/0/0，1v1 53行 4人活跃原值未改。
- **范围**：未 bump 客户端版本、未 commit/push、未重发客户端；只重建审核版供用户重新验收。
