// 审核版演示后端：把一间「正在值班」的现场装进内存，不连任何服务器。
//
// 路由、返回结构、权限口径与 server/src 一一对应：
//   - 每个管理接口先过能力校验，缺能力回 403「当前角色不能「xxx」」，与正式版同一句文案；
//   - 写操作会往演示的审计日志里追加记录，切换视角后能在「运维日志」里看到；
//   - 顶部演示条可以切换视角（运营 / 管理员 / 所有者）与重置数据。

import { createFixtures } from './fixtures';
import { CAPABILITY_LABELS, STAFF_ROLES, capabilitiesFor, hasCapability, canActOnRole } from './permissions';
import { ApiError } from '../errors';
import { CATEGORY_LABELS } from '../format';
import { CAPABILITIES_DIGEST, CAPABILITIES_VERSION } from '../capabilities.generated';
import '../../demo.css';

const ACTIVE_TICKET_STATES = ['waiting', 'in_server', 'queued', 'matched', 'spectating'];
const ACTIVE_MATCH_STATES = ['waiting', 'live'];
const SPECTATOR_LIMIT = 4;
const QUEUE_LIMIT = 6;
const ASSIGNABLE_ROLES = ['user', 'creator', 'ops', 'admin'];
const ASSET_KINDS = ['map', 'model', 'sound', 'sprite', 'other'];
const CATEGORY_PREFIXES = {
  security: ['user.role', 'user.reset_password', 'user.delete', 'owner.transfer', 'invite.', 'ops.'],
  user: ['user.', 'moderation.'],
  room: ['room.', 'server.'],
  asset: ['asset.'],
  platform: ['platform.', 'notice.', 'release.', 'update.', 'rank.'],
};
// 与 server/src/services/roomOps.js 的 thresholds() 默认值一致
const THRESHOLDS = { waitingStaleMin: 10, arenaNoticeSec: 60, liveEmptyMin: 5, ticketStaleMin: 30, a2sStaleSec: 45 };
// 每个视角对应的演示账号：运营 = 值班小周，管理员 = 老板，所有者 = 心雨
const DEMO_ACCOUNTS = { ops: 4, admin: 2, owner: 1 };
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const SERVER_KEY_RE = /^[a-z0-9][a-z0-9_-]{1,31}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/i;
const UPDATE_FILE_RE = /^[A-Za-z0-9._ -]+\.(exe|blockmap|yml)$/i;

let db = createFixtures();
let role = 'ops';
let signedIn = true;
let latestYml = null;

function boot() {
  // 演示两步验证：所有者账号开着 2FA，动态码任意 6 位数字（000000 用来演示报错）
  db.users[0].totpEnabled = true;
  latestYml = {
    version: '0.6.73',
    path: 'ESF-Setup-0.6.73.exe',
    sha512: 'k7gNU3sdo+OL0wNhqoVWhr3g6s1xYv72ol/pe/Unols=',
    size: 86400000,
    releaseDate: '2026-12-20T10:00:00.000Z',
  };
}
boot();

/* ---------------- 基础工具 ---------------- */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const nowIso = () => new Date().toISOString();
const num = (value) => Number(value || 0);
const ageSec = (value) => (value ? Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000)) : 0);
const clamp = (value, fallback, min, max) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};
const fail = (status, code, message) => {
  throw new ApiError(status, code, message);
};
const badRequest = (message) => fail(400, 'BAD_REQUEST', message);
const unauthorized = (message) => fail(401, 'AUTH_REQUIRED', message);
const forbidden = (message) => fail(403, 'FORBIDDEN', message);
const notFound = (message) => fail(404, 'NOT_FOUND', message);
const conflict = (message) => fail(409, 'CONFLICT', message);

const userById = (id) => db.users.find((user) => user.id === Number(id));
const gameNameOf = (id) => {
  const user = userById(id);
  return user ? user.gameName : null;
};
const usernameOf = (id) => {
  const user = userById(id);
  return user ? user.username : null;
};
const actor = () => userById(DEMO_ACCOUNTS[role]);
const notDeleted = (user) => !user.deletedAt;
const need = (capability) => {
  if (!hasCapability(role, capability)) forbidden('当前角色不能「' + (CAPABILITY_LABELS[capability] || capability) + '」');
};
const cleanReason = (reason, fallback) =>
  (String(reason == null ? '' : reason).trim() || fallback || '管理台处置').slice(0, 200);
const contains = (text, keyword) =>
  String(text == null ? '' : text).toLowerCase().includes(String(keyword).toLowerCase());
const cleanIds = (value, message) => {
  const ids = (Array.isArray(value) ? value : []).map(Number).filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length || ids.length > 200) badRequest(message);
  return ids;
};
const countActiveAdmins = () => db.users.filter((user) => notDeleted(user) && (user.role === 'admin' || user.role === 'owner') && user.status === 'active').length;

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    gameName: user.gameName,
    avatar: user.avatar || '',
    avatarUrl: user.avatarUrl || '',
    titleId: user.titleId || null,
    role: user.role,
    status: user.status,
    sessions: num(user.sessions),
    totalSeconds: num(user.totalSeconds),
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

function authUser(user) {
  return {
    id: user.id,
    username: user.username,
    gameName: user.gameName,
    email: user.email || null,
    emailVerified: Boolean(user.emailVerified),
    mustChangePassword: Boolean(user.mustChangePassword),
    totpEnabled: Boolean(user.totpEnabled),
    avatar: user.avatar || '',
    avatarUrl: user.avatarUrl || '',
    titleId: user.titleId || null,
    combatLevel: 0,
    role: user.role,
    coins: num(user.coins),
  };
}

function maskEmail(email) {
  if (!email) return null;
  const text = String(email);
  const at = text.indexOf('@');
  if (at <= 0) return '***';
  return text.slice(0, 1) + '***@' + text.slice(at + 1);
}

/* ---------------- 审计日志 ---------------- */

function categoryOf(action) {
  const name = String(action || '');
  for (const category of Object.keys(CATEGORY_PREFIXES)) {
    if (CATEGORY_PREFIXES[category].some((prefix) => name.startsWith(prefix))) return category;
  }
  return 'other';
}

function log(action, targetType, targetId, detail) {
  const who = actor();
  db.auditSeq += 1;
  db.audit.unshift({
    id: db.auditSeq,
    createdAt: nowIso(),
    actorId: who ? who.id : null,
    actorName: who ? who.username : null,
    action,
    targetType: targetType || null,
    targetId: targetId === undefined || targetId === null ? null : Number(targetId),
    detail: detail || null,
    ip: who ? '10.0.0.' + (10 + (who.id % 20)) : null,
  });
}

function publicAudit(row, redact) {
  return {
    id: row.id,
    actorId: row.actorId,
    actorName: row.actorName,
    action: row.action,
    category: categoryOf(row.action),
    targetType: row.targetType,
    targetId: row.targetId,
    detail: row.detail || null,
    ip: redact ? null : row.ip || null,
    createdAt: row.createdAt,
  };
}

function auditOptions(query) {
  const canSeeSecurity = hasCapability(role, 'logs.security');
  const text = (key) => String(query[key] || '').trim() || undefined;
  return {
    action: text('action'),
    actionPrefix: text('actionPrefix'),
    category: text('category'),
    actor: text('actor'),
    targetType: text('targetType'),
    targetId: query.targetId,
    q: text('q'),
    from: text('from'),
    to: text('to'),
    redact: !canSeeSecurity,
    hideSecurity: !canSeeSecurity,
  };
}

function filterAudit(options) {
  const security = CATEGORY_PREFIXES.security;
  return db.audit.filter((row) => {
    if (options.action && row.action !== options.action) return false;
    if (options.actionPrefix && !row.action.startsWith(options.actionPrefix)) return false;
    if (options.category && options.category !== 'all' && categoryOf(row.action) !== options.category) return false;
    if (options.hideSecurity && security.some((prefix) => row.action.startsWith(prefix))) return false;
    if (options.actor && !contains(row.actorName, options.actor)) return false;
    if (options.targetType && row.targetType !== options.targetType) return false;
    if (options.targetId !== undefined && options.targetId !== null && options.targetId !== '') {
      if (Number(row.targetId) !== Number(options.targetId)) return false;
    }
    if (options.q) {
      const haystack = [row.detail ? JSON.stringify(row.detail) : '', row.action, row.actorName];
      if (!haystack.some((text) => contains(text, options.q))) return false;
    }
    // from / to 是本地日期：按本地时间比，和服务端（created_at 存的是服务器本地时间）一致
    if (options.from || options.to) {
      const at = new Date(row.createdAt).getTime();
      if (options.from && at < new Date(String(options.from) + 'T00:00:00').getTime()) return false;
      const toText = String(options.to);
      if (options.to && at > new Date(toText.includes('T') ? toText : toText + 'T23:59:59').getTime()) return false;
    }
    return true;
  });
}

function listAudit(options) {
  const limit = Math.min(200, Math.max(1, Number(options.limit) || 50));
  const offset = Math.max(0, Number(options.offset) || 0);
  const rows = filterAudit(options);
  return {
    logs: rows.slice(offset, offset + limit).map((row) => publicAudit(row, options.redact)),
    total: rows.length,
    limit,
    offset,
  };
}

