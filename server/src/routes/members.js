'use strict';

/**
 * 频道成员名册：所有正常账号 + 在线状态。
 * 和 /presence 的区别：这里包含离线成员，供 Discord 式成员列表使用。
 */

const express = require('express');

const { q } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { membersLimiter, membersPresenceLimiter } = require('../middleware/rateLimit');

const router = express.Router();
const ONLINE_WINDOW_SECONDS = 75;

/** 游标分页：默认每页 200 条，上限 500 条（不允许无限拉） */
const DEFAULT_PAGE_SIZE = 200;
const MAX_PAGE_SIZE = 500;

/**
 * 解析 ?cursor=&limit=。
 * cursor 是上一页最后一条的 user id，0 表示从头开始；
 * limit 超过上限时夹到 MAX_PAGE_SIZE。
 * 两个值都验证过是正整数，可以安全地拼进 SQL 字面量。
 */
function readPaging(req) {
  const rawLimit = Number(req.query && req.query.limit);
  let limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : DEFAULT_PAGE_SIZE;
  if (limit > MAX_PAGE_SIZE) limit = MAX_PAGE_SIZE;
  const rawCursor = Number(req.query && req.query.cursor);
  const cursor = Number.isFinite(rawCursor) && rawCursor > 0 ? Math.floor(rawCursor) : 0;
  return { limit, cursor };
}

/** 名册总人数（符合条件的活跃账号） */
async function countActiveMembers() {
  const rows = await q("SELECT COUNT(*) AS total FROM users WHERE status = 'active'");
  return Number((rows[0] && rows[0].total) || 0);
}

/**
 * 组装分页信封：多取一条来判断还有没有下一页。
 * nextCursor 是下一页的游标（没有下一页时为 null）。
 */
function pageEnvelope(rows, limit, total) {
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return {
    page,
    hasMore,
    total,
    nextCursor: hasMore && last ? Number(last.id) : null,
  };
}

router.get('/members', requireAuth, membersLimiter, async (req, res, next) => {
  try {
    const { limit, cursor } = readPaging(req);
    const rows = await q(
      `SELECT u.id, u.username, u.game_name, u.avatar, u.avatar_url, u.title_id, u.role,
              u.combat_level, u.status_text, p.state, p.server_key, p.presence_mode, p.updated_at,
              s.name AS server_name, st.map AS server_map,
              (SELECT rq.mode FROM ranked_queue rq
                WHERE rq.user_id = u.id AND rq.matched_match_id IS NULL
                LIMIT 1) AS ranked_queue_mode,
              (SELECT rm.mode FROM ranked_match_players rmp
                 JOIN ranked_matches rm ON rm.id = rmp.match_id
                WHERE rmp.user_id = u.id AND rm.status IN ('waiting', 'live')
                ORDER BY rm.id DESC LIMIT 1) AS ranked_match_mode,
              (SELECT rm.status FROM ranked_match_players rmp
                 JOIN ranked_matches rm ON rm.id = rmp.match_id
                WHERE rmp.user_id = u.id AND rm.status IN ('waiting', 'live')
                ORDER BY rm.id DESC LIMIT 1) AS ranked_match_status,
              cr.id AS challenge_room_id, cr.status AS challenge_status,
              cr.mode AS challenge_mode, cr.map AS challenge_map,
              cp.ready AS challenge_ready, cp.team AS challenge_team
         FROM users u
         LEFT JOIN presence p
           ON p.user_id = u.id
          AND p.updated_at > (NOW() - INTERVAL ? SECOND)
         LEFT JOIN servers s ON s.server_key = p.server_key
         LEFT JOIN server_status st ON st.server_id = s.id
         LEFT JOIN challenge_rooms cr
           ON cr.id = (SELECT cp1.room_id FROM challenge_room_players cp1
                         JOIN challenge_rooms cr1 ON cr1.id = cp1.room_id
                        WHERE cp1.user_id = u.id AND cr1.status IN ('waiting', 'live')
                        ORDER BY cp1.room_id DESC LIMIT 1)
         LEFT JOIN challenge_room_players cp
           ON cp.room_id = cr.id AND cp.user_id = u.id
        WHERE u.status = 'active'
          AND u.id > ${cursor}
        ORDER BY u.id ASC
        LIMIT ${limit + 1}`,
      [ONLINE_WINDOW_SECONDS]
    );
    const total = await countActiveMembers();
    const { page, hasMore, nextCursor } = pageEnvelope(rows, limit, total);

    res.json({
      ok: true,
      data: {
        members: page.map((row) => ({
          id: Number(row.id),
          username: row.username,
          gameName: row.game_name,
          avatar: row.avatar || '',
          avatarUrl: row.avatar_url || '',
          titleId: row.title_id ? Number(row.title_id) : null,
          combatLevel: Number(row.combat_level || 0),
          role: row.role,
          online: Boolean(row.updated_at),
          state: row.updated_at ? row.state : 'offline',
          statusText: row.status_text || '',
          presenceMode: row.updated_at ? (row.presence_mode || 'online') : 'online',
          serverKey: row.server_key || null,
          serverName: row.server_name || null,
          serverMap: row.server_map || null,
          ranked: row.updated_at && row.ranked_queue_mode
            ? { mode: row.ranked_queue_mode, status: 'queued' }
            : row.updated_at && row.ranked_match_mode
              ? { mode: row.ranked_match_mode, status: row.ranked_match_status }
              : null,
          challenge: row.updated_at && row.challenge_room_id
            ? {
                roomId: Number(row.challenge_room_id),
                status: row.challenge_status,
                mode: row.challenge_mode || null,
                map: row.challenge_map || null,
                ready: Boolean(Number(row.challenge_ready)),
                team: row.challenge_team || null,
              }
            : null,
          updatedAt: row.updated_at || null,
        })),
        nextCursor,
        hasMore,
        total,
      },
    });
  } catch (err) {
    next(err);
  }
});

