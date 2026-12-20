---
title: 房间状态异常修复：擂台/排位隔离、票据与过期回收（2026-12-21）
category: decision
tags: [decision, arena, ranked, room-state, expiry, 217]
updated: 2026-12-21T03:55:00+08:00
---

# 房间状态异常修复（2026-12-21）

> 状态：**本地已提交，未合并 main、未发版、未部署 217**。线上仍是 0.6.73（`c993bb4`）。
> 工作树：`feat/auto-20261221-61d46357`（房间状态修复提交 `e60451f`；waiting 双阈值调整见分支最新提交）。
> 依据：2026-12-21 诊断报告《在线房间异常诊断与管理台盘点》（大厅观战/排队被误判参赛者返回 `RANKED_LOCKED`、擂台 waiting 永不过期、观战 16/4 可绕过）。

## 决定

1. **参赛者只认权威名单**：`arena.js` 的 participant 以 `ranked_match_players` 为准；票据仅在 `purpose='join'` 且 `state IN ('matched','in_server')` 且 `match_id` 等于当前局时作为佐证。观战票/排队票不再算参赛者。
2. **观战/排队票不写 `match_id`**：`ensureTicket` 只给 `matched/in_server` 参赛票写 match_id；观战/排队票 `match_id=NULL`。展示/上限计数按当前局有效票；旧局观战票与未准备 queued 票不显示、不计入上限。
3. **席位与排队上限在事务内校验**：`ensureTicket` 事务 + 锁 `servers` 行；观战 4 人上限、排队 6 人上限。观战意图满席返回 409 `ARENA_SPECTATE_FULL`；加入意图在观战满席时返回 409 `ARENA_LOCKED`（不再签发会被插件踢的 join token）；两者都满返回 409 `ARENA_LOCKED`。
4. **擂台与排位严格隔离**：
   - `ranked.js` 的 `validRankedMatchWhere` 只认 `match_type='queue'` 且（live 或未过期 waiting 且 `ranked_match_players` 有选手）；
   - `activeMatchesByServer` / `canEnterServer` 只认真实排位局；真实排位局非参赛者 `POST /api/launch-token` 返回 400 `RANKED_LOCKED`；
   - `/api/servers` 顶层 `locked/lockType/canJoin` 只来自排位或约战（`lockType` 仅 `ranked|challenge|null`），擂台锁用独立字段 `arenaLocked`；擂台状态独立 `arena` 对象展示；
   - `arena.js` 的 `activeMatch` / `getArenaStatesForUser` 只认 `match_type='arena'`；`/api/servers` 的参赛判定合并进 matchRows 的 EXISTS 子查询，查询数仍 ≤8。
5. **可配置过期回收（默认不误杀）**：新增 `server/src/services/matchPolicy.js`
   - 平台等待阈值：`PLATFORM_WAIT_TIMEOUT_SEC`，默认 **60 秒**；
   - 擂台有人进服兜底阈值：`ARENA_OCCUPIED_WAIT_TIMEOUT_SEC`，默认 **900 秒（15 分钟）**；
   - 进游戏弃权阈值：`INGAME_FORFEIT_SEC`，默认 **180 秒**；`INGAME_FORFEIT_ENABLED` 默认 **关闭**（只有 `=1` 才启用）；`INGAME_PRACTICE_GRACE_SEC` 默认 0；
   - `expireStaleArena`（2026-12-21 二次调整）：waiting 擂台局超过 60 秒**只有“确认没人在服”才取消并关闭绑定票**；有人进服或无法确认时保留给插件（WAIT → 练习 3 分钟 → 5 秒倒数 → 开赛），直到 900 秒兜底才取消并关票。
     - “确认没人在服”必须同时满足：① A2S 样本新鲜（`server_status.updated_at` 在 60 秒内）且 `online=1 AND players=0`；② 本局没有 `purpose='join' AND state='in_server'` 且 `match_id=本局` 的参赛票；③ 本局选手没有在开局前 180 秒内（`used_at >= match.created_at - 180s`）在本服消费过 `launch_tokens`。
     - 有人证据：A2S 新鲜且 `players>0`；或本局 `in_server` 参赛票；或本局选手近期消费 `launch_tokens.used_at`。`authorized_until` 是插件 12 小时重连窗口，不作为本次进服证据。
     - 误判方向：A2S 离线/无记录/样本超过 60 秒都按“可能有人”保守处理；A2S 人数含观战/其他玩家或已进服又离开的选手也会保留到 15 分钟——宁可多留 15 分钟，不误杀正在进行练习的对局。
     - 保留中的 waiting 局，当前参赛票 `matched/in_server` 随活跃局保留不回收；观战 4 人/排队 6 人上限与旧票回收规则不变。
     - `expireStaleArena` 其余规则不变：关闭绑定非活跃/空 match_id 的 matched/in_server 票；旧局 spectating 关闭；无对局 waiting/queued 超时关闭；旧局 queued ready=0 关闭、ready=1 保留；活跃 live 局的当前参赛 in_server 票不按 updated_at 回收。
   - `expireStaleRankedMatches`：取消超时或无人 waiting 的排位局、退竞猜、清 `ranked_queue`；
   - `expireStaleLiveMatches`：默认/未接入插件信号（`options.signalProvider.collectLiveSignals` 缺失）时跳过（`skipped:true, reason:'plugin_signal_not_connected'`）；只有没有 `matchStartedAtMs`、已有 `practiceEndedAtMs`、超过 `forfeit+grace` 秒且插件报 `forfeitedUserIds` 才判：单方全员弃权置 `afk=1` 并 `CALL settle_ranked_match(matchId, winner)`，双方全员弃权置 cancelled，双方仍有人在场不判负。
   - 三个回收函数支持可选 `options.serverKey` 作用域（测试隔离；生产默认全库），由 `serverPoller.expireRankedAndArena()` 在既有的 15 秒轮询中调用；`serverPoller.pollOnce` 透传 options。