function actionFacets(options) {
  const hide = options && options.hideSecurity;
  const counts = new Map();
  for (const row of db.audit) {
    if (hide && CATEGORY_PREFIXES.security.some((prefix) => row.action.startsWith(prefix))) continue;
    counts.set(row.action, (counts.get(row.action) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([action, count]) => ({ action, count, category: categoryOf(action) }))
    .sort((a, b) => b.count - a.count || a.action.localeCompare(b.action))
    .slice(0, 100);
}

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
  return text;
}

function toCsv(logs) {
  const header = ['id', 'createdAt', 'actor', 'action', 'category', 'targetType', 'targetId', 'ip', 'detail'];
  const lines = [header.join(',')];
  for (const row of logs) {
    lines.push(
      [row.id, row.createdAt, row.actorName, row.action, row.category, row.targetType, row.targetId, row.ip, row.detail ? JSON.stringify(row.detail) : '']
        .map(csvCell)
        .join(',')
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/* ---------------- 处罚与举报 ---------------- */

function publicSanction(row) {
  const creator = db.users.find((user) => user.username === row.createdBy);
  return {
    id: row.id,
    kind: row.kind,
    reason: row.reason || '',
    expiresAt: row.expiresAt || null,
    revokedAt: row.revokedAt || null,
    active: !row.revokedAt && (!row.expiresAt || new Date(row.expiresAt).getTime() > Date.now()),
    createdBy: creator ? creator.gameName : null,
    createdAt: row.createdAt,
  };
}

function sanctionsFor(userId) {
  return db.sanctions
    .filter((row) => row.userId === Number(userId))
    .sort((a, b) => b.id - a.id)
    .map(publicSanction);
}

function sanctionUser(userId, kind, reason, days, reportId) {
  const target = userById(userId);
  if (!target) notFound('用户不存在');
  const permanent = kind === 'ban' && !(Number(days) > 0);
  const row = {
    id: ++db.sanctionSeq,
    userId: target.id,
    kind,
    reason: String(reason || '').slice(0, 500),
    expiresAt: Number(days) > 0 ? new Date(Date.now() + Math.min(3650, Number(days)) * 86400000).toISOString() : null,
    revokedAt: null,
    createdBy: actor().username,
    createdAt: nowIso(),
  };
  db.sanctions.push(row);
  if (permanent) {
    target.status = 'banned';
    target.tokenVersion += 1;
  }
  log('moderation.' + kind, 'user', target.id, {
    reason: row.reason,
    days: Number(days) || null,
    permanent,
    sanctionId: row.id,
    reportId: reportId || null,
  });
  return { id: row.id, permanent };
}

function revokeActiveBans(target) {
  let revoked = 0;
  for (const row of db.sanctions) {
    if (row.userId !== target.id || row.kind !== 'ban' || !publicSanction(row).active) continue;
    row.revokedAt = nowIso();
    revoked += 1;
    log('moderation.revoke.ban', 'user', target.id, { sanctionId: row.id });
  }
  return revoked;
}

function liftBans(target) {
  target.status = 'active';
  target.tokenVersion += 1;
  return revokeActiveBans(target);
}

function publicReport(row) {
  const target = userById(row.targetUserId) || {};
  const reporter = userById(row.reporterId) || {};
  const handler = row.handledBy ? userById(row.handledBy) : null;
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    action: row.action || null,
    note: row.note || null,
    reason: row.reason || '',
    body: row.body || '',
    messageId: null,
    conversationId: null,
    target: {
      id: row.targetUserId,
      name: target.gameName || target.username || '#' + row.targetUserId,
      username: target.username || null,
      role: target.role || 'user',
    },
    reporter: {
      id: row.reporterId,
      name: reporter.gameName || reporter.username || '#' + row.reporterId,
      username: reporter.username || null,
    },
    handler: handler ? { id: handler.id, name: handler.gameName } : null,
    handledAt: row.handledAt || null,
    createdAt: row.createdAt,
  };
}

/* ---------------- 房间运维 ---------------- */

function publicMatch(match) {
  const players = match.players.map((player) => {
    const user = userById(player.userId) || {};
    return { id: player.userId, username: user.username, gameName: user.gameName, team: player.team, ready: Boolean(player.ready) };
  });
  const bets = match.bets || [];
  return {
    id: match.id,
    serverKey: match.serverKey,
    mode: match.mode,
    matchType: match.matchType,
    status: match.status,
    map: match.map || null,
    createdAt: match.createdAt,
    startedAt: match.startedAt || null,
    ageSec: ageSec(match.startedAt || match.createdAt),
    players,
    readyCount: players.filter((player) => player.ready).length,
    betCount: bets.length,
    betUnsettled: bets.filter((bet) => !bet.settled).length,
    poolTotal: bets.reduce((sum, bet) => sum + num(bet.amount), 0),
    spectatorCount: (match.spectators || []).length,
  };
}

// 票据是否跟着进行中的对局：自己挂着进行中的对局，或处于观战 / 排队且所在服务器正有对局。
// （线上 0.6.73 观战 / 排队票写 match_id；房间状态修复上线后不再写，两种写法都要认。）
function isTied(ticket, activeMatchIds, busyServers) {
  if (ticket.matchId && activeMatchIds.has(ticket.matchId)) return true;
  return (ticket.state === 'spectating' || ticket.state === 'queued') && busyServers.has(ticket.serverKey);
}

function isStale(ticket, activeMatchIds, busyServers) {
  return ticket.state !== 'in_server' && !isTied(ticket, activeMatchIds, busyServers);
}

function isOrphan(ticket, activeMatchIds, busyServers) {
  const bound = ['matched', 'queued', 'spectating'].includes(ticket.state) || (ticket.state === 'waiting' && ticket.matchId);
  return Boolean(bound) && !isTied(ticket, activeMatchIds, busyServers);
}

function listRooms() {
  const limits = THRESHOLDS;
  const servers = db.servers.slice().sort((a, b) => a.sort - b.sort || a.id - b.id);
  const activeMatches = db.matches.filter((match) => ACTIVE_MATCH_STATES.includes(match.status));
  const activeMatchIds = new Set(activeMatches.map((match) => match.id));
  const busyServers = new Set(activeMatches.map((match) => match.serverKey));
  const matches = activeMatches.slice().sort((a, b) => b.id - a.id).map(publicMatch);
  const activeTickets = db.tickets.filter((ticket) => ACTIVE_TICKET_STATES.includes(ticket.state)).sort((a, b) => b.id - a.id);
  const now = Date.now();

  const out = servers.map((server) => {
    const key = server.serverKey;
    // 演示数据是页面打开那一刻生成的：在线服务器按「刚刚探测到」算，离线的保持过期，
    // 不然审核版开久了所有房间都会变成「状态过期」，擂台和对局的提醒也跟着变。
    const online = Boolean(server.a2s.online);
    const a2s = {
      online,
      players: num(server.a2s.players),
      maxPlayers: num(server.a2s.maxPlayers),
      map: server.a2s.map || null,
      pingMs: num(server.a2s.pingMs),
      updatedAt: online ? nowIso() : server.a2s.updatedAt || null,
      ageSec: online ? 3 + ((server.id * 7) % 18) : server.a2s.updatedAt ? ageSec(server.a2s.updatedAt) : null,
    };
    const a2sFresh = a2s.ageSec !== null && a2s.ageSec <= limits.a2sStaleSec;

    const serverMatches = matches.filter((match) => match.serverKey === key);
    const serverTickets = activeTickets.filter((ticket) => ticket.serverKey === key);

    const counts = { waiting: 0, in_server: 0, queued: 0, matched: 0, spectating: 0 };
    let oldestTicketSec = 0;
    for (const ticket of serverTickets) {
      counts[ticket.state] += 1;
      oldestTicketSec = Math.max(oldestTicketSec, ageSec(ticket.createdAt));
    }
    const ticketTotal = serverTickets.length;
    const staleRows = serverTickets.filter((ticket) => isStale(ticket, activeMatchIds, busyServers));
    const staleCount = staleRows.length;
    const staleOldestSec = staleRows.reduce((max, ticket) => Math.max(max, ageSec(ticket.createdAt)), 0);
    const orphaned = serverTickets.filter((ticket) => isOrphan(ticket, activeMatchIds, busyServers)).length;

    const tickets = serverTickets.map((ticket) => {
      const user = userById(ticket.userId) || {};
      return {
        id: ticket.id,
        userId: ticket.userId,
        username: user.username,
        gameName: user.gameName,
        purpose: ticket.purpose,
        state: ticket.state,
        ready: Boolean(ticket.ready),
        matchId: ticket.matchId || null,
        createdAt: ticket.createdAt,
        ageSec: ageSec(ticket.createdAt),
      };
    });

    const rooms = db.challengeRooms
      .filter((room) => room.serverKey === key && (room.status === 'waiting' || room.status === 'live'))
      .sort((a, b) => b.id - a.id)
      .map((room) => ({
        id: room.id,
        title: room.title,
        mode: room.mode,
        map: room.map || null,
        status: room.status,
        host: usernameOf(room.hostId) || null,
        maxPlayers: num(room.maxPlayers),
        players: num(room.players),
        ready: num(room.ready),
        spectators: num(room.spectators),
        createdAt: room.createdAt,
        startedAt: room.startedAt || null,
        timeLimitSec: num(room.timeLimitSec) || 900,
      }));

    const queue = db.challengeQueue
      .filter((row) => row.serverKey === key)
      .map((row) => {
        const user = userById(row.userId) || {};
        return {
          id: row.id,
          userId: row.userId,
          username: user.username,
          gameName: user.gameName,
          kind: row.kind,
          createdAt: row.createdAt,
          ageSec: ageSec(row.createdAt),
        };
      });

    // 排位队列本身不绑服务器：只有已经配到本服对局的人才算这间房的
    const serverRankedQueue = db.rankedQueue
      .filter((row) => row.matchedMatchId && serverMatches.some((match) => match.id === row.matchedMatchId))
      .map((row) => {
        const user = userById(row.userId) || {};
        return {
          userId: row.userId,
          username: user.username,
          gameName: user.gameName,
          mode: row.mode,
          joinedAt: row.joinedAt,
          elapsedSec: ageSec(row.joinedAt),
          matchedMatchId: row.matchedMatchId || null,
        };
      });

    const issues = [];
    const hasPlatformState = serverMatches.length > 0 || ticketTotal > 0 || rooms.length > 0 || queue.length > 0;

    if (!a2s.online && hasPlatformState) {
      issues.push({ level: 'bad', code: 'OFFLINE_WITH_STATE', text: '服务器离线，但平台还挂着对局或票据' });
    }
    for (const match of serverMatches) {
      if (match.status === 'waiting' && match.ageSec > limits.waitingStaleMin * 60) {
        issues.push({
          level: 'bad',
          code: 'WAITING_TOO_LONG',
          text: '第 ' + match.id + ' 场等待开赛已 ' + Math.round(match.ageSec / 60) + ' 分钟',
          matchId: match.id,
        });
      }
      if (match.status === 'live' && a2s.online && a2s.players === 0 && a2sFresh && match.ageSec > limits.liveEmptyMin * 60) {
        issues.push({
          level: 'bad',
          code: 'LIVE_BUT_EMPTY',
          text: '第 ' + match.id + ' 场平台记为进行中，服务器上 0 人',
          matchId: match.id,
        });
      }
      if (match.matchType === 'arena' && match.status === 'waiting' && match.ageSec > limits.arenaNoticeSec) {
        issues.push({
          level: 'warn',
          code: 'ARENA_WAITING',
          text: '第 ' + match.id + ' 场擂台局在等开赛（' + match.readyCount + '/' + match.players.length + ' 已准备）',
          matchId: match.id,
        });
      }
    }
    if (counts.spectating > SPECTATOR_LIMIT) {
      issues.push({ level: 'bad', code: 'SPECTATORS_OVER_LIMIT', text: '观战 ' + counts.spectating + '/' + SPECTATOR_LIMIT + ' 超出上限' });
    }
    if (counts.queued > QUEUE_LIMIT) {
      issues.push({ level: 'bad', code: 'QUEUE_OVER_LIMIT', text: '排队 ' + counts.queued + '/' + QUEUE_LIMIT + ' 超出上限' });
    }
    if (staleCount > 0 && staleOldestSec > limits.ticketStaleMin * 60) {
      issues.push({
        level: 'warn',
        code: 'TICKETS_TOO_OLD',
        text: staleCount + ' 张票据滞留，最早的已经挂了 ' + Math.round(staleOldestSec / 60) + ' 分钟',
      });
    }
    if (orphaned > 0) {
      issues.push({ level: 'warn', code: 'TICKETS_ORPHANED', text: '有 ' + orphaned + ' 张票据还挂在上局，找不到对应的对局' });
    }
    if (rooms.some((room) => room.status === 'live') && a2s.online && a2s.players === 0 && a2sFresh) {
      issues.push({ level: 'warn', code: 'CHALLENGE_LIVE_BUT_EMPTY', text: '约战房记为进行中，服务器上 0 人' });
    }

    const level = issues.some((issue) => issue.level === 'bad') ? 'bad' : issues.length ? 'warn' : 'ok';
    const hasLive = serverMatches.some((match) => match.status === 'live') || rooms.some((room) => room.status === 'live');

    return {
      serverKey: key,
      name: server.name,
      ip: server.ip,
      port: num(server.port),
      mode: server.mode || '混战',
      enabled: Boolean(server.enabled),
      isMatch: Boolean(server.isMatch),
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
          listTruncated: false,
        },
        challengeRooms: rooms,
        challengeQueue: queue,
        rankedQueue: serverRankedQueue,
        activeTokens: db.tokens.filter((token) => token.serverKey === key && token.usedAt === null && new Date(token.expiresAt).getTime() > now).length,
      },
      verdict: { level, issues },
      actions: { canReset: hasPlatformState, resetNeedsAdmin: hasLive },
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
      rankedQueue: db.rankedQueue.length,
      rankedQueueUnmatched: db.rankedQueue.filter((row) => !row.matchedMatchId).length,
    },
    generatedAt: nowIso(),
  };
}

// 作废一场对局：退竞猜、清排队、清观战、关票据。不计分。
function voidMatch(match) {
  const previousStatus = match.status;
  match.status = 'cancelled';
  match.finishedAt = nowIso();

  let betsRefunded = 0;
  let refundAmount = 0;
  for (const bet of match.bets || []) {
    if (bet.settled) continue;
    bet.settled = 1;
    bet.payout = bet.amount;
    betsRefunded += 1;
    refundAmount += num(bet.amount);
    const owner = userById(bet.userId);
    if (owner) owner.coins = num(owner.coins) + num(bet.amount);
  }

  const playerIds = match.players.map((player) => player.userId);
  db.rankedQueue = db.rankedQueue.filter((row) => !playerIds.includes(row.userId) && row.matchedMatchId !== match.id);
  match.spectators = [];

  let ticketsClosed = 0;
  for (const ticket of db.tickets) {
    if (ticket.matchId === match.id && ACTIVE_TICKET_STATES.includes(ticket.state)) {
      ticket.state = 'closed';
      ticketsClosed += 1;
    }
  }

  return {
    matchId: match.id,
    serverKey: match.serverKey,
    previousStatus,
    matchType: match.matchType,
    players: playerIds.length,
    betsRefunded,
    refundAmount,
    ticketsClosed,
  };
}

function closeTickets(body) {
  const filters = [];
  const ids = (Array.isArray(body.ticketIds) ? body.ticketIds : []).map(Number).filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length) filters.push('id×' + ids.length);
  if (body.serverKey) filters.push('server=' + body.serverKey);
  if (body.userId) filters.push('user=' + body.userId);
  const states = (Array.isArray(body.states) ? body.states : []).filter((state) => ACTIVE_TICKET_STATES.includes(state));
  if (Array.isArray(body.states) && body.states.length && !states.length) badRequest('票据状态不合法');
  if (states.length) filters.push('state=' + states.join('/'));
  const minutes = Number(body.olderThanMinutes);
  const hasMinutes = Number.isFinite(minutes) && minutes > 0;
  if (hasMinutes) filters.push('olderThan=' + Math.round(minutes) + 'min');
  const staleMinutes = hasMinutes ? Math.round(minutes) : THRESHOLDS.ticketStaleMin;
  if (body.staleOnly) filters.push('staleOnly>' + staleMinutes + 'min');
  if (!filters.length) badRequest('至少要指定票据、服务器、用户、状态、时长或「只清滞留」其中一项');

  const activeMatches = db.matches.filter((match) => ACTIVE_MATCH_STATES.includes(match.status));
  const activeMatchIds = new Set(activeMatches.map((match) => match.id));
  const busyServers = new Set(activeMatches.map((match) => match.serverKey));

  const rows = db.tickets
    .filter((ticket) => {
      if (!ACTIVE_TICKET_STATES.includes(ticket.state)) return false;
      if (ids.length && !ids.includes(ticket.id)) return false;
      if (body.serverKey && ticket.serverKey !== body.serverKey) return false;
      if (body.userId && ticket.userId !== Number(body.userId)) return false;
      if (states.length && !states.includes(ticket.state)) return false;
      if (hasMinutes && ageSec(ticket.createdAt) < minutes * 60) return false;
      if (body.staleOnly && (ageSec(ticket.createdAt) < staleMinutes * 60 || !isStale(ticket, activeMatchIds, busyServers))) return false;
      return true;
    })
    .sort((a, b) => b.id - a.id);

  if (!rows.length) return { closed: 0, tickets: [], filters };
  for (const ticket of rows) ticket.state = 'closed';

  log('room.ticket.close', 'ticket', null, {
    closed: rows.length,
    filters,
    sample: rows.slice(0, 20).map((ticket) => ({ id: ticket.id, serverKey: ticket.serverKey, userId: ticket.userId, state: ticket.state })),
    reason: cleanReason(body.reason),
  });
  return { closed: rows.length, tickets: rows.slice(0, 200).map((ticket) => ticket.id), filters };
}

/* ---------------- 玩家与账号 ---------------- */

const USER_SORTS = ['id', 'createdAt', 'lastLoginAt', 'sessions', 'totalSeconds', 'role'];
const ROLE_RANK = { owner: 0, admin: 1, ops: 2, creator: 3, user: 4 };

function listUsers(query) {
  const size = Math.min(100, Math.max(1, Number(query.pageSize) || Number(query.limit) || 30));
  const start = Math.max(0, Number(query.offset) > 0 ? Number(query.offset) : (Math.max(1, Number(query.page) || 1) - 1) * size);
  const keyword = String(query.q || '').trim();
  const roleFilter = ['user', 'creator', 'ops', 'admin', 'owner'].includes(query.role) ? query.role : '';
  const statusFilter = ['active', 'banned'].includes(query.status) ? query.status : '';

  let rows = db.users.filter(notDeleted);
  if (keyword) {
    rows = rows.filter((user) => contains(user.username, keyword) || contains(user.gameName, keyword) || String(user.id) === keyword);
  }
  if (roleFilter) rows = rows.filter((user) => user.role === roleFilter);
  if (statusFilter) rows = rows.filter((user) => user.status === statusFilter);

  const sort = USER_SORTS.includes(query.sort) ? query.sort : 'id';
  const order = String(query.order).toLowerCase() === 'asc' ? 1 : -1;
  const valueOf = (user) => {
    if (sort === 'createdAt') return new Date(user.createdAt).getTime();
    if (sort === 'lastLoginAt') return new Date(user.lastLoginAt || 0).getTime();
    if (sort === 'sessions') return num(user.sessions);
    if (sort === 'totalSeconds') return num(user.totalSeconds);
    if (sort === 'role') return ROLE_RANK[user.role];
    return user.id;
  };
  rows = rows.slice().sort((a, b) => {
    const diff = valueOf(a) - valueOf(b);
    return diff !== 0 ? diff * order : b.id - a.id;
  });

  return {
    users: rows.slice(start, start + size).map(publicUser),
    total: rows.length,
    limit: size,
    offset: start,
    page: Math.floor(start / size) + 1,
    pageSize: size,
    pageCount: Math.max(1, Math.ceil(rows.length / size)),
    sort,
    order: order === 1 ? 'asc' : 'desc',
  };
}

function userDetail(id) {
  const user = userById(id);
  if (!user) notFound('账号不存在');
  const canSeeSecurity = hasCapability(role, 'users.security');

  const sessions = db.sessions.filter((row) => row.userId === user.id);
  const totalSeconds = sessions.reduce((sum, row) => sum + num(row.durationSec), 0);
  const lastSessionAt = sessions.map((row) => row.startedAt).sort().pop() || null;

  // 演示库里没有排位档案：按 id 造一份稳定的战绩，只为让详情页有内容
  const ranked = {};
  for (const mode of ['1v1', '2v2']) {
    const seed = user.id * 7 + (mode === '1v1' ? 3 : 11);
    const matches = 12 + (seed % 40);
    const wins = Math.round(matches * (0.35 + (seed % 9) / 30));
    ranked[mode] = { rating: 900 + ((seed * 13) % 500), wins, losses: matches - wins, matches };
  }

  const sanctions = sanctionsFor(user.id);
  const audit = listAudit({
    targetType: 'user',
    targetId: user.id,
    limit: 20,
    redact: !canSeeSecurity,
    hideSecurity: !canSeeSecurity,
  });

  return {
    user: {
      ...publicUser({ ...user, sessions: sessions.length, totalSeconds }),
      combatLevel: 0,
      statusText: null,
      email: canSeeSecurity ? user.email || null : maskEmail(user.email),
      emailVerified: Boolean(user.emailVerified),
      totpEnabled: Boolean(user.totpEnabled),
      mustChangePassword: Boolean(user.mustChangePassword),
      deletedAt: user.deletedAt || null,
      ...(canSeeSecurity
        ? { failedLoginCount: num(user.failedLoginCount), lockedUntil: user.lockedUntil || null, tokenVersion: num(user.tokenVersion) }
        : {}),
    },
    stats: {
      sessions: sessions.length,
      totalSeconds,
      lastSessionAt,
      coins: num(user.coins),
      assets: db.assets.filter((asset) => asset.authorId === user.id).length,
      openReports: db.reports.filter((report) => report.targetUserId === user.id && report.status === 'open').length,
      ranked,
    },
    sanctions: { active: sanctions.filter((item) => item.active), history: sanctions },
    matches: db.matches
      .filter((match) => match.players.some((player) => player.userId === user.id))
      .sort((a, b) => b.id - a.id)
      .slice(0, 10)
      .map((match) => {
        const me = match.players.find((player) => player.userId === user.id);
        return {
          id: match.id,
          mode: match.mode,
          matchType: match.matchType,
          status: match.status,
          winner: match.winner || null,
          serverKey: match.serverKey,
          myTeam: me.team,
          result: match.winner ? (match.winner === me.team ? 'win' : 'loss') : null,
          startedAt: match.startedAt || null,
          finishedAt: match.finishedAt || null,
        };
      }),
    tickets: db.tickets
      .filter((ticket) => ticket.userId === user.id && ACTIVE_TICKET_STATES.includes(ticket.state))
      .sort((a, b) => b.id - a.id)
      .slice(0, 20)
      .map((ticket) => ({
        id: ticket.id,
        serverKey: ticket.serverKey,
        purpose: ticket.purpose,
        state: ticket.state,
        matchId: ticket.matchId || null,
        createdAt: ticket.createdAt,
      })),
    sessions: sessions
      .slice()
      .sort((a, b) => b.id - a.id)
      .slice(0, 10)
      .map((row) => ({
        id: row.id,
        serverKey: row.serverKey,
        startedAt: row.startedAt,
        endedAt: row.endedAt || null,
        durationSec: row.durationSec === null ? null : num(row.durationSec),
      })),
    tokens: db.tokens
      .filter((token) => token.userId === user.id)
      .sort((a, b) => b.id - a.id)
      .slice(0, 10)
      .map((token) => ({
        id: token.id,
        serverKey: token.serverKey,
        purpose: token.purpose || 'join',
        createdAt: token.createdAt,
        usedAt: token.usedAt || null,
        expiresAt: token.expiresAt,
        authorizedUntil: token.authorizedUntil || null,
      })),
    assets: db.assets
      .filter((asset) => asset.authorId === user.id)
      .sort((a, b) => b.id - a.id)
      .slice(0, 10)
      .map((asset) => ({
        id: asset.id,
        name: asset.name,
        kind: asset.kind,
        status: asset.status,
        version: asset.version,
        downloads: num(asset.downloads),
        createdAt: asset.createdAt,
      })),
    reports: db.reports
      .filter((report) => report.targetUserId === user.id)
      .sort((a, b) => b.id - a.id)
      .slice(0, 10)
      .map((report) => ({
        id: report.id,
        kind: report.kind,
        status: report.status,
        action: report.action || null,
        reason: report.reason || '',
        createdAt: report.createdAt,
        handledAt: report.handledAt || null,
      })),
    audit: audit.logs,
    viewerCanSeeSecurity: canSeeSecurity,
  };
}

// 单个用户的处置：批量和详情页共用同一套规则
function applyUserAction(target, action, options) {
  const me = actor();
  const reason = options.reason;
  if (!canActOnRole(role, target.role)) {
    forbidden(role === 'ops' ? '运营只能处置玩家或作者账号' : '不能处置所有者账号');
  }
  if (target.id === me.id) badRequest('不能处置自己的账号');

  if (action === 'warn' || action === 'mute') {
    if (!hasCapability(role, 'users.sanction')) forbidden('当前角色不能警告或禁言');
    const result = sanctionUser(target.id, action, reason, action === 'mute' ? Number(options.days) || 1 : 0, null);
    return { sanctionId: result.id, permanent: result.permanent };
  }
  if (action === 'ban') {
    if (!hasCapability(role, 'users.ban')) forbidden('当前角色不能封禁账号');
    const result = sanctionUser(target.id, 'ban', reason, Number(options.days) || 0, null);
    return { sanctionId: result.id, permanent: result.permanent };
  }
  if (action === 'unban') {
    if (!hasCapability(role, 'users.unban')) forbidden('当前角色不能解封账号');
    const sanctionsRevoked = liftBans(target);
    log('user.unban', 'user', target.id, { username: target.username, reason, sanctionsRevoked });
    return { status: 'active', sanctionsRevoked };
  }
  if (action === 'kick') {
    if (!hasCapability(role, 'users.kick')) forbidden('当前角色不能强制下线');
    target.tokenVersion += 1;
    log('user.kick', 'user', target.id, { username: target.username, role: target.role, reason });
    return { kicked: true };
  }
  if (action === 'role') {
    if (!hasCapability(role, 'users.role')) forbidden('只有管理员可以调整角色');
    const nextRole = options.role;
    if (!ASSIGNABLE_ROLES.includes(nextRole)) badRequest('角色不合法');
    if (nextRole === target.role) return { role: nextRole, unchanged: true };
    if (target.role === 'admin' && countActiveAdmins() <= 1) conflict('至少要保留一个管理员');
    const from = { role: target.role };
    target.role = nextRole;
    target.tokenVersion += 1;
    log('user.role', 'user', target.id, { username: target.username, from, to: { role: nextRole }, reason });
    return { role: nextRole };
  }
  return badRequest('未知的操作');
}

/* ---------------- 资源审核 ---------------- */

function publicQueueAsset(asset) {
  const author = userById(asset.authorId);
  return {
    id: asset.id,
    kind: asset.kind,
    name: asset.name,
    slug: asset.slug,
    version: asset.version,
    compat: asset.compat || 'all',
    tags: String(asset.tags || '').split(',').map((tag) => tag.trim()).filter(Boolean),
    description: asset.description || '',
    fileSize: num(asset.fileSize),
    fileCount: num(asset.fileCount),
    hasCover: Boolean(asset.cover),
    status: asset.status,
    featured: Boolean(asset.featured),
    hiddenAt: asset.hiddenAt || null,
    reviewNote: asset.reviewNote || null,
    reviewedAt: asset.reviewedAt || null,
    reviewedBy: asset.reviewedBy ? gameNameOf(asset.reviewedBy) : null,
    downloads: num(asset.downloads),
    ratingAvg: num(asset.ratingCount) ? num(asset.ratingSum) / num(asset.ratingCount) : 0,
    ratingCount: num(asset.ratingCount),
    commentCount: num(asset.commentCount),
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
    author: author ? { id: author.id, username: author.username, gameName: author.gameName } : null,
  };
}

function assetQueue(query) {
  const status = String(query.status || 'pending');
  if (!['pending', 'approved', 'rejected', 'hidden', 'all'].includes(status)) badRequest('status 不合法');
  const kind = ASSET_KINDS.includes(query.kind) ? query.kind : '';
  const keyword = String(query.q || '').trim();
  const size = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
  const start = Math.max(0, (Math.max(1, Number(query.page) || 1) - 1) * size);

  let rows = db.assets.slice();
  if (status === 'hidden') rows = rows.filter((asset) => asset.hiddenAt);
  else if (status !== 'all') rows = rows.filter((asset) => asset.status === status);
  if (kind) rows = rows.filter((asset) => asset.kind === kind);
  if (keyword) {
    rows = rows.filter(
      (asset) =>
        contains(asset.name, keyword) ||
        contains(asset.slug, keyword) ||
        contains(usernameOf(asset.authorId), keyword) ||
        contains(gameNameOf(asset.authorId), keyword) ||
        String(asset.id) === keyword
    );
  }
  rows.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt) || b.id - a.id);

  const count = (fn) => db.assets.filter(fn).length;
  return {
    assets: rows.slice(start, start + size).map(publicQueueAsset),
    total: rows.length,
    page: Math.floor(start / size) + 1,
    pageSize: size,
    pageCount: Math.max(1, Math.ceil(rows.length / size)),
    counts: {
      pending: count((asset) => asset.status === 'pending'),
      approved: count((asset) => asset.status === 'approved'),
      rejected: count((asset) => asset.status === 'rejected'),
      hidden: count((asset) => asset.hiddenAt),
    },
  };
}

