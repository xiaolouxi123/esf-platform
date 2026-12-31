'use strict';

/**
 * 房间运维：房态对账 + 复位房间 / 取消对局 / 清票 / 踢人。
 *
 * ── 依赖的字段（线上 0.6.73 的表结构；房间状态修复不改表结构，只改写入行为）──
 *   servers            id, server_key, name, ip, port, mode, enabled, is_match, sort
 *   server_status      server_id, players, max_players, map, ping_ms, online, updated_at
 *   ranked_matches     id, server_key, mode, match_type('queue'|'arena'), status('waiting'|'live'|…),
 *                      map, winner, created_at, started_at, finished_at
 *   ranked_match_players  match_id, user_id, team, slot, ready
 *   ranked_bets        id, match_id, user_id, team, amount, settled, payout
 *   ranked_queue       user_id, mode, joined_at, matched_match_id
 *   ranked_spectators  match_id, user_id
 *   arena_tickets      id, user_id, server_key, purpose, state, ready, match_id, created_at
 *                      （state 取值：waiting / in_server / queued / matched / spectating / closed）
 *   challenge_rooms    id, host_id, title, mode, map, server_key, status, max_players,
 *                      created_at, started_at, closed_at, time_limit_sec
 *   challenge_room_players / challenge_spectators  room_id, user_id, ready
 *   challenge_queue    id, server_key, user_id, kind, created_at
 *   launch_tokens      id, user_id, server_key, expires_at, used_at, authorized_until
 *
 * 本模块只改「状态列」，不改任何表结构：114 插件直读 ranked_matches / arena_tickets /
 * challenge_rooms，列不能动；写进去的值（cancelled / closed）都是插件已经认识的状态。
 *
 * 票据与对局的关联有两种写法都要兼容：
 *   线上 0.6.73：观战 / 排队票也写 match_id；
 *   房间状态修复上线后：观战 / 排队票不再写 match_id，参赛者只认 ranked_match_players。
 * 所以判断「票据是否跟着进行中的对局」时不单看 match_id：
 * 处于观战 / 排队、且所在服务器正有对局在进行的票据，同样算跟着对局，不算滞留。
 *
 * 不会碰游戏服进程：复位只把平台侧的对局、票据、队列归零，房间本身（HLDS）不动。
 */

const { q, one } = require('../db');
const { withTransaction } = require('../lib/tx');
const { bumpRoomState } = require('./roomState');
const { logActionInTx } = require('./audit');
const { canActOnRole } = require('./permissions');
const { badRequest, notFound, forbidden, conflict } = require('../lib/errors');
const { SPECTATOR_LIMIT, QUEUE_LIMIT } = require('./arena');

const ACTIVE_TICKET_STATES = ['waiting', 'in_server', 'queued', 'matched', 'spectating'];
const ACTIVE_MATCH_STATES = ['waiting', 'live'];

// 票据与对局的关系（LEFT JOIN ranked_matches 之后用）。
// BOUND = 票据自己挂着进行中的对局；BUSY = 票据所在服务器正有对局在进行。
const BOUND_SQL = "COALESCE(t.match_id IS NOT NULL AND m.status IN ('waiting','live'), 0)";
const BUSY_SQL =
  "EXISTS (SELECT 1 FROM ranked_matches am WHERE am.server_key = t.server_key AND am.status IN ('waiting','live'))";
const TIED_SQL = `(${BOUND_SQL} OR (t.state IN ('spectating','queued') AND ${BUSY_SQL}))`;
const NOT_TIED_SQL = `NOT ${TIED_SQL}`;
// 滞留票据：既不在服、也没跟着进行中的对局。打得久的对局与在服玩家都不算。
const STALE_SQL = `(t.state <> 'in_server' AND ${NOT_TIED_SQL})`;
// 概览的滞留计数与清票都用这一套，别处不要另写一份口径
const TICKET_JOIN_SQL = 'arena_tickets t LEFT JOIN ranked_matches m ON m.id = t.match_id';
// 孤儿票据：还挂在上局（对局已结束）或处于配对 / 排队 / 观战，却找不到对应的进行中对局
const ORPHAN_SQL = `((t.state IN ('matched','queued','spectating') OR (t.state = 'waiting' AND t.match_id IS NOT NULL)) AND ${NOT_TIED_SQL})`;

function envInt(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : fallback;
}

/**
 * 对账阈值：只影响「提醒什么」，不影响处置动作本身。
 * 都可以用环境变量覆盖；另一条任务定了正式回收规则后，这里跟着改即可。
 */