6. **不改表结构、不动插件**：未改 `ranked_matches` / `arena_tickets` 字段，未改 AMXX。waiting 占用判定只读现有 `server_status` / `launch_tokens.used_at` / `arena_tickets`，不要求插件回写 `arena_tickets.in_server`（插件消费 token 时写 `used_at`/`authorized_until` 已足够）。平台等待插件上报（比赛开始 / 弃权玩家 / 比赛结束）与下发（1v1 双方头像与名字、练习 3 分钟、比赛时长 N 分钟）的对接字段清单见最终报告「待你决定」；在插件信号接入前，进游戏 3 分钟回收保持关闭。
7. **客户端门控**：`LobbyRooms.jsx` 与 `ServerRoomList.jsx` 统一使用 `lib/spectate.js` 的 `isArenaParticipant/isArenaSpectating/isArenaQueued/arenaSpectateOpen/spectateSeatsFull`；观战/排队显示「观战中/已排队」而非「进入比赛」；擂台标签独立（`.room-arena-tag`，服务器页标题行允许换行避免截断）；锁服按钮文案区分「查看排位 / 查看约战 / 擂台满员 / 擂台锁服 / 已锁服」；`Lobby.jsx` 四条失败路径 toast 经 `lib/toastDedupe.js` 3 秒同文案去重。

## 217 无人残留清理（已授权并完成）

- 仅在同时满足 A2S=0 且 `server_status.players=0` 时写库；只改 `ranked_matches → cancelled` 与 `arena_tickets → closed`。
- 结果：`action=CLEANED_EMPTY_ONLY`，`changed={matches:1, tickets:29}`；清理后复核 active_matches=0、active_tickets=0、各服 players/A2S=0。
- 备份（217 本机 `C:\esf\backups\residue-20261221-024330\`）：`esf_platform-full-20261221-024330.sql`（1,076,145 B，sha256 `57a2e8167df073e343f315a50440acaa645042b7504629fb4a0be92a51100879`），同目录 `before-inventory-*.json` / `after-inventory-*.json` / `summary-*.json`。
- 本地留痕：`.run/217-inventory-before.json`、`.run/217-inventory-after.json`、`.run/217-cleanup-summary.json`、`.run/remote-run.ps1`、`.run/217-inventory.js`、`.run/217-cleanup.js`。远程走 WinRM + Windows 凭据管理器 Generic 条目 `esf-deploy-217`（口令不落仓库/KB）。

## 验证与审核版

- 服务端测试 `server: npm test` → **219/219 pass**（`server/test/arena-room-expiry.test.js` 扩到 15 项：覆盖默认值/环境变量、participant 误判复现、4 人席位与 409、过期回收各分支、live 弃权默认关闭与结算；本轮新增 waiting 无人在服 60 秒取消、A2S 过期/离线/无记录保守保留、旧 token 与 `authorized_until` 不算进服、有人进服 840 秒仍保留且 `matched/in_server` 票不回收、有人进服超 900 秒兜底取消关票、`ARENA_OCCUPIED_WAIT_TIMEOUT_SEC` 环境变量覆盖、`maybeCreateArenaMatch` 不重复开局与 `/api/servers` 展示断言）；客户端测试 `esf-launcher: npm test` → **63/63 pass**（本轮未改客户端）；上一轮 `npm run lint`、`npm run build` 通过；`npm run check:fonts` 失败为既有基线（未改动文件 `src/styles/asset-gallery.css`）。
- 本地验证组合：本地服务端 `127.0.0.1:3000`（开发库 `127.0.0.1:3307`，`DISABLE_SERVER_POLLER=1`）+ 审核版显式 `--review-build --api-base=http://127.0.0.1:3000`。审核版新目录 `C:\Users\Administrator\ESF审核版\ESF平台-审核版-房间状态修复-20261221`（378 MB；不覆盖既有 `ESF平台-审核版` / 归档目录，不建桌面快捷方式；目录内 `启动-本地验证.cmd` 每次显式带 `--api-base`，因为审核 profile 在无该参数时会把本机 3000 重置回生产）。实测 18/18 通过，截图与结果在 `artifacts/2026-12-21-房间状态修复-本地验证截图/`。
- 注意：修复尚未部署 217；正式上线需用户确认后按发布流程提交/合并/发版，并同步处理插件对接（尤其进游戏 3 分钟回收所需信号）。
