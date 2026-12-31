'use strict';

/**
 * 房间 / 票据 / 对局事件视图（只读）。
 *
 * 平台没有一张统一的事件表，这里按各表已有的时间戳拼出时间线：
 *   对局   ranked_matches.created_at / started_at / finished_at
 *   票据   arena_tickets.created_at（签发）/ arena_tickets.updated_at（最近更新；不保留中间状态变化历史）
 *   约战房 challenge_rooms.created_at / started_at / closed_at
 *   凭证   launch_tokens.created_at / used_at
 *   在服   play_sessions.started_at / ended_at
 *   处置   audit_logs 里 target_type 为 server / match / ticket 或动作以 room. 开头的记录
 * 不新增写入点，不改房间与票据逻辑。
 */

const { q } = require('../db');

const MAX_WINDOW_DAYS = 30;

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function isoOrNull(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

/**
 * @param {object} options
 * @param {string} [options.type]   match | ticket | room | token | session | admin
 * @param {string} [options.serverKey]
 * @param {number} [options.days]   时间窗（天），默认 7，最大 30
 */
async function listEvents({ type, serverKey, days, limit, offset } = {}) {
  const windowDays = clampInt(days, 7, 1, MAX_WINDOW_DAYS);
  const size = clampInt(limit, 50, 1, 200);
  const start = clampInt(offset, 0, 0, 100000);
  const wanted = type && type !== 'all' ? String(type) : null;
  const key = serverKey ? String(serverKey) : null;
  const params = [];
  const parts = [];

  // 每段 SQL 自带的前导 UNION ALL 先剥掉，再按「是不是第一段」统一决定要不要拼，
  // 否则第二段起会出现两个 UNION ALL 连在一起（语法错误）。
  const add = (sql) => {
    const body = sql.replace(/^\s*UNION ALL\s*/i, '');
    parts.push(parts.length ? ` UNION ALL\n${body}` : body);
  };
  // 同一段 SELECT 的追加条件：直接接在上一段后面，不能再拼 UNION ALL
  const and = (sql) => parts.push(sql);
  const push = (...values) => params.push(...values);

  if (!wanted || wanted === 'match') {
    add(
      `SELECT 'match' AS type, m.server_key, m.id AS ref_id,
              'created' AS event, m.status AS state,
              CONCAT('对局 #', m.id, ' · ', m.mode, ' · ', IF(m.match_type = 'arena', '擂台', '排位')) AS title,
              m.created_at AS at
         FROM ranked_matches m
        WHERE m.created_at > (NOW() - INTERVAL ? DAY)`
    );
    push(windowDays);
    if (key) { and(' AND m.server_key = ?'); push(key); }
    add(
      ` UNION ALL
       SELECT 'match', m.server_key, m.id, 'started', m.status,
              CONCAT('对局 #', m.id, ' 开始'), m.started_at
         FROM ranked_matches m
        WHERE m.started_at IS NOT NULL AND m.started_at > (NOW() - INTERVAL ? DAY)`
    );
    push(windowDays);
    if (key) { and(' AND m.server_key = ?'); push(key); }
    add(
      ` UNION ALL
       SELECT 'match', m.server_key, m.id, 'finished', m.status,
              CONCAT('对局 #', m.id, ' 结束'), m.finished_at
         FROM ranked_matches m
        WHERE m.finished_at IS NOT NULL AND m.finished_at > (NOW() - INTERVAL ? DAY)`
    );
    push(windowDays);
    if (key) { and(' AND m.server_key = ?'); push(key); }
  }

  if (!wanted || wanted === 'ticket') {
    add(
      ` UNION ALL
       SELECT 'ticket', t.server_key, t.id, 'issued', t.state,
              CONCAT('票据 #', t.id, ' · ', t.purpose, ' · ', u.game_name), t.created_at
         FROM arena_tickets t
         JOIN users u ON u.id = t.user_id
        WHERE t.created_at > (NOW() - INTERVAL ? DAY)`
    );
    push(windowDays);
    if (key) { and(' AND t.server_key = ?'); push(key); }
    add(
      ` UNION ALL
       SELECT 'ticket', t.server_key, t.id, 'updated', t.state,
              CONCAT('票据 #', t.id, ' · ', t.purpose, ' · ', u.game_name), t.updated_at
         FROM arena_tickets t
         JOIN users u ON u.id = t.user_id
        WHERE t.updated_at > t.created_at
          AND t.updated_at > (NOW() - INTERVAL ? DAY)`
    );
    push(windowDays);
    if (key) { and(' AND t.server_key = ?'); push(key); }
  }

  if (!wanted || wanted === 'room') {
    add(
      ` UNION ALL
       SELECT 'room', r.server_key, r.id, 'created', r.status,
              CONCAT('约战房 #', r.id, ' · ', r.title), r.created_at
         FROM challenge_rooms r
        WHERE r.created_at > (NOW() - INTERVAL ? DAY) AND r.server_key IS NOT NULL`
    );
    push(windowDays);
    if (key) { and(' AND r.server_key = ?'); push(key); }
    add(
      ` UNION ALL
       SELECT 'room', r.server_key, r.id, 'started', r.status,
              CONCAT('约战房 #', r.id, ' 开赛'), r.started_at
         FROM challenge_rooms r
        WHERE r.started_at IS NOT NULL AND r.started_at > (NOW() - INTERVAL ? DAY) AND r.server_key IS NOT NULL`
    );
    push(windowDays);
    if (key) { and(' AND r.server_key = ?'); push(key); }
    add(
      ` UNION ALL
       SELECT 'room', r.server_key, r.id, 'closed', r.status,
              CONCAT('约战房 #', r.id, ' 关闭'), r.closed_at
         FROM challenge_rooms r
        WHERE r.closed_at IS NOT NULL AND r.closed_at > (NOW() - INTERVAL ? DAY) AND r.server_key IS NOT NULL`
    );
    push(windowDays);
    if (key) { and(' AND r.server_key = ?'); push(key); }
  }

  if (!wanted || wanted === 'token') {
    add(
      ` UNION ALL
       SELECT 'token', t.server_key, t.id, 'issued', t.purpose,
              CONCAT('进服凭证 · ', u.game_name), t.created_at
         FROM launch_tokens t
         JOIN users u ON u.id = t.user_id
        WHERE t.created_at > (NOW() - INTERVAL ? DAY)`
    );
    push(windowDays);
    if (key) { and(' AND t.server_key = ?'); push(key); }
    add(
      ` UNION ALL
       SELECT 'token', t.server_key, t.id, 'used', t.purpose,
              CONCAT('进服凭证已用 · ', u.game_name), t.used_at
         FROM launch_tokens t
         JOIN users u ON u.id = t.user_id
        WHERE t.used_at IS NOT NULL AND t.used_at > (NOW() - INTERVAL ? DAY)`
    );
    push(windowDays);
    if (key) { and(' AND t.server_key = ?'); push(key); }
  }

  if (!wanted || wanted === 'session') {
    add(
      ` UNION ALL
       SELECT 'session', s.server_key, s.id, 'joined', NULL,
              CONCAT('进服 · ', u.game_name), s.started_at
         FROM play_sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.started_at > (NOW() - INTERVAL ? DAY)`
    );
    push(windowDays);
    if (key) { and(' AND s.server_key = ?'); push(key); }
    add(
      ` UNION ALL
       SELECT 'session', s.server_key, s.id, 'left', NULL,
              CONCAT('离服 · ', u.game_name), s.ended_at
         FROM play_sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.ended_at IS NOT NULL AND s.ended_at > (NOW() - INTERVAL ? DAY)`
    );
    push(windowDays);
    if (key) { and(' AND s.server_key = ?'); push(key); }
  }

  if (!wanted || wanted === 'admin') {
    add(
      ` UNION ALL
       SELECT 'admin', JSON_UNQUOTE(JSON_EXTRACT(detail, '$.serverKey')), a.id, a.action, NULL,
              CONCAT('管理台处置 · ', IFNULL(a.actor_name, '系统')), a.created_at
         FROM audit_logs a
        WHERE a.created_at > (NOW() - INTERVAL ? DAY)
          AND (a.action LIKE 'room.%' OR a.target_type IN ('server','match','ticket'))`
    );
    push(windowDays);
    if (key) { and(" AND JSON_UNQUOTE(JSON_EXTRACT(a.detail, '$.serverKey')) = ?"); push(key); }
  }

  if (!parts.length) return { events: [], total: 0, limit: size, offset: start, windowDays };

  const sql = parts.join('\n');
  // 列名写死在外层：只有「对局」那一段带别名，别的类型单独查时列名会变成表达式本身
  const columns = 'type, server_key, ref_id, event, state, title, at';
  const rows = await q(
    `SELECT * FROM (\n${sql}\n) AS ev (${columns}) WHERE ev.at IS NOT NULL ORDER BY ev.at DESC LIMIT ? OFFSET ?`,
    [...params, size, start]
  );
  const totalRows = await q(`SELECT COUNT(*) AS c FROM (\n${sql}\n) AS ev (${columns}) WHERE ev.at IS NOT NULL`, params);

  return {
    events: rows.map((row) => ({
      type: row.type,
      serverKey: row.server_key || null,
      refId: Number(row.ref_id),
      event: row.event,
      state: row.state || null,
      title: row.title,
      at: isoOrNull(row.at),
    })),
    total: Number(totalRows[0]?.c || 0),
    limit: size,
    offset: start,
    windowDays,
    note: '票据事件显示签发时间与最近更新时间（arena_tickets.updated_at）；不保留中间状态变化历史。',
  };
}

module.exports = { listEvents, MAX_WINDOW_DAYS };