function thresholds() {
  return {
    waitingStaleMin: envInt('ROOM_WAITING_STALE_MIN', 10),
    // 擂台局开出来之后等双方准备，头一分钟是常态，不提醒
    arenaNoticeSec: envInt('ROOM_ARENA_NOTICE_SEC', 60),
    liveEmptyMin: envInt('ROOM_LIVE_EMPTY_MIN', 5),
    ticketStaleMin: envInt('TICKET_STALE_MIN', 30),
    a2sStaleSec: envInt('A2S_STALE_SEC', 45),
  };
}

function num(value) {
  return Number(value || 0);
}

function publicMatch(row, players, bets, spectators) {
  return {
    id: num(row.id),
    serverKey: row.server_key,
    mode: row.mode,
    matchType: row.match_type || 'queue',
    status: row.status,
    map: row.map || null,
    createdAt: row.created_at,
    startedAt: row.started_at || null,
    ageSec: num(row.age_sec),
    players: players.map((player) => ({
      id: num(player.id),
      username: player.username,
      gameName: player.game_name,
      team: player.team,
      ready: Boolean(player.ready),
    })),
    readyCount: players.filter((player) => player.ready).length,
    betCount: num(bets?.bets),
    betUnsettled: num(bets?.unsettled),
    poolTotal: num(bets?.total),
    spectatorCount: num(spectators?.c),
  };
}

/**
 * 房态总览：每台服把「A2S 实况」和「平台状态」并排摆出来，并给出对账结论。
 * 计数来自聚合查询，不是来自下面被截断的明细列表。
 */
