'use strict';

const { q, one, getConnection } = require('../db');
const { bumpRoomState } = require('./roomState');
const { ApiError } = require('../lib/errors');
const { platformWaitTimeoutSeconds } = require('./matchPolicy');

const ARENA_SERVER_KEY = 'fcx-1v1-1';
const SPECTATOR_LIMIT = 4;
const QUEUE_LIMIT = 6;
const ACTIVE_TICKET_STATES = ['waiting', 'in_server', 'queued', 'spectating', 'matched'];

function normalizeWaitSeconds(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : platformWaitTimeoutSeconds();
}

async function isMatchParticipant(userId, matchId, conn = null) {
  if (!userId || !matchId) return false;
  const sql = 'SELECT 1 AS ok FROM ranked_match_players WHERE match_id = ? AND user_id = ? LIMIT 1';
  if (conn) {
    const [rows] = await conn.query(sql, [matchId, userId]);
    return rows.length > 0;
  }
  const rows = await q(sql, [matchId, userId]);
  return rows.length > 0;
}

/**
 * 参赛者只认真实参赛票或 ranked_match_players：
 *  - 直接查 ranked_match_players 是否含该用户（权威）；
 *  - 或票据 purpose='join' 且 state IN ('matched','in_server') 且 match_id 指向当前局。
 * 观战票（purpose='spectate' / state='spectating'）与排队票（state='queued'）
 * 无论 match_id 是什么都不算 participant。
 */
function ticketProvesParticipant(ticket, match) {
  if (!ticket || !match) return false;
  if (ticket.purpose !== 'join') return false;
  if (!['matched', 'in_server'].includes(ticket.state)) return false;
  return Number(ticket.match_id) === Number(match.id);
}

