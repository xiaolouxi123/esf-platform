'use strict';

/**
 * 玩家与账号：分页搜索排序、详情聚合、批量处置。
 *
 * 权限口径统一走 services/permissions.js：
 *   - ops 只能处置 user / creator；
 *   - 改角色、重置密码、撤销处罚、注销归 admin / owner；封禁与解封 ops 也能做（限 user / creator）；
 *   - owner 账号谁都不能处置。
 * 批量操作逐个校验、逐个返回结果：一个人的失败不影响其他人。
 */

const { q, one, getConnection } = require('../db');
const { withTransaction } = require('../lib/tx');
const { badRequest, notFound, forbidden, conflict } = require('../lib/errors');
const { logAction, logActionInTx, listAudit } = require('./audit');
const moderation = require('./moderation');
const { canActOnRole, hasCapability } = require('./permissions');
const { likeContains } = require('../lib/like');

const ASSIGNABLE_ROLES = ['user', 'creator', 'ops', 'admin'];
const ACTIVE_TICKET_STATES = ['waiting', 'in_server', 'queued', 'matched', 'spectating'];

const SORT_COLUMNS = {
  id: 'u.id',
  createdAt: 'u.created_at',
  lastLoginAt: 'u.last_login_at',
  sessions: 'sessions',
  totalSeconds: 'total_seconds',
  role: "FIELD(u.role, 'owner', 'admin', 'ops', 'creator', 'user')",
};

function num(value) {
  return Number(value || 0);
}