async function listRooms() {
  const limits = thresholds();

  const servers = await q(
    `SELECT s.id, s.server_key, s.name, s.ip, s.port, s.mode, s.enabled, s.is_match, s.sort,
            st.online, st.players, st.max_players, st.map, st.ping_ms, st.updated_at,
            TIMESTAMPDIFF(SECOND, st.updated_at, NOW()) AS status_age_sec
       FROM servers s
       LEFT JOIN server_status st ON st.server_id = s.id
      ORDER BY s.sort ASC, s.id ASC`
  );

  const matches = await q(
    `SELECT m.id, m.server_key, m.mode, m.match_type, m.status, m.map, m.created_at, m.started_at,
            TIMESTAMPDIFF(SECOND, COALESCE(m.started_at, m.created_at), NOW()) AS age_sec
       FROM ranked_matches m
      WHERE m.status IN ('waiting','live')
      ORDER BY m.id DESC`
  );
  const matchIds = matches.map((row) => num(row.id));

  const playersByMatch = new Map();
  const betsByMatch = new Map();
  const spectatorsByMatch = new Map();
  if (matchIds.length) {
    const playerRows = await q(
      `SELECT p.match_id, p.team, p.ready, u.id, u.username, u.game_name
         FROM ranked_match_players p
         JOIN users u ON u.id = p.user_id
        WHERE p.match_id IN (?)
        ORDER BY p.match_id ASC, p.team ASC, p.slot ASC`,
      [matchIds]
    );
    for (const row of playerRows) {
      const key = num(row.match_id);
      if (!playersByMatch.has(key)) playersByMatch.set(key, []);
      playersByMatch.get(key).push(row);
    }
    const betRows = await q(
      `SELECT match_id, COUNT(*) AS bets, SUM(settled = 0) AS unsettled, COALESCE(SUM(amount), 0) AS total
         FROM ranked_bets WHERE match_id IN (?) GROUP BY match_id`,
      [matchIds]
    );
    for (const row of betRows) betsByMatch.set(num(row.match_id), row);
    const spectatorRows = await q(
      'SELECT match_id, COUNT(*) AS c FROM ranked_spectators WHERE match_id IN (?) GROUP BY match_id',
      [matchIds]
    );
    for (const row of spectatorRows) spectatorsByMatch.set(num(row.match_id), row);
  }

  // 票据：聚合给计数，明细给列表（明细有上限，计数不受影响）
  const ticketAgg = await q(
    `SELECT t.server_key, t.state, COUNT(*) AS c,
            MAX(TIMESTAMPDIFF(SECOND, t.created_at, NOW())) AS oldest_sec,
            SUM(${STALE_SQL}) AS stale,
            MAX(CASE WHEN ${STALE_SQL} THEN TIMESTAMPDIFF(SECOND, t.created_at, NOW()) END) AS stale_oldest_sec,
            SUM(${ORPHAN_SQL}) AS orphaned
       FROM arena_tickets t
       LEFT JOIN ranked_matches m ON m.id = t.match_id
      WHERE t.state IN (?)
      GROUP BY t.server_key, t.state`,
    [ACTIVE_TICKET_STATES]
  );
  const ticketRows = await q(
    `SELECT t.id, t.server_key, t.user_id, t.purpose, t.state, t.ready, t.match_id, t.created_at,
            TIMESTAMPDIFF(SECOND, t.created_at, NOW()) AS age_sec,
            u.username, u.game_name
       FROM arena_tickets t
       JOIN users u ON u.id = t.user_id
      WHERE t.state IN (?)
      ORDER BY t.id DESC
      LIMIT 400`,
    [ACTIVE_TICKET_STATES]
  );

  const challengeRooms = await q(
    `SELECT r.id, r.title, r.mode, r.map, r.server_key, r.status, r.max_players,
            r.created_at, r.started_at, r.time_limit_sec,
            u.username AS host,
            (SELECT COUNT(*) FROM challenge_room_players p WHERE p.room_id = r.id) AS players,
            (SELECT COUNT(*) FROM challenge_room_players p WHERE p.room_id = r.id AND p.ready = 1) AS ready,
            (SELECT COUNT(*) FROM challenge_spectators s WHERE s.room_id = r.id) AS spectators
       FROM challenge_rooms r
       LEFT JOIN users u ON u.id = r.host_id
      WHERE r.status IN ('waiting','live')
      ORDER BY r.id DESC`
  );

  const challengeQueue = await q(
    `SELECT cq.id, cq.server_key, cq.user_id, cq.kind, cq.created_at,
            TIMESTAMPDIFF(SECOND, cq.created_at, NOW()) AS age_sec,
            u.username, u.game_name
       FROM challenge_queue cq
       JOIN users u ON u.id = cq.user_id
      ORDER BY cq.server_key ASC, cq.created_at ASC`
  );

  const rankedQueue = await q(
    `SELECT rq.user_id, rq.mode, rq.joined_at, rq.matched_match_id,
            TIMESTAMPDIFF(SECOND, rq.joined_at, NOW()) AS elapsed_sec,
            u.username, u.game_name
       FROM ranked_queue rq
       JOIN users u ON u.id = rq.user_id
      ORDER BY rq.joined_at ASC
      LIMIT 200`
  );

  const tokenAgg = await q(
    `SELECT server_key, COUNT(*) AS c FROM launch_tokens
      WHERE used_at IS NULL AND expires_at > NOW()
      GROUP BY server_key`
  );

  const out = servers.map((server) => {
    const key = server.server_key;
    const a2s = {
      online: Boolean(num(server.online)),
      players: num(server.players),
      maxPlayers: num(server.max_players),
      map: server.map || null,
      pingMs: num(server.ping_ms),
      updatedAt: server.updated_at || null,
      ageSec: server.status_age_sec === null ? null : num(server.status_age_sec),
    };
    const a2sFresh = a2s.ageSec !== null && a2s.ageSec <= limits.a2sStaleSec;

    const serverMatches = matches
      .filter((row) => row.server_key === key)
      .map((row) =>
        publicMatch(row, playersByMatch.get(num(row.id)) || [], betsByMatch.get(num(row.id)), spectatorsByMatch.get(num(row.id)))
      );

    const counts = { waiting: 0, in_server: 0, queued: 0, matched: 0, spectating: 0 };
    let oldestTicketSec = 0;
    let staleCount = 0;
    let staleOldestSec = 0;
    let orphaned = 0;
    for (const row of ticketAgg) {
      if (row.server_key !== key) continue;
      counts[row.state] = num(row.c);
      oldestTicketSec = Math.max(oldestTicketSec, num(row.oldest_sec));
      staleCount += num(row.stale);
      staleOldestSec = Math.max(staleOldestSec, num(row.stale_oldest_sec));
      orphaned += num(row.orphaned);
    }
    const ticketTotal = Object.values(counts).reduce((sum, value) => sum + value, 0);
    const tickets = ticketRows
      .filter((row) => row.server_key === key)
      .map((row) => ({
        id: num(row.id),
        userId: num(row.user_id),
        username: row.username,
        gameName: row.game_name,
        purpose: row.purpose,
        state: row.state,
        ready: Boolean(row.ready),
        matchId: row.match_id ? num(row.match_id) : null,
        createdAt: row.created_at,
        ageSec: num(row.age_sec),
      }));

    const rooms = challengeRooms
      .filter((row) => row.server_key === key)
      .map((row) => ({
        id: num(row.id),
        title: row.title,
        mode: row.mode,
        map: row.map || null,
        status: row.status,
        host: row.host || null,
        maxPlayers: num(row.max_players),
        players: num(row.players),
        ready: num(row.ready),
        spectators: num(row.spectators),
        createdAt: row.created_at,
        startedAt: row.started_at || null,
        timeLimitSec: num(row.time_limit_sec) || 900,
      }));

    const queue = challengeQueue
      .filter((row) => row.server_key === key)
      .map((row) => ({
        id: num(row.id),
        userId: num(row.user_id),
        username: row.username,
        gameName: row.game_name,
        kind: row.kind,
        createdAt: row.created_at,
        ageSec: num(row.age_sec),
      }));

    // 排位队列本身不绑服务器：只有已经配到本服对局的人才算这间房的；
    // 还没配上的不往每间房复制，统一在 totals.rankedQueueUnmatched 里给全平台计数。
    const serverRankedQueue = rankedQueue
      .filter((row) => row.matched_match_id && serverMatches.some((match) => match.id === num(row.matched_match_id)))
      .map((row) => ({
        userId: num(row.user_id),
        username: row.username,
        gameName: row.game_name,
        mode: row.mode,
        joinedAt: row.joined_at,
        elapsedSec: num(row.elapsed_sec),
        matchedMatchId: row.matched_match_id ? num(row.matched_match_id) : null,
      }));

    const issues = [];
    const hasPlatformState = serverMatches.length > 0 || ticketTotal > 0 || rooms.length > 0 || queue.length > 0;

    if (!a2s.online && hasPlatformState) {
      issues.push({
        level: 'bad',
        code: 'OFFLINE_WITH_STATE',
        text: '服务器离线，但平台还挂着对局或票据',
      });
    }
    for (const match of serverMatches) {
      if (match.status === 'waiting' && match.ageSec > limits.waitingStaleMin * 60) {
        issues.push({
          level: 'bad',
          code: 'WAITING_TOO_LONG',
          text: `第 ${match.id} 场等待开赛已 ${Math.round(match.ageSec / 60)} 分钟`,
          matchId: match.id,
        });
      }
      if (match.status === 'live' && a2s.online && a2s.players === 0 && a2sFresh && match.ageSec > limits.liveEmptyMin * 60) {
        issues.push({
          level: 'bad',
          code: 'LIVE_BUT_EMPTY',
          text: `第 ${match.id} 场平台记为进行中，服务器上 0 人`,
          matchId: match.id,
        });
      }
      if (match.matchType === 'arena' && match.status === 'waiting' && match.ageSec > limits.arenaNoticeSec) {
        issues.push({
          level: 'warn',
          code: 'ARENA_WAITING',
          text: `第 ${match.id} 场擂台局在等开赛（${match.readyCount}/${match.players.length} 已准备）`,
          matchId: match.id,
        });
      }
    }
    if (counts.spectating > SPECTATOR_LIMIT) {
      issues.push({
        level: 'bad',
        code: 'SPECTATORS_OVER_LIMIT',
        text: `观战 ${counts.spectating}/${SPECTATOR_LIMIT} 超出上限`,
      });
    }
    if (counts.queued > QUEUE_LIMIT) {
      issues.push({
        level: 'bad',
        code: 'QUEUE_OVER_LIMIT',
        text: `排队 ${counts.queued}/${QUEUE_LIMIT} 超出上限`,
      });
    }
    // 只看滞留票据：挂在进行中对局上的票据跟着对局走，打得久不算滞留；
    // 在服票据是玩家正在服里玩，也不算。
    if (staleCount > 0 && staleOldestSec > limits.ticketStaleMin * 60) {
      issues.push({
        level: 'warn',
        code: 'TICKETS_TOO_OLD',
        text: `${staleCount} 张票据滞留，最早的已经挂了 ${Math.round(staleOldestSec / 60)} 分钟`,
      });
    }
    if (orphaned > 0) {
      issues.push({
        level: 'warn',
        code: 'TICKETS_ORPHANED',
        text: `有 ${orphaned} 张票据还挂在上局，找不到对应的对局`,
      });
    }
    if (rooms.some((room) => room.status === 'live') && a2s.online && a2s.players === 0 && a2sFresh) {
      issues.push({
        level: 'warn',
        code: 'CHALLENGE_LIVE_BUT_EMPTY',
        text: '约战房记为进行中，服务器上 0 人',
      });
    }

    const level = issues.some((issue) => issue.level === 'bad')
      ? 'bad'
      : issues.length
        ? 'warn'
        : 'ok';

    const hasLive = serverMatches.some((match) => match.status === 'live') || rooms.some((room) => room.status === 'live');

    return {
      serverKey: key,
      name: server.name,
      ip: server.ip,
      port: num(server.port),
      mode: server.mode || '混战',
      enabled: Boolean(num(server.enabled)),
      isMatch: Boolean(num(server.is_match)),
      a2s,
      platform: {
        matches: serverMatches,
        tickets: {
          counts,
          total: ticketTotal,
          oldestSec: oldestTicketSec,
          staleCount,
          staleOldestSec,
          orphaned,
          spectatorLimit: SPECTATOR_LIMIT,
          queueLimit: QUEUE_LIMIT,
          list: tickets,
          listTruncated: ticketTotal > tickets.length,
        },
        challengeRooms: rooms,
        challengeQueue: queue,
        rankedQueue: serverRankedQueue,
        activeTokens: num(tokenAgg.find((row) => row.server_key === key)?.c),
      },
      verdict: { level, issues },
      actions: {
        canReset: hasPlatformState,
        resetNeedsAdmin: hasLive,
      },
    };
  });

  return {
    servers: out,
    thresholds: limits,
    totals: {
      servers: out.length,
      withIssues: out.filter((server) => server.verdict.level !== 'ok').length,
      bad: out.filter((server) => server.verdict.level === 'bad').length,
      matches: out.reduce((sum, server) => sum + server.platform.matches.length, 0),
      tickets: out.reduce((sum, server) => sum + server.platform.tickets.total, 0),
      rankedQueue: rankedQueue.length,
      rankedQueueUnmatched: rankedQueue.filter((row) => !row.matched_match_id).length,
    },
    generatedAt: new Date().toISOString(),
  };
}