function assetDetail(id) {
  const asset = db.assets.find((row) => row.id === Number(id));
  if (!asset) notFound('资源不存在');
  const versions = db.assetVersions
    .filter((row) => row.assetId === asset.id)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt) || b.id - a.id)
    .map((row) => ({
      id: row.id,
      version: row.version,
      changelog: row.changelog || '',
      totalSize: num(row.totalSize),
      fileCount: num(row.fileCount),
      status: row.status,
      reviewNote: row.reviewNote || null,
      reviewedAt: row.reviewedAt || null,
      reviewedBy: row.reviewedBy ? gameNameOf(row.reviewedBy) : null,
      createdAt: row.createdAt,
    }));
  const files = db.assetFiles
    .filter((row) => row.assetId === asset.id)
    .sort((a, b) => (a.version < b.version ? 1 : a.version > b.version ? -1 : a.id - b.id))
    .slice(0, 200)
    .map((row) => ({ id: row.id, version: row.version, path: row.path, name: row.name, size: num(row.size), sha256: row.sha256 }));
  const reports = db.assetReports
    .filter((row) => row.assetId === asset.id)
    .sort((a, b) => b.id - a.id)
    .slice(0, 50)
    .map((row) => ({ id: row.id, reason: row.reason, status: row.status, reporter: row.reporter || '匿名', createdAt: row.createdAt, handledAt: row.handledAt || null }));
  return { asset: publicQueueAsset(asset), versions, files, reports };
}

