'use strict';

/**
 * 管理台接口（值班台）。
 *
 * 角色（方案 B）：
 *   owner  所有者   唯一；不可被降级/封禁；可转让所有权
 *   admin  管理员   账号与角色、封禁任何人、审计全量、远程通道、发布
 *   ops    运营     值班处置：房态与票据、玩家处置、审核资源、公告
 *   creator 作者    上传自己的资源
 *   user   玩家
 *
 * 守卫一律用 services/permissions.js 的能力（requireCapability），
 * 前端按 GET /admin/capabilities 渲染，两边不会再出现「看得到点不动」。
 *
 * 所有写操作都会落 audit_logs（谁、对谁、改前改后、原因）。
 */

const express = require('express');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { pipeline } = require('stream/promises');
const { z } = require('zod');

const env = require('../env');
const { q, one, getConnection } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { badRequest, notFound, forbidden, conflict, ApiError } = require('../lib/errors');
const { withTransaction } = require('../lib/tx');
const { adminWriteLimiter } = require('../middleware/rateLimit');
const {
  logAction,
  logActionInTx,
  listAudit,
  exportAudit,
  toCsv,
  actionFacets,
  CATEGORY_LABELS,
} = require('../services/audit');
const moderation = require('../services/moderation');
const invites = require('../services/invites');
const { getPlatformSettings, updatePlatformSettings, listNoticeHistory, restoreNotice } = require('../services/platform');
const releases = require('../services/releases');
const roomOps = require('../services/roomOps');
const userAdmin = require('../services/userAdmin');
const serversCache = require('../services/serversCache');
const { listEvents } = require('../services/events');
const permissions = require('../services/permissions');
const {
  hasCapability,
  capabilitiesFor,
  requireCapability,
  canActOnRole,
  describeCapabilities,
  CAPABILITY_LABELS,
} = require('../services/permissions');

const router = express.Router();

const UPDATE_FILE_RE = /^[A-Za-z0-9._ -]+\.(exe|blockmap|yml)$/i;

function sameSecret(provided, expected) {
  if (!expected || !provided) return false;
  const a = crypto.createHash('sha256').update(String(provided)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * 发布更新包：把安装包 / latest.yml / blockmap 直接推到 UPDATE_DIR。
 * 两种鉴权：
 *   - x-update-token：给运维脚本用的大文件直传（原有方式，不变）
 *   - 管理员 JWT：给管理台的上传界面用（要求 updates.upload 能力）
 *
 * 这是唯一「守卫自己先认令牌」的路由：打上 guard / capability / auth 标记，
 * 路由守卫测试按「能力守卫」核对它（见 test/admin-route-guards.test.js）。
 * 旧令牌等价于持有者的 updates.upload 能力，没有角色区分；用旧令牌的上传同样写审计。
 */
async function updateUploadAuth(req, res, next) {
  if (sameSecret(req.get('x-update-token'), env.updateUploadToken)) return next();
  // 运维脚本不带 JWT：没有 Bearer 就按老口径回 403「上传令牌无效」
  if (!/^Bearer\s+/i.test(req.headers.authorization || '')) return next(forbidden('上传令牌无效'));
  return requireAuth(req, res, (err) => {
    if (err) return next(err);
    if (!hasCapability(req.user.role, 'updates.upload')) {
      return next(forbidden('只有管理员可以上传更新包'));
    }
    next();
  });
}
updateUploadAuth.guard = 'capability';
updateUploadAuth.capability = 'updates.upload';
updateUploadAuth.auth = 'token-or-jwt';

const UPDATE_MAX_BYTES = Math.max(1, Number(process.env.UPDATE_UPLOAD_MAX_MB) || 1024) * 1024 * 1024;

async function readHead(file, length) {
  const handle = await fsp.open(file, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const result = await handle.read(buffer, 0, length, 0);
    return buffer.subarray(0, result.bytesRead);
  } finally {
    await handle.close();
  }
}

async function sha512File(file) {
  const hash = crypto.createHash('sha512');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('base64');
}

/**
 * 内容校验：扩展名只是第一道门，文件头与关键字段要真的对得上。
 *   .exe      必须是 Windows 可执行文件（MZ 文件头）
 *   .yml      必须是文本，且有 version / path / sha512
 *   .blockmap 二进制，不做内容判断
 */
async function assertUpdateFileContent(file, name) {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.exe') {
    const head = await readHead(file, 2);
    if (head.length < 2 || head[0] !== 0x4d || head[1] !== 0x5a) {
      throw badRequest('安装包不是有效的 Windows 可执行文件（缺少 MZ 文件头）');
    }
    return;
  }
  if (ext === '.yml') {
    const head = await readHead(file, 8192);
    if (head.includes(0)) throw badRequest('latest.yml 不是文本文件');
    const content = head.toString('utf8');
    for (const key of ['version', 'path', 'sha512']) {
      if (!new RegExp('^' + key + ':\\s*\\S', 'm').test(content)) {
        throw badRequest('latest.yml 内容不完整：缺少 ' + key);
      }
    }
  }
}

/**
 * 同名上传串行化：同一个文件名的上传排队执行（不同名互不影响），
 * 这样并发同名上传不会在 Windows 上撞「目标文件正被占用」的改名失败。
 */
const uploadLocks = new Map();

function withNameLock(name, fn) {
  const previous = uploadLocks.get(name) || Promise.resolve();
  const run = previous.then(fn, fn);
  const settled = run.then(
    () => {},
    () => {}
  );
  uploadLocks.set(name, settled);
  settled.then(() => {
    if (uploadLocks.get(name) === settled) uploadLocks.delete(name);
  });
  return run;
}

/** Windows 上目标文件正被读时改名会 EPERM / EBUSY：短暂重试几次。 */
async function renameWithRetry(from, to) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fsp.rename(from, to);
      return;
    } catch (err) {
      const retryable = err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES');
      if (!retryable || attempt >= 4) throw err;
      await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
    }
  }
}