/** 事务内作废一场对局：退竞猜、清排队、清观战、关票据。不计分。 */
async function voidMatchInTx(conn, matchId) {
  const [[match]] = await conn.query(
    'SELECT id, server_key, status, mode, match_type FROM ranked_matches WHERE id = ? FOR UPDATE',
    [matchId]
  );
  if (!match) throw notFound('对局不存在');
  if (!ACTIVE_MATCH_STATES.includes(match.status)) throw conflict('对局已经结束，不需要取消');

  await conn.query("UPDATE ranked_matches SET status = 'cancelled', finished_at = NOW() WHERE id = ?", [matchId]);

  const [bets] = await conn.query('SELECT id, user_id, amount FROM ranked_bets WHERE match_id = ? AND settled = 0', [matchId]);
  let refundAmount = 0;
  for (const bet of bets) {
    refundAmount += num(bet.amount);
    await conn.query('UPDATE wallets SET coins = coins + ? WHERE user_id = ?', [num(bet.amount), bet.user_id]);
    await conn.query('UPDATE ranked_bets SET settled = 1, payout = ? WHERE id = ?', [num(bet.amount), bet.id]);
    await conn.query('INSERT INTO coin_transactions (user_id, amount, reason) VALUES (?, ?, ?)', [
      bet.user_id,
      num(bet.amount),
      'ranked_refund',
    ]);
  }

  const [players] = await conn.query('SELECT user_id FROM ranked_match_players WHERE match_id = ?', [matchId]);
  if (players.length) {
    await conn.query('DELETE FROM ranked_queue WHERE user_id IN (?) OR matched_match_id = ?', [
      players.map((player) => player.user_id),
      matchId,
    ]);
  }
  await conn.query('DELETE FROM ranked_spectators WHERE match_id = ?', [matchId]);
  const [tickets] = await conn.query(
    'UPDATE arena_tickets SET state = ? WHERE match_id = ? AND state IN (?)',
    ['closed', matchId, ACTIVE_TICKET_STATES]
  );

  return {
    matchId: num(match.id),
    serverKey: match.server_key,
    previousStatus: match.status,
    matchType: match.match_type || 'queue',
    players: players.length,
    betsRefunded: bets.length,
    refundAmount,
    ticketsClosed: num(tickets.affectedRows),
  };
}

