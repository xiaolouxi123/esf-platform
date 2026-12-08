---
title: 排位 / 约战业务规则
category: decision
tags: [ranked, challenge, lock, token]
updated: 2026-12-08T22:36:00+08:00
---

# 排位与约战

## 战绩与结算弹窗

- 服务端：`server/src/services/ranked.js` 的 `history()` + `GET /api/ranked/history?limit=N`（需登录）。
- 客户端：`ranked:history` IPC → 排位页「我的战绩」；`RankedResultModal` 历史态显示「关闭」。
- **自动弹窗规则：只有 finish 时间在 60 分钟内的对局才自动弹出**；更早的对局只在历史列表里点开。
  理由：补发/补录的旧对局不该打断玩家。
- 已看过的对局记在 `localStorage` 的 `esf:seenRankedResult`，同一条不会重复弹。

## 约战房号（按天）

- 表 `challenge_rooms` 增加 `day_date`（本地日期）+ `day_seq`（当天序号），唯一键 `uniq_challenge_day_seq`。
- 建房时在同一事务里 `SELECT max(day_seq) ... FOR UPDATE` 取号，撞唯一键重试（最多 3 次）。
  理由：并发建房时纯自增会撞号；按天重置则符合"今天第 3 房"的产品语义。
- 管理台/客户端展示用 `displayNo`（当天序号），API 内部仍用自增 `id`。

## 入场令牌与 guest 规则

- 启动器点"开始游戏"时向平台申请 `launch_tokens`（purpose=join，绑定 server_key），
  把 `_platform_token` / `_platform_user` 写进 `launcher.cfg`，游戏用 `+exec launcher.cfg` 载入。
- 插件侧：有 token → 校验并记录平台身份；**没有 token 但有 `platform_allow_guest 1` → 按 guest 放行**（测试期）。
- `esf_ranked_lock`：本服存在 `waiting/live` 比赛时，非参赛玩家会被踢，提示 `RANKED_LOCKED: …`。

## 已知缺口与兜底（插件 0.48）

- 缺口：游戏进程没执行 launcher.cfg（旧启动器/残留 userinfo）时，玩家以 guest 身份进服，
  即使平台已给该玩家签发了令牌，也会被排位锁误踢。
- 兜底：guest 玩家若**用户名出现在本场参赛名单**，且本服 10 分钟内有**未被使用**的 launch_token →
  判定为本场参赛者并放行（写日志 `guest bound by fresh token`）。
- 长期修法：启动器把 `+setinfo _platform_token …` 直接拼进 HL 命令行，不再依赖 cfg（随下一版启动器）。
- 排位锁的 fail-open 行为：SQL 失败按 `ranked_fail_open` 处理（宁可放行，不误踢）。因此插件只能访问
  有授权的表/视图（见 [[amxx-plugins]] 的授权约束）。

## 结算口径（发 2 起）

- **排位结算只有一份实现**：存储过程 `settle_ranked_match`。唯一权威副本是
  `server/sql/procedures/settle_ranked_match.sql`，每次 `migrate` 都重建（DROP + CREATE）、
  **不登记进 `schema_migrations`**。管理员手动结算（`POST /api/ranked/finish`）、插件补交结算
  （`POST /api/ranked/settle`）、掉线判负（`cancelMatch`）三条路都调它。
- 动态 Elo：K = 40（本人 < 10 场）/ 24 / 16 / 8；24 小时内重复对手倍率 1.00 / 0.60 / 0.30 / 0.00；
  AFK 判负 -30、被掉线方战胜 +10。**改结算口径只改 `server/sql/procedures/` 里的文件**；
  线上手工改过程会被下一次 migrate 冲掉（刻意设计）。
- `total_earned` 口径（2026-12-08 用户拍板）：统一后**管理员结算的场次不再累计 `total_earned`**
  （过程只加 `coins`），钱包的「累计收益」展示因此偏小。**这是已知并接受的差异**，本次不改过程，
  `total_earned` 口径统一留到以后单独评估。
- 竞猜派彩：总池 = 全部未结算下注之和，赢家池 = 押中方的下注之和，赢家拿
  `FLOOR(下注额 × 总池 × 0.95 ÷ 赢家池)`（5% 抽水）；没人押中时原路退回（`ranked_refund` 流水）。
- ⚠️ `settle_ranked_match` 曾有一个真实缺陷（写 `ranked_win` 流水的 SQL 用了不存在的表别名 `b.`），
  只要有人押中整场结算就失败；发 2 修掉，线上到底是不是错版要用 `SHOW CREATE PROCEDURE` 核对，
  见 [[known-issues]] 第 12 条。

## 约战回合口径（发 2 起）

- 约战每局结果只有一个实现：存储过程 `report_challenge_round`（权威副本
  `server/sql/procedures/report_challenge_round.sql`）。它写 `challenge_rounds`、统计胜局，
  达标时写 `challenge_results`（`victory_type='series'`）并把房间置 `closed`，未达标时 `round_no + 1`
  **并重置单局计时**（`started_at = NOW()`）。
- `time_limit_sec`（默认 900 = 15 分钟）是**单局**上限，不是整场上限；超时清理按
  `started_at < NOW() - (time_limit_sec + 180) 秒` 判定 `live` 房。
- 约战最终结果仍以插件的 `settle_challenge_match` 为准（`challenge_results` 有两个写入者、后写覆盖）
  ——既有行为，本次不改，但要知道。
- HTTP `POST /api/challenges/:id/rounds` 目前**客户端没有调用**（`esf-launcher/api.cjs` 无 rounds 请求）；
  插件在 `amxx/test_ranked.sma:911` 直接调过程。`winner` 仍容错为「非 b 即 a」，收紧留到以后。
