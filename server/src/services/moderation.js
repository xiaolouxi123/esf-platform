'use strict';

/**
 * 治理闭环：举报工单 + 处罚记录。
 *
 * 设计：
 *   - 私聊/频道共用工单表 moderation_reports；管理员只看被举报那一条的快照。
 *   - 禁言、临时封禁走 moderation_sanctions 的到期时间；永久封禁同时改 users.status。
 *   - isMuted/isBanned 带 30 秒内存缓存，避免每个请求多查一次库。
 */

const { q, one } = require('../db');
const { badRequest, notFound, forbidden } = require('../lib/errors');
const { logAction } = require('./audit');

const CACHE_TTL_MS = 30 * 1000;
const cache = new Map();

function cleanText(value, max) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .trim()
    .slice(0, max);
}

function publicReport(row) {
  return {
    id: Number(row.id),
    kind: row.kind,
    status: row.status,
    action: row.action || null,
    note: row.note || null,
    reason: row.reason || '',
    body: row.body_snapshot || '',
    messageId: row.message_id ? Number(row.message_id) : null,
    conversationId: row.conversation_id ? Number(row.conversation_id) : null,
    target: {
      id: Number(row.target_user_id),
      name: row.target_name || row.target_username || `#${row.target_user_id}`,
      username: row.target_username || null,
      role: row.target_role || 'user',
    },
    reporter: {
      id: Number(row.reporter_id),
      name: row.reporter_name || row.reporter_username || `#${row.reporter_id}`,
      username: row.reporter_username || null,
    },
    handler: row.handler_name ? { id: Number(row.handled_by), name: row.handler_name } : null,
    handledAt: row.handled_at || null,
    createdAt: row.created_at,
  };
}

async function report({ kind, targetUserId, reporterId, messageId, conversationId, reason, body }) {
  if (!['dm', 'chat'].includes(kind)) throw badRequest('未知的举报类型');
  if (!targetUserId) throw badRequest('举报对象不存在');
  if (Number(targetUserId) === Number(reporterId)) throw badRequest('不能举报自己');

  const result = await q(
    `INSERT INTO moderation_reports
       (kind, target_user_id, reporter_id, message_id, conversation_id, reason, body_snapshot)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      kind,
      Number(targetUserId),
      Number(reporterId),
      messageId ? Number(messageId) : null,
      conversationId ? Number(conversationId) : null,
      cleanText(reason, 200),
      cleanText(body, 2000),
    ]
  );
  return { ok: true, id: Number(result.insertId) };
}

async function listReports({ status = 'open', kind, limit = 50, before } = {}) {
  const where = ['1 = 1'];
  const params = [];
  if (status && status !== 'all') {
    where.push('r.status = ?');
    params.push(status);
  }
  if (kind && ['dm', 'chat'].includes(kind)) {
    where.push('r.kind = ?');
    params.push(kind);
  }
  if (before) {
    where.push('r.id < ?');
    params.push(Number(before));
  }

  const rows = await q(
    `SELECT r.*, t.game_name AS target_name, t.username AS target_username, t.role AS target_role,
            p.game_name AS reporter_name, p.username AS reporter_username, h.game_name AS handler_name
       FROM moderation_reports r
       JOIN users t ON t.id = r.target_user_id
       JOIN users p ON p.id = r.reporter_id
       LEFT JOIN users h ON h.id = r.handled_by
      WHERE ${where.join(' AND ')}
      ORDER BY r.id DESC
      LIMIT ?`,
    [...params, Math.min(100, Math.max(1, Number(limit) || 50))]
  );

  const counts = await q(
    `SELECT status, COUNT(*) AS c FROM moderation_reports GROUP BY status`
  );
  const totals = { open: 0, resolved: 0, dismissed: 0 };
  for (const row of counts) totals[row.status] = Number(row.c || 0);

  return { reports: rows.map(publicReport), totals };
}

async function getReport(id) {
  if (!Number.isInteger(Number(id)) || Number(id) <= 0) throw badRequest('举报 id 不合法');
  const row = await one(
    `SELECT r.*, t.game_name AS target_name, t.username AS target_username, t.role AS target_role,
            p.game_name AS reporter_name, p.username AS reporter_username, h.game_name AS handler_name
       FROM moderation_reports r
       JOIN users t ON t.id = r.target_user_id
       JOIN users p ON p.id = r.reporter_id
       LEFT JOIN users h ON h.id = r.handled_by
      WHERE r.id = ? LIMIT 1`,
    [Number(id)]
  );
  if (!row) throw notFound('举报不存在');
  return publicReport(row);
}

function daysToExpiry(days) {
  const n = Number(days);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(Date.now() + Math.min(3650, n) * 24 * 3600 * 1000);
}

async function sanctionUser({ userId, kind, reason, days, reportId, actor, req }) {
  if (!['warn', 'mute', 'ban'].includes(kind)) throw badRequest('未知的处罚类型');
  const target = await one('SELECT id, username, game_name FROM users WHERE id = ? LIMIT 1', [Number(userId)]);
  if (!target) throw notFound('用户不存在');

  // 警告与限时封禁不一定要禁止登录；永久封禁直接标记账号状态
  const permanent = kind === 'ban' && !daysToExpiry(days);

  const result = await q(
    `INSERT INTO moderation_sanctions (user_id, kind, reason, report_id, created_by, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      target.id,
      kind,
      cleanText(reason, 500),
      reportId ? Number(reportId) : null,
      actor ? actor.id : null,
      daysToExpiry(days),
    ]
  );

  if (permanent) {
    await q('UPDATE users SET status = ?, token_version = token_version + 1 WHERE id = ?', ['banned', target.id]);
    await q('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL', [target.id]);
  }

  cache.delete(Number(target.id));
  await audit(
    actor,
    `moderation.${kind}`,
    target.id,
    {
      reason: cleanText(reason, 500),
      days: days || null,
      permanent,
      sanctionId: Number(result.insertId),
      reportId: reportId || null,
    },
    req
  );

  return { ok: true, id: Number(result.insertId), permanent };
}