function publicCollection(row) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description || '',
    sort: num(row.sort),
    featured: Boolean(row.featured),
    count: db.collectionItems.filter((item) => item.collectionId === row.id).length,
  };
}

/* ---------------- 公告与版本 ---------------- */

function platformSettings() {
  const latest = db.notices.slice().sort((a, b) => b.id - a.id)[0];
  return {
    notice: db.platform.notice,
    noticeSource: db.platform.notice ? 'admin' : 'none',
    noticeUpdatedAt: latest ? latest.createdAt : null,
    maintenance: Boolean(db.platform.maintenance),
    maintenanceText: db.platform.maintenanceText,
    latestVersion: db.platform.latestVersion,
    releaseNotes: db.platform.releaseNotes,
    downloadUrl: db.platform.downloadUrl,
    inviteRequired: Boolean(db.platform.inviteRequired),
  };
}

function updatePlatform(patch, note) {
  if (patch.notice !== undefined) db.platform.notice = String(patch.notice);
  if (patch.maintenance !== undefined) db.platform.maintenance = Boolean(patch.maintenance);
  if (patch.maintenanceText !== undefined) db.platform.maintenanceText = String(patch.maintenanceText);
  const touches = patch.notice !== undefined || patch.maintenance !== undefined || patch.maintenanceText !== undefined;
  if (touches) {
    const who = actor();
    db.noticeSeq += 1;
    db.notices.unshift({
      id: db.noticeSeq,
      notice: db.platform.notice,
      maintenance: db.platform.maintenance ? 1 : 0,
      maintenanceText: db.platform.maintenanceText,
      note: note ? String(note).slice(0, 200) : null,
      actorId: who.id,
      actorName: who.username,
      createdAt: nowIso(),
    });
  }
  return platformSettings();
}