/**
 * 审计上下文：路由把真实 req 传进来（带 IP 与 requestId）；只传 actor 的老调用方退化成无 IP 的上下文。
 */
function contextReq(options) {
  if (options && options.req) return options.req;
  return { user: options ? options.actor : null, headers: {}, socket: {} };
}

/** 对象级限制：ops 只能处置 user / creator；owner 账号谁都不能处置。 */
function assertTargetAllowed(actor, targetRole, what) {
  if (!actor || !actor.role) return;
  if (!canActOnRole(actor.role, targetRole)) {
    throw forbidden(actor.role === 'ops' ? '运营只能' + what + '玩家或作者账号' : '不能' + what + '所有者账号');
  }
}

function cleanReason(reason, fallback = '管理台处置') {
  const text = String(reason == null ? '' : reason).trim();
  return (text || fallback).slice(0, 200);
}

/**
 * 取消（作废）一场对局。waiting：ops 可做；live：只有 admin 能作废。
 *
 * 一致性：状态转移、竞猜退款、排队 / 观战清理、票据关闭与审计写在同一个事务里；
 * 对局行先 FOR UPDATE，结算与取消并发时只有一个能成功（另一个看到状态已变，回 409）。
 * 重复提交不会重复退款：第二次进来时状态已经不是 waiting / live。
 */