async function resolveReport({ id, action, note, days, actor, req }) {
  if (!Number.isInteger(Number(id)) || Number(id) <= 0) throw badRequest('举报 id 不合法');
  const row = await one('SELECT * FROM moderation_reports WHERE id = ? LIMIT 1', [Number(id)]);
  if (!row) throw notFound('举报不存在');
  if (row.status !== 'open') throw badRequest('该举报已处理');

  if (action === 'dismiss') {
    await q(
      `UPDATE moderation_reports SET status = 'dismissed', note = ?, handled_by = ?, handled_at = NOW() WHERE id = ?`,
      [cleanText(note, 500), actor ? actor.id : null, row.id]
    );
    await audit(actor, 'moderation.dismiss', row.target_user_id, { reportId: Number(row.id), note: cleanText(note, 500) }, req);
    return { ok: true, status: 'dismissed' };
  }

  if (!['warn', 'mute', 'ban'].includes(action)) throw badRequest('未知的处理动作');

  await sanctionUser({
    userId: row.target_user_id,
    kind: action,
    reason: note || row.reason || '举报处理',
    days,
    reportId: row.id,
    actor,
    req,
  });

  await q(
    `UPDATE moderation_reports SET status = 'resolved', action = ?, note = ?, handled_by = ?, handled_at = NOW() WHERE id = ?`,
    [action, cleanText(note, 500), actor ? actor.id : null, row.id]
  );

  return { ok: true, status: 'resolved', action };
}

async function activeSanction(userId, kinds = ['mute', 'ban']) {
  const key = Number(userId);
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) {
    const list = hit.list.filter((item) => kinds.includes(item.kind));
    return list[0] || null;
  }

  const rows = await q(
    `SELECT id, kind, reason, created_at, expires_at
       FROM moderation_sanctions
      WHERE user_id = ?
        AND revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at > NOW())
      ORDER BY id DESC`,
    [key]
  );
  cache.set(key, { at: now, list: rows });
  const list = rows.filter((item) => kinds.includes(item.kind));
  return list[0] || null;
}