function publicRelease(row) {
  return {
    id: row.id,
    version: row.version,
    date: row.releasedAt,
    summary: row.summary || '',
    items: Array.isArray(row.items) ? row.items : [],
    downloadUrl: row.downloadUrl || null,
    sha512: row.sha512 || null,
    sizeBytes: row.sizeBytes === null || row.sizeBytes === undefined ? null : num(row.sizeBytes),
    status: row.status,
    isLatest: Boolean(row.isLatest),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function normalizeRelease(body, partial) {
  const out = {};
  const has = (key) => body[key] !== undefined;
  if (!partial || has('version')) {
    const version = String(body.version || '').trim().replace(/^v/i, '');
    if (!VERSION_RE.test(version)) badRequest('版本号要写成 0.6.73 这样的三段数字');
    out.version = version;
  }
  if (!partial || has('releasedAt') || has('date')) {
    const date = String(body.releasedAt || body.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) badRequest('发布日期要写成 YYYY-MM-DD');
    out.releasedAt = date;
  }
  if (!partial || has('summary')) out.summary = String(body.summary || '').trim().slice(0, 300);
  if (!partial || has('items')) {
    const raw = Array.isArray(body.items) ? body.items : typeof body.items === 'string' ? body.items.split('\n') : [];
    const items = raw.map((item) => String(item).trim().slice(0, 600)).filter(Boolean);
    if (items.length > 40) badRequest('更新条目最多 40 条');
    out.items = items;
  }
  if (!partial || has('downloadUrl')) {
    const url = String(body.downloadUrl || '').trim();
    if (url && !/^https?:\/\//i.test(url)) badRequest('下载地址要以 http(s) 开头');
    out.downloadUrl = url || null;
  }
  if (!partial || has('sha512')) {
    const sha = String(body.sha512 || '').trim();
    if (sha && !/^[A-Za-z0-9+/=]{40,200}$/.test(sha)) badRequest('sha512 格式不对');
    out.sha512 = sha || null;
  }
  if (!partial || has('sizeBytes')) {
    const size = Number(body.sizeBytes);
    out.sizeBytes = Number.isFinite(size) && size > 0 ? Math.round(size) : null;
  }
  if (!partial || has('status')) {
    const status = String(body.status || 'draft');
    if (!['draft', 'published'].includes(status)) badRequest('状态只能是 draft 或 published');
    out.status = status;
  }
  return out;
}

function parseLatestYml(text) {
  const pick = (key) => {
    const match = new RegExp('^' + key + ':\\s*(.+)$', 'm').exec(text);
    return match ? match[1].trim().replace(/^['"]|['"]$/g, '') : null;
  };
  return {
    version: pick('version'),
    path: pick('path'),
    sha512: pick('sha512'),
    size: Number(pick('size')) || null,
    releaseDate: pick('releaseDate'),
  };
}

/* ---------------- 概览 ---------------- */

function overview() {
  const users = db.users.filter(notDeleted);
  const count = (fn) => users.filter(fn).length;
  const activeMatches = db.matches.filter((match) => ACTIVE_MATCH_STATES.includes(match.status));
  const activeMatchIds = new Set(activeMatches.map((match) => match.id));
  const busyServers = new Set(activeMatches.map((match) => match.serverKey));
  const activeTickets = db.tickets.filter((ticket) => ACTIVE_TICKET_STATES.includes(ticket.state));
  const today = new Date().toISOString().slice(0, 10);
  const isToday = (value) => String(value || '').slice(0, 10) === today;

  return {
    users: {
      total: users.length,
      active: count((user) => user.status === 'active'),
      banned: count((user) => user.status === 'banned'),
      owners: count((user) => user.role === 'owner'),
      admins: count((user) => user.role === 'admin'),
      ops: count((user) => user.role === 'ops'),
      creators: count((user) => user.role === 'creator'),
    },
    assets: {
      pending: db.assets.filter((asset) => asset.status === 'pending').length,
      approved: db.assets.filter((asset) => asset.status === 'approved').length,
      pendingVersions: db.assetVersions.filter((row) => row.status === 'pending').length,
      openReports: db.assetReports.filter((row) => row.status === 'open').length,
    },
    servers: {
      total: db.servers.length,
      enabled: db.servers.filter((server) => server.enabled).length,
      online: db.servers.filter((server) => server.a2s.online).length,
    },
    rooms: {
      waitingMatches: activeMatches.filter((match) => match.status === 'waiting').length,
      liveMatches: activeMatches.filter((match) => match.status === 'live').length,
      staleWaitingMatches: activeMatches.filter((match) => match.status === 'waiting' && ageSec(match.createdAt) > THRESHOLDS.waitingStaleMin * 60).length,
      activeTickets: activeTickets.length,
      staleTickets: activeTickets.filter((ticket) => ageSec(ticket.createdAt) > THRESHOLDS.ticketStaleMin * 60 && isStale(ticket, activeMatchIds, busyServers)).length,
    },
    reports: { open: db.reports.filter((report) => report.status === 'open').length },
    sessions: { total: db.sessions.length, today: db.sessions.filter((row) => isToday(row.startedAt)).length },
    tokens: { today: db.tokens.filter((row) => isToday(row.createdAt)).length },
  };
}

function adminServer(server) {
  return {
    serverKey: server.serverKey,
    name: server.name,
    ip: server.ip,
    port: num(server.port),
    mode: server.mode || '混战',
    sort: num(server.sort),
    enabled: Boolean(server.enabled),
    isMatch: Boolean(server.isMatch),
    online: Boolean(server.a2s.online),
    players: num(server.a2s.players),
    maxPlayers: num(server.a2s.maxPlayers),
    map: server.a2s.map || null,
    updatedAt: server.a2s.online ? nowIso() : server.a2s.updatedAt || null,
  };
}

/* ---------------- 路由表 ---------------- */

const ROUTES = [];

function route(method, pattern, handler, capability) {
  const keys = [];
  const source = pattern.replace(/:([A-Za-z]+)/g, (_, key) => {
    keys.push(key);
    return '([^/]+)';
  });
  ROUTES.push({ method, re: new RegExp('^' + source + '$'), keys, handler, capability });
}

function signIn(user) {
  role = user.role;
  signedIn = true;
}

// 登录：演示账号见 fixtures（zhiban 运营 / laoban 管理员 / xinyu 所有者），密码随意
route('POST', '/api/auth/login', ({ body }) => {
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  const user = db.users.find((row) => row.username === username && notDeleted(row) && STAFF_ROLES.includes(row.role));
  if (!user || !password) unauthorized('账号或密码错误');
  if (user.status !== 'active') forbidden('账号已被封禁');
  if (user.totpEnabled) {
    return { twoFactorRequired: true, challengeToken: 'demo-challenge:' + user.id, expiresInSeconds: 300 };
  }
  signIn(user);
  return { accessToken: 'demo', expiresIn: 3600, user: authUser(user) };
});

route('POST', '/api/auth/2fa/verify', ({ body }) => {
  const match = /^demo-challenge:(\d+)$/.exec(String(body.challengeToken || ''));
  if (!match) unauthorized('验证已过期，请重新登录');
  const user = userById(match[1]);
  if (!user || user.status !== 'active') unauthorized('账号不可用');
  const code = String(body.code || '').trim();
  if (!/^\d{6}$/.test(code) || code === '000000') unauthorized('动态验证码不正确');
  signIn(user);
  return { accessToken: 'demo', expiresIn: 3600, user: authUser(user) };
});

route('POST', '/api/auth/logout', () => {
  signedIn = false;
  return { loggedOut: true };
});

route('GET', '/api/me', () => {
  if (!signedIn) unauthorized('请先登录');
  return { user: authUser(actor()), sanctions: [] };
});

// 改密码：演示版没有真实密码，直接回成功（正式版会校验旧密码并让旧令牌失效）。
route('PATCH', '/api/me', ({ body }) => {
  if (!signedIn) unauthorized('请先登录');
  if (!body.oldPassword || !body.newPassword) badRequest('修改密码需要提供旧密码');
  return { updated: true };
});

route(
  'GET',
  '/api/admin/capabilities',
  () => ({
    role,
    version: CAPABILITIES_VERSION,
    digest: CAPABILITIES_DIGEST,
    capabilities: capabilitiesFor(role),
    labels: CAPABILITY_LABELS,
    categories: CATEGORY_LABELS,
    limits: { opsTargetRoles: ['user', 'creator'], assignableRoles: ASSIGNABLE_ROLES },
  }),
  'console.access'
);

route('GET', '/api/admin/overview', () => overview(), 'overview.view');

/* 房间与服务器 */

route('GET', '/api/admin/rooms', () => listRooms(), 'rooms.view');

route(
  'POST',
  '/api/admin/rooms/:serverKey/reset',
  ({ params, body }) => {
    const key = String(params.serverKey || '');
    const server = db.servers.find((row) => row.serverKey === key);
    if (!server) notFound('服务器不存在');
    if (!body.dryRun && body.confirm !== key) badRequest('请输入服务器标识确认复位');

    const activeMatches = db.matches.filter((match) => match.serverKey === key && ACTIVE_MATCH_STATES.includes(match.status));
    const liveRooms = db.challengeRooms.filter((room) => room.serverKey === key && room.status === 'live');
    const needsAdmin = activeMatches.some((match) => match.status === 'live') || liveRooms.length > 0;
    if (needsAdmin && !hasCapability(role, 'rooms.match.void_live')) {
      forbidden('这间房有进行中的对局或约战，需要管理员才能复位');
    }

    // 预览：只算影响，不改任何东西（和正式接口的 dryRun 一样）。
    if (body.dryRun) {
      return {
        dryRun: true,
        serverKey: key,
        serverName: server.name,
        needsAdmin,
        impact: {
          matches: activeMatches.length,
          liveMatches: activeMatches.filter((match) => match.status === 'live').length,
          tickets: db.tickets.filter((ticket) => ticket.serverKey === key && ACTIVE_TICKET_STATES.includes(ticket.state)).length,
          challengeRooms: db.challengeRooms.filter((room) => room.serverKey === key && (room.status === 'waiting' || room.status === 'live')).length,
          challengeQueue: db.challengeQueue.filter((row) => row.serverKey === key).length,
          unsettledBets: activeMatches.reduce((sum, match) => sum + Number(match.betUnsettled || 0), 0),
          refundAmount: activeMatches.reduce((sum, match) => sum + Number(match.poolTotal || 0), 0),
        },
      };
    }

    const cancelled = activeMatches.map((match) => voidMatch(match));
    let ticketsClosed = 0;
    for (const ticket of db.tickets) {
      if (ticket.serverKey === key && ACTIVE_TICKET_STATES.includes(ticket.state)) {
        ticket.state = 'closed';
        ticketsClosed += 1;
      }
    }
    let challengeRoomsClosed = 0;
    for (const room of db.challengeRooms) {
      if (room.serverKey === key && (room.status === 'waiting' || room.status === 'live')) {
        room.status = 'closed';
        room.closedAt = nowIso();
        challengeRoomsClosed += 1;
      }
    }
    const queueBefore = db.challengeQueue.length;
    db.challengeQueue = db.challengeQueue.filter((row) => row.serverKey !== key);

    const result = {
      serverKey: key,
      matchesCancelled: cancelled.length,
      matches: cancelled,
      ticketsClosed,
      challengeRoomsClosed,
      challengeQueueCleared: queueBefore - db.challengeQueue.length,
      rankedQueueCleared: 0,
    };
    log('room.reset', 'server', null, { ...result, matches: cancelled.map((match) => match.matchId), reason: cleanReason(body.reason) });
    return result;
  },
  'rooms.reset'
);

route(
  'POST',
  '/api/admin/matches/:id/cancel',
  ({ params, body }) => {
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) badRequest('对局 id 不合法');
    const match = db.matches.find((row) => row.id === id);
    if (!match) notFound('对局不存在');
    if (!ACTIVE_MATCH_STATES.includes(match.status)) conflict('对局已经结束，不需要取消');
    if (match.status === 'live' && !hasCapability(role, 'rooms.match.void_live')) forbidden('进行中的对局只有管理员可以作废');

    const result = voidMatch(match);
    log('room.match.cancel', 'match', id, { ...result, reason: cleanReason(body.reason) });
    return result;
  },
  'rooms.match.cancel_waiting'
);

route('POST', '/api/admin/tickets/close', ({ body }) => closeTickets(body), 'rooms.tickets.close');

route(
  'POST',
  '/api/admin/rooms/:serverKey/kick',
  ({ params, body }) => {
    const key = String(params.serverKey || '').trim();
    const uid = Number(body.userId);
    if (!key) badRequest('服务器标识不能为空');
    if (!Number.isInteger(uid) || uid <= 0) badRequest('用户 id 不合法');
    const user = userById(uid);
    if (!user) notFound('用户不存在');

    let ticketsClosed = 0;
    for (const ticket of db.tickets) {
      if (ticket.serverKey === key && ticket.userId === uid && ACTIVE_TICKET_STATES.includes(ticket.state)) {
        ticket.state = 'closed';
        ticketsClosed += 1;
      }
    }
    let tokensRevoked = 0;
    const now = Date.now();
    for (const token of db.tokens) {
      if (token.userId !== uid || token.serverKey !== key) continue;
      const reusable = token.usedAt === null || token.authorizedUntil === null || new Date(token.authorizedUntil).getTime() > now;
      if (!reusable) continue;
      token.expiresAt = nowIso();
      token.authorizedUntil = nowIso();
      tokensRevoked += 1;
    }

    const result = { serverKey: key, userId: uid, username: user.username, ticketsClosed, tokensRevoked };
    log('room.kick', 'user', uid, { ...result, reason: cleanReason(body.reason) });
    return result;
  },
  'rooms.kick'
);

route('GET', '/api/admin/servers', () => ({ servers: db.servers.slice().sort((a, b) => a.sort - b.sort || a.id - b.id).map(adminServer) }), 'servers.manage');

route(
  'POST',
  '/api/admin/servers',
  ({ body }) => {
    const serverKey = String(body.serverKey || '').trim();
    if (!SERVER_KEY_RE.test(serverKey)) badRequest('服务器标识只能用小写字母、数字、_ 或 -');
    const name = String(body.name || '').trim();
    if (name.length < 2 || name.length > 64) badRequest('服务器名称要 2-64 个字');
    const ip = String(body.ip || '').trim();
    if (!/^[0-9A-Za-z.-]{3,64}$/.test(ip)) badRequest('IP / 域名格式不正确');
    const port = Number(body.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) badRequest('端口要 1-65535');
    if (db.servers.some((server) => server.serverKey === serverKey)) conflict('服务器标识已存在');

    const server = {
      id: ++db.serverSeq,
      serverKey,
      name,
      ip,
      port,
      mode: String(body.mode || '混战').slice(0, 24),
      enabled: body.enabled === false ? 0 : 1,
      isMatch: 0,
      sort: Number(body.sort) || 0,
      a2s: { online: 0, players: 0, maxPlayers: 16, map: null, pingMs: 0, updatedAt: null },
    };
    db.servers.push(server);
    log('server.add', 'server', null, { serverKey, name, address: ip + ':' + port });
    return { server: adminServer(server) };
  },
  'servers.manage'
);

route(
  'PATCH',
  '/api/admin/servers/:serverKey',
  ({ params, body }) => {
    const server = db.servers.find((row) => row.serverKey === String(params.serverKey || ''));
    if (!server) notFound('服务器不存在');
    const patch = {};
    for (const key of ['name', 'ip', 'port', 'mode', 'sort', 'enabled']) {
      if (body[key] !== undefined) patch[key] = body[key];
    }
    if (!Object.keys(patch).length) badRequest('至少修改一项');
    if (patch.name !== undefined) {
      const name = String(patch.name).trim();
      if (name.length < 2 || name.length > 64) badRequest('服务器名称要 2-64 个字');
      server.name = name;
    }
    if (patch.ip !== undefined) {
      if (!/^[0-9A-Za-z.-]{3,64}$/.test(String(patch.ip).trim())) badRequest('IP / 域名格式不正确');
      server.ip = String(patch.ip).trim();
    }
    if (patch.port !== undefined) {
      const port = Number(patch.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) badRequest('端口要 1-65535');
      server.port = port;
    }
    if (patch.mode !== undefined) server.mode = String(patch.mode).slice(0, 24);
    if (patch.sort !== undefined) server.sort = Number(patch.sort) || 0;
    if (patch.enabled !== undefined) server.enabled = patch.enabled ? 1 : 0;

    const action = patch.enabled === false ? 'server.disable' : patch.enabled === true && !server.enabled ? 'server.enable' : 'server.update';
    log(action, 'server', null, { serverKey: server.serverKey, to: patch });
    return { server: adminServer(server) };
  },
  'servers.manage'
);

/* 玩家与账号 */

route('GET', '/api/admin/users', ({ query }) => listUsers(query), 'users.view');

route('GET', '/api/admin/users/:id', ({ params }) => userDetail(params.id), 'users.detail');

route(
  'PATCH',
  '/api/admin/users/:id',
  ({ params, body }) => {
    const target = userById(params.id);
    if (!target) notFound('账号不存在');
    if (!body.role && !body.status) badRequest('至少要改 role 或 status 其中一项');
    if (!['active', 'banned'].includes(body.status || 'active')) badRequest('参数不正确');
    const me = actor();
    if (target.id === me.id) badRequest('不能修改自己的权限或状态');
    if (target.role === 'owner') forbidden('不能修改所有者；如需交接请使用「转让所有权」');
    if (!canActOnRole(role, target.role)) forbidden('运营只能处理玩家或作者账号');

    if (body.role && body.role !== target.role) {
      if (!hasCapability(role, 'users.role')) forbidden('只有管理员可以调整权限');
      if (!ASSIGNABLE_ROLES.includes(body.role)) badRequest('角色不合法');
      if (target.role === 'admin' && countActiveAdmins() <= 1) conflict('至少要保留一个管理员');
    }
    if (body.status && body.status !== target.status) {
      const needed = body.status === 'banned' ? 'users.ban' : 'users.unban';
      if (!hasCapability(role, needed)) forbidden(body.status === 'banned' ? '当前角色不能封禁账号' : '当前角色不能解封账号');
      if (body.status === 'banned' && target.role === 'admin' && countActiveAdmins() <= 1) conflict('至少要保留一个可用管理员');
    }

    const from = { role: target.role, status: target.status };
    if (body.role) target.role = body.role;
    if (body.status) target.status = body.status;
    target.tokenVersion += 1;
    const sanctionsRevoked = body.status === 'active' ? revokeActiveBans(target) : 0;

    const action = body.role ? 'user.role' : body.status === 'banned' ? 'user.ban' : 'user.unban';
    log(action, 'user', target.id, {
      username: target.username,
      from,
      to: { role: target.role, status: target.status },
      reason: body.reason || null,
      sanctionsRevoked,
    });
    return { user: publicUser(target) };
  },
  'users.view'
);

route(
  'POST',
  '/api/admin/users/batch',
  ({ body }) => {
    const ids = (Array.isArray(body.userIds) ? body.userIds : []).map(Number).filter((id) => Number.isInteger(id) && id > 0);
    if (!ids.length) badRequest('没有选中任何账号');
    if (ids.length > 200) badRequest('一次最多处理 200 个账号');
    const action = body.action;
    if (!['warn', 'mute', 'ban', 'unban', 'kick', 'role'].includes(action)) badRequest('未知的批量操作');
    const why = cleanReason(body.reason, '批量处置');

    const results = [];
    for (const id of ids) {
      const target = userById(id);
      if (!target || target.deletedAt) {
        results.push({ id, ok: false, error: '账号不存在' });
        continue;
      }
      try {
        const data = applyUserAction(target, action, { reason: why, days: body.days, role: body.role });
        results.push({ id, username: target.username, ok: true, ...data });
      } catch (err) {
        results.push({ id, username: target.username, ok: false, error: err.message || '处置失败' });
      }
    }

    const okCount = results.filter((item) => item.ok).length;
    log('user.batch.' + action, 'user', null, {
      total: ids.length,
      ok: okCount,
      failed: ids.length - okCount,
      reason: why,
      days: Number(body.days) || null,
      role: body.role || null,
    });
    return { total: ids.length, ok: okCount, failed: ids.length - okCount, results };
  },
  'users.batch'
);

route(
  'POST',
  '/api/admin/users/:id/reset-password',
  ({ params }) => {
    const target = userById(params.id);
    if (!target) notFound('账号不存在');
    if (target.role === 'owner' && target.id !== actor().id) forbidden('不能重置所有者的密码');
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    let suffix = '';
    for (let i = 0; i < 8; i += 1) suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
    const tempPassword = 'ESF-' + suffix;
    target.mustChangePassword = true;
    target.tokenVersion += 1;
    target.failedLoginCount = 0;
    target.lockedUntil = null;
    log('user.reset_password', 'user', target.id, { username: target.username, self: target.id === actor().id });
    return { tempPassword, mustChangePassword: true };
  },
  'users.reset_password'
);

route(
  'POST',
  '/api/admin/users/:id/kick',
  ({ params, body }) => {
    const target = userById(params.id);
    if (!target) notFound('账号不存在');
    if (target.role === 'owner') forbidden('不能强制所有者下线');
    if (target.id === actor().id) badRequest('不能把自己踢下线');
    if (!canActOnRole(role, target.role)) forbidden('运营只能处理玩家或作者账号');
    target.tokenVersion += 1;
    log('user.kick', 'user', target.id, { username: target.username, role: target.role, reason: String(body.reason || '').slice(0, 200) || null });
    return { kicked: true };
  },
  'users.kick'
);

route(
  'DELETE',
  '/api/admin/users/:id',
  ({ params }) => {
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) badRequest('账号无效');
    if (id === actor().id) badRequest('不能注销自己的账号');
    const target = userById(id);
    if (!target) notFound('账号不存在');
    if (target.role === 'owner') forbidden('不能注销所有者账号');

    const suffix = Math.random().toString(36).slice(2, 8);
    const before = { username: target.username, gameName: target.gameName, role: target.role };
    target.status = 'banned';
    target.role = 'user';
    target.titleId = null;
    target.username = 'deleted_' + id + '_' + suffix;
    target.gameName = '已注销账号_' + id + '_' + suffix;
    target.deletedAt = nowIso();
    target.email = null;
    target.emailVerified = false;
    target.mustChangePassword = false;
    target.tokenVersion += 1;
    log('user.delete', 'user', id, before);
    return { deleted: true, id };
  },
  'users.delete'
);

/* 举报与处罚 */

route(
  'GET',
  '/api/admin/reports',
  ({ query }) => {
    const status = String(query.status || 'open').trim();
    const kind = ['dm', 'chat'].includes(query.kind) ? query.kind : '';
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
    let rows = db.reports.slice().sort((a, b) => b.id - a.id);
    if (status && status !== 'all') rows = rows.filter((row) => row.status === status);
    if (kind) rows = rows.filter((row) => row.kind === kind);
    if (query.before) rows = rows.filter((row) => row.id < Number(query.before));
    const totals = { open: 0, resolved: 0, dismissed: 0 };
    for (const row of db.reports) totals[row.status] = (totals[row.status] || 0) + 1;
    return { reports: rows.slice(0, limit).map(publicReport), totals };
  },
  'reports.view'
);

route(
  'POST',
  '/api/admin/reports/:id/action',
  ({ params, body }) => {
    const action = body.action;
    if (!['warn', 'mute', 'ban', 'dismiss'].includes(action)) badRequest('处理参数不正确');
    if (body.days !== undefined && ![0, 1, 3, 7, 30].includes(Number(body.days))) badRequest('处理参数不正确');
    const report = db.reports.find((row) => row.id === Number(params.id));
    if (!report) notFound('举报不存在');
    const target = userById(report.targetUserId);
    if (target && !canActOnRole(role, target.role)) {
      forbidden(role === 'ops' ? '运营只能处理玩家或作者被举报的工单' : '不能处理所有者被举报的工单');
    }
    if (report.status !== 'open') badRequest('该举报已处理');

    const me = actor();
    const note = String(body.note || '').slice(0, 500);
    if (action === 'dismiss') {
      report.status = 'dismissed';
      report.note = note;
      report.handledBy = me.id;
      report.handledAt = nowIso();
      log('moderation.dismiss', 'user', report.targetUserId, { reportId: report.id, note });
      return { ok: true, status: 'dismissed' };
    }

    sanctionUser(report.targetUserId, action, note || report.reason || '举报处理', body.days, report.id);
    report.status = 'resolved';
    report.action = action;
    report.note = note;
    report.handledBy = me.id;
    report.handledAt = nowIso();
    return { ok: true, status: 'resolved' };
  },
  'reports.action'
);

route(
  'POST',
  '/api/admin/sanctions/:id/revoke',
  ({ params }) => {
    const row = db.sanctions.find((item) => item.id === Number(params.id));
    if (!row) notFound('处罚记录不存在');
    if (row.revokedAt) badRequest('该处罚已撤销');
    row.revokedAt = nowIso();
    const target = userById(row.userId);
    if (row.kind === 'ban' && target) {
      target.status = 'active';
      target.tokenVersion += 1;
    }
    log('moderation.revoke.' + row.kind, 'user', row.userId, { sanctionId: row.id });
    return { ok: true };
  },
  'sanctions.revoke'
);

/* 资源审核 */

route('GET', '/api/admin/assets/queue', ({ query }) => assetQueue(query), 'assets.review');

route('GET', '/api/admin/assets/queue/:id', ({ params }) => assetDetail(params.id), 'assets.review');

route(
  'POST',
  '/api/admin/assets/batch-review',
  ({ body }) => {
    const ids = cleanIds(body.assetIds, '批量审核参数不正确');
    if (!['approved', 'rejected'].includes(body.status)) badRequest('批量审核参数不正确');
    const note = body.note ? String(body.note).slice(0, 255) : null;
    const me = actor();

    const results = [];
    for (const id of ids) {
      const asset = db.assets.find((row) => row.id === id);
      if (!asset) {
        results.push({ id, ok: false, error: '资源不存在' });
        continue;
      }
      if (asset.status !== 'pending') {
        results.push({ id, name: asset.name, ok: false, error: '当前是「' + asset.status + '」，不是待审' });
        continue;
      }
      asset.status = body.status;
      asset.reviewNote = note;
      asset.reviewedBy = me.id;
      asset.reviewedAt = nowIso();
      asset.updatedAt = nowIso();
      log(body.status === 'approved' ? 'asset.approve' : 'asset.reject', 'asset', id, { status: body.status, name: asset.name, note, batch: true });
      results.push({ id, name: asset.name, ok: true });
    }

    const okCount = results.filter((item) => item.ok).length;
    return { total: results.length, ok: okCount, failed: results.length - okCount, results };
  },
  'assets.batch_review'
);

route(
  'GET',
  '/api/admin/asset-versions',
  ({ query }) => {
    const status = String(query.status || 'pending');
    if (!['pending', 'approved', 'rejected'].includes(status)) badRequest('status 不合法');
    const versions = db.assetVersions
      .filter((row) => row.status === status)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 100)
      .map((row) => {
        const asset = db.assets.find((item) => item.id === row.assetId) || {};
        return {
          id: row.id,
          assetId: row.assetId,
          assetName: asset.name,
          kind: asset.kind,
          version: row.version,
          currentVersion: asset.version,
          changelog: row.changelog || '',
          fileCount: num(row.fileCount),
          totalSize: num(row.totalSize),
          status: row.status,
          reviewNote: row.reviewNote || null,
          authorName: usernameOf(asset.authorId) || null,
          createdAt: row.createdAt,
        };
      });
    return { versions };
  },
  'assets.review'
);

route(
  'POST',
  '/api/admin/asset-versions/batch-review',
  ({ body }) => {
    const items = Array.isArray(body.items) ? body.items : [];
    if (!items.length || items.length > 100 || !['approved', 'rejected'].includes(body.status)) badRequest('批量审核参数不正确');
    const note = body.note ? String(body.note).slice(0, 255) : null;
    const me = actor();

    const results = [];
    for (const item of items) {
      const assetId = Number(item.assetId);
      const version = String(item.version || '');
      const asset = db.assets.find((row) => row.id === assetId);
      if (!asset) {
        results.push({ assetId, version, ok: false, error: '资源不存在' });
        continue;
      }
      const row = db.assetVersions.find((entry) => entry.assetId === assetId && entry.version === version);
      if (!row) {
        results.push({ assetId, version, ok: false, error: '版本不存在' });
        continue;
      }
      if (row.status !== 'pending') {
        results.push({ assetId, version, ok: false, error: '只有待审版本可以审核' });
        continue;
      }
      if (body.status === 'approved' && !db.assetFiles.some((file) => file.assetId === assetId && file.version === version)) {
        results.push({ assetId, version, ok: false, error: '版本缺少文件' });
        continue;
      }

      row.status = body.status;
      row.reviewNote = note;
      row.reviewedBy = me.id;
      row.reviewedAt = nowIso();
      if (body.status === 'approved') {
        asset.version = version;
        asset.fileSize = num(row.totalSize);
        asset.fileCount = num(row.fileCount);
        asset.status = 'approved';
        asset.reviewNote = null;
        asset.reviewedBy = me.id;
        asset.reviewedAt = nowIso();
        asset.updatedAt = nowIso();
      }
      log(body.status === 'approved' ? 'asset.version.approve' : 'asset.version.reject', 'asset', asset.id, { version, status: body.status, note, batch: true });
      results.push({ assetId, version, ok: true });
    }

    const okCount = results.filter((item) => item.ok).length;
    return { total: results.length, ok: okCount, failed: results.length - okCount, results };
  },
  'assets.batch_review'
);

route(
  'GET',
  '/api/admin/assets/search',
  ({ query }) => {
    const keyword = String(query.q || '').trim();
    const kind = ASSET_KINDS.includes(query.kind) ? query.kind : '';
    const status = String(query.status || 'approved');
    const limit = Math.min(50, Math.max(1, Number(query.limit) || 20));

    let rows = db.assets.slice();
    if (status !== 'all') rows = rows.filter((asset) => asset.status === status);
    if (kind) rows = rows.filter((asset) => asset.kind === kind);
    if (keyword) {
      rows = rows.filter(
        (asset) =>
          contains(asset.name, keyword) ||
          contains(asset.slug, keyword) ||
          contains(gameNameOf(asset.authorId), keyword) ||
          String(asset.id) === keyword
      );
    }
    rows.sort((a, b) => num(b.downloads) - num(a.downloads) || b.id - a.id);
    return {
      assets: rows.slice(0, limit).map((asset) => {
        const author = userById(asset.authorId);
        return {
          id: asset.id,
          kind: asset.kind,
          name: asset.name,
          slug: asset.slug,
          version: asset.version,
          status: asset.status,
          featured: Boolean(asset.featured),
          hidden: Boolean(asset.hiddenAt),
          downloads: num(asset.downloads),
          hasCover: Boolean(asset.cover),
          author: author ? { id: author.id, username: author.username, gameName: author.gameName } : null,
        };
      }),
    };
  },
  'assets.review'
);

route(
  'POST',
  '/api/admin/assets/batch-featured',
  ({ body }) => {
    const ids = cleanIds(body.assetIds, '参数不正确');
    const value = Boolean(body.value);
    let updated = 0;
    for (const asset of db.assets) {
      if (!ids.includes(asset.id)) continue;
      asset.featured = value ? 1 : 0;
      updated += 1;
    }
    log(value ? 'asset.feature' : 'asset.unfeature', 'asset', null, { assetIds: ids, count: updated });
    return { updated };
  },
  'assets.featured'
);

route(
  'POST',
  '/api/admin/assets/batch-visibility',
  ({ body }) => {
    const ids = cleanIds(body.assetIds, '参数不正确');
    const value = Boolean(body.value);
    let updated = 0;
    for (const asset of db.assets) {
      if (!ids.includes(asset.id)) continue;
      asset.hiddenAt = value ? nowIso() : null;
      asset.updatedAt = nowIso();
      updated += 1;
    }
    log(value ? 'asset.hide' : 'asset.unhide', 'asset', null, { assetIds: ids, count: updated });
    return { updated };
  },
  'assets.review'
);

route(
  'GET',
  '/api/admin/asset-reviews',
  ({ query }) => {
    const canSeeSecurity = hasCapability(role, 'logs.security');
    return listAudit({
      category: 'asset',
      action: String(query.action || '').trim() || undefined,
      actor: String(query.actor || '').trim() || undefined,
      q: String(query.q || '').trim() || undefined,
      targetId: query.assetId,
      from: String(query.from || '').trim() || undefined,
      to: String(query.to || '').trim() || undefined,
      limit: query.limit,
      offset: query.offset,
      redact: !canSeeSecurity,
    });
  },
  'assets.reviews.view'
);

route(
  'GET',
  '/api/admin/asset-collections',
  () => ({ collections: db.collections.slice().sort((a, b) => num(a.sort) - num(b.sort) || a.id - b.id).map(publicCollection) }),
  'assets.collections'
);

route(
  'POST',
  '/api/admin/asset-collections',
  ({ body }) => {
    const slug = String(body.slug || '').trim();
    const title = String(body.title || '').trim();
    if (!SLUG_RE.test(slug)) badRequest('合集参数不正确');
    if (!title || title.length > 64) badRequest('合集参数不正确');
    if (db.collections.some((row) => row.slug === slug)) badRequest('合集 slug 已存在');
    const row = {
      id: ++db.collectionSeq,
      slug,
      title,
      description: body.description ? String(body.description).slice(0, 300) : '',
      sort: num(body.sort),
      featured: body.featured ? 1 : 0,
    };
    db.collections.push(row);
    return { id: row.id };
  },
  'assets.collections'
);

route(
  'PATCH',
  '/api/admin/asset-collections/:id',
  ({ params, body }) => {
    const row = db.collections.find((item) => item.id === Number(params.id));
    if (!row) notFound('合集不存在');
    const fields = ['slug', 'title', 'description', 'sort', 'featured'].filter((key) => body[key] !== undefined);
    if (!fields.length) badRequest('没有要修改的字段');
    if (body.slug !== undefined) {
      const slug = String(body.slug).trim();
      if (!SLUG_RE.test(slug)) badRequest('合集参数不正确');
      if (db.collections.some((item) => item.slug === slug && item.id !== row.id)) badRequest('合集 slug 已存在');
      row.slug = slug;
    }
    if (body.title !== undefined) row.title = String(body.title).trim().slice(0, 64);
    if (body.description !== undefined) row.description = String(body.description || '').slice(0, 300);
    if (body.sort !== undefined) row.sort = num(body.sort);
    if (body.featured !== undefined) row.featured = body.featured ? 1 : 0;
    return { updated: true };
  },
  'assets.collections'
);

route(
  'DELETE',
  '/api/admin/asset-collections/:id',
  ({ params }) => {
    const id = Number(params.id);
    const index = db.collections.findIndex((row) => row.id === id);
    if (index < 0) notFound('合集不存在');
    db.collections.splice(index, 1);
    db.collectionItems = db.collectionItems.filter((item) => item.collectionId !== id);
    return { deleted: true };
  },
  'assets.collections.delete'
);

route(
  'GET',
  '/api/admin/asset-collections/:id/items',
  ({ params }) => {
    const row = db.collections.find((item) => item.id === Number(params.id));
    if (!row) notFound('合集不存在');
    const collection = publicCollection(row);
    delete collection.count;
    const items = db.collectionItems
      .filter((item) => item.collectionId === row.id)
      .sort((a, b) => num(a.sort) - num(b.sort) || a.assetId - b.assetId)
      .map((item) => {
        const asset = db.assets.find((entry) => entry.id === item.assetId) || {};
        return {
          assetId: item.assetId,
          sort: num(item.sort),
          kind: asset.kind,
          name: asset.name,
          slug: asset.slug,
          version: asset.version,
          status: asset.status,
          hidden: Boolean(asset.hiddenAt),
          downloads: num(asset.downloads),
          hasCover: Boolean(asset.cover),
          author: gameNameOf(asset.authorId) || null,
        };
      });
    return { collection, items };
  },
  'assets.collections'
);

route(
  'POST',
  '/api/admin/asset-collections/:id/items',
  ({ params, body }) => {
    const row = db.collections.find((item) => item.id === Number(params.id));
    if (!row) notFound('合集不存在');
    const assetId = Number(body.assetId);
    if (!db.assets.some((asset) => asset.id === assetId)) notFound('资源不存在');
    const existing = db.collectionItems.find((item) => item.collectionId === row.id && item.assetId === assetId);
    if (existing) existing.sort = num(body.sort);
    else db.collectionItems.push({ collectionId: row.id, assetId, sort: num(body.sort) });
    return { added: true };
  },
  'assets.collections'
);

route(
  'DELETE',
  '/api/admin/asset-collections/:id/items/:assetId',
  ({ params }) => {
    const collectionId = Number(params.id);
    const assetId = Number(params.assetId);
    db.collectionItems = db.collectionItems.filter((item) => !(item.collectionId === collectionId && item.assetId === assetId));
    return { removed: true };
  },
  'assets.collections'
);

route(
  'GET',
  '/api/admin/asset-reports',
  ({ query }) => {
    const status = String(query.status || 'open');
    if (!['open', 'resolved', 'dismissed', 'all'].includes(status)) badRequest('status 不合法');
    let rows = db.assetReports.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    if (status !== 'all') rows = rows.filter((row) => row.status === status);
    return {
      reports: rows.slice(0, 100).map((row) => {
        const asset = db.assets.find((item) => item.id === row.assetId) || {};
        return { id: row.id, assetId: row.assetId, assetName: asset.name, kind: asset.kind, reason: row.reason, status: row.status, reporter: row.reporter || '匿名', createdAt: row.createdAt };
      }),
    };
  },
  'assets.review'
);

route(
  'PATCH',
  '/api/admin/asset-reports/:id',
  ({ params, body }) => {
    if (!['resolved', 'dismissed'].includes(body.status)) badRequest('参数不正确');
    const row = db.assetReports.find((item) => item.id === Number(params.id));
    if (!row) notFound('举报不存在');
    row.status = body.status;
    row.handledAt = nowIso();
    return { status: body.status };
  },
  'assets.review'
);

/* 公告与版本 */

route('GET', '/api/admin/platform', () => platformSettings(), 'notices.edit');

route(
  'PATCH',
  '/api/admin/platform',
  ({ body }) => {
    const patch = {};
    for (const key of ['notice', 'maintenance', 'maintenanceText']) {
      if (body[key] !== undefined) patch[key] = body[key];
    }
    if (!Object.keys(patch).length) badRequest('至少修改一项');
    const data = updatePlatform(patch, body.note);
    log('platform.update', 'platform', null, { ...patch, note: body.note || null });
    return data;
  },
  'notices.edit'
);

route(
  'GET',
  '/api/admin/notices',
  ({ query }) => {
    const size = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const start = Math.max(0, Number(query.offset) || 0);
    const rows = db.notices.slice().sort((a, b) => b.id - a.id);
    const current = platformSettings();
    return {
      notices: rows.slice(start, start + size).map((row) => ({
        id: row.id,
        notice: row.notice || '',
        maintenance: Boolean(row.maintenance),
        maintenanceText: row.maintenanceText || '',
        note: row.note || null,
        actorId: row.actorId || null,
        actorName: row.actorName || null,
        createdAt: row.createdAt,
      })),
      total: rows.length,
      limit: size,
      offset: start,
      current: {
        notice: current.notice,
        noticeSource: current.noticeSource,
        noticeUpdatedAt: current.noticeUpdatedAt,
        maintenance: current.maintenance,
        maintenanceText: current.maintenanceText,
      },
    };
  },
  'notices.history'
);

route(
  'POST',
  '/api/admin/notices/:id/restore',
  ({ params, body }) => {
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) badRequest('记录 id 不合法');
    const row = db.notices.find((item) => item.id === id);
    if (!row) notFound('这版公告不存在');
    const note = String(body.note || '').trim().slice(0, 200) || null;
    const data = updatePlatform(
      { notice: row.notice || '', maintenance: Boolean(row.maintenance), maintenanceText: row.maintenanceText || '平台维护中，请稍后再试' },
      note || '回滚到 #' + id
    );
    log('notice.restore', 'platform', id, { note });
    return data;
  },
  'notices.edit'
);

route(
  'GET',
  '/api/admin/releases',
  ({ query }) => {
    const size = Math.min(100, Math.max(1, Number(query.limit) || 30));
    const start = Math.max(0, Number(query.offset) || 0);
    let rows = db.releases.slice();
    if (['draft', 'published'].includes(query.status)) rows = rows.filter((row) => row.status === query.status);
    rows.sort((a, b) => (a.releasedAt < b.releasedAt ? 1 : a.releasedAt > b.releasedAt ? -1 : b.id - a.id));
    return { releases: rows.slice(start, start + size).map(publicRelease), total: rows.length, limit: size, offset: start };
  },
  'releases.view'
);

route(
  'POST',
  '/api/admin/releases',
  ({ body }) => {
    const data = normalizeRelease(body, false);
    if (db.releases.some((row) => row.version === data.version)) conflict('这个版本号已经有记录了');
    const row = {
      id: db.releases.reduce((max, item) => Math.max(max, item.id), 0) + 1,
      ...data,
      isLatest: 0,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    db.releases.push(row);
    log('release.create', 'release', row.id, { version: row.version, status: row.status });
    return { release: publicRelease(row) };
  },
  'releases.manage'
);

route(
  'PATCH',
  '/api/admin/releases/:id',
  ({ params, body }) => {
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) badRequest('记录 id 不合法');
    const row = db.releases.find((item) => item.id === id);
    if (!row) notFound('版本记录不存在');
    const data = normalizeRelease(body, true);
    const keys = Object.keys(data);
    if (!keys.length) badRequest('至少修改一项');
    if (data.version && data.version !== row.version && db.releases.some((item) => item.version === data.version)) {
      conflict('这个版本号已经有记录了');
    }
    const before = row.version;
    Object.assign(row, data);
    row.updatedAt = nowIso();
    log('release.update', 'release', id, { version: before, changed: keys });
    return { release: publicRelease(row) };
  },
  'releases.manage'
);

route(
  'DELETE',
  '/api/admin/releases/:id',
  ({ params }) => {
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) badRequest('记录 id 不合法');
    const index = db.releases.findIndex((item) => item.id === id);
    if (index < 0) notFound('版本记录不存在');
    const row = db.releases[index];
    if (row.isLatest) conflict('当前线上版本不能删除；先把别的版本设为当前版本');
    db.releases.splice(index, 1);
    log('release.delete', 'release', id, { version: row.version });
    return { deleted: true, version: row.version };
  },
  'releases.manage'
);

