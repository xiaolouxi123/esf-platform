'use strict';

/**
 * 操作审计。
 *
 * 设计原则：
 *   - 审计写失败不能影响业务（只打日志），否则管理员操作会被审计拖死
 *   - actor_name 存快照：账号被删后日志依然可读
 *   - detail 存变更前后值，便于"谁把他从 admin 降成 user"这类追溯
 *   - 读取按能力脱敏：ops 看得到处置类日志，看不到安全类（改角色、重置密码、
 *     邀请码、远程命令），也看不到 IP；admin 及以上看全量。
 */

const { q } = require('../db');
const { likeContains, likePrefix } = require('../lib/like');

function clientIp(req) {
  const raw = req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || '';
  return String(raw).split(',')[0].trim().slice(0, 45);
}

const AUDIT_INSERT =
  'INSERT INTO audit_logs (actor_id, actor_name, action, target_type, target_id, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?)';

function auditRow(req, { action, targetType, targetId, detail } = {}) {
  const actor = req && req.user ? req.user : null;
  const requestId = req && req.requestId ? String(req.requestId) : null;
  const payload = detail ? { ...detail } : null;
  if (payload && requestId && payload.requestId === undefined) payload.requestId = requestId;
  return [
    actor ? actor.id : null,
    actor ? actor.username : null,
    action,
    targetType || null,
    targetId || null,
    payload ? JSON.stringify(payload) : null,
    req ? clientIp(req) : null,
  ];
}

/** 普通路径：审计写失败只打日志，不影响业务（沿用原约定）。 */
async function logAction(req, options = {}) {
  try {
    await q(AUDIT_INSERT, auditRow(req, options));
  } catch (err) {
    console.error('[audit] 写入失败:', err.message);
  }
}

/**
 * 事务内路径：高风险操作要求「业务变更 + 审计」同一个事务，
 * 审计写不进去就整体回滚（不吞错）。
 */
async function logActionInTx(conn, req, options = {}) {
  await conn.query(AUDIT_INSERT, auditRow(req, options));
}

/** 动作分类：用于筛选，也用于判断哪些是「安全类」日志 */
const CATEGORY_PREFIXES = {
  security: ['user.role', 'user.reset_password', 'user.delete', 'owner.transfer', 'invite.', 'ops.'],
  user: ['user.', 'moderation.'],
  room: ['room.', 'server.'],
  asset: ['asset.'],
  platform: ['platform.', 'notice.', 'release.', 'update.', 'rank.'],
};

const CATEGORY_LABELS = {
  security: '账号与权限',
  user: '玩家与处罚',
  room: '房间与服务器',
  asset: '资源审核',
  platform: '公告与版本',
  other: '其他',
};

function categoryOf(action) {
  const name = String(action || '');
  for (const [category, prefixes] of Object.entries(CATEGORY_PREFIXES)) {
    if (prefixes.some((prefix) => name.startsWith(prefix))) return category;
  }
  return 'other';
}

/** 某分类在 SQL 里的 LIKE 前缀列表（排除已经归到更敏感分类的动作） */
function prefixesFor(category) {
  const own = CATEGORY_PREFIXES[category];
  if (!own) return [];
  if (category === 'security') return own;
  const security = CATEGORY_PREFIXES.security;
  return own.filter((prefix) => !security.some((sec) => sec === prefix || sec.startsWith(prefix)));
}

function publicAudit(row, { redact = false } = {}) {
  let detail = row.detail;
  if (typeof detail === 'string') {
    try {
      detail = JSON.parse(detail);
    } catch {
      /* 保持原样 */
    }
  }

  return {
    id: Number(row.id),
    actorId: row.actor_id ? Number(row.actor_id) : null,
    actorName: row.actor_name || null,
    action: row.action,
    category: categoryOf(row.action),
    targetType: row.target_type || null,
    targetId: row.target_id ? Number(row.target_id) : null,
    detail: detail || null,
    ip: redact ? null : row.ip || null,
    createdAt: row.created_at,
  };
}