/** 自定义状态：Discord 式一句话，最多 48 字；传空字符串表示清除 */
router.put('/members/me/status', requireAuth, async (req, res, next) => {
  try {
    const raw = typeof req.body?.text === 'string' ? req.body.text : '';
    const text = raw
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 48);
    const value = text || null;
    await q('UPDATE users SET status_text = ? WHERE id = ? AND status = ?', [
      value,
      req.user.id,
      'active',
    ]);
    res.json({ ok: true, data: { statusText: value || '' } });
  } catch (err) {
    next(err);
  }
});

/** 管理员设置格斗等级：0=未定级，1-6=D/C/B/A/X/S */
router.patch('/members/:id/combat-level', requireAuth, async (req, res, next) => {
  try {
    if (!['admin', 'owner'].includes(req.user.role)) {
      res.status(403).json({ ok: false, code: 'FORBIDDEN', message: '只有管理员可以设置格斗等级' });
      return;
    }
    const id = Number(req.params.id);
    const level = Number(req.body?.combatLevel);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(level) || level < 0 || level > 6) {
      res.status(400).json({ ok: false, code: 'BAD_REQUEST', message: '格斗等级必须是 0-6' });
      return;
    }
    const result = await q('UPDATE users SET combat_level = ? WHERE id = ? AND status = ?', [
      level,
      id,
      'active',
    ]);
    if (result.affectedRows === 0) {
      res.status(404).json({ ok: false, code: 'NOT_FOUND', message: '成员不存在' });
      return;
    }
    res.json({ ok: true, data: { id, combatLevel: level } });
  } catch (err) {
    next(err);
  }
});

/** 单个成员详情：公开资料 + 战绩统计 */

/**
 * 轻量在线状态：成员栏 1 秒轮询用，只回状态字段，不带头像与资料。
 * 完整名单仍走 GET /members（15 秒一次，负责新上线成员与改名）。
 */