route(
  'POST',
  '/api/admin/releases/:id/publish',
  ({ params, body }) => {
    const id = Number(params.id);
    if (!Number.isInteger(id) || id <= 0) badRequest('记录 id 不合法');
    const row = db.releases.find((item) => item.id === id);
    if (!row) notFound('版本记录不存在');
    const setLatest = Boolean(body.setLatest);

    row.status = 'published';
    let settings = null;
    if (setLatest) {
      for (const item of db.releases) item.isLatest = 0;
      row.isLatest = 1;
      db.platform.latestVersion = row.version;
      db.platform.releaseNotes = [row.summary].concat(row.items || []).filter(Boolean).join('；').slice(0, 2000);
      db.platform.downloadUrl = row.downloadUrl || '';
      settings = platformSettings();
    }
    row.updatedAt = nowIso();
    log(setLatest ? 'release.publish_latest' : 'release.publish', 'release', id, { version: row.version, setLatest });
    return { release: publicRelease(row), settings };
  },
  'releases.publish'
);

route(
  'GET',
  '/api/admin/updates/files',
  () => ({
    dir: 'D:\\esf\\updates',
    files: db.updateFiles.slice().sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)),
    // latest.yml 没有顶层 size 时（electron-builder 就是这样），用更新源里那个文件的实际大小
    latest: latestYml ? { ...latestYml, size: latestYml.size || (db.updateFiles.find((row) => row.name === latestYml.path) || {}).size || null } : null,
  }),
  'updates.upload'
);