/**
 * 发布更新包：把安装包 / latest.yml / blockmap 推到 UPDATE_DIR。
 *
 * 流程（不直接盖线上文件）：
 *   1. 名字：只认纯文件名，不许带路径、盘符、控制字符，不许以点开头；
 *   2. 大小：Content-Length 超限直接拒；写完再核一次实际大小；磁盘剩余空间不够也拒；
 *   3. 先流式写进同目录的临时文件（每个请求一个，互不干扰）；
 *   4. 内容校验（文件头 / 关键字段）；
 *   5. 原子改名到位——中途断线、校验不过、磁盘满，线上文件都还是旧版本，临时文件会被清掉。
 * 同一个文件名的并发上传各自写临时文件，最后一次改名生效，不会互相写花。
 */
router.post('/admin/update-upload', updateUploadAuth, adminWriteLimiter, async (req, res, next) => {
  const rawName = String(req.query.name || '');
  const tmp = path.join(env.updateDir, '.uploading-' + crypto.randomBytes(8).toString('hex'));
  try {
    if (
      !rawName ||
      /[\\/:]/.test(rawName) ||
      /[\x00-\x1f]/.test(rawName) ||
      rawName !== path.basename(rawName) ||
      rawName.startsWith('.')
    ) {
      throw badRequest('文件名不合法：只能传纯文件名，不能带路径');
    }
    const name = rawName;
    if (!UPDATE_FILE_RE.test(name)) {
      throw badRequest('文件名不合法，只允许 .exe / .blockmap / .yml');
    }

    const declared = Number(req.headers['content-length'] || 0);
    if (declared > UPDATE_MAX_BYTES) throw badRequest('文件太大，超过上传上限');

    await fsp.mkdir(env.updateDir, { recursive: true });
    if (typeof fs.statfsSync === 'function' && declared > 0) {
      const usage = fs.statfsSync(env.updateDir);
      const free = Number(usage.bavail) * Number(usage.bsize);
      if (free < declared + 64 * 1024 * 1024) {
        throw new ApiError(507, 'INSUFFICIENT_STORAGE', '磁盘空间不足，没有写入');
      }
    }

    const data = await withNameLock(name, async () => {
      const dest = path.join(env.updateDir, name);
      await pipeline(req, fs.createWriteStream(tmp, { flags: 'wx' }));
      const written = await fsp.stat(tmp);
      if (written.size === 0) throw badRequest('文件是空的');
      if (written.size > UPDATE_MAX_BYTES) throw badRequest('文件太大，超过上传上限');
      await assertUpdateFileContent(tmp, name);

      await renameWithRetry(tmp, dest);
      const stat = await fsp.stat(dest);
      const sha512 = await sha512File(dest);
      return { name, size: stat.size, sha512 };
    });

    // 两种入口都写审计：JWT 记操作人，旧令牌记 via（没有操作人）。
    await logAction(req, {
      action: 'update.upload',
      targetType: 'update',
      detail: { name: data.name, size: data.size, sha512: data.sha512, via: req.user ? 'jwt' : 'x-update-token' },
    });

    res.json({ ok: true, data });
  } catch (err) {
    await fsp.unlink(tmp).catch(() => {});
    next(err);
  }
});

router.use('/admin', requireAuth);