async function cancelMatch(matchId, options = {}) {
  const { actor, reason, allowLive } = options;
  const req = contextReq(options);
  const id = Number(matchId);
  if (!Number.isInteger(id) || id <= 0) throw badRequest('对局 id 不合法');

  const row = await one('SELECT id, status, server_key FROM ranked_matches WHERE id = ? LIMIT 1', [id]);
  if (!row) throw notFound('对局不存在');
  if (!ACTIVE_MATCH_STATES.includes(row.status)) throw conflict('对局已经结束或已取消，不需要重复取消');
  if (row.status === 'live' && !allowLive) throw forbidden('进行中的对局只有管理员可以作废');

  const result = await withTransaction(async (conn) => {
    const data = await voidMatchInTx(conn, id);
    await logActionInTx(conn, req, {
      action: 'room.match.cancel',
      targetType: 'match',
      targetId: id,
      detail: { ...data, reason: cleanReason(reason) },
    });
    return data;
  });

  bumpRoomState();
  return result;
}

/**
 * 复位房间：把这台服在平台侧的对局、票据、约战房、排队全部归零。不碰游戏服进程。
 *
 * dryRun = true 时只返回影响摘要（给确认弹窗看），不写任何东西。
 * 执行时：先锁这台服的活动对局与进行中的约战房，再逐场作废（退竞猜 / 清队列 / 关票据），
 * 然后关剩余票据与约战房、清排队；提交前复核没有票据或排队还挂在已作废的对局上；
 * 审计与变更在同一个事务里。死锁或锁等待超时有上限地重试。
 */
async function resetRoom(serverKey, options = {}) {
  const { actor, reason, allowLive, dryRun } = options;
  const req = contextReq(options);
  const key = String(serverKey || '').trim();
  if (!key) throw badRequest('服务器标识不能为空');
  const server = await one('SELECT id, server_key, name FROM servers WHERE server_key = ? LIMIT 1', [key]);
  if (!server) throw notFound('服务器不存在');

  const result = await withTransaction(async (conn) => {
    const [matches] = await conn.query(
      'SELECT id, status FROM ranked_matches WHERE server_key = ? AND status IN (?) FOR UPDATE',
      [key, ACTIVE_MATCH_STATES]
    );
    const [liveRooms] = await conn.query(
      "SELECT id FROM challenge_rooms WHERE server_key = ? AND status = 'live' FOR UPDATE",
      [key]
    );
    const needsAdmin = matches.some((match) => match.status === 'live') || liveRooms.length > 0;
    if (needsAdmin && !allowLive) {
      throw forbidden('这间房有进行中的对局或约战，需要管理员才能复位');
    }

    if (dryRun) {
      const [[tickets]] = await conn.query(
        'SELECT COUNT(*) AS c FROM arena_tickets WHERE server_key = ? AND state IN (?)',
        [key, ACTIVE_TICKET_STATES]
      );
      const [[rooms]] = await conn.query(
        "SELECT COUNT(*) AS c FROM challenge_rooms WHERE server_key = ? AND status IN ('waiting','live')",
        [key]
      );
      const [[queue]] = await conn.query('SELECT COUNT(*) AS c FROM challenge_queue WHERE server_key = ?', [key]);
      const [[bets]] = await conn.query(
        'SELECT COUNT(*) AS c, COALESCE(SUM(b.amount), 0) AS total FROM ranked_bets b JOIN ranked_matches m ON m.id = b.match_id WHERE m.server_key = ? AND m.status IN (?) AND b.settled = 0',
        [key, ACTIVE_MATCH_STATES]
      );
      return {
        dryRun: true,
        serverKey: key,
        serverName: server.name,
        needsAdmin,
        impact: {
          matches: matches.length,
          liveMatches: matches.filter((match) => match.status === 'live').length,
          tickets: num(tickets.c),
          challengeRooms: num(rooms.c),
          challengeQueue: num(queue.c),
          unsettledBets: num(bets.c),
          refundAmount: num(bets.total),
        },
      };
    }

    const cancelled = [];
    for (const match of matches) {
      cancelled.push(await voidMatchInTx(conn, num(match.id)));
    }

    const [tickets] = await conn.query(
      'UPDATE arena_tickets SET state = ? WHERE server_key = ? AND state IN (?)',
      ['closed', key, ACTIVE_TICKET_STATES]
    );
    const [rooms] = await conn.query(
      "UPDATE challenge_rooms SET status = 'closed', closed_at = NOW() WHERE server_key = ? AND status IN ('waiting','live')",
      [key]
    );
    const [queue] = await conn.query('DELETE FROM challenge_queue WHERE server_key = ?', [key]);
    const [rankedQueue] = await conn.query(
      'DELETE rq FROM ranked_queue rq JOIN ranked_match_players p ON p.user_id = rq.user_id JOIN ranked_matches m ON m.id = p.match_id WHERE m.server_key = ?',
      [key]
    );

    // 提交前复核：没有活跃票据还挂在已作废的对局上，也没有排队行指向它们。
    const cancelledIds = cancelled.map((match) => match.matchId);
    if (cancelledIds.length) {
      const [[danglingTickets]] = await conn.query(
        'SELECT COUNT(*) AS c FROM arena_tickets WHERE match_id IN (?) AND state IN (?)',
        [cancelledIds, ACTIVE_TICKET_STATES]
      );
      const [[danglingQueue]] = await conn.query(
        'SELECT COUNT(*) AS c FROM ranked_queue WHERE matched_match_id IN (?)',
        [cancelledIds]
      );
      if (num(danglingTickets.c) > 0 || num(danglingQueue.c) > 0) {
        throw new Error('复位复核失败：仍有票据或排队挂在已作废的对局上，已整体回滚');
      }
    }

    const data = {
      serverKey: key,
      matchesCancelled: cancelled.length,
      matches: cancelled,
      // 作废对局时已经关掉的票据也要算进来，否则复位结果里的票据数会少报
      ticketsClosed: num(tickets.affectedRows) + cancelled.reduce((sum, match) => sum + num(match.ticketsClosed), 0),
      challengeRoomsClosed: num(rooms.affectedRows),
      challengeQueueCleared: num(queue.affectedRows),
      rankedQueueCleared: num(rankedQueue.affectedRows),
    };
    await logActionInTx(conn, req, {
      action: 'room.reset',
      targetType: 'server',
      detail: { ...data, matches: cancelledIds, reason: cleanReason(reason) },
    });
    return data;
  });

  if (!dryRun) bumpRoomState();
  return result;
}