async function isMuted(userId) {
  return Boolean(await activeSanction(userId, ['mute']));
}

async function isBanned(userId) {
  return Boolean(await activeSanction(userId, ['ban']));
}

async function requireNotMuted(userId) {
  const hit = await activeSanction(userId, ['mute', 'ban']);
  if (!hit) return;
  if (hit.kind === 'ban') throw forbidden('账号已被封禁');
  const until = hit.expires_at ? new Date(hit.expires_at) : null;
  const text = until
    ? `你已被禁言至 ${until.toISOString().slice(0, 16).replace('T', ' ')}`
    : '你已被禁言';
  const err = forbidden(text);
  err.code = 'MUTED';
  throw err;
}

async function revokeSanction({ id, actor, req }) {
  if (!Number.isInteger(Number(id)) || Number(id) <= 0) throw badRequest('处罚 id 不合法');
  const row = await one('SELECT * FROM moderation_sanctions WHERE id = ? LIMIT 1', [Number(id)]);
  if (!row) throw notFound('处罚记录不存在');
  if (row.revoked_at) throw badRequest('该处罚已撤销');

  await q('UPDATE moderation_sanctions SET revoked_at = NOW(), revoked_by = ? WHERE id = ?', [
    actor ? actor.id : null,
    row.id,
  ]);

  if (row.kind === 'ban') {
    await q('UPDATE users SET status = ?, token_version = token_version + 1 WHERE id = ?', ['active', row.user_id]);
    await q('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [row.user_id]);
  }

  cache.delete(Number(row.user_id));
  await audit(actor, `moderation.revoke.${row.kind}`, row.user_id, { sanctionId: Number(row.id) }, req);
  return { ok: true };
}

async function sanctionsFor(userId, { limit = 50 } = {}) {
  const rows = await q(
    `SELECT s.*, u.game_name AS actor_name
       FROM moderation_sanctions s
       LEFT JOIN users u ON u.id = s.created_by
      WHERE s.user_id = ?
      ORDER BY s.id DESC
      LIMIT ?`,
    [Number(userId), Math.min(100, Math.max(1, Number(limit) || 50))]
  );
  return rows.map((row) => ({
    id: Number(row.id),
    kind: row.kind,
    reason: row.reason || '',
    expiresAt: row.expires_at || null,
    revokedAt: row.revoked_at || null,
    active: !row.revoked_at && (!row.expires_at || new Date(row.expires_at).getTime() > Date.now()),
    createdBy: row.actor_name || null,
    createdAt: row.created_at,
  }));
}

async function activeForUser(userId) {
  const rows = await q(
    `SELECT id, kind, reason, expires_at, created_at
       FROM moderation_sanctions
      WHERE user_id = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())
      ORDER BY id DESC`,
    [Number(userId)]
  );
  return rows.map((row) => ({
    id: Number(row.id),
    kind: row.kind,
    reason: row.reason || '',
    expiresAt: row.expires_at || null,
    createdAt: row.created_at,
  }));
}

async function pendingCount() {
  const rows = await q(`SELECT COUNT(*) AS c FROM moderation_reports WHERE status = 'open'`);
  return Number(rows[0] ? rows[0].c : 0);
}

async function audit(actor, action, targetId, detail, req) {
  await logAction(req || { user: actor || null, headers: {}, socket: {} }, {
    action,
    targetType: 'user',
    targetId,
    detail,
  });
}

module.exports = {
  report,
  listReports,
  getReport,
  resolveReport,
  sanctionUser,
  revokeSanction,
  sanctionsFor,
  activeForUser,
  activeSanction,
  isMuted,
  isBanned,
  requireNotMuted,
  pendingCount,
};