route(
  'GET',
  '/api/admin/updates/verify',
  () => {
    if (!latestYml) notFound('更新源里还没有 latest.yml');
    const file = db.updateFiles.find((row) => row.name === latestYml.path);
    if (!file) notFound('更新源里没有 ' + latestYml.path);
    return {
      file: latestYml.path,
      size: file.size,
      declaredSha512: latestYml.sha512,
      actualSha512: latestYml.sha512,
      match: Boolean(latestYml.sha512),
      version: latestYml.version,
    };
  },
  'updates.upload'
);

/* 运维日志 */

route('GET', '/api/admin/audit', ({ query }) => listAudit(auditOptions(query)), 'logs.view');

route(
  'GET',
  '/api/admin/audit/facets',
  () => ({
    actions: actionFacets({ hideSecurity: !hasCapability(role, 'logs.security') }),
    categories: CATEGORY_LABELS,
  }),
  'logs.view'
);

route(
  'GET',
  '/api/admin/events',
  ({ query }) => {
    const windowDays = clamp(query.days, 7, 1, 30);
    const size = clamp(query.limit, 50, 1, 200);
    const start = clamp(query.offset, 0, 0, 100000);
    const wanted = query.type && query.type !== 'all' ? String(query.type) : null;
    const key = query.serverKey ? String(query.serverKey) : null;
    const since = Date.now() - windowDays * 86400000;

    const events = [];
    const push = (type, serverKey, refId, event, state, title, at) => {
      if (!at) return;
      if (new Date(at).getTime() < since) return;
      if (wanted && type !== wanted) return;
      if (key && serverKey !== key) return;
      events.push({ type, serverKey: serverKey || null, refId, event, state: state || null, title, at });
    };

    for (const match of db.matches) {
      const kind = match.matchType === 'arena' ? '擂台' : '排位';
      push('match', match.serverKey, match.id, 'created', match.status, '对局 #' + match.id + ' · ' + match.mode + ' · ' + kind, match.createdAt);
      push('match', match.serverKey, match.id, 'started', match.status, '对局 #' + match.id + ' 开始', match.startedAt);
      push('match', match.serverKey, match.id, 'finished', match.status, '对局 #' + match.id + ' 结束', match.finishedAt);
    }
    for (const ticket of db.tickets) {
      push('ticket', ticket.serverKey, ticket.id, 'issued', ticket.state, '票据 #' + ticket.id + ' · ' + ticket.purpose + ' · ' + (gameNameOf(ticket.userId) || ''), ticket.createdAt);
    }
    for (const room of db.challengeRooms) {
      push('room', room.serverKey, room.id, 'created', room.status, '约战房 #' + room.id + ' · ' + room.title, room.createdAt);
      push('room', room.serverKey, room.id, 'started', room.status, '约战房 #' + room.id + ' 开赛', room.startedAt);
      push('room', room.serverKey, room.id, 'closed', room.status, '约战房 #' + room.id + ' 关闭', room.closedAt);
    }
    for (const token of db.tokens) {
      push('token', token.serverKey, token.id, 'issued', token.purpose, '进服凭证 · ' + (gameNameOf(token.userId) || ''), token.createdAt);
      push('token', token.serverKey, token.id, 'used', token.purpose, '进服凭证已用 · ' + (gameNameOf(token.userId) || ''), token.usedAt);
    }
    for (const session of db.sessions) {
      push('session', session.serverKey, session.id, 'joined', null, '进服 · ' + (gameNameOf(session.userId) || ''), session.startedAt);
      push('session', session.serverKey, session.id, 'left', null, '离服 · ' + (gameNameOf(session.userId) || ''), session.endedAt);
    }
    for (const row of db.audit) {
      if (!(row.action.startsWith('room.') || ['server', 'match', 'ticket'].includes(row.targetType))) continue;
      push('admin', row.detail && row.detail.serverKey, row.id, row.action, null, '管理台处置 · ' + (row.actorName || '系统'), row.createdAt);
    }

    events.sort((a, b) => new Date(b.at) - new Date(a.at));
    return {
      events: events.slice(start, start + size),
      total: events.length,
      limit: size,
      offset: start,
      windowDays,
      note: '票据只有签发时间，状态变化没有时间戳，所以票据事件只显示签发与当前状态。',
    };
  },
  'events.view'
);