function publicUser(row) {
  return {
    id: num(row.id),
    username: row.username,
    gameName: row.game_name,
    avatar: row.avatar || '',
    avatarUrl: row.avatar_url || '',
    titleId: row.title_id ? num(row.title_id) : null,
    role: row.role,
    status: row.status,
    sessions: num(row.sessions),
    totalSeconds: num(row.total_seconds),
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

function maskEmail(email) {
  if (!email) return null;
  const text = String(email);
  const at = text.indexOf('@');
  if (at <= 0) return '***';
  const name = text.slice(0, at);
  const domain = text.slice(at + 1);
  return `${name.slice(0, 1)}***@${domain}`;
}

/** 分页 + 搜索 + 排序。旧的 limit / offset 仍然可用，page / pageSize 是新写法。 */
async function listUsers({ q: keyword, role, status, sort, order, page, pageSize, limit, offset } = {}) {
  const size = Math.min(100, Math.max(1, Number(pageSize) || Number(limit) || 30));
  const start = Math.max(0, Number.isFinite(Number(offset)) && Number(offset) > 0 ? Number(offset) : (Math.max(1, Number(page) || 1) - 1) * size);

  const where = ['u.deleted_at IS NULL'];
  const params = [];
  const text = String(keyword || '').trim();
  if (text) {
    where.push("(u.username LIKE ? ESCAPE '\\\\' OR u.game_name LIKE ? ESCAPE '\\\\' OR CAST(u.id AS CHAR) = ?)");
    const like = likeContains(text);
    params.push(like, like, text);
  }
  if (role && ['user', 'creator', 'ops', 'admin', 'owner'].includes(role)) {
    where.push('u.role = ?');
    params.push(role);
  }
  if (status && ['active', 'banned'].includes(status)) {
    where.push('u.status = ?');
    params.push(status);
  }

  const column = SORT_COLUMNS[sort] || SORT_COLUMNS.id;
  const direction = String(order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  const orderBy = `${column} ${direction}, u.id DESC`;

  const rows = await q(
    `SELECT u.id, u.username, u.game_name, u.avatar, u.avatar_url, u.title_id, u.role, u.status, u.created_at, u.last_login_at,
            (SELECT COUNT(*) FROM play_sessions p WHERE p.user_id = u.id) AS sessions,
            (SELECT COALESCE(SUM(p.duration_sec), 0) FROM play_sessions p WHERE p.user_id = u.id) AS total_seconds
       FROM users u
      WHERE ${where.join(' AND ')}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?`,
    [...params, size, start]
  );
  const total = await one(`SELECT COUNT(*) AS c FROM users u WHERE ${where.join(' AND ')}`, params);
  const totalCount = num(total.c);

  return {
    users: rows.map(publicUser),
    total: totalCount,
    limit: size,
    offset: start,
    page: Math.floor(start / size) + 1,
    pageSize: size,
    pageCount: Math.max(1, Math.ceil(totalCount / size)),
    sort: SORT_COLUMNS[sort] ? sort : 'id',
    order: direction === 'ASC' ? 'asc' : 'desc',
  };
}

async function countActiveAdmins() {
  const row = await one("SELECT COUNT(*) AS c FROM users WHERE role IN ('admin','owner') AND status = 'active'");
  return num(row.c);
}

async function countAdminsWith(conn) {
  const [[row]] = await conn.query("SELECT COUNT(*) AS c FROM users WHERE role IN ('admin','owner') AND status = 'active'");
  return num(row.c);
}

const ADMIN_COUNT_LOCK = 'esf:admin-count';

/**
 * 「还剩几个可用管理员」这把锁：改角色、封禁管理员、注销管理员这些会减少可用管理员的操作先拿它。
 * 用 MySQL 的命名锁（GET_LOCK）串行化，而不是给 users 表加 FOR UPDATE：
 * users 表没有 role 索引，FOR UPDATE 会扫全表并锁住所有行，线上会挡住所有用户的写入。
 * 锁在 finally 里释放；拿不到锁（5 秒）就回 409，不干等。
 */
async function withAdminCountLock(fn) {
  const conn = await getConnection();
  try {
    const [[row]] = await conn.query('SELECT GET_LOCK(?, 5) AS got', [ADMIN_COUNT_LOCK]);
    if (!row || Number(row.got) !== 1) throw conflict('系统繁忙，请稍后再试');
    try {
      return await fn(conn);
    } finally {
      await conn.query('SELECT RELEASE_LOCK(?)', [ADMIN_COUNT_LOCK]).catch(() => {});
    }
  } finally {
    conn.release();
  }
}

/** 用户详情聚合：一次把值班需要的都带回来，避免前端连打七八个接口 */
async function getUserDetail(userId, { viewerRole } = {}) {
  const id = Number(userId);
  if (!Number.isInteger(id) || id <= 0) throw badRequest('用户 id 不合法');

  const row = await one('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
  if (!row) throw notFound('账号不存在');

  const canSeeSecurity = hasCapability(viewerRole, 'users.security');

  const [sessionStats, profiles, wallet, matches, tickets, sessions, tokens, assets, reports, openReports, assetCount, sanctions] =
    await Promise.all([
      one(
        `SELECT COUNT(*) AS sessions, COALESCE(SUM(duration_sec), 0) AS total_seconds, MAX(started_at) AS last_session_at
           FROM play_sessions WHERE user_id = ?`,
        [id]
      ),
      q('SELECT mode, rating, wins, losses, matches FROM ranked_mode_profiles WHERE user_id = ?', [id]),
      one('SELECT coins FROM wallets WHERE user_id = ? LIMIT 1', [id]),
      q(
        `SELECT m.id, m.mode, m.match_type, m.status, m.winner, m.server_key, m.started_at, m.finished_at, p.team
           FROM ranked_match_players p
           JOIN ranked_matches m ON m.id = p.match_id
          WHERE p.user_id = ?
          ORDER BY m.id DESC LIMIT 10`,
        [id]
      ),
      q(
        `SELECT id, server_key, purpose, state, match_id, created_at
           FROM arena_tickets
          WHERE user_id = ? AND state IN (?)
          ORDER BY id DESC LIMIT 20`,
        [id, ACTIVE_TICKET_STATES]
      ),
      q(
        `SELECT id, server_key, started_at, ended_at, duration_sec
           FROM play_sessions WHERE user_id = ? ORDER BY id DESC LIMIT 10`,
        [id]
      ),
      q(
        `SELECT id, server_key, purpose, created_at, used_at, expires_at, authorized_until
           FROM launch_tokens WHERE user_id = ? ORDER BY id DESC LIMIT 10`,
        [id]
      ),
      q(
        `SELECT id, name, kind, status, version, downloads, created_at
           FROM assets WHERE author_id = ? ORDER BY id DESC LIMIT 10`,
        [id]
      ),
      q(
        `SELECT id, kind, status, action, reason, created_at, handled_at
           FROM moderation_reports WHERE target_user_id = ? ORDER BY id DESC LIMIT 10`,
        [id]
      ),
      one("SELECT COUNT(*) AS c FROM moderation_reports WHERE target_user_id = ? AND status = 'open'", [id]),
      one('SELECT COUNT(*) AS c FROM assets WHERE author_id = ?', [id]),
      moderation.sanctionsFor(id, { limit: 20 }),
    ]);

  const audit = await listAudit({
    targetType: 'user',
    targetId: id,
    limit: 20,
    redact: !canSeeSecurity,
    hideSecurity: !canSeeSecurity,
  });

  return {
    user: {
      ...publicUser({ ...row, sessions: sessionStats.sessions, total_seconds: sessionStats.total_seconds }),
      combatLevel: num(row.combat_level),
      statusText: row.status_text || null,
      email: canSeeSecurity ? row.email || null : maskEmail(row.email),
      emailVerified: Boolean(row.email_verified_at),
      totpEnabled: Boolean(row.totp_enabled),
      mustChangePassword: Boolean(row.must_change_password),
      deletedAt: row.deleted_at || null,
      ...(canSeeSecurity
        ? {
            failedLoginCount: num(row.failed_login_count),
            lockedUntil: row.locked_until || null,
            tokenVersion: num(row.token_version),
          }
        : {}),
    },
    stats: {
      sessions: num(sessionStats.sessions),
      totalSeconds: num(sessionStats.total_seconds),
      lastSessionAt: sessionStats.last_session_at || null,
      coins: num(wallet?.coins),
      assets: num(assetCount.c),
      openReports: num(openReports.c),
      ranked: Object.fromEntries(
        profiles.map((profile) => [
          profile.mode,
          {
            rating: num(profile.rating),
            wins: num(profile.wins),
            losses: num(profile.losses),
            matches: num(profile.matches),
          },
        ])
      ),
    },
    sanctions: {
      active: sanctions.filter((item) => item.active),
      history: sanctions,
    },
    matches: matches.map((match) => ({
      id: num(match.id),
      mode: match.mode,
      matchType: match.match_type || 'queue',
      status: match.status,
      winner: match.winner || null,
      serverKey: match.server_key,
      myTeam: match.team,
      result: match.winner ? (match.winner === match.team ? 'win' : 'loss') : null,
      startedAt: match.started_at || null,
      finishedAt: match.finished_at || null,
    })),
    tickets: tickets.map((ticket) => ({
      id: num(ticket.id),
      serverKey: ticket.server_key,
      purpose: ticket.purpose,
      state: ticket.state,
      matchId: ticket.match_id ? num(ticket.match_id) : null,
      createdAt: ticket.created_at,
    })),
    sessions: sessions.map((session) => ({
      id: num(session.id),
      serverKey: session.server_key,
      startedAt: session.started_at,
      endedAt: session.ended_at || null,
      durationSec: session.duration_sec === null ? null : num(session.duration_sec),
    })),
    tokens: tokens.map((token) => ({
      id: num(token.id),
      serverKey: token.server_key,
      purpose: token.purpose || 'join',
      createdAt: token.created_at,
      usedAt: token.used_at || null,
      expiresAt: token.expires_at,
      authorizedUntil: token.authorized_until || null,
    })),
    assets: assets.map((asset) => ({
      id: num(asset.id),
      name: asset.name,
      kind: asset.kind,
      status: asset.status,
      version: asset.version,
      downloads: num(asset.downloads),
      createdAt: asset.created_at,
    })),
    reports: reports.map((report) => ({
      id: num(report.id),
      kind: report.kind,
      status: report.status,
      action: report.action || null,
      reason: report.reason || '',
      createdAt: report.created_at,
      handledAt: report.handled_at || null,
    })),
    audit: audit.logs,
    viewerCanSeeSecurity: canSeeSecurity,
  };
}

/**
 * 撤销还生效的封禁处罚。
 * 登录校验同时看 users.status 和处罚记录（middleware/auth.js），
 * 只把账号状态改回正常的话，限时封禁的人解封后仍然进不来。
 */
async function revokeActiveBans(target, actor, req) {
  const sanctions = await moderation.sanctionsFor(target.id, { limit: 100 });
  let revoked = 0;
  for (const sanction of sanctions) {
    if (sanction.kind !== 'ban' || !sanction.active) continue;
    await moderation.revokeSanction({ id: sanction.id, actor, req });
    revoked += 1;
  }
  return revoked;
}

/** 解封：状态改回正常 + 撤销封禁处罚 + 旧 JWT 立即失效 */
async function liftBans(target, actor, req) {
  await q('UPDATE users SET status = ?, token_version = token_version + 1 WHERE id = ?', ['active', target.id]);
  await q('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL', [target.id]).catch(() => {});
  return revokeActiveBans(target, actor, req);
}

function cleanReason(reason, fallback = '批量处置') {
  const text = String(reason == null ? '' : reason).trim();
  return (text || fallback).slice(0, 200);
}

/** 审计上下文：路由把真实 req 传进来（带 IP 与 requestId）；只传 actor 的老调用方退化成无 IP 的上下文。 */
function contextReq(options) {
  if (options && options.req) return options.req;
  return { user: options ? options.actor : null, headers: {}, socket: {} };
}

/**
 * 改角色（单条与批量共用）：
 *   - 先拿「可用管理员数量」这把命名锁，再锁目标行：两个人同时降级两个管理员时不会把管理员降成 0 个；
 *   - 改完旧会话全部失效（token_version + 1，并显式撤销 user_sessions）；
 *   - 变更与审计在同一个事务里。
 */
async function changeRole(target, role, options = {}) {
  const { actor, reason } = options;
  if (!hasCapability(actor.role, 'users.role')) throw forbidden('只有管理员可以调整角色');
  if (!ASSIGNABLE_ROLES.includes(role)) throw badRequest('角色不合法');
  if (role === target.role) return { role, unchanged: true };

  return withAdminCountLock(async (conn) => {
    await conn.beginTransaction();
    try {
      const [[row]] = await conn.query('SELECT id, role FROM users WHERE id = ? FOR UPDATE', [target.id]);
      if (!row) throw notFound('账号不存在');
      if (row.role === 'admin' && (await countAdminsWith(conn)) <= 1) throw conflict('至少要保留一个管理员');
      await conn.query('UPDATE users SET role = ?, token_version = token_version + 1 WHERE id = ?', [role, target.id]);
      await conn.query('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL', [target.id]);
      await logActionInTx(conn, contextReq(options), {
        action: 'user.role',
        targetType: 'user',
        targetId: target.id,
        detail: { username: target.username, from: { role: row.role }, to: { role }, reason: reason || null },
      });
      await conn.commit();
      return { role };
    } catch (err) {
      try {
        await conn.rollback();
      } catch {
        /* 保留原始错误 */
      }
      throw err;
    }
  });
}

/** 单个用户的处置：批量和详情页共用同一套规则 */
async function applyUserAction(target, action, options = {}) {
  const { actor, reason, days, role } = options;
  const req = contextReq(options);
  if (!canActOnRole(actor.role, target.role)) {
    throw forbidden(actor.role === 'ops' ? '运营只能处置玩家或作者账号' : '不能处置所有者账号');
  }
  if (num(target.id) === num(actor.id)) throw badRequest('不能处置自己的账号');

  if (action === 'warn' || action === 'mute') {
    if (!hasCapability(actor.role, 'users.sanction')) throw forbidden('当前角色不能警告或禁言');
    const result = await moderation.sanctionUser({
      userId: target.id,
      kind: action,
      reason,
      days: action === 'mute' ? (Number(days) || 1) : 0,
      actor,
      req,
    });
    return { sanctionId: result.id, permanent: result.permanent };
  }

  if (action === 'ban') {
    if (!hasCapability(actor.role, 'users.ban')) throw forbidden('当前角色不能封禁账号');
    // 已经是永久封禁的不重复封（批量里遇到别人刚封过的目标：这一项失败，不影响其他人）。
    // 限时封禁不改 users.status，所以仍然可以升级成永久封禁。
    if (target.status === 'banned') throw conflict('账号已经是封禁状态');
    const sanction = () =>
      moderation.sanctionUser({
        userId: target.id,
        kind: 'ban',
        reason,
        days: Number(days) || 0,
        actor,
        req,
      });
    // 封禁管理员也是「减少可用管理员」：和改角色走同一把锁，最后一个管理员不能封。
    const result = ['admin', 'owner'].includes(target.role)
      ? await withAdminCountLock(async (conn) => {
          if ((await countAdminsWith(conn)) <= 1) throw conflict('至少要保留一个可用管理员');
          return sanction();
        })
      : await sanction();
    return { sanctionId: result.id, permanent: result.permanent };
  }

  if (action === 'unban') {
    if (!hasCapability(actor.role, 'users.unban')) throw forbidden('当前角色不能解封账号');
    if (target.status !== 'banned' && !(await moderation.activeSanction(target.id, ['ban']))) {
      throw conflict('账号没有被封禁');
    }
    const sanctionsRevoked = await liftBans(target, actor, options.req);
    await logAction(req, {
      action: 'user.unban',
      targetType: 'user',
      targetId: target.id,
      detail: { username: target.username, reason, sanctionsRevoked },
    });
    return { status: 'active', sanctionsRevoked };
  }

  if (action === 'kick') {
    if (!hasCapability(actor.role, 'users.kick')) throw forbidden('当前角色不能强制下线');
    return withTransaction(async (conn) => {
      await conn.query('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [target.id]);
      await conn.query('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL', [target.id]);
      await logActionInTx(conn, req, {
        action: 'user.kick',
        targetType: 'user',
        targetId: target.id,
        detail: { username: target.username, role: target.role, reason },
      });
      return { kicked: true };
    });
  }

  if (action === 'role') {
    return changeRole(target, role, options);
  }

  throw badRequest('未知的操作');
}

const BATCH_ACTIONS = ['warn', 'mute', 'ban', 'unban', 'kick', 'role'];

/**
 * 批量处置：逐个校验、逐个执行、逐个返回。
 * 一个人失败不影响其他人（部分成功）；每一项的结果都带业务 id 或具体原因。
 * 每批最多 200 个（路由的 zod 与这里各守一道）。
 */
async function batchUsers(options = {}) {
  const { userIds, action, reason, days, role, actor } = options;
  if (!BATCH_ACTIONS.includes(action)) throw badRequest('未知的批量操作');
  const ids = (Array.isArray(userIds) ? userIds : []).map(Number).filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length) throw badRequest('没有选中任何账号');
  if (ids.length > 200) throw badRequest('一次最多处理 200 个账号');
  const why = cleanReason(reason);

  const rows = await q('SELECT id, username, game_name, role, status FROM users WHERE id IN (?)', [ids]);
  const byId = new Map(rows.map((row) => [num(row.id), row]));

  const results = [];
  for (const id of ids) {
    const target = byId.get(id);
    if (!target) {
      results.push({ id, ok: false, error: '账号不存在' });
      continue;
    }
    try {
      const data = await applyUserAction(target, action, { actor, reason: why, days, role, req: options.req });
      results.push({ id, username: target.username, ok: true, ...data });
    } catch (err) {
      results.push({ id, username: target.username, ok: false, error: err.message || '处置失败' });
    }
  }

  const okCount = results.filter((item) => item.ok).length;
  await logAction(contextReq(options), {
    action: 'user.batch.' + action,
    targetType: 'user',
    detail: { total: ids.length, ok: okCount, failed: ids.length - okCount, reason: why, days: Number(days) || null, role: role || null },
  });

  return { total: ids.length, ok: okCount, failed: ids.length - okCount, results };
}

module.exports = {
  ASSIGNABLE_ROLES,
  BATCH_ACTIONS,
  publicUser,
  maskEmail,
  listUsers,
  getUserDetail,
  applyUserAction,
  changeRole,
  batchUsers,
  countActiveAdmins,
  countAdminsWith,
  withAdminCountLock,
  revokeActiveBans,
  liftBans,
};