/** 能力清单：前端按它渲染，不按角色猜 */
router.get('/admin/capabilities', requireCapability('console.access'), async (req, res, next) => {
  try {
    res.json({
      ok: true,
      data: {
        ...describeCapabilities(req.user.role),
        categories: CATEGORY_LABELS,
        limits: {
          opsTargetRoles: permissions.OPS_TARGET_ROLES,
          assignableRoles: userAdmin.ASSIGNABLE_ROLES,
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

/** 平台概览：管理台顶部卡片 */
router.get('/admin/overview', requireCapability('overview.view'), async (req, res, next) => {
  try {
    const users = await one(
      `SELECT COUNT(*) AS total,
              SUM(status = 'active') AS active,
              SUM(status = 'banned') AS banned,
              SUM(role = 'owner')    AS owners,
              SUM(role = 'admin')    AS admins,
              SUM(role = 'ops')      AS ops,
              SUM(role = 'creator')  AS creators
         FROM users
        WHERE deleted_at IS NULL`
    );

    const assets = await one(
      `SELECT SUM(status = 'pending')  AS pending,
              SUM(status = 'approved') AS approved
         FROM assets`
    );
    const versions = await one("SELECT COUNT(*) AS c FROM asset_versions WHERE status = 'pending'");
    const assetReports = await one("SELECT COUNT(*) AS c FROM asset_reports WHERE status = 'open'");

    const servers = await one('SELECT COUNT(*) AS total, SUM(enabled = 1) AS enabled FROM servers');
    const online = await one('SELECT COUNT(*) AS c FROM server_status WHERE online = 1');
    const sessions = await one(
      `SELECT COUNT(*) AS total, SUM(DATE(started_at) = CURDATE()) AS today FROM play_sessions`
    );
    const tokens = await one(
      'SELECT COUNT(*) AS today FROM launch_tokens WHERE DATE(created_at) = CURDATE()'
    );

    const limits = roomOps.thresholds();
    const waitingMatches = await one(
      "SELECT COUNT(*) AS c FROM ranked_matches WHERE status = 'waiting'"
    );
    const liveMatches = await one("SELECT COUNT(*) AS c FROM ranked_matches WHERE status = 'live'");
    const activeTickets = await one(
      `SELECT COUNT(*) AS c FROM arena_tickets
        WHERE state IN ('waiting','in_server','queued','matched','spectating')`
    );
    // 滞留票据：与房态对账同一口径（SQL 片段直接取自 roomOps，不另写一份）——
    // 不在服、也没跟着进行中的对局。打得久的对局与在服玩家都不算，否则长局和混战服会一直误报。
    const staleTickets = await one(
      `SELECT COUNT(*) AS c FROM ${roomOps.TICKET_JOIN_SQL}
        WHERE t.state IN (?)
          AND t.created_at < (NOW() - INTERVAL ? MINUTE)
          AND ${roomOps.TICKET_STALE_SQL}`,
      [roomOps.ACTIVE_TICKET_STATES, limits.ticketStaleMin]
    );
    const staleWaiting = await one(
      `SELECT COUNT(*) AS c FROM ranked_matches
        WHERE status = 'waiting' AND created_at < (NOW() - INTERVAL ? MINUTE)`,
      [limits.waitingStaleMin]
    );

    res.json({
      ok: true,
      data: {
        users: {
          total: Number(users.total || 0),
          active: Number(users.active || 0),
          banned: Number(users.banned || 0),
          owners: Number(users.owners || 0),
          admins: Number(users.admins || 0),
          ops: Number(users.ops || 0),
          creators: Number(users.creators || 0),
        },
        assets: {
          pending: Number(assets.pending || 0),
          approved: Number(assets.approved || 0),
          pendingVersions: Number(versions.c || 0),
          openReports: Number(assetReports.c || 0),
        },
        servers: {
          total: Number(servers.total || 0),
          enabled: Number(servers.enabled || 0),
          online: Number(online.c || 0),
        },
        rooms: {
          waitingMatches: Number(waitingMatches.c || 0),
          liveMatches: Number(liveMatches.c || 0),
          staleWaitingMatches: Number(staleWaiting.c || 0),
          activeTickets: Number(activeTickets.c || 0),
          staleTickets: Number(staleTickets.c || 0),
        },
        reports: {
          open: await moderation.pendingCount(),
        },
        sessions: { total: Number(sessions.total || 0), today: Number(sessions.today || 0) },
        tokens: { today: Number(tokens.today || 0) },
      },
    });
  } catch (err) {
    next(err);
  }
});

/* ---------------- 服务器登记 ---------------- */

const SERVER_KEY_RE = /^[a-z0-9][a-z0-9_-]{1,31}$/;

const serverCreateSchema = z.object({
  serverKey: z.string().trim().regex(SERVER_KEY_RE, '服务器标识只能用小写字母、数字、_ 或 -'),
  name: z.string().trim().min(2).max(64),
  ip: z.string().trim().regex(/^[0-9A-Za-z.-]{3,64}$/, 'IP / 域名格式不正确'),
  port: z.coerce.number().int().min(1).max(65535),
  mode: z.string().trim().max(24).default('混战'),
  sort: z.coerce.number().int().min(-9999).max(9999).default(0),
  enabled: z.boolean().default(true),
});

const serverPatchSchema = z
  .object({
    name: z.string().trim().min(2).max(64).optional(),
    ip: z.string().trim().regex(/^[0-9A-Za-z.-]{3,64}$/, 'IP / 域名格式不正确').optional(),
    port: z.coerce.number().int().min(1).max(65535).optional(),
    mode: z.string().trim().max(24).optional(),
    sort: z.coerce.number().int().min(-9999).max(9999).optional(),
    enabled: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: '至少修改一项' });

function adminServer(row) {
  return {
    serverKey: row.server_key,
    name: row.name,
    ip: row.ip,
    port: Number(row.port),
    mode: row.mode || '混战',
    sort: Number(row.sort || 0),
    enabled: Boolean(row.enabled),
    isMatch: Boolean(Number(row.is_match || 0)),
    online: Boolean(Number(row.online || 0)),
    players: Number(row.players || 0),
    maxPlayers: Number(row.max_players || 0),
    map: row.map || null,
    updatedAt: row.updated_at || null,
  };
}

/** 服务器登记：运营可新增/改名/改地址/上下架，大厅和收藏会立即读到 */
router.get('/admin/servers', requireCapability('servers.manage'), async (req, res, next) => {
  try {
    const rows = await q(
      `SELECT s.*, st.online, st.players, st.max_players, st.map, st.updated_at
         FROM servers s
         LEFT JOIN server_status st ON st.server_id = s.id
        ORDER BY s.sort ASC, s.id ASC`
    );
    res.json({ ok: true, data: { servers: rows.map(adminServer) } });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/servers', requireCapability('servers.manage'), adminWriteLimiter, async (req, res, next) => {
  try {
    const body = serverCreateSchema.parse(req.body);
    const exists = await one('SELECT id FROM servers WHERE server_key = ? LIMIT 1', [body.serverKey]);
    if (exists) throw conflict('服务器标识已存在');

    await q(
      `INSERT INTO servers (server_key, name, ip, port, mode, sort, enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [body.serverKey, body.name, body.ip, body.port, body.mode, body.sort, body.enabled ? 1 : 0]
    );
    serversCache.clear();
    await logAction(req, {
      action: 'server.add',
      targetType: 'server',
      detail: { serverKey: body.serverKey, name: body.name, address: `${body.ip}:${body.port}` },
    });

    const row = await one(
      `SELECT s.*, st.online, st.players, st.max_players, st.map, st.updated_at
         FROM servers s LEFT JOIN server_status st ON st.server_id = s.id
        WHERE s.server_key = ? LIMIT 1`,
      [body.serverKey]
    );
    res.status(201).json({ ok: true, data: { server: adminServer(row) } });
  } catch (err) {
    next(err);
  }
});

router.patch('/admin/servers/:serverKey', requireCapability('servers.manage'), adminWriteLimiter, async (req, res, next) => {
  try {
    const serverKey = String(req.params.serverKey || '');
    const before = await one('SELECT * FROM servers WHERE server_key = ? LIMIT 1', [serverKey]);
    if (!before) throw notFound('服务器不存在');

    const patch = serverPatchSchema.parse(req.body);
    const assignments = Object.keys(patch).map((key) => `${key} = ?`).join(', ');
    const values = Object.keys(patch).map((key) => (key === 'enabled' ? (patch[key] ? 1 : 0) : patch[key]));
    await q(`UPDATE servers SET ${assignments} WHERE server_key = ?`, [...values, serverKey]);
    serversCache.clear();

    await logAction(req, {
      action: patch.enabled === false ? 'server.disable' : patch.enabled === true && !before.enabled ? 'server.enable' : 'server.update',
      targetType: 'server',
      detail: { serverKey, from: before, to: patch },
    });

    const row = await one(
      `SELECT s.*, st.online, st.players, st.max_players, st.map, st.updated_at
         FROM servers s LEFT JOIN server_status st ON st.server_id = s.id
        WHERE s.server_key = ? LIMIT 1`,
      [serverKey]
    );
    res.json({ ok: true, data: { server: adminServer(row) } });
  } catch (err) {
    next(err);
  }
});

/* ---------------- 格斗等级配置 ---------------- */

const rankSchema = z.object({
  level: z.coerce.number().int().min(0).max(6),
  name: z.string().trim().min(1).max(16),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/),
  sortOrder: z.coerce.number().int().min(0).max(99),
});

router.get('/admin/ranks', requireCapability('ranks.manage'), async (req, res, next) => {
  try {
    const rows = await q(
      'SELECT level, name, color, sort_order FROM combat_ranks ORDER BY sort_order ASC, level ASC'
    );
    res.json({
      ok: true,
      data: {
        ranks: rows.map((row) => ({
          level: Number(row.level),
          name: row.name,
          color: row.color,
          sortOrder: Number(row.sort_order),
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

router.put('/admin/ranks', requireCapability('ranks.manage'), adminWriteLimiter, async (req, res, next) => {
  const conn = await getConnection();
  try {
    const ranks = z.array(rankSchema).length(7).parse(req.body?.ranks);
    const levels = new Set(ranks.map((rank) => rank.level));
    if (levels.size !== 7 || [...levels].some((level) => level < 0 || level > 6)) {
      throw badRequest('格斗等级必须完整包含 0-6 七个等级');
    }

    await conn.beginTransaction();
    for (const rank of ranks) {
      await conn.query(
        'UPDATE combat_ranks SET name = ?, color = ?, sort_order = ? WHERE level = ?',
        [rank.name, rank.color, rank.sortOrder, rank.level]
      );
    }
    await conn.commit();

    await logAction(req, {
      action: 'rank.update',
      targetType: 'settings',
      detail: { ranks },
    });

    const rows = await q(
      'SELECT level, name, color, sort_order FROM combat_ranks ORDER BY sort_order ASC, level ASC'
    );
    res.json({
      ok: true,
      data: {
        ranks: rows.map((row) => ({
          level: Number(row.level),
          name: row.name,
          color: row.color,
          sortOrder: Number(row.sort_order),
        })),
      },
    });
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      /* 忽略回滚失败，保留原始错误 */
    }
    next(err);
  } finally {
    conn.release();
  }
});

/* ---------------- 玩家与账号 ---------------- */

router.get('/admin/users', requireCapability('users.view'), async (req, res, next) => {
  try {
    const data = await userAdmin.listUsers({
      q: req.query.q,
      role: req.query.role,
      status: req.query.status,
      sort: req.query.sort,
      order: req.query.order,
      page: req.query.page,
      pageSize: req.query.pageSize,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/users/:id/sanctions', requireCapability('users.detail'), async (req, res, next) => {
  try {
    const data = await moderation.sanctionsFor(req.params.id);
    res.json({ ok: true, data: { sanctions: data } });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/users/:id', requireCapability('users.detail'), async (req, res, next) => {
  try {
    const data = await userAdmin.getUserDetail(req.params.id, { viewerRole: req.user.role });
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

const updateSchema = z
  .object({
    role: z.enum(userAdmin.ASSIGNABLE_ROLES).optional(),
    status: z.enum(['active', 'banned']).optional(),
    reason: z.string().trim().max(200).optional(),
  })
  .refine((v) => v.role || v.status, { message: '至少要改 role 或 status 其中一项' });

/**
 * 改角色 / 封禁 / 解封（单条；批量走 /admin/users/batch）。
 * 实际变更全部交给 services/userAdmin.js（与批量同一套规则、同一处审计），
 * 路由只做身份、对象级预检与参数校验。
 */
router.patch('/admin/users/:id', requireCapability('users.view'), adminWriteLimiter, async (req, res, next) => {
  try {
    const target = await one('SELECT * FROM users WHERE id = ? LIMIT 1', [req.params.id]);
    if (!target) throw notFound('账号不存在');

    const body = updateSchema.parse(req.body);
    const reason = body.reason || null;

    if (Number(target.id) === Number(req.user.id)) {
      throw badRequest('不能修改自己的权限或状态');
    }
    if (target.role === 'owner') {
      throw forbidden('不能修改所有者；如需交接请使用「转让所有权」');
    }
    if (!canActOnRole(req.user.role, target.role)) {
      throw forbidden('运营只能处理玩家或作者账号');
    }

    const applied = {};
    if (body.role && body.role !== target.role) {
      // 服务层还会再查一次能力；这里先拦是为了沿用单人入口一直以来的提示文案。
      if (!hasCapability(req.user.role, 'users.role')) throw forbidden('只有管理员可以调整权限');
      applied.role = await userAdmin.changeRole(target, body.role, { actor: req.user, reason, req });
    }
    if (body.status && body.status !== target.status) {
      applied.status = await userAdmin.applyUserAction(target, body.status === 'banned' ? 'ban' : 'unban', {
        actor: req.user,
        reason,
        days: 0,
        req,
      });
    }

    const updated = await one(
      'SELECT u.id, u.username, u.game_name, u.avatar, u.avatar_url, u.title_id, u.role, u.status, u.created_at, u.last_login_at, 0 AS sessions, 0 AS total_seconds FROM users u WHERE u.id = ? LIMIT 1',
      [target.id]
    );

    res.json({ ok: true, data: { user: userAdmin.publicUser(updated), applied } });
  } catch (err) {
    next(err);
  }
});

const batchSchema = z.object({
  userIds: z.array(z.coerce.number().int().positive()).min(1).max(200),
  action: z.enum(['warn', 'mute', 'ban', 'unban', 'kick', 'role']),
  reason: z.string().trim().max(200).optional(),
  days: z.coerce.number().int().min(0).max(3650).optional(),
  role: z.enum(userAdmin.ASSIGNABLE_ROLES).optional(),
});

router.post('/admin/users/batch', requireCapability('users.batch'), adminWriteLimiter, async (req, res, next) => {
  try {
    const body = batchSchema.parse(req.body || {});
    const data = await userAdmin.batchUsers({
      userIds: body.userIds,
      action: body.action,
      reason: body.reason,
      days: body.days,
      role: body.role,
      actor: req.user,
      req,
    });
    res.json({ ok: true, data });
  } catch (err) {
    if (err instanceof z.ZodError) return next(badRequest('批量操作参数不正确'));
    next(err);
  }
});

/**
 * 管理员重置密码：生成一次性临时密码，强制下次登录修改。
 *
 * - 临时密码只在这一次响应里出现，不写日志、不写审计；
 * - 有有效期（ADMIN_TEMP_PASSWORD_TTL_MINUTES，默认 24 小时），过期后不能登录，只能再找管理员重置；
 * - 旧会话全部失效（token_version + 1，并显式撤销 user_sessions）；
 * - 改密标记、撤销会话、有效期登记与审计写在同一个事务里。
 */
router.post('/admin/users/:id/reset-password', requireCapability('users.reset_password'), adminWriteLimiter, async (req, res, next) => {
  try {
    const target = await one('SELECT id, username, role FROM users WHERE id = ? LIMIT 1', [
      req.params.id,
    ]);
    if (!target) throw notFound('账号不存在');
    if (target.role === 'owner' && Number(target.id) !== Number(req.user.id)) {
      throw forbidden('不能重置所有者的密码');
    }

    const tempPassword = 'ESF-' + crypto.randomBytes(6).toString('base64url');
    const hash = await bcrypt.hash(tempPassword, env.bcryptRounds);
    const ttlMinutes = env.tempPasswordTtlMinutes;

    const data = await withTransaction(async (conn) => {
      await conn.query(
        'UPDATE users SET password_hash = ?, must_change_password = 1, token_version = token_version + 1, failed_login_count = 0, locked_until = NULL WHERE id = ?',
        [hash, target.id]
      );
      await conn.query('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL', [target.id]);
      await conn.query(
        'INSERT INTO password_reset_grants (user_id, expires_at, created_by) VALUES (?, DATE_ADD(NOW(), INTERVAL ? MINUTE), ?) ON DUPLICATE KEY UPDATE expires_at = VALUES(expires_at), created_by = VALUES(created_by), created_at = NOW()',
        [target.id, ttlMinutes, req.user.id]
      );
      const [[grant]] = await conn.query('SELECT expires_at FROM password_reset_grants WHERE user_id = ? LIMIT 1', [target.id]);
      await logActionInTx(conn, req, {
        action: 'user.reset_password',
        targetType: 'user',
        targetId: target.id,
        detail: {
          username: target.username,
          self: Number(target.id) === Number(req.user.id),
          expiresAt: grant ? grant.expires_at : null,
        },
      });
      return { tempPassword, mustChangePassword: true, expiresAt: grant ? grant.expires_at : null, ttlMinutes };
    });

    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

/** 注册邀请码（仅所有者）：查看、生成、开关、停用 */
router.get('/admin/invites', requireCapability('invites.manage'), async (req, res, next) => {
  try {
    const [required, codes] = await Promise.all([invites.isRequired(), invites.listCodes()]);
    res.json({ ok: true, data: { required, codes } });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/invites', requireCapability('invites.manage'), adminWriteLimiter, async (req, res, next) => {
  try {
    const count = Math.max(1, Math.min(20, Number(req.body?.count) || 1));
    const codes = await invites.createCodes(count, req.user.id);
    await logAction(req, {
      action: 'invite.create',
      targetType: 'invite',
      targetId: null,
      detail: { count, codes },
    });
    res.json({ ok: true, data: { codes, required: await invites.isRequired() } });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/invites/toggle', requireCapability('invites.manage'), adminWriteLimiter, async (req, res, next) => {
  try {
    const required = await invites.setRequired(Boolean(req.body?.enabled));
    await logAction(req, {
      action: 'invite.toggle',
      targetType: 'invite',
      targetId: null,
      detail: { required },
    });
    res.json({ ok: true, data: { required } });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/invites/disable', requireCapability('invites.manage'), adminWriteLimiter, async (req, res, next) => {
  try {
    const code = String(req.body?.code || '').trim().toUpperCase();
    if (!code) throw badRequest('邀请码不能为空');
    const disabled = await invites.disableCode(code);
    if (!disabled) throw notFound('邀请码不存在或已停用');
    await logAction(req, {
      action: 'invite.disable',
      targetType: 'invite',
      targetId: null,
      detail: { code },
    });
    res.json({ ok: true, data: { code, disabled: true } });
  } catch (err) {
    next(err);
  }
});

/** 注销账号（仅所有者）：软删除并匿名化，保留历史对局引用 */
router.delete('/admin/users/:id', requireCapability('users.delete'), adminWriteLimiter, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw badRequest('账号无效');
    if (id === Number(req.user.id)) throw badRequest('不能注销自己的账号');

    const target = await one('SELECT id, username, game_name, role FROM users WHERE id = ? LIMIT 1', [
      id,
    ]);
    if (!target) throw notFound('账号不存在');
    if (target.role === 'owner') throw forbidden('不能注销所有者账号');

    // 昵称必须每条唯一：users.game_name 上有唯一索引 uk_game_name（发 3）。
    // 写常量会让第二个注销账号撞 ER_DUP_ENTRY → 409，注销功能对第二个及以后的账号直接不可用。
    // 这里照抄同一条 UPDATE 里 username 的做法：id + 随机后缀。
    const suffix = crypto.randomBytes(3).toString('hex');
    const nameSuffix = crypto.randomBytes(2).toString('hex');

    await userAdmin.withAdminCountLock(async (lockConn) => {
      // 注销管理员也是「减少可用管理员」：和改角色、封禁走同一把锁。
      if (target.role === 'admin' && (await userAdmin.countAdminsWith(lockConn)) <= 1) {
        throw conflict('至少要保留一个可用管理员');
      }
      await withTransaction(async (conn) => {
        await conn.query(
          'UPDATE users SET status = ?, role = ?, title_id = NULL, username = CONCAT(?, id, ?, ?), deleted_at = NOW(), game_name = CONCAT(?, id, ?, ?), email = NULL, email_verified_at = NULL, status_text = NULL, must_change_password = 0, failed_login_count = 0, locked_until = NULL, token_version = token_version + 1 WHERE id = ?',
          ['banned', 'user', 'deleted_', '_', suffix, '已注销账号_', '_', nameSuffix, id]
        );
        // 清掉会话与验证码；对局历史通过 user_id 保留引用
        await conn.query('DELETE FROM user_sessions WHERE user_id = ?', [id]);
        await conn.query('DELETE FROM email_codes WHERE user_id = ?', [id]);
        await conn.query('DELETE FROM password_reset_tokens WHERE user_id = ?', [id]);
        await conn.query('DELETE FROM password_reset_grants WHERE user_id = ?', [id]);
        await logActionInTx(conn, req, {
          action: 'user.delete',
          targetType: 'user',
          targetId: target.id,
          detail: { username: target.username, gameName: target.game_name, role: target.role },
        });
      });
    });


    res.json({ ok: true, data: { deleted: true, id: target.id } });
  } catch (err) {
    next(err);
  }
});

/** 强制下线 */
router.post('/admin/users/:id/kick', requireCapability('users.kick'), adminWriteLimiter, async (req, res, next) => {
  try {
    const target = await one('SELECT id, username, role FROM users WHERE id = ? LIMIT 1', [
      req.params.id,
    ]);
    if (!target) throw notFound('账号不存在');
    if (target.role === 'owner') throw forbidden('不能强制所有者下线');
    if (Number(target.id) === Number(req.user.id)) throw badRequest('不能把自己踢下线');
    if (!canActOnRole(req.user.role, target.role)) throw forbidden('运营只能处理玩家或作者账号');

    // 与批量、详情页共用同一套处置逻辑（services/userAdmin.js）
    await userAdmin.applyUserAction(target, 'kick', {
      actor: req.user,
      reason: String(req.body?.reason || '').slice(0, 200) || null,
      req,
    });

    res.json({ ok: true, data: { kicked: true } });
  } catch (err) {
    next(err);
  }
});

/** 转让所有权：owner → 目标账号，自己降为 admin，双方旧 JWT 立即失效 */
router.post('/admin/owner/transfer', requireCapability('owner.transfer'), adminWriteLimiter, async (req, res, next) => {
  try {
    const schema = z.object({ userId: z.coerce.number().int().positive() });
    const { userId } = schema.parse(req.body);

    if (Number(userId) === Number(req.user.id)) throw badRequest('你已经是所有者');
    const target = await one('SELECT id, username, role FROM users WHERE id = ? LIMIT 1', [userId]);
    if (!target) throw notFound('账号不存在');
    if (target.role === 'owner') throw conflict('对方已经是所有者');

    await q("UPDATE users SET role = 'admin', token_version = token_version + 1 WHERE id = ?", [
      req.user.id,
    ]);
    await q("UPDATE users SET role = 'owner', token_version = token_version + 1 WHERE id = ?", [
      target.id,
    ]);

    await logAction(req, {
      action: 'owner.transfer',
      targetType: 'user',
      targetId: target.id,
      detail: { from: req.user.username, to: target.username },
    });

    res.json({ ok: true, data: { owner: target.username } });
  } catch (err) {
    next(err);
  }
});

/* ---------------- 公告与维护模式 ---------------- */

router.get('/admin/platform', requireCapability('notices.edit'), async (req, res, next) => {
  try {
    res.json({ ok: true, data: await getPlatformSettings() });
  } catch (err) {
    next(err);
  }
});

const platformSchema = z
  .object({
    notice: z.string().trim().max(300).optional(),
    maintenance: z.boolean().optional(),
    maintenanceText: z.string().trim().max(120).optional(),
    note: z.string().trim().max(200).optional(),
  })
  .refine((value) => Object.keys(value).filter((key) => key !== 'note').length > 0, { message: '至少修改一项' });

router.patch('/admin/platform', requireCapability('notices.edit'), adminWriteLimiter, async (req, res, next) => {
  try {
    const { note, ...patch } = platformSchema.parse(req.body);
    const data = await updatePlatformSettings(patch, { actor: req.user, note });

    await logAction(req, {
      action: 'platform.update',
      targetType: 'platform',
      detail: { ...patch, note: note || null },
    });

    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/notices', requireCapability('notices.history'), async (req, res, next) => {
  try {
    const data = await listNoticeHistory({ limit: req.query.limit, offset: req.query.offset });
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/notices/:id/restore', requireCapability('notices.edit'), adminWriteLimiter, async (req, res, next) => {
  try {
    const note = String(req.body?.note || '').trim().slice(0, 200) || null;
    const data = await restoreNotice(req.params.id, { actor: req.user, note });
    await logAction(req, {
      action: 'notice.restore',
      targetType: 'platform',
      targetId: Number(req.params.id),
      detail: { note },
    });
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

/* ---------------- 版本记录与更新包 ---------------- */

router.get('/admin/releases', requireCapability('releases.view'), async (req, res, next) => {
  try {
    const data = await releases.listReleases({
      status: req.query.status,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/releases', requireCapability('releases.manage'), adminWriteLimiter, async (req, res, next) => {
  try {
    const release = await releases.createRelease(req.body || {}, { actor: req.user, req });
    res.status(201).json({ ok: true, data: { release } });
  } catch (err) {
    next(err);
  }
});

router.patch('/admin/releases/:id', requireCapability('releases.manage'), adminWriteLimiter, async (req, res, next) => {
  try {
    const release = await releases.updateRelease(req.params.id, req.body || {}, { actor: req.user, req });
    res.json({ ok: true, data: { release } });
  } catch (err) {
    next(err);
  }
});

router.delete('/admin/releases/:id', requireCapability('releases.manage'), adminWriteLimiter, async (req, res, next) => {
  try {
    const data = await releases.deleteRelease(req.params.id, { actor: req.user, req });
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/releases/:id/publish', requireCapability('releases.publish'), adminWriteLimiter, async (req, res, next) => {
  try {
    const setLatest = Boolean(req.body?.setLatest);
    const data = await releases.publishRelease(req.params.id, { setLatest, actor: req.user, req });
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

/** 更新源目录里现在有什么：安装包 / blockmap / latest.yml */
router.get('/admin/updates/files', requireCapability('updates.upload'), async (req, res, next) => {
  try {
    let entries = [];
    try {
      entries = await fsp.readdir(env.updateDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile() || !UPDATE_FILE_RE.test(entry.name)) continue;
      const stat = await fsp.stat(path.join(env.updateDir, entry.name)).catch(() => null);
      if (!stat) continue;
      files.push({ name: entry.name, size: stat.size, updatedAt: stat.mtime });
    }
    files.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

    let latest = null;
    try {
      const raw = await fsp.readFile(path.join(env.updateDir, 'latest.yml'), 'utf8');
      const pick = (key) => {
        const match = new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(raw);
        return match ? match[1].trim().replace(/^['"]|['"]$/g, '') : null;
      };
      const latestPath = pick('path');
      const latestFile = files.find((file) => file.name === path.basename(String(latestPath || '')));
      latest = {
        version: pick('version'),
        path: latestPath,
        sha512: pick('sha512'),
        // electron-builder 的 latest.yml 把大小写在 files[] 里，没有顶层 size；这时用磁盘上那个文件的实际大小
        size: Number(pick('size')) || (latestFile ? latestFile.size : null),
        releaseDate: pick('releaseDate'),
      };
    } catch {
      latest = null;
    }

    res.json({ ok: true, data: { dir: env.updateDir, files, latest } });
  } catch (err) {
    next(err);
  }
});

/** 校验 latest.yml 指向的安装包：实际 sha512 与声明是否一致 */
router.get('/admin/updates/verify', requireCapability('updates.upload'), async (req, res, next) => {
  try {
    const ymlPath = path.join(env.updateDir, 'latest.yml');
    const raw = await fsp.readFile(ymlPath, 'utf8').catch(() => null);
    if (!raw) throw notFound('更新源里还没有 latest.yml');
    const pick = (key) => {
      const match = new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(raw);
      return match ? match[1].trim().replace(/^['"]|['"]$/g, '') : null;
    };
    const fileName = path.basename(String(pick('path') || ''));
    const declared = pick('sha512');
    if (!fileName || !UPDATE_FILE_RE.test(fileName)) throw badRequest('latest.yml 里的 path 不合法');

    const file = path.join(env.updateDir, fileName);
    const stat = await fsp.stat(file).catch(() => null);
    if (!stat) throw notFound(`更新源里没有 ${fileName}`);

    const hash = crypto.createHash('sha512');
    await pipeline(fs.createReadStream(file), hash);
    const actual = hash.digest('base64');
    const platformVersion = await getPlatformSettings()
      .then((settings) => settings.latestVersion)
      .catch(() => null);

    res.json({
      ok: true,
      data: {
        file: fileName,
        size: stat.size,
        declaredSha512: declared,
        actualSha512: actual,
        match: Boolean(declared) && declared === actual,
        version: pick('version'),
        // latest.yml 指向的版本和平台公布的当前版本是不是同一个（防止更新源还停在旧版本）。
        platformVersion: platformVersion || null,
        matchesPlatformVersion: Boolean(platformVersion) && String(pick('version')) === String(platformVersion),
      },
    });
  } catch (err) {
    next(err);
  }
});

/* ---------------- 房间运维 ---------------- */

router.get('/admin/rooms', requireCapability('rooms.view'), async (req, res, next) => {
  try {
    res.json({ ok: true, data: await roomOps.listRooms() });
  } catch (err) {
    next(err);
  }
});

const reasonSchema = z.object({ reason: z.string().trim().max(200).optional() });

router.post('/admin/rooms/:serverKey/reset', requireCapability('rooms.reset'), adminWriteLimiter, async (req, res, next) => {
  try {
    const body = z
      .object({
        reason: z.string().trim().max(200).optional(),
        confirm: z.string().trim().optional(),
        // dryRun：只返回影响摘要（确认弹窗用），不写任何东西，也不需要输入服务器标识。
        dryRun: z.boolean().optional(),
      })
      .parse(req.body || {});
    const serverKey = String(req.params.serverKey || '');
    if (!body.dryRun && body.confirm !== serverKey) throw badRequest('请输入服务器标识确认复位');

    const data = await roomOps.resetRoom(serverKey, {
      req,
      actor: req.user,
      reason: body.reason,
      allowLive: hasCapability(req.user.role, 'rooms.match.void_live'),
      dryRun: Boolean(body.dryRun),
    });
    res.json({ ok: true, data });
  } catch (err) {
    if (err instanceof z.ZodError) return next(badRequest('复位参数不正确'));
    next(err);
  }
});

router.post('/admin/matches/:id/cancel', requireCapability('rooms.match.cancel_waiting'), adminWriteLimiter, async (req, res, next) => {
  try {
    const body = reasonSchema.parse(req.body || {});
    const data = await roomOps.cancelMatch(req.params.id, {
      req,
      actor: req.user,
      reason: body.reason,
      allowLive: hasCapability(req.user.role, 'rooms.match.void_live'),
    });
    res.json({ ok: true, data });
  } catch (err) {
    if (err instanceof z.ZodError) return next(badRequest('取消参数不正确'));
    next(err);
  }
});

const closeTicketsSchema = z.object({
  ticketIds: z.array(z.coerce.number().int().positive()).max(500).optional(),
  serverKey: z.string().trim().max(32).optional(),
  userId: z.coerce.number().int().positive().optional(),
  states: z.array(z.enum(roomOps.ACTIVE_TICKET_STATES)).optional(),
  olderThanMinutes: z.coerce.number().int().min(1).max(10080).optional(),
  staleOnly: z.boolean().optional(),
  reason: z.string().trim().max(200).optional(),
});

router.post('/admin/tickets/close', requireCapability('rooms.tickets.close'), adminWriteLimiter, async (req, res, next) => {
  try {
    const body = closeTicketsSchema.parse(req.body || {});
    const data = await roomOps.closeTickets({ ...body, actor: req.user, req });
    res.json({ ok: true, data });
  } catch (err) {
    if (err instanceof z.ZodError) return next(badRequest('清票参数不正确'));
    next(err);
  }
});

router.post('/admin/rooms/:serverKey/kick', requireCapability('rooms.kick'), adminWriteLimiter, async (req, res, next) => {
  try {
    const body = z
      .object({
        userId: z.coerce.number().int().positive(),
        reason: z.string().trim().max(200).optional(),
      })
      .parse(req.body || {});
    const data = await roomOps.kickFromRoom(req.params.serverKey, body.userId, {
      req,
      actor: req.user,
      reason: body.reason,
    });
    res.json({ ok: true, data });
  } catch (err) {
    if (err instanceof z.ZodError) return next(badRequest('踢人参数不正确'));
    next(err);
  }
});

/* ---------------- 运维日志 ---------------- */

function auditOptions(req) {
  const canSeeSecurity = hasCapability(req.user.role, 'logs.security');
  return {
    action: String(req.query.action || '').trim() || undefined,
    actionPrefix: String(req.query.actionPrefix || '').trim() || undefined,
    category: String(req.query.category || '').trim() || undefined,
    actor: String(req.query.actor || '').trim() || undefined,
    targetType: String(req.query.targetType || '').trim() || undefined,
    targetId: req.query.targetId,
    q: String(req.query.q || '').trim() || undefined,
    from: String(req.query.from || '').trim() || undefined,
    to: String(req.query.to || '').trim() || undefined,
    limit: req.query.limit,
    offset: req.query.offset,
    redact: !canSeeSecurity,
    hideSecurity: !canSeeSecurity,
  };
}

router.get('/admin/audit', requireCapability('logs.view'), async (req, res, next) => {
  try {
    const data = await listAudit(auditOptions(req));
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/audit/facets', requireCapability('logs.view'), async (req, res, next) => {
  try {
    const facets = await actionFacets({ hideSecurity: !hasCapability(req.user.role, 'logs.security') });
    res.json({ ok: true, data: { actions: facets, categories: CATEGORY_LABELS } });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/audit/export', requireCapability('logs.export'), async (req, res, next) => {
  try {
    const format = String(req.query.format || 'csv').toLowerCase();
    const { logs, truncated } = await exportAudit({ ...auditOptions(req), limit: req.query.limit || 5000 });
    await logAction(req, {
      action: 'audit.export',
      targetType: 'audit',
      detail: { rows: logs.length, truncated, format },
    });

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="esf-audit.json"');
      return res.send(JSON.stringify({ exportedAt: new Date().toISOString(), truncated, logs }, null, 2));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="esf-audit.csv"');
    return res.send(toCsv(logs));
  } catch (err) {
    next(err);
  }
});

router.get('/admin/events', requireCapability('events.view'), async (req, res, next) => {
  try {
    const data = await listEvents({
      type: req.query.type,
      serverKey: req.query.serverKey,
      days: req.query.days,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

/* ---------------- 旧占用看板（保留兼容；新界面用 /admin/rooms） ---------------- */

router.get('/admin/occupancy', requireCapability('rooms.view'), async (req, res, next) => {
  try {
    const rooms = await q(
      `SELECT r.id, r.title, r.mode, r.map, r.server_key, r.status, r.max_players,
              r.created_at, r.started_at, r.time_limit_sec,
              u.username AS host,
              (SELECT COUNT(*) FROM challenge_room_players p WHERE p.room_id = r.id) AS players,
              (SELECT COUNT(*) FROM challenge_room_players p WHERE p.room_id = r.id AND p.ready = 1) AS ready,
              (SELECT COUNT(*) FROM challenge_spectators s WHERE s.room_id = r.id) AS spectators
         FROM challenge_rooms r
         LEFT JOIN users u ON u.id = r.host_id
        WHERE r.status IN ('waiting', 'live')
        ORDER BY r.id DESC`
    );
    const queue = await q(
      `SELECT cq.server_key, cq.kind, cq.created_at, u.username,
              EXISTS(SELECT 1 FROM ranked_queue rq WHERE rq.user_id = cq.user_id) AS ranked_waiting
         FROM challenge_queue cq
         JOIN users u ON u.id = cq.user_id
        ORDER BY cq.server_key ASC, ranked_waiting DESC, cq.created_at ASC`
    );
    const matches = await q(
      `SELECT m.id, m.server_key, m.mode, m.status, m.started_at,
              (SELECT COUNT(*) FROM ranked_match_players p WHERE p.match_id = m.id) AS players
         FROM ranked_matches m
        WHERE m.status IN ('waiting','live')
        ORDER BY m.id DESC`
    );
    res.json({
      ok: true,
      data: {
        rooms: rooms.map((row) => ({
          id: Number(row.id),
          title: row.title,
          mode: row.mode,
          map: row.map,
          serverKey: row.server_key,
          status: row.status,
          host: row.host,
          maxPlayers: Number(row.max_players),
          players: Number(row.players),
          ready: Number(row.ready),
          spectators: Number(row.spectators),
          createdAt: row.created_at,
          startedAt: row.started_at,
          timeLimitSec: Number(row.time_limit_sec) || 900,
        })),
        queue: queue.map((row) => ({
          serverKey: row.server_key,
          username: row.username,
          kind: row.kind,
          priority: Number(row.ranked_waiting) === 1 ? 'ranked' : 'challenge',
          createdAt: row.created_at,
        })),
        matches: matches.map((row) => ({
          id: Number(row.id),
          serverKey: row.server_key,
          mode: row.mode,
          status: row.status,
          players: Number(row.players),
          startedAt: row.started_at,
        })),
        generatedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    next(err);
  }
});

/* ---------------- 举报与处罚（治理闭环） ---------------- */

router.get('/admin/reports', requireCapability('reports.view'), async (req, res, next) => {
  try {
    const data = await moderation.listReports({
      status: String(req.query.status || 'open').trim(),
      kind: String(req.query.kind || '').trim(),
      limit: req.query.limit,
      before: req.query.before,
    });
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/reports/:id', requireCapability('reports.view'), async (req, res, next) => {
  try {
    const report = await moderation.getReport(req.params.id);
    const history = await moderation.sanctionsFor(report.target.id, { limit: 10 });
    res.json({ ok: true, data: { report, history } });
  } catch (err) {
    next(err);
  }
});

const reportActionSchema = z.object({
  action: z.enum(['warn', 'mute', 'ban', 'dismiss']),
  days: z.union([z.literal(0), z.literal(1), z.literal(3), z.literal(7), z.literal(30)]).optional(),
  note: z.string().max(500).optional(),
});

/**
 * 处理举报。ops 可以处理被举报人是玩家 / 作者的工单；
 * 被举报人是运营、管理员或所有者时，只有管理员能处理。
 */
router.post('/admin/reports/:id/action', requireCapability('reports.action'), adminWriteLimiter, async (req, res, next) => {
  try {
    const body = reportActionSchema.parse(req.body || {});
    const report = await moderation.getReport(req.params.id);
    if (!canActOnRole(req.user.role, report.target.role)) {
      throw forbidden(
        req.user.role === 'ops' ? '运营只能处理玩家或作者被举报的工单' : '不能处理所有者被举报的工单'
      );
    }

    const data = await moderation.resolveReport({
      id: req.params.id,
      action: body.action,
      days: body.days,
      note: body.note,
      actor: req.user,
      req,
    });
    res.json({ ok: true, data });
  } catch (err) {
    if (err instanceof z.ZodError) return next(badRequest('处理参数不正确'));
    next(err);
  }
});

router.post('/admin/sanctions/:id/revoke', requireCapability('sanctions.revoke'), adminWriteLimiter, async (req, res, next) => {
  try {
    const data = await moderation.revokeSanction({ id: req.params.id, actor: req.user, req });
    res.json({ ok: true, data });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