async function ensureTicket(userId, serverKey, token, purpose = 'join', ip = null) {
  if (!token) return null;
  const existing = await one('SELECT id FROM arena_tickets WHERE token = ? LIMIT 1', [token]);
  if (existing) return Number(existing.id);

  const conn = await getConnection();
  let createdId = null;
  let createdWhenIdle = false;
  try {
    await conn.beginTransaction();
    const [dup] = await conn.query('SELECT id FROM arena_tickets WHERE token = ? LIMIT 1', [token]);
    if (dup.length) {
      await conn.rollback();
      return Number(dup[0].id);
    }

    // 串行化同服签票/席位分配：观战 4 人上限必须在事务内校验，不能再被并发或
    // purpose='spectate' 无条件放行绕过。
    await conn.query('SELECT id FROM servers WHERE server_key = ? FOR UPDATE', [serverKey]);

    const [activeRows] = await conn.query(
      `SELECT id, status, created_at
         FROM ranked_matches
        WHERE server_key = ? AND status IN ('waiting','live') AND match_type = 'arena'
        ORDER BY id DESC LIMIT 1`,
      [serverKey]
    );
    const active = activeRows[0] || null;

    await conn.query(
      `UPDATE arena_tickets
          SET state = 'closed'
        WHERE user_id = ? AND server_key = ?
          AND state IN ('waiting','in_server','queued','spectating','matched')`,
      [userId, serverKey]
    );

    const ticketPurpose = purpose === 'spectate' ? 'spectate' : 'join';
    let state = 'waiting';
    let matchId = null;

    if (active) {
      const participant = await isMatchParticipant(userId, active.id, conn);
      if (ticketPurpose === 'spectate') {
        if (participant) {
          throw new ApiError(400, 'BAD_REQUEST', '参赛玩家不能以观战身份进入');
        }
        const [[row]] = await conn.query(
          `SELECT COUNT(*) AS total
             FROM arena_tickets
            WHERE server_key = ? AND state = 'spectating'
              AND created_at >= (SELECT created_at FROM ranked_matches WHERE id = ?)`,
          [serverKey, active.id]
        );
        if (Number(row?.total || 0) >= SPECTATOR_LIMIT) {
          throw new ApiError(409, 'ARENA_SPECTATE_FULL', '观战席已满（最多 4 人），等这一场结束再来');
        }
        state = 'spectating';
        matchId = null;
      } else if (participant) {
        state = active.status === 'live' ? 'in_server' : 'matched';
        matchId = Number(active.id);
      } else {
        const [[row]] = await conn.query(
          `SELECT COUNT(*) AS total
             FROM arena_tickets
            WHERE server_key = ? AND state = 'queued'
              AND (created_at >= (SELECT created_at FROM ranked_matches WHERE id = ?) OR ready = 1)`,
          [serverKey, active.id]
        );
        if (Number(row?.total || 0) >= QUEUE_LIMIT) {
          throw new ApiError(409, 'ARENA_LOCKED', '观战席与排队都已满，等这一场结束再来');
        }
        state = 'queued';
        matchId = null;
      }
    }

    const [result] = await conn.query(
      `INSERT INTO arena_tickets (token, user_id, server_key, purpose, state, match_id, ip)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [token, userId, serverKey, ticketPurpose, state, matchId, ip]
    );
    createdId = Number(result.insertId);
    createdWhenIdle = !active;
    await conn.commit();
  } catch (err) {
    try { await conn.rollback(); } catch { /* ignore */ }
    throw err;
  } finally {
    conn.release();
  }

  if (createdWhenIdle) await maybeCreateArenaMatch(serverKey);
  bumpRoomState();
  return createdId;
}

async function maybeCreateArenaMatch(serverKey) {
  const waitSec = platformWaitTimeoutSeconds();
  const conn = await getConnection();
  try {
    await conn.beginTransaction();
    // 与排位队列局互斥：任意类型的活跃对局存在时都不新建擂台局。
    const [active] = await conn.query(
      "SELECT id FROM ranked_matches WHERE server_key = ? AND status IN ('waiting','live') ORDER BY id DESC LIMIT 1 FOR UPDATE",
      [serverKey]
    );
    if (active.length) {
      await conn.rollback();
      return Number(active[0].id);
    }

    const [tickets] = await conn.query(
      `SELECT t.id, t.user_id FROM arena_tickets t
        JOIN users u ON u.id = t.user_id
        WHERE t.server_key = ? AND t.purpose = 'join'
          AND (t.state IN ('waiting','in_server') OR (t.state = 'queued' AND t.ready = 1))
          AND t.created_at > (NOW() - INTERVAL ? SECOND)
        ORDER BY (t.state = 'queued') ASC, t.id ASC LIMIT 2 FOR UPDATE`,
      [serverKey, waitSec]
    );
    if (tickets.length < 2) {
      await conn.rollback();
      return null;
    }

    const [serverRows] = await conn.query(
      `SELECT s.server_key, st.map
         FROM servers s
         LEFT JOIN server_status st ON st.server_id = s.id
        WHERE s.server_key = ? AND s.is_match = 1
        LIMIT 1`,
      [serverKey]
    );
    if (!serverRows.length) {
      await conn.rollback();
      return null;
    }

    const [matchResult] = await conn.query(
      `INSERT INTO ranked_matches (mode, server_key, map, status, match_type)
       VALUES ('1v1', ?, ?, 'waiting', 'arena')`,
      [serverKey, serverRows[0].map || null]
    );
    const matchId = matchResult.insertId;
    for (let i = 0; i < tickets.length; i++) {
      const [ratingRows] = await conn.query(
        "SELECT rating FROM ranked_mode_profiles WHERE user_id = ? AND mode = '1v1' LIMIT 1",
        [tickets[i].user_id]
      );
      const rating = ratingRows.length ? Number(ratingRows[0].rating) : 1000;
      await conn.query(
        `INSERT INTO ranked_match_players (match_id, user_id, team, slot, ready, rating_before)
         VALUES (?, ?, ?, ?, 0, ?)`,
        [matchId, tickets[i].user_id, i === 0 ? 'a' : 'b', 1, rating]
      );
    }
    await conn.query(
      `UPDATE arena_tickets SET state = 'matched', match_id = ? WHERE id IN (?, ?)`,
      [matchId, tickets[0].id, tickets[1].id]
    );
    await conn.commit();
    return Number(matchId);
  } catch (err) {
    try { await conn.rollback(); } catch { /* ignore */ }
    throw err;
  } finally {
    conn.release();
  }
}

/** 当前擂台局：只认 match_type='arena'，排位队列局不再被当作擂台局 */
async function activeMatch(serverKey) {
  return one(
    `SELECT id, status, match_type, started_at, created_at
       FROM ranked_matches
      WHERE server_key = ? AND status IN ('waiting','live') AND match_type = 'arena'
      ORDER BY id DESC LIMIT 1`,
    [serverKey]
  );
}

/** 票据计数按当前局：观战/排队票需属于当前局（或 ready=1 的胜者自动排队票） */
async function countTickets(serverKey, state, match = null) {
  if (!match) return 0;
  const sql =
    state === 'spectating'
      ? `SELECT COUNT(*) AS total FROM arena_tickets
          WHERE server_key = ? AND state = 'spectating'
            AND created_at >= (SELECT created_at FROM ranked_matches WHERE id = ?)`
      : `SELECT COUNT(*) AS total FROM arena_tickets
          WHERE server_key = ? AND state = 'queued'
            AND (created_at >= (SELECT created_at FROM ranked_matches WHERE id = ?) OR ready = 1)`;
  const row = await one(sql, [serverKey, match.id]);
  return Number(row?.total || 0);
}

function ticketBelongsToMatch(ticket, match) {
  if (!ticket || !match) return false;
  const ticketAt = new Date(ticket.created_at ?? ticket.createdAt).getTime();
  const matchStart = new Date(match.created_at).getTime();
  if (!Number.isFinite(ticketAt) || !Number.isFinite(matchStart)) return false;
  if (ticket.state === 'spectating') return ticketAt >= matchStart;
  if (ticket.state === 'queued') return ticketAt >= matchStart || Number(ticket.ready) === 1;
  return true;
}

function buildArenaState(serverKey, match, spectatorCount, queueLength, ticket, participant) {
  const activeTicket = match && ticketBelongsToMatch(ticket, match) ? ticket : null;
  const queued = Boolean(activeTicket && activeTicket.state === 'queued' && !participant);
  const spectating = Boolean(activeTicket && activeTicket.state === 'spectating' && !participant);
  const spectatorHasSeat = spectating || spectatorCount < SPECTATOR_LIMIT;
  return {
    key: serverKey,
    phase: match ? (match.status === 'live' ? 'live' : 'waiting') : 'idle',
    matchId: match ? Number(match.id) : null,
    queueLength,
    queueLimit: QUEUE_LIMIT,
    spectatorCount,
    spectatorLimit: SPECTATOR_LIMIT,
    participant: Boolean(participant && match),
    queued,
    spectating,
    joinMode: !match
      ? 'join'
      : participant
        ? 'join'
        : spectatorHasSeat
          ? 'spectate'
          : queueLength < QUEUE_LIMIT
            ? 'queue'
            : 'locked',
  };
}

async function getArenaState(userId, serverKey) {
  const match = await activeMatch(serverKey);
  const spectatorCount = match ? await countTickets(serverKey, 'spectating', match) : 0;
  const queueLength = match ? await countTickets(serverKey, 'queued', match) : 0;
  const ticket = userId
    ? await one(
        `SELECT id, purpose, state, match_id, ready, created_at
           FROM arena_tickets
          WHERE user_id = ? AND server_key = ?
            AND state IN ('waiting','in_server','queued','spectating','matched')
          ORDER BY id DESC LIMIT 1`,
        [userId, serverKey]
      )
    : null;

  let participant = false;
  if (match) {
    if (userId && (await isMatchParticipant(userId, match.id))) participant = true;
    else if (ticketProvesParticipant(ticket, match)) participant = true;
  }
  return buildArenaState(serverKey, match, spectatorCount, queueLength, ticket, participant);
}

/**
 * 批量取擂台（A1）状态：一次拿回多台服的擂台态。
 * 两次批量查询：1) 各服的擂台对局（内联 EXISTS 判断当前用户是否参赛者，避免按服追加查询）；2) 各服的票据。
 */
async function getArenaStatesForUser(userId, serverKeys) {
  const states = new Map();
  const keys = (serverKeys || []).filter(Boolean);
  if (!keys.length) return states;

  const matchRows = await q(
    `SELECT id, server_key, status, created_at,
            EXISTS(
              SELECT 1 FROM ranked_match_players p
               WHERE p.match_id = ranked_matches.id AND p.user_id = ?
            ) AS my_participant
       FROM ranked_matches
      WHERE server_key IN (?)
        AND status IN ('waiting','live')
        AND match_type = 'arena'
      ORDER BY id DESC`,
    [userId || 0, keys]
  );
  const matchByServer = new Map();
  for (const row of matchRows) {
    if (matchByServer.has(row.server_key)) continue;
    matchByServer.set(row.server_key, row);
  }

  const ticketRows = await q(
    `SELECT t.server_key, t.state, t.id, t.user_id, t.purpose, t.match_id, t.ready, t.created_at
       FROM arena_tickets t
      WHERE t.server_key IN (?)
        AND t.state IN ('waiting','in_server','queued','spectating','matched')`,
    [keys]
  );

  const perServer = new Map();
  for (const key of keys) {
    perServer.set(key, { spectatorCount: 0, queueLength: 0, myTicket: null });
  }
  for (const row of ticketRows) {
    const bucket = perServer.get(row.server_key);
    if (!bucket) continue;
    const match = matchByServer.get(row.server_key) || null;
    if (match) {
      const matchStart = new Date(match.created_at).getTime();
      const ticketAt = new Date(row.created_at).getTime();
      const isCurrent = ticketAt >= matchStart;
      if (row.state === 'spectating' && isCurrent) bucket.spectatorCount += 1;
      if (row.state === 'queued' && (isCurrent || Number(row.ready) === 1)) bucket.queueLength += 1;
    }
    if (userId && Number(row.user_id) === Number(userId)) {
      if (!bucket.myTicket || Number(row.id) > Number(bucket.myTicket.id)) {
        bucket.myTicket = {
          id: Number(row.id),
          state: row.state,
          matchId: Number(row.match_id || 0),
          match_id: Number(row.match_id || 0),
          purpose: row.purpose,
          ready: row.ready,
          created_at: row.created_at,
        };
      }
    }
  }

  for (const key of keys) {
    const bucket = perServer.get(key);
    const match = matchByServer.get(key) || null;
    const ticket = bucket.myTicket;
    // 权威参赛名单：ranked_match_players 里有当前用户即参赛者（不依赖票据是否还在）
    const participant = Boolean(
      match &&
        (Number(match.my_participant) === 1 || ticketProvesParticipant(ticket, match))
    );
    states.set(
      key,
      buildArenaState(key, match, bucket.spectatorCount, bucket.queueLength, ticket, participant)
    );
  }
  return states;
}

async function activeArenaByServer() {
  const rows = await q(
    `SELECT id, server_key, status
       FROM ranked_matches
      WHERE status IN ('waiting','live') AND match_type = 'arena'`
  );
  const map = new Map();
  for (const row of rows) map.set(row.server_key, row);
  return map;
}

/**
 * 擂台对局与票据过期回收（由 serverPoller 每 15s 调用，也可测试直接调用）。
 *
 * 规则（2026-12-21 用户拍板）：
 *  - 平台侧等待 1 分钟：waiting 的擂台局超过阈值仍未开赛 → cancelled，关闭绑定票据；
 *  - 没有活跃擂台局时，观战票关闭、排队/等待票超过阈值关闭（不再历史累计）；
 *  - 活跃擂台局期间，仅当前局的观战/排队票有效；旧局观战票与超时等待票回收；
 *  - 绑定已结束/不存在对局的参赛票关闭。
 */
async function expireStaleArena(options = {}) {
  const waitSec = normalizeWaitSeconds(options.waitTimeoutSec);
  const scopeKey = options.serverKey ? String(options.serverKey) : null;
  const conn = await getConnection();
  let cancelledMatches = 0;
  let closedTickets = 0;
  try {
    await conn.beginTransaction();

    // 1) 平台侧等待超时的擂台等待局：取消并关闭绑定该局的票据
    const staleParams = [waitSec];
    let staleScope = '';
    if (scopeKey) {
      staleScope = ' AND server_key = ?';
      staleParams.push(scopeKey);
    }
    const [stale] = await conn.query(
      `SELECT id FROM ranked_matches
        WHERE match_type = 'arena' AND status = 'waiting'
          AND created_at < DATE_SUB(NOW(), INTERVAL ? SECOND)${staleScope}
        FOR UPDATE`,
      staleParams
    );
    if (stale.length) {
      const ids = stale.map((row) => Number(row.id));
      const [r1] = await conn.query(
        `UPDATE ranked_matches
            SET status = 'cancelled', finished_at = NOW()
          WHERE id IN (?) AND status = 'waiting'`,
        [ids]
      );
      cancelledMatches += r1.affectedRows;
      const [r2] = await conn.query(
        `UPDATE arena_tickets
            SET state = 'closed'
          WHERE match_id IN (?)
            AND state IN ('waiting','in_server','queued','spectating','matched')`,
        [ids]
      );
      closedTickets += r2.affectedRows;
    }

    const activeParams = [];
    let activeScope = '';
    if (scopeKey) {
      activeScope = ' AND server_key = ?';
      activeParams.push(scopeKey);
    }
    const [actives] = await conn.query(
      `SELECT id, server_key, status, created_at
         FROM ranked_matches
        WHERE match_type = 'arena' AND status IN ('waiting','live')${activeScope}`,
      activeParams
    );
    const activeByServer = new Map();
    const activeIds = [];
    for (const row of actives) {
      activeByServer.set(row.server_key, row);
      activeIds.push(Number(row.id));
    }

    // 2) 绑定已结束/不存在对局、或根本没绑定对局的参赛票
    let rp;
    if (activeIds.length) {
      const params = [activeIds];
      let scope = '';
      if (scopeKey) {
        scope = ' AND server_key = ?';
        params.push(scopeKey);
      }
      [rp] = await conn.query(
        `UPDATE arena_tickets
            SET state = 'closed'
          WHERE state IN ('matched','in_server')
            AND (match_id IS NULL OR match_id NOT IN (?))${scope}`,
        params
      );
    } else if (scopeKey) {
      [rp] = await conn.query(
        "UPDATE arena_tickets SET state = 'closed' WHERE state IN ('matched','in_server') AND server_key = ?",
        [scopeKey]
      );
    } else {
      [rp] = await conn.query(
        "UPDATE arena_tickets SET state = 'closed' WHERE state IN ('matched','in_server')"
      );
    }
    closedTickets += rp.affectedRows;

    // 3) 各服观战/排队/等待票
    const serversParams = [ACTIVE_TICKET_STATES];
    let serversScope = '';
    if (scopeKey) {
      serversScope = ' AND server_key = ?';
      serversParams.push(scopeKey);
    }
    const [servers] = await conn.query(
      `SELECT DISTINCT server_key FROM arena_tickets WHERE state IN (?)${serversScope}`,
      serversParams
    );
    for (const { server_key: serverKey } of servers) {
      const active = activeByServer.get(serverKey) || null;
      if (active) {
        // 旧局观战票：属于上一场的席位
        const [rs] = await conn.query(
          `UPDATE arena_tickets
              SET state = 'closed'
            WHERE server_key = ? AND state = 'spectating'
              AND created_at < (SELECT created_at FROM ranked_matches WHERE id = ?)`,
          [serverKey, active.id]
        );
        closedTickets += rs.affectedRows;
        // 未绑定对局的超时等待票；已绑定当前局的 in_server 参赛票必须保留到结算
        const [rw] = await conn.query(
          `UPDATE arena_tickets
              SET state = 'closed'
            WHERE server_key = ? AND state = 'waiting' AND match_id IS NULL
              AND updated_at < DATE_SUB(NOW(), INTERVAL ? SECOND)`,
          [serverKey, waitSec]
        );
        closedTickets += rw.affectedRows;
        // 上一场遗留的未准备排队票；ready=1 的胜者自动排队保留
        const [rq] = await conn.query(
          `UPDATE arena_tickets
              SET state = 'closed'
            WHERE server_key = ? AND state = 'queued' AND ready = 0
              AND created_at < (SELECT created_at FROM ranked_matches WHERE id = ?)`,
          [serverKey, active.id]
        );
        closedTickets += rq.affectedRows;
      } else {
        const [rs] = await conn.query(
          "UPDATE arena_tickets SET state = 'closed' WHERE server_key = ? AND state = 'spectating'",
          [serverKey]
        );
        closedTickets += rs.affectedRows;
        const [rq] = await conn.query(
          `UPDATE arena_tickets
              SET state = 'closed'
            WHERE server_key = ? AND state IN ('waiting','queued')
              AND match_id IS NULL
              AND updated_at < DATE_SUB(NOW(), INTERVAL ? SECOND)`,
          [serverKey, waitSec]
        );
        closedTickets += rq.affectedRows;
      }
    }

    await conn.commit();
  } catch (err) {
    try { await conn.rollback(); } catch { /* ignore */ }
    throw err;
  } finally {
    conn.release();
  }
  if (cancelledMatches || closedTickets) bumpRoomState();
  return { cancelledMatches, closedTickets, waitTimeoutSec: waitSec };
}

module.exports = {
  ARENA_SERVER_KEY,
  SPECTATOR_LIMIT,
  QUEUE_LIMIT,
  ensureTicket,
  maybeCreateArenaMatch,
  getArenaState,
  getArenaStatesForUser,
  activeArenaByServer,
  activeMatch,
  isMatchParticipant,
  ticketProvesParticipant,
  expireStaleArena,
};