/**
 * 清票：按 id / 服务器 / 状态 / 用户 / 存续时长 / 「只清滞留」关掉活跃票据。
 * 至少要有一个筛选条件，避免「一键清空全平台票据」这种误触。
 *
 * staleOnly = 只清滞留票据（不在服、也没挂在进行中的对局上）。它总是带时长门槛
 * （没给 olderThanMinutes 就用对账阈值），不会误关刚签发、玩家正在进服路上的票。
 *
 * 一致性：候选行只读选出后，在事务里按 id 升序锁票据行（不锁 ranked_matches，
 * 和竞技场开局的加锁顺序一致，避免死锁），复核仍是活跃状态再关闭；审计同事务。
 * 明确点了玩家或票据时做对象级限制：运营不能动 admin / owner 的票。
 */
async function closeTickets(options = {}) {
  const { ticketIds, serverKey, states, olderThanMinutes, userId, staleOnly, actor, reason } = options;
  const req = contextReq(options);
  const where = ['t.state IN (?)'];
  const params = [ACTIVE_TICKET_STATES];
  const filters = [];

  const ids = (Array.isArray(ticketIds) ? ticketIds : []).map(Number).filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length) {
    where.push('t.id IN (?)');
    params.push(ids);
    filters.push('id×' + ids.length);
  }
  if (serverKey) {
    where.push('t.server_key = ?');
    params.push(String(serverKey));
    filters.push('server=' + serverKey);
  }
  if (userId) {
    where.push('t.user_id = ?');
    params.push(Number(userId));
    filters.push('user=' + userId);
  }
  if (Array.isArray(states) && states.length) {
    const wanted = states.filter((state) => ACTIVE_TICKET_STATES.includes(state));
    if (!wanted.length) throw badRequest('票据状态不合法');
    where.push('t.state IN (?)');
    params.push(wanted);
    filters.push('state=' + wanted.join('/'));
  }
  const minutes = Number(olderThanMinutes);
  const hasMinutes = Number.isFinite(minutes) && minutes > 0;
  if (hasMinutes) {
    where.push('t.created_at < (NOW() - INTERVAL ? MINUTE)');
    params.push(Math.round(minutes));
    filters.push('olderThan=' + Math.round(minutes) + 'min');
  }
  if (staleOnly) {
    const staleMinutes = hasMinutes ? Math.round(minutes) : thresholds().ticketStaleMin;
    where.push(STALE_SQL + ' AND t.created_at < (NOW() - INTERVAL ? MINUTE)');
    params.push(staleMinutes);
    filters.push('staleOnly>' + staleMinutes + 'min');
  }
  if (!filters.length) throw badRequest('至少要指定票据、服务器、用户、状态、时长或「只清滞留」其中一项');

  // 带上 ranked_matches 是为了判断「滞留」；两张表都有 id / server_key / created_at，条件一律写 t.
  const from = TICKET_JOIN_SQL;
  const clause = where.join(' AND ');
  const candidates = await q(
    'SELECT t.id, t.server_key, t.user_id, t.state FROM ' + from + ' WHERE ' + clause + ' ORDER BY t.id ASC LIMIT 500',
    params
  );
  if (!candidates.length) return { closed: 0, tickets: [], filters };

  const targeted = Boolean(userId) || ids.length > 0;
  const result = await withTransaction(async (conn) => {
    const [locked] = await conn.query(
      'SELECT id, server_key, user_id, state FROM arena_tickets WHERE id IN (?) AND state IN (?) ORDER BY id ASC FOR UPDATE',
      [candidates.map((row) => num(row.id)), ACTIVE_TICKET_STATES]
    );
    let rows = locked;
    if (targeted && rows.length) {
      const ownerIds = [...new Set(rows.map((row) => num(row.user_id)))];
      const [owners] = await conn.query('SELECT id, role FROM users WHERE id IN (?)', [ownerIds]);
      const roleById = new Map(owners.map((row) => [num(row.id), row.role]));
      for (const row of rows) {
        assertTargetAllowed(actor, roleById.get(num(row.user_id)), '清理');
      }
    }
    if (staleOnly && rows.length) {
      // 票据行已锁；再按「滞留」口径复核一次，把选候选到加锁之间变成跟着对局的票放过。
      const [stillStale] = await conn.query(
        'SELECT t.id FROM ' + from + ' WHERE t.id IN (?) AND ' + STALE_SQL,
        [rows.map((row) => num(row.id))]
      );
      const staleIds = new Set(stillStale.map((row) => num(row.id)));
      rows = rows.filter((row) => staleIds.has(num(row.id)));
    }
    if (!rows.length) return { closed: 0, tickets: [], filters };

    const closing = rows.map((row) => num(row.id));
    const [updated] = await conn.query(
      "UPDATE arena_tickets SET state = 'closed' WHERE id IN (?) AND state IN (?)",
      [closing, ACTIVE_TICKET_STATES]
    );
    const closed = num(updated.affectedRows);
    await logActionInTx(conn, req, {
      action: 'room.ticket.close',
      targetType: 'ticket',
      detail: {
        closed,
        filters,
        sample: rows.slice(0, 20).map((row) => ({ id: num(row.id), serverKey: row.server_key, userId: num(row.user_id), state: row.state })),
        reason: cleanReason(reason),
      },
    });
    return { closed, tickets: closing.slice(0, 200), filters };
  });

  if (result.closed) bumpRoomState();
  return result;
}