function buildWhere({ action, actionPrefix, category, actor, targetType, targetId, q: keyword, from, to, hideSecurity }) {
  const where = ['1 = 1'];
  const params = [];

  if (action) {
    where.push('action = ?');
    params.push(String(action));
  }
  if (actionPrefix) {
    where.push("action LIKE ? ESCAPE '\\\\'");
    params.push(likePrefix(actionPrefix));
  }
  if (category && category !== 'all') {
    if (category === 'other') {
      const known = Object.values(CATEGORY_PREFIXES).flat();
      where.push(`NOT (${known.map(() => 'action LIKE ?').join(' OR ')})`);
      params.push(...known.map((prefix) => `${prefix}%`));
    } else {
      const prefixes = prefixesFor(category);
      if (!prefixes.length) {
        where.push('1 = 0');
      } else {
        where.push(`(${prefixes.map(() => 'action LIKE ?').join(' OR ')})`);
        params.push(...prefixes.map((prefix) => `${prefix}%`));
      }
    }
  }
  if (hideSecurity) {
    const prefixes = CATEGORY_PREFIXES.security;
    where.push(`NOT (${prefixes.map(() => 'action LIKE ?').join(' OR ')})`);
    params.push(...prefixes.map((prefix) => `${prefix}%`));
  }
  if (actor) {
    where.push("actor_name LIKE ? ESCAPE '\\\\'");
    params.push(likeContains(actor));
  }
  if (targetType) {
    where.push('target_type = ?');
    params.push(String(targetType));
  }
  if (targetId !== undefined && targetId !== null && targetId !== '') {
    where.push('target_id = ?');
    params.push(Number(targetId));
  }
  if (keyword) {
    where.push("(detail LIKE ? ESCAPE '\\\\' OR action LIKE ? ESCAPE '\\\\' OR actor_name LIKE ? ESCAPE '\\\\')");
    const like = likeContains(keyword);
    params.push(like, like, like);
  }
  if (from) {
    where.push('created_at >= ?');
    params.push(String(from));
  }
  if (to) {
    where.push('created_at <= ?');
    params.push(String(to));
  }

  return { where: where.join(' AND '), params };
}

async function listAudit(options = {}) {
  const limit = Math.min(200, Math.max(1, Number(options.limit) || 50));
  const offset = Math.max(0, Number(options.offset) || 0);
  const redact = Boolean(options.redact);
  const { where, params } = buildWhere(options);

  const rows = await q(
    `SELECT * FROM audit_logs WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  const total = await q(`SELECT COUNT(*) AS c FROM audit_logs WHERE ${where}`, params);

  return { logs: rows.map((row) => publicAudit(row, { redact })), total: Number(total[0].c || 0), limit, offset };
}

/** 导出：最多 5000 行；CSV 带 BOM，Excel 直接打开不乱码 */
async function exportAudit(options = {}) {
  const limit = Math.min(5000, Math.max(1, Number(options.limit) || 5000));
  const redact = Boolean(options.redact);
  const { where, params } = buildWhere(options);
  const rows = await q(`SELECT * FROM audit_logs WHERE ${where} ORDER BY id DESC LIMIT ?`, [...params, limit]);
  const logs = rows.map((row) => publicAudit(row, { redact }));
  return { logs, truncated: rows.length >= limit };
}

/** Excel 会把 = + - @ 开头的单元格当公式执行（CSV 公式注入），先加单引号让它变回文本。 */
const CSV_FORMULA_PREFIX = /^[=+\-@\t\r]/;

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  const safe = CSV_FORMULA_PREFIX.test(text) ? "'" + text : text;
  if (/[",\r\n]/.test(safe)) return '"' + safe.replace(/"/g, '""') + '"';
  return safe;
}

function toCsv(logs) {
  const header = ['id', 'createdAt', 'actor', 'action', 'category', 'targetType', 'targetId', 'ip', 'detail'];
  const lines = [header.join(',')];
  for (const log of logs) {
    lines.push(
      [
        log.id,
        log.createdAt instanceof Date ? log.createdAt.toISOString() : log.createdAt,
        log.actorName,
        log.action,
        log.category,
        log.targetType,
        log.targetId,
        log.ip,
        log.detail ? JSON.stringify(log.detail) : '',
      ]
        .map(csvCell)
        .join(',')
    );
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** 筛选器用：出现过哪些动作、各多少次 */
async function actionFacets({ hideSecurity = false } = {}) {
  const { where, params } = buildWhere({ hideSecurity });
  const rows = await q(
    `SELECT action, COUNT(*) AS c FROM audit_logs WHERE ${where} GROUP BY action ORDER BY c DESC, action ASC LIMIT 100`,
    params
  );
  return rows.map((row) => ({ action: row.action, count: Number(row.c || 0), category: categoryOf(row.action) }));
}

module.exports = {
  logAction,
  logActionInTx,
  csvCell,
  listAudit,
  exportAudit,
  toCsv,
  actionFacets,
  publicAudit,
  categoryOf,
  CATEGORY_LABELS,
  CATEGORY_PREFIXES,
};