/* ---------------- 对外接口 ---------------- */

export function getDemoRole() {
  return role;
}

export function isDemoSignedIn() {
  return signedIn;
}

/** 切换视角：运营 / 管理员 / 所有者。界面收到 esf:demo-change 后重新拉能力清单。 */
export function setDemoRole(next) {
  if (!DEMO_ACCOUNTS[next]) return;
  role = next;
  signedIn = true;
  window.dispatchEvent(new Event('esf:demo-change'));
}

/** 把演示数据恢复到初始现场 */
export function resetDemo() {
  db = createFixtures();
  boot();
  signedIn = true;
  window.dispatchEvent(new Event('esf:demo-change'));
}

export async function demoRequest(method, path, options) {
  const opts = options || {};
  await sleep(70 + Math.round(Math.random() * 90));

  const pathname = String(path).split('?')[0];
  let found = null;
  for (const item of ROUTES) {
    if (item.method !== method) continue;
    const match = item.re.exec(pathname);
    if (match) {
      found = { item, match };
      break;
    }
  }
  if (!found) fail(404, 'NOT_FOUND', '接口不存在：' + method + ' ' + pathname);

  const params = {};
  found.item.keys.forEach((key, index) => {
    params[key] = decodeURIComponent(found.match[index + 1]);
  });

  if ((pathname.startsWith('/api/admin') || pathname === '/api/me') && !signedIn) unauthorized('请先登录');
  if (found.item.capability) need(found.item.capability);
  return found.item.handler({ params, query: opts.query || {}, body: opts.body || {} });
}

/** 导出审计日志：CSV（带 BOM）/ JSON */
export function demoDownloadAudit(query, format) {
  const options = auditOptions(query || {});
  const limit = Math.min(5000, Math.max(1, Number(query && query.limit) || 5000));
  const rows = filterAudit(options);
  const logs = rows.slice(0, limit).map((row) => publicAudit(row, options.redact));
  const truncated = rows.length >= limit;
  log('audit.export', 'audit', null, { rows: logs.length, truncated, format });

  if (format === 'json') {
    return new Blob([JSON.stringify({ exportedAt: nowIso(), truncated, logs }, null, 2)], { type: 'application/json;charset=utf-8' });
  }
  return new Blob([toCsv(logs)], { type: 'text/csv;charset=utf-8' });
}

/** 上传更新包：演示里不真的存文件，只更新清单与审计记录 */
export function demoUpload(fileName, file, onProgress) {
  return new Promise((resolve, reject) => {
    const name = String(fileName || '').split(/[\\/]/).pop();
    if (!UPDATE_FILE_RE.test(name)) {
      reject(new ApiError(400, 'BAD_REQUEST', '文件名不合法，只允许 .exe / .blockmap / .yml'));
      return;
    }

    let progress = 0;
    const timer = setInterval(() => {
      progress = Math.min(100, progress + 12 + Math.round(Math.random() * 10));
      if (onProgress) onProgress(progress);
      if (progress < 100) return;

      clearInterval(timer);
      const size = file && file.size ? file.size : 0;
      const existing = db.updateFiles.find((row) => row.name === name);
      if (existing) {
        existing.size = size;
        existing.updatedAt = nowIso();
      } else {
        db.updateFiles.push({ name, size, updatedAt: nowIso() });
      }

      const finish = () => {
        log('update.upload', 'update', null, { name, size });
        resolve({ name, size });
      };
      if (name === 'latest.yml' && file && typeof file.text === 'function') {
        file.text().then((text) => {
          const parsed = parseLatestYml(text);
          if (parsed.path) latestYml = parsed;
          finish();
        }, finish);
      } else {
        finish();
      }
    }, 90);
  });
}