router.get('/members/presence', requireAuth, membersPresenceLimiter, async (req, res, next) => {
  try {
    const { limit, cursor } = readPaging(req);
    const rows = await q(
      `SELECT u.id, u.status_text, p.state, p.server_key, p.presence_mode, p.updated_at,
              s.name AS server_name, st.map AS server_map,
              (SELECT rq.mode FROM ranked_queue rq
                WHERE rq.user_id = u.id AND rq.matched_match_id IS NULL
                LIMIT 1) AS ranked_queue_mode,
              (SELECT rm.mode FROM ranked_match_players rmp
                 JOIN ranked_matches rm ON rm.id = rmp.match_id
                WHERE rmp.user_id = u.id AND rm.status IN ('waiting', 'live')
                ORDER BY rm.id DESC LIMIT 1) AS ranked_match_mode,
              (SELECT rm.status FROM ranked_match_players rmp
                 JOIN ranked_matches rm ON rm.id = rmp.match_id
                WHERE rmp.user_id = u.id AND rm.status IN ('waiting', 'live')
                ORDER BY rm.id DESC LIMIT 1) AS ranked_match_status,
              cr.id AS challenge_room_id, cr.status AS challenge_status,
              cp.ready AS challenge_ready, cp.team AS challenge_team
         FROM users u
         LEFT JOIN presence p
           ON p.user_id = u.id
          AND p.updated_at > (NOW() - INTERVAL ? SECOND)
         LEFT JOIN servers s ON s.server_key = p.server_key
         LEFT JOIN server_status st ON st.server_id = s.id
         LEFT JOIN challenge_rooms cr
           ON cr.id = (SELECT cp1.room_id FROM challenge_room_players cp1
                         JOIN challenge_rooms cr1 ON cr1.id = cp1.room_id
                        WHERE cp1.user_id = u.id AND cr1.status IN ('waiting', 'live')
                        ORDER BY cp1.room_id DESC LIMIT 1)
         LEFT JOIN challenge_room_players cp
           ON cp.room_id = cr.id AND cp.user_id = u.id
        WHERE u.status = 'active'
          AND u.id > ${cursor}
        ORDER BY u.id ASC
        LIMIT ${limit + 1}`,
      [ONLINE_WINDOW_SECONDS]
    );
    const total = await countActiveMembers();
    const { page, hasMore, nextCursor } = pageEnvelope(rows, limit, total);

    res.json({
      ok: true,
      data: {
        members: page.map((row) => ({
          id: Number(row.id),
          online: Boolean(row.updated_at),
          state: row.updated_at ? row.state : 'offline',
          statusText: row.status_text || '',
          presenceMode: row.updated_at ? (row.presence_mode || 'online') : 'online',
          serverKey: row.server_key || null,
          serverName: row.server_name || null,
          serverMap: row.server_map || null,
          ranked: row.updated_at && row.ranked_queue_mode
            ? { mode: row.ranked_queue_mode, status: 'queued' }
            : row.updated_at && row.ranked_match_mode
              ? { mode: row.ranked_match_mode, status: row.ranked_match_status }
              : null,
          challenge: row.updated_at && row.challenge_room_id
            ? {
                roomId: Number(row.challenge_room_id),
                status: row.challenge_status,
                ready: Boolean(Number(row.challenge_ready)),
                team: row.challenge_team || null,
              }
            : null,
          updatedAt: row.updated_at || null,
        })),
        nextCursor,
        hasMore,
        total,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/members/:id', requireAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ ok: false, code: 'BAD_REQUEST', message: '成员 ID 不合法' });
      return;
    }

    const rows = await q(
      `SELECT u.id, u.username, u.game_name, u.avatar, u.avatar_url, u.title_id, u.role,
              u.combat_level, u.status_text, u.created_at, u.last_login_at,
              (SELECT COUNT(*) FROM play_sessions p WHERE p.user_id = u.id) AS sessions,
              (SELECT COALESCE(SUM(p.duration_sec), 0) FROM play_sessions p WHERE p.user_id = u.id) AS total_seconds,
              p.state, p.server_key, p.presence_mode, p.updated_at,
              s.name AS server_name, st.map AS server_map,
              cr.id AS challenge_room_id, cr.status AS challenge_status,
              cr.mode AS challenge_mode, cr.map AS challenge_map,
              cp.ready AS challenge_ready, cp.team AS challenge_team
         FROM users u
         LEFT JOIN presence p
           ON p.user_id = u.id
          AND p.updated_at > (NOW() - INTERVAL ? SECOND)
         LEFT JOIN servers s ON s.server_key = p.server_key
         LEFT JOIN server_status st ON st.server_id = s.id
         LEFT JOIN challenge_rooms cr
           ON cr.id = (SELECT cp1.room_id FROM challenge_room_players cp1
                         JOIN challenge_rooms cr1 ON cr1.id = cp1.room_id
                        WHERE cp1.user_id = u.id AND cr1.status IN ('waiting', 'live')
                        ORDER BY cp1.room_id DESC LIMIT 1)
         LEFT JOIN challenge_room_players cp
           ON cp.room_id = cr.id AND cp.user_id = u.id
        WHERE u.id = ? AND u.status = 'active'
        LIMIT 1`,
      [ONLINE_WINDOW_SECONDS, id]
    );

    const row = rows[0];
    if (!row) {
      res.status(404).json({ ok: false, code: 'NOT_FOUND', message: '成员不存在' });
      return;
    }

    res.json({
      ok: true,
      data: {
        member: {
          id: Number(row.id),
          username: row.username,
          gameName: row.game_name,
          avatar: row.avatar || '',
          avatarUrl: row.avatar_url || '',
          titleId: row.title_id ? Number(row.title_id) : null,
          combatLevel: Number(row.combat_level || 0),
          role: row.role,
          online: Boolean(row.updated_at),
          state: row.updated_at ? row.state : 'offline',
          statusText: row.status_text || '',
          presenceMode: row.updated_at ? (row.presence_mode || 'online') : 'online',
          serverName: row.server_name || null,
          serverMap: row.server_map || null,
          sessions: Number(row.sessions || 0),
          totalSeconds: Number(row.total_seconds || 0),
          createdAt: row.created_at,
          lastLoginAt: row.last_login_at || null,
          challenge: row.updated_at && row.challenge_room_id
            ? {
                roomId: Number(row.challenge_room_id),
                status: row.challenge_status,
                mode: row.challenge_mode || null,
                map: row.challenge_map || null,
                ready: Boolean(Number(row.challenge_ready)),
                team: row.challenge_team || null,
              }
            : null,
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;