/**
 * 把玩家移出房间（平台侧能做的全部）：
 *   1. 关掉他在这间房的活跃票据；
 *   2. 作废他在这间房的进服凭证（含换图重连的 12 小时复用窗口）。
 * 已经在服里的玩家会在下次换图 / 重连时被插件拒绝；不会立刻把他从游戏里弹出来。
 *
 * 两步与审计在同一个事务里；对象级限制：运营不能动 admin / owner 的票据与凭证。
 * 重复执行是幂等的（第二次关 0 张票、作废 0 张凭证）。
 */
async function kickFromRoom(serverKey, userId, options = {}) {
  const { actor, reason } = options;
  const req = contextReq(options);
  const key = String(serverKey || '').trim();
  const uid = Number(userId);
  if (!key) throw badRequest('服务器标识不能为空');
  if (!Number.isInteger(uid) || uid <= 0) throw badRequest('用户 id 不合法');

  const user = await one('SELECT id, username, game_name, role FROM users WHERE id = ? LIMIT 1', [uid]);
  if (!user) throw notFound('用户不存在');

  const result = await withTransaction(async (conn) => {
    assertTargetAllowed(actor, user.role, '移出房间的');
    const [tickets] = await conn.query(
      'UPDATE arena_tickets SET state = ? WHERE server_key = ? AND user_id = ? AND state IN (?)',
      ['closed', key, uid, ACTIVE_TICKET_STATES]
    );
    const [tokens] = await conn.query(
      'UPDATE launch_tokens SET expires_at = NOW(), authorized_until = NOW() WHERE user_id = ? AND server_key = ? AND (used_at IS NULL OR authorized_until IS NULL OR authorized_until > NOW())',
      [uid, key]
    );
    const data = {
      serverKey: key,
      userId: uid,
      username: user.username,
      ticketsClosed: num(tickets.affectedRows),
      tokensRevoked: num(tokens.affectedRows),
    };
    await logActionInTx(conn, req, {
      action: 'room.kick',
      targetType: 'user',
      targetId: uid,
      detail: { ...data, reason: cleanReason(reason) },
    });
    return data;
  });

  bumpRoomState();
  return result;
}

module.exports = {
  ACTIVE_TICKET_STATES,
  ACTIVE_MATCH_STATES,
  TICKET_JOIN_SQL,
  TICKET_STALE_SQL: STALE_SQL,
  thresholds,
  listRooms,
  cancelMatch,
  resetRoom,
  closeTickets,
  kickFromRoom,
};
