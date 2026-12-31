'use strict';

// 管理台（值班台）接口验收。
//
// 覆盖：能力矩阵与 ops / admin 边界、房间运维、玩家账号、资源审核、公告与版本、运维日志。
// 前提：数据库已启动并跑过 node scripts/migrate.js（含 060_admin_console.sql）。
// 用法：node --test test/admin-console.test.js

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, one, ping, close, getConnection } = require('../src/db');

// 平台设置是全局单例：并行跑时别的测试文件也在改公告 / 当前版本。
// 碰它的用例先拿一把命名锁互相排队，锁内的「写完再读」才是确定的。
async function withPlatformLock(fn) {
  const conn = await getConnection();
  try {
    const [[row]] = await conn.query("SELECT GET_LOCK('esf:test:platform-settings', 30) AS got");
    if (!row || Number(row.got) !== 1) throw new Error('拿不到平台设置测试锁');
    try {
      return await fn();
    } finally {
      await conn.query("SELECT RELEASE_LOCK('esf:test:platform-settings')").catch(() => {});
    }
  } finally {
    conn.release();
  }
}

const stamp = Date.now().toString(36);
const PASSWORD = 'ConsolePass_1';
const KEY_A = 'ta_' + stamp;
const KEY_B = 'tb_' + stamp;
const V1 = '99.0.' + ((Date.now() % 100000) + 1);
const V2 = '99.1.' + ((Date.now() % 100000) + 2);
const SETTING_KEYS = ['notice', 'maintenance', 'maintenance_text', 'release_latest_version', 'release_notes', 'release_download_url'];

const U = {};
let server;
let base;
let serverAId;
let serverBId;
let settingsBefore = [];

let matchM1;
let ticketT1;
let assetA1;
let assetA2;
let assetA3;

async function api(method, path, options) {
  const opts = options || {};
  const headers = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = 'Bearer ' + opts.token;
  const res = await fetch(base + path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  if (opts.raw) {
    const buffer = await res.arrayBuffer();
    return { status: res.status, bytes: new Uint8Array(buffer), text: new TextDecoder('utf-8').decode(buffer), headers: res.headers };
  }
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json };
}

function token32() {
  return crypto.randomBytes(16).toString('hex');
}

function roomOf(data, key) {
  return data.servers.find((item) => item.serverKey === key);
}

// 一律「先查主键、再按主键删」：按非索引列直接 DELETE 会全表扫描并锁住整张表，
// 并行跑的其他测试文件会被堵住。
async function purge(table, where, params) {
  const rows = await q('SELECT id FROM ' + table + ' WHERE ' + where, params);
  const rowIds = rows.map((row) => Number(row.id));
  if (!rowIds.length) return;
  await q('DELETE FROM ' + table + ' WHERE id IN (?)', [rowIds]).catch((err) => {
    console.error('[cleanup] ' + table + ': ' + err.message);
  });
}

// 上一次运行中途失败会留下本文件造的房间状态（服务器标识 ta_ / tb_ 开头）。
// 不清掉的话，平台级的计数（如滞留票据）会被上一次的残留带偏。
async function purgePreviousRooms() {
  const servers = await q("SELECT id, server_key FROM servers WHERE server_key LIKE 'ta\\_%' OR server_key LIKE 'tb\\_%'");
  if (!servers.length) return;
  const keys = servers.map((row) => row.server_key);
  const serverIds = servers.map((row) => Number(row.id));
  await purge('arena_tickets', 'server_key IN (?)', [keys]);
  await purge('ranked_matches', 'server_key IN (?)', [keys]);
  await purge('challenge_rooms', 'server_key IN (?)', [keys]);
  await purge('challenge_queue', 'server_key IN (?)', [keys]);
  await q('DELETE FROM server_status WHERE server_id IN (?)', [serverIds]).catch(() => {});
  await q('DELETE FROM servers WHERE id IN (?)', [serverIds]).catch(() => {});
}

async function makeUser(key, prefix, nick, role) {
  const username = prefix + '_' + stamp;
  const result = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, bcrypt.hashSync(PASSWORD, 4), nick + '_' + stamp, role]
  );
  U[key] = { id: Number(result.insertId), username, role, token: null };
  return U[key];
}

async function login(user) {
  const res = await api('POST', '/api/auth/login', { body: { username: user.username, password: PASSWORD } });
  assert.equal(res.status, 200, '登录失败: ' + JSON.stringify(res.body));
  user.token = res.body.data.accessToken;
}

async function seedMatch(options) {
  const status = options.status || 'waiting';
  const matchType = options.matchType || 'queue';
  const ageMin = options.ageMin || 0;
  const serverKey = options.serverKey || KEY_A;
  const startedAt = status === 'live' ? new Date(Date.now() - ageMin * 60000) : null;
  const result = await q(
    "INSERT INTO ranked_matches (mode, server_key, map, status, match_type, created_at, started_at) VALUES ('1v1', ?, 'de_dust2', ?, ?, (NOW() - INTERVAL ? MINUTE), ?)",
    [serverKey, status, matchType, ageMin, startedAt]
  );
  const matchId = Number(result.insertId);
  for (const player of options.players || []) {
    await q(
      'INSERT INTO ranked_match_players (match_id, user_id, team, slot, ready) VALUES (?, ?, ?, ?, ?)',
      [matchId, player.user.id, player.team, player.slot, player.ready ? 1 : 0]
    );
  }
  return matchId;
}

async function seedTicket(options) {
  const result = await q(
    'INSERT INTO arena_tickets (token, user_id, server_key, purpose, state, match_id) VALUES (?, ?, ?, ?, ?, ?)',
    [
      token32(),
      options.user.id,
      options.serverKey || KEY_A,
      options.purpose || 'queue',
      options.state || 'waiting',
      options.matchId || null,
    ]
  );
  return Number(result.insertId);
}

async function seedAsset(options) {
  const slug = options.slug;
  const version = options.version || '1.0.0';
  const status = options.status || 'pending';
  const kind = options.kind || 'model';
  const author = options.author || U.creator;
  const sha = 'a'.repeat(64);
  const result = await q(
    'INSERT INTO assets (kind, name, slug, version, target_path, file_name, stored_name, file_size, sha256, author_id, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [kind, options.name, slug, version, 'models/' + slug + '.mdl', slug + '.mdl', slug + '.mdl', 1024, sha, author.id, status]
  );
  const id = Number(result.insertId);
  await q(
    'INSERT INTO asset_versions (asset_id, version, changelog, total_size, file_count, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, version, '初始版本', 1024, 1, status, author.id]
  );
  await q(
    'INSERT INTO asset_files (asset_id, version, relative_path, stored_path, file_name, file_size, sha256, sort) VALUES (?, ?, ?, ?, ?, ?, ?, 0)',
    [id, version, 'models/' + slug + '.mdl', 'model/' + slug + '.mdl', slug + '.mdl', 1024, sha]
  );
  return id;
}

before(async () => {
  assert.ok(await ping(), '数据库不可用：请先 npm run db:start 并 npm run migrate');
  await purgePreviousRooms();

  settingsBefore = await q(
    'SELECT setting_key, setting_value FROM platform_settings WHERE setting_key IN (?)',
    [SETTING_KEYS]
  );

  await makeUser('owner', 'c_owner', '所有者', 'owner');
  await makeUser('admin', 'c_admin', '管理员', 'admin');
  await makeUser('ops', 'c_ops', '运营', 'ops');
  await makeUser('p1', 'c_p1', '玩家一', 'user');
  await makeUser('p2', 'c_p2', '玩家二', 'user');
  await makeUser('creator', 'c_creator', '作者', 'creator');

  serverAId = Number(
    (
      await q(
        "INSERT INTO servers (server_key, name, ip, port, mode, sort, enabled, is_match) VALUES (?, '值班台测试服A', '127.0.0.1', 27015, '1v1', 900, 1, 1)",
        [KEY_A]
      )
    ).insertId
  );
  serverBId = Number(
    (
      await q(
        "INSERT INTO servers (server_key, name, ip, port, mode, sort, enabled, is_match) VALUES (?, '值班台测试服B', '127.0.0.1', 27016, '1v1', 901, 0, 1)",
        [KEY_B]
      )
    ).insertId
  );
  await q(
    'INSERT INTO server_status (server_id, players, max_players, ping_ms, online, map, updated_at) VALUES (?, 2, 16, 12, 1, ?, NOW())',
    [serverAId, 'de_dust2']
  );
  await q(
    'INSERT INTO server_status (server_id, players, max_players, ping_ms, online, map, updated_at) VALUES (?, 0, 16, 0, 0, NULL, NOW())',
    [serverBId]
  );

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;

  for (const user of Object.values(U)) await login(user);
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));

  const ids = Object.values(U).map((user) => user.id);
  const keys = [KEY_A, KEY_B];
  const assetLike = 'c_' + stamp + '%';

  // 子表靠外键 ON DELETE CASCADE 跟着走（对局座位 / 竞猜 / 观战、约战座位、资源文件与版本等）
  await purge('ranked_matches', 'server_key IN (?)', [keys]);
  await purge('ranked_queue', 'user_id IN (?)', [ids]);
  await purge('arena_tickets', 'server_key IN (?)', [keys]);
  await purge('launch_tokens', 'user_id IN (?)', [ids]);
  await purge('challenge_rooms', 'host_id IN (?)', [ids]);
  await purge('challenge_queue', 'user_id IN (?)', [ids]);
  await q('DELETE FROM server_status WHERE server_id IN (?)', [[serverAId, serverBId]]).catch(() => {});
  await q('DELETE FROM servers WHERE id IN (?)', [[serverAId, serverBId]]).catch(() => {});

  await purge('moderation_sanctions', 'user_id IN (?)', [ids]);
  await purge('moderation_reports', 'target_user_id IN (?) OR reporter_id IN (?)', [ids, ids]);

  await purge('asset_collections', 'slug LIKE ?', [assetLike]);
  await purge('assets', 'slug LIKE ?', [assetLike]);

  await purge('releases', 'created_by IN (?)', [ids]);
  await purge('notice_history', 'actor_id IN (?)', [ids]);
  await purge('audit_logs', 'actor_id IN (?)', [ids]);
  await purge('coin_transactions', 'user_id IN (?)', [ids]);
  await q('DELETE FROM wallets WHERE user_id IN (?)', [ids]).catch(() => {});

  await withPlatformLock(async () => {
    const before = new Map(settingsBefore.map((row) => [row.setting_key, row.setting_value]));
    for (const key of SETTING_KEYS) {
      if (before.has(key)) {
        await q(
          'INSERT INTO platform_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
          [key, before.get(key)]
        ).catch(() => {});
      } else {
        await q('DELETE FROM platform_settings WHERE setting_key = ?', [key]).catch(() => {});
      }
    }
  });

  await q('DELETE FROM users WHERE id IN (?)', [ids]).catch(() => {});
  await close();
});

/* ---------------- 能力矩阵 ---------------- */

test('能力矩阵：ops / admin / owner 各拿到什么，玩家进不来', async () => {
  const ops = await api('GET', '/api/admin/capabilities', { token: U.ops.token });
  assert.equal(ops.status, 200);
  assert.equal(ops.body.data.role, 'ops');
  const opsCaps = new Set(ops.body.data.capabilities);

  const opsMust = [
    'console.access', 'overview.view', 'rooms.view', 'rooms.reset', 'rooms.kick', 'rooms.tickets.close',
    'rooms.match.cancel_waiting', 'servers.manage', 'users.view', 'users.detail', 'users.sanction', 'users.ban',
    'users.unban', 'users.kick', 'users.batch', 'reports.view', 'reports.action', 'assets.review',
    'assets.batch_review', 'assets.featured', 'assets.collections', 'assets.reviews.view', 'notices.edit',
    'notices.history', 'releases.view', 'logs.view', 'logs.export', 'events.view',
  ];
  const opsMustNot = [
    'rooms.match.void_live', 'ranked.settle', 'users.role', 'users.reset_password', 'users.security', 'users.delete',
    'sanctions.revoke', 'assets.collections.delete', 'releases.manage', 'releases.publish', 'updates.upload',
    'logs.security', 'ops.channel', 'ranks.manage', 'invites.manage', 'owner.transfer',
  ];
  for (const cap of opsMust) assert.ok(opsCaps.has(cap), 'ops 应有 ' + cap);
  for (const cap of opsMustNot) assert.ok(!opsCaps.has(cap), 'ops 不应有 ' + cap);
  assert.equal(ops.body.data.labels['rooms.reset'], '复位房间');
  assert.deepEqual(ops.body.data.limits.opsTargetRoles, ['user', 'creator']);

  const admin = await api('GET', '/api/admin/capabilities', { token: U.admin.token });
  const adminCaps = new Set(admin.body.data.capabilities);
  for (const cap of [
    'users.role', 'users.reset_password', 'users.security', 'rooms.match.void_live', 'sanctions.revoke',
    'releases.manage', 'releases.publish', 'updates.upload', 'logs.security', 'ops.channel', 'ranks.manage',
    'assets.collections.delete',
  ]) {
    assert.ok(adminCaps.has(cap), 'admin 应有 ' + cap);
  }
  for (const cap of ['users.delete', 'invites.manage', 'owner.transfer']) {
    assert.ok(!adminCaps.has(cap), 'admin 不应有 ' + cap);
  }

  const owner = await api('GET', '/api/admin/capabilities', { token: U.owner.token });
  const ownerCaps = new Set(owner.body.data.capabilities);
  for (const cap of ['users.delete', 'invites.manage', 'owner.transfer']) {
    assert.ok(ownerCaps.has(cap), 'owner 应有 ' + cap);
  }

  const player = await api('GET', '/api/admin/capabilities', { token: U.p1.token });
  assert.equal(player.status, 403);
  assert.match(player.body.message, /进入管理台/);
});

/* ---------------- 房间与服务器运维 ---------------- */

test('房态：A2S 实况与平台状态并排；没有平台状态时结论为正常', async () => {
  const res = await api('GET', '/api/admin/rooms', { token: U.ops.token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const data = res.body.data;
  assert.ok(data.thresholds.waitingStaleMin > 0);
  assert.ok(data.thresholds.a2sStaleSec > 0);

  const a = roomOf(data, KEY_A);
  assert.ok(a, '应包含测试服 A');
  assert.equal(a.a2s.online, true);
  assert.equal(a.a2s.players, 2);
  assert.equal(a.a2s.maxPlayers, 16);
  assert.equal(a.a2s.map, 'de_dust2');
  assert.equal(a.platform.matches.length, 0);
  assert.equal(a.platform.tickets.total, 0);
  assert.equal(a.platform.tickets.spectatorLimit, 4);
  assert.equal(a.platform.tickets.queueLimit, 6);
  assert.equal(a.verdict.level, 'ok');
  assert.equal(a.actions.canReset, false);

  const b = roomOf(data, KEY_B);
  assert.equal(b.a2s.online, false);
  assert.equal(b.verdict.level, 'ok');

  const denied = await api('GET', '/api/admin/rooms', { token: U.p1.token });
  assert.equal(denied.status, 403);
});

test('房态：擂台局在等开赛时给出提醒，对局 / 票据 / 竞猜 / 排队都看得到', async () => {
  matchM1 = await seedMatch({
    status: 'waiting',
    matchType: 'arena',
    players: [
      { user: U.p1, team: 'a', slot: 0, ready: true },
      { user: U.p2, team: 'b', slot: 0, ready: false },
    ],
  });
  ticketT1 = await seedTicket({ user: U.p1, state: 'waiting', matchId: matchM1 });

  const fresh = await api('GET', '/api/admin/rooms', { token: U.ops.token });
  assert.ok(
    !roomOf(fresh.body.data, KEY_A).verdict.issues.some((issue) => issue.code === 'ARENA_WAITING'),
    '刚开出的擂台局还在等准备，不提醒'
  );
  await q('UPDATE ranked_matches SET created_at = (NOW() - INTERVAL 3 MINUTE) WHERE id = ?', [matchM1]);

  await q('INSERT INTO ranked_bets (match_id, user_id, team, amount) VALUES (?, ?, ?, ?)', [matchM1, U.creator.id, 'a', 30]);
  await q('INSERT INTO ranked_queue (user_id, mode, rating, matched_match_id) VALUES (?, ?, ?, ?)', [U.p2.id, '1v1', 1000, matchM1]);
  await q('INSERT INTO ranked_spectators (match_id, user_id) VALUES (?, ?)', [matchM1, U.creator.id]);
  await q('INSERT INTO wallets (user_id, coins) VALUES (?, ?) ON DUPLICATE KEY UPDATE coins = VALUES(coins)', [U.creator.id, 100]);

  const res = await api('GET', '/api/admin/rooms', { token: U.ops.token });
  const a = roomOf(res.body.data, KEY_A);
  const match = a.platform.matches.find((item) => item.id === matchM1);
  assert.ok(match);
  assert.equal(match.status, 'waiting');
  assert.equal(match.matchType, 'arena');
  assert.equal(match.players.length, 2);
  assert.equal(match.readyCount, 1);
  assert.equal(match.betCount, 1);
  assert.equal(match.betUnsettled, 1);
  assert.equal(match.poolTotal, 30);
  assert.equal(match.spectatorCount, 1);

  assert.equal(a.platform.tickets.total, 1);
  assert.equal(a.platform.tickets.counts.waiting, 1);
  assert.equal(a.platform.tickets.list[0].id, ticketT1);
  assert.equal(a.platform.tickets.list[0].matchId, matchM1);
  assert.equal(a.platform.rankedQueue.length, 1);
  assert.equal(a.platform.rankedQueue[0].userId, U.p2.id);

  assert.ok(a.verdict.issues.some((issue) => issue.code === 'ARENA_WAITING' && issue.matchId === matchM1));
  assert.equal(a.actions.canReset, true);
  assert.equal(a.actions.resetNeedsAdmin, false);
});

test('等待过久判为异常；ops 取消等待中的对局：退竞猜、清排队、清观战、关票据', async () => {
  await q('UPDATE ranked_matches SET created_at = (NOW() - INTERVAL 25 MINUTE) WHERE id = ?', [matchM1]);

  const before = await api('GET', '/api/admin/rooms', { token: U.ops.token });
  const a = roomOf(before.body.data, KEY_A);
  assert.equal(a.verdict.level, 'bad');
  assert.ok(a.verdict.issues.some((issue) => issue.code === 'WAITING_TOO_LONG' && issue.matchId === matchM1));

  const cancelled = await api('POST', '/api/admin/matches/' + matchM1 + '/cancel', {
    token: U.ops.token,
    body: { reason: '测试取消' },
  });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal(cancelled.body.data.previousStatus, 'waiting');
  assert.equal(cancelled.body.data.players, 2);
  assert.equal(cancelled.body.data.betsRefunded, 1);
  assert.equal(cancelled.body.data.refundAmount, 30);
  assert.equal(cancelled.body.data.ticketsClosed, 1);

  const match = await one('SELECT status, finished_at FROM ranked_matches WHERE id = ?', [matchM1]);
  assert.equal(match.status, 'cancelled');
  assert.ok(match.finished_at);

  const wallet = await one('SELECT coins FROM wallets WHERE user_id = ?', [U.creator.id]);
  assert.equal(Number(wallet.coins), 130);
  const bet = await one('SELECT settled, payout FROM ranked_bets WHERE match_id = ?', [matchM1]);
  assert.equal(Number(bet.settled), 1);
  assert.equal(Number(bet.payout), 30);
  const refund = await one("SELECT COUNT(*) AS c FROM coin_transactions WHERE user_id = ? AND reason = 'ranked_refund'", [U.creator.id]);
  assert.equal(Number(refund.c), 1);

  const ticket = await one('SELECT state FROM arena_tickets WHERE id = ?', [ticketT1]);
  assert.equal(ticket.state, 'closed');
  const queue = await q('SELECT id FROM ranked_queue WHERE user_id = ? OR matched_match_id = ?', [U.p2.id, matchM1]);
  assert.equal(queue.length, 0);
  const spectators = await q('SELECT user_id FROM ranked_spectators WHERE match_id = ?', [matchM1]);
  assert.equal(spectators.length, 0);

  const log = await one("SELECT actor_name FROM audit_logs WHERE action = 'room.match.cancel' AND target_id = ? ORDER BY id DESC LIMIT 1", [matchM1]);
  assert.equal(log.actor_name, U.ops.username);

  const after = await api('GET', '/api/admin/rooms', { token: U.ops.token });
  const aAfter = roomOf(after.body.data, KEY_A);
  assert.equal(aAfter.platform.matches.length, 0);
  assert.equal(aAfter.platform.tickets.total, 0);
  assert.equal(aAfter.platform.rankedQueue.length, 0);
  assert.equal(aAfter.verdict.level, 'ok');

  const again = await api('POST', '/api/admin/matches/' + matchM1 + '/cancel', { token: U.ops.token, body: {} });
  assert.equal(again.status, 409);
});

test('进行中的对局：服务器 0 人判为异常；ops 不能作废，admin 可以', async () => {
  const liveId = await seedMatch({
    status: 'live',
    ageMin: 10,
    players: [
      { user: U.p1, team: 'a', slot: 0, ready: true },
      { user: U.p2, team: 'b', slot: 0, ready: true },
    ],
  });
  await q('UPDATE server_status SET players = 0, updated_at = NOW() WHERE server_id = ?', [serverAId]);

  const rooms = await api('GET', '/api/admin/rooms', { token: U.ops.token });
  const a = roomOf(rooms.body.data, KEY_A);
  assert.equal(a.verdict.level, 'bad');
  assert.ok(a.verdict.issues.some((issue) => issue.code === 'LIVE_BUT_EMPTY' && issue.matchId === liveId));
  assert.equal(a.actions.resetNeedsAdmin, true);

  const opsTry = await api('POST', '/api/admin/matches/' + liveId + '/cancel', {
    token: U.ops.token,
    body: { reason: 'ops 尝试' },
  });
  assert.equal(opsTry.status, 403);
  assert.match(opsTry.body.message, /只有管理员可以作废/);

  const adminTry = await api('POST', '/api/admin/matches/' + liveId + '/cancel', {
    token: U.admin.token,
    body: { reason: 'admin 作废' },
  });
  assert.equal(adminTry.status, 200, JSON.stringify(adminTry.body));
  assert.equal(adminTry.body.data.previousStatus, 'live');

  const match = await one('SELECT status FROM ranked_matches WHERE id = ?', [liveId]);
  assert.equal(match.status, 'cancelled');

  await q('UPDATE server_status SET players = 2, updated_at = NOW() WHERE server_id = ?', [serverAId]);
});

test('清票：离线服挂着票据判为异常；必须带筛选条件，关完结论恢复正常', async () => {
  await seedTicket({ user: U.p1, state: 'waiting', serverKey: KEY_B });
  await seedTicket({ user: U.p2, state: 'queued', serverKey: KEY_B });
  await seedTicket({ user: U.creator, state: 'spectating', purpose: 'spectate', serverKey: KEY_B });

  const rooms = await api('GET', '/api/admin/rooms', { token: U.ops.token });
  const b = roomOf(rooms.body.data, KEY_B);
  assert.equal(b.verdict.level, 'bad');
  assert.ok(b.verdict.issues.some((issue) => issue.code === 'OFFLINE_WITH_STATE'));
  // 排队与观战票据找不到对应的对局：孤儿票据。waiting 且没挂对局的是正常单人等对手，不算。
  assert.ok(b.verdict.issues.some((issue) => issue.code === 'TICKETS_ORPHANED'));
  assert.equal(b.platform.tickets.orphaned, 2);
  assert.equal(b.platform.tickets.staleCount, 3);
  assert.equal(b.platform.tickets.total, 3);
  assert.equal(b.platform.tickets.counts.queued, 1);
  assert.equal(b.platform.tickets.counts.spectating, 1);

  const noFilter = await api('POST', '/api/admin/tickets/close', { token: U.ops.token, body: { reason: '误触测试' } });
  assert.equal(noFilter.status, 400);
  assert.match(noFilter.body.message, /至少要指定/);

  const closed = await api('POST', '/api/admin/tickets/close', {
    token: U.ops.token,
    body: { serverKey: KEY_B, reason: '测试清票' },
  });
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  assert.equal(closed.body.data.closed, 3);
  assert.equal(closed.body.data.tickets.length, 3);

  const states = await q('SELECT state FROM arena_tickets WHERE server_key = ?', [KEY_B]);
  assert.ok(states.every((row) => row.state === 'closed'));

  const after = await api('GET', '/api/admin/rooms', { token: U.ops.token });
  assert.equal(roomOf(after.body.data, KEY_B).verdict.level, 'ok');

  const extra = await seedTicket({ user: U.p1, state: 'in_server', purpose: 'join', serverKey: KEY_B });
  const byId = await api('POST', '/api/admin/tickets/close', { token: U.ops.token, body: { ticketIds: [extra] } });
  assert.equal(byId.body.data.closed, 1);

  const log = await one("SELECT actor_name FROM audit_logs WHERE action = 'room.ticket.close' ORDER BY id DESC LIMIT 1");
  assert.equal(log.actor_name, U.ops.username);
});

test('票据对账：挂在进行中对局上的票与在服票不算滞留；滞留票可以一键清理', async () => {
  const baseline = await api('GET', '/api/admin/overview', { token: U.ops.token });
  const matchId = await seedMatch({
    status: 'live',
    ageMin: 45,
    players: [
      { user: U.p1, team: 'a', slot: 0, ready: true },
      { user: U.p2, team: 'b', slot: 0, ready: true },
    ],
  });
  const tied = await seedTicket({ user: U.p1, state: 'in_server', matchId });
  const queued = await seedTicket({ user: U.p2, state: 'queued', matchId });
  // 房间状态修复上线后的写法：观战票不再写 match_id，但所在服务器正有对局在进行
  const spectator = await seedTicket({ user: U.ops, state: 'spectating', purpose: 'spectate' });
  const stuck = await seedTicket({ user: U.creator, state: 'waiting', purpose: 'join' });
  await q('UPDATE arena_tickets SET created_at = (NOW() - INTERVAL 45 MINUTE) WHERE id IN (?, ?, ?, ?)', [tied, queued, spectator, stuck]);

  const rooms = await api('GET', '/api/admin/rooms', { token: U.ops.token });
  const a = roomOf(rooms.body.data, KEY_A);
  assert.equal(a.platform.tickets.total, 4);
  assert.equal(a.platform.tickets.staleCount, 1);
  assert.equal(a.platform.tickets.orphaned, 0);
  assert.ok(a.verdict.issues.some((issue) => issue.code === 'TICKETS_TOO_OLD'));
  assert.ok(!a.verdict.issues.some((issue) => issue.code === 'TICKETS_ORPHANED'));

  // 平台级计数只看增量：别的测试文件可能留下自己的滞留票据
  const overview = await api('GET', '/api/admin/overview', { token: U.ops.token });
  assert.equal(overview.body.data.rooms.staleTickets, baseline.body.data.rooms.staleTickets + 1);

  const cleaned = await api('POST', '/api/admin/tickets/close', {
    token: U.ops.token,
    body: { serverKey: KEY_A, staleOnly: true, reason: '清理滞留票据' },
  });
  assert.equal(cleaned.status, 200, JSON.stringify(cleaned.body));
  assert.equal(cleaned.body.data.closed, 1);
  assert.deepEqual(cleaned.body.data.tickets, [stuck]);

  const rows = await q('SELECT id, state FROM arena_tickets WHERE id IN (?, ?, ?, ?)', [tied, queued, spectator, stuck]);
  const stateOf = (id) => rows.find((row) => Number(row.id) === id).state;
  assert.equal(stateOf(tied), 'in_server');
  assert.equal(stateOf(queued), 'queued');
  assert.equal(stateOf(spectator), 'spectating');
  assert.equal(stateOf(stuck), 'closed');

  const after = await api('GET', '/api/admin/rooms', { token: U.ops.token });
  assert.equal(roomOf(after.body.data, KEY_A).platform.tickets.staleCount, 0);

  // 清掉本用例造的行（按主键删，不锁整表）
  await q('DELETE FROM arena_tickets WHERE id IN (?, ?, ?, ?)', [tied, queued, spectator, stuck]);
  await q('DELETE FROM ranked_match_players WHERE match_id = ?', [matchId]);
  await q('DELETE FROM ranked_matches WHERE id = ?', [matchId]);
});

test('复位房间：必须输入服务器标识确认；没有进行中的对局时 ops 就能复位', async () => {
  const matchId = await seedMatch({ status: 'waiting', players: [{ user: U.p1, team: 'a', slot: 0, ready: true }] });
  await seedTicket({ user: U.p2, state: 'queued' });
  // 挂在对局上的票据由「作废对局」那一步关掉，复位结果里也要算进 ticketsClosed
  await seedTicket({ user: U.p1, state: 'waiting', matchId });
  await q('INSERT INTO ranked_queue (user_id, mode, rating, matched_match_id) VALUES (?, ?, ?, ?)', [U.p1.id, '1v1', 1000, matchId]);
  const roomId = Number(
    (
      await q(
        "INSERT INTO challenge_rooms (host_id, title, mode, map, server_key, status, max_players) VALUES (?, ?, '1v1', 'de_dust2', ?, 'waiting', 2)",
        [U.p2.id, '复位测试房', KEY_A]
      )
    ).insertId
  );
  await q("INSERT INTO challenge_queue (server_key, user_id, kind) VALUES (?, ?, 'challenge')", [KEY_A, U.creator.id]);

  const rooms = await api('GET', '/api/admin/rooms', { token: U.ops.token });
  const a = roomOf(rooms.body.data, KEY_A);
  assert.equal(a.platform.challengeRooms.length, 1);
  assert.equal(a.platform.challengeQueue.length, 1);
  assert.equal(a.actions.canReset, true);
  assert.equal(a.actions.resetNeedsAdmin, false);

  const wrong = await api('POST', '/api/admin/rooms/' + KEY_A + '/reset', {
    token: U.ops.token,
    body: { confirm: 'wrong-key' },
  });
  assert.equal(wrong.status, 400);
  assert.match(wrong.body.message, /输入服务器标识确认/);

  const reset = await api('POST', '/api/admin/rooms/' + KEY_A + '/reset', {
    token: U.ops.token,
    body: { confirm: KEY_A, reason: '测试复位' },
  });
  assert.equal(reset.status, 200, JSON.stringify(reset.body));
  assert.equal(reset.body.data.matchesCancelled, 1);
  assert.equal(reset.body.data.ticketsClosed, 2);
  assert.equal(reset.body.data.challengeRoomsClosed, 1);
  assert.equal(reset.body.data.challengeQueueCleared, 1);
  // 排位排队行在作废对局时已经一并清掉，这里计数为 0
  assert.equal(reset.body.data.rankedQueueCleared, 0);

  const match = await one('SELECT status FROM ranked_matches WHERE id = ?', [matchId]);
  assert.equal(match.status, 'cancelled');
  const room = await one('SELECT status, closed_at FROM challenge_rooms WHERE id = ?', [roomId]);
  assert.equal(room.status, 'closed');
  assert.ok(room.closed_at);
  const queue = await q('SELECT id FROM challenge_queue WHERE server_key = ?', [KEY_A]);
  assert.equal(queue.length, 0);

  const after = await api('GET', '/api/admin/rooms', { token: U.ops.token });
  const aAfter = roomOf(after.body.data, KEY_A);
  assert.equal(aAfter.platform.matches.length, 0);
  assert.equal(aAfter.platform.tickets.total, 0);
  assert.equal(aAfter.platform.challengeRooms.length, 0);
  assert.equal(aAfter.verdict.level, 'ok');
  assert.equal(aAfter.actions.canReset, false);
});

test('复位房间：有进行中的约战时 ops 被拒，admin 可以', async () => {
  const roomId = Number(
    (
      await q(
        "INSERT INTO challenge_rooms (host_id, title, mode, map, server_key, status, max_players, started_at) VALUES (?, ?, '1v1', 'de_dust2', ?, 'live', 2, NOW())",
        [U.p1.id, '进行中的约战', KEY_A]
      )
    ).insertId
  );

  const rooms = await api('GET', '/api/admin/rooms', { token: U.ops.token });
  const a = roomOf(rooms.body.data, KEY_A);
  assert.equal(a.actions.resetNeedsAdmin, true);

  const opsTry = await api('POST', '/api/admin/rooms/' + KEY_A + '/reset', { token: U.ops.token, body: { confirm: KEY_A } });
  assert.equal(opsTry.status, 403);
  assert.match(opsTry.body.message, /需要管理员/);

  const adminReset = await api('POST', '/api/admin/rooms/' + KEY_A + '/reset', {
    token: U.admin.token,
    body: { confirm: KEY_A, reason: '管理员复位' },
  });
  assert.equal(adminReset.status, 200, JSON.stringify(adminReset.body));
  assert.equal(adminReset.body.data.challengeRoomsClosed, 1);

  const room = await one('SELECT status FROM challenge_rooms WHERE id = ?', [roomId]);
  assert.equal(room.status, 'closed');
});

test('踢人：关掉他在本服的票据并作废进服凭证（含换图重连窗口），不影响别的服', async () => {
  const ticketId = await seedTicket({ user: U.p1, state: 'in_server', purpose: 'join' });
  const tokenA = token32();
  const tokenB = token32();
  await q(
    "INSERT INTO launch_tokens (token, user_id, server_key, purpose, expires_at, used_at, authorized_until) VALUES (?, ?, ?, 'join', (NOW() + INTERVAL 5 MINUTE), NOW(), (NOW() + INTERVAL 12 HOUR))",
    [tokenA, U.p1.id, KEY_A]
  );
  await q(
    "INSERT INTO launch_tokens (token, user_id, server_key, purpose, expires_at) VALUES (?, ?, ?, 'join', (NOW() + INTERVAL 5 MINUTE))",
    [tokenB, U.p1.id, KEY_B]
  );

  const kick = await api('POST', '/api/admin/rooms/' + KEY_A + '/kick', {
    token: U.ops.token,
    body: { userId: U.p1.id, reason: '测试踢人' },
  });
  assert.equal(kick.status, 200, JSON.stringify(kick.body));
  assert.equal(kick.body.data.ticketsClosed, 1);
  assert.equal(kick.body.data.tokensRevoked, 1);

  const ticket = await one('SELECT state FROM arena_tickets WHERE id = ?', [ticketId]);
  assert.equal(ticket.state, 'closed');

  const a = await one(
    'SELECT (expires_at <= NOW()) AS expired, (authorized_until <= NOW()) AS windowClosed FROM launch_tokens WHERE token = ?',
    [tokenA]
  );
  assert.equal(Number(a.expired), 1);
  assert.equal(Number(a.windowClosed), 1);

  const b = await one('SELECT (expires_at > NOW()) AS valid FROM launch_tokens WHERE token = ?', [tokenB]);
  assert.equal(Number(b.valid), 1);

  const missing = await api('POST', '/api/admin/rooms/' + KEY_A + '/kick', { token: U.ops.token, body: { userId: 99999999 } });
  assert.equal(missing.status, 404);
});

/* ---------------- 玩家与账号 ---------------- */

test('玩家列表：分页、搜索、排序，旧的 limit / offset 仍然可用', async () => {
  // 昵称里带上本次运行的标记，避免和库里已有的账号（本地造数）撞词
  const search = await api('GET', '/api/admin/users?q=' + encodeURIComponent('玩家一_' + stamp) + '&page=1&pageSize=2', { token: U.ops.token });
  assert.equal(search.status, 200);
  assert.equal(search.body.data.total, 1);
  assert.equal(search.body.data.users[0].id, U.p1.id);
  assert.equal(search.body.data.page, 1);
  assert.equal(search.body.data.pageSize, 2);
  assert.equal(search.body.data.pageCount, 1);

  const byId = await api('GET', '/api/admin/users?q=' + U.p2.id, { token: U.ops.token });
  assert.equal(byId.body.data.total, 1);

  const page1 = await api('GET', '/api/admin/users?page=1&pageSize=3&sort=id&order=asc', { token: U.ops.token });
  assert.equal(page1.body.data.users.length, 3);
  assert.ok(page1.body.data.total >= 6);
  assert.equal(page1.body.data.pageCount, Math.ceil(page1.body.data.total / 3));
  assert.ok(page1.body.data.users[0].id < page1.body.data.users[1].id);

  const page2 = await api('GET', '/api/admin/users?page=2&pageSize=3&sort=id&order=asc', { token: U.ops.token });
  assert.equal(page2.body.data.page, 2);
  assert.ok(page2.body.data.users[0].id > page1.body.data.users[2].id);

  const byRole = await api('GET', '/api/admin/users?sort=role&order=asc&pageSize=100', { token: U.ops.token });
  assert.equal(byRole.body.data.users[0].role, 'owner');
  assert.equal(byRole.body.data.users[byRole.body.data.users.length - 1].role, 'user');

  const opsOnly = await api('GET', '/api/admin/users?role=ops&pageSize=100', { token: U.ops.token });
  assert.ok(opsOnly.body.data.users.length >= 1);
  assert.ok(opsOnly.body.data.users.every((user) => user.role === 'ops'));

  const banned = await api('GET', '/api/admin/users?status=banned&pageSize=100', { token: U.ops.token });
  assert.ok(banned.body.data.users.every((user) => user.status === 'banned'));

  const legacy = await api('GET', '/api/admin/users?limit=2&offset=2', { token: U.ops.token });
  assert.equal(legacy.body.data.users.length, 2);
  assert.equal(legacy.body.data.page, 2);
});

test('玩家详情：一次聚合；ops 看得到处置信息，看不到账号安全信息', async () => {
  await q('UPDATE users SET email = ?, email_verified_at = NOW(), failed_login_count = 3 WHERE id = ?', ['p1@example.com', U.p1.id]);
  const liveTicket = await seedTicket({ user: U.p1, state: 'waiting' });

  const opsView = await api('GET', '/api/admin/users/' + U.p1.id, { token: U.ops.token });
  assert.equal(opsView.status, 200, JSON.stringify(opsView.body));
  const detail = opsView.body.data;
  assert.equal(detail.user.id, U.p1.id);
  assert.equal(detail.user.email, 'p***@example.com');
  assert.equal(detail.viewerCanSeeSecurity, false);
  assert.equal(detail.user.failedLoginCount, undefined);
  assert.equal(detail.user.tokenVersion, undefined);
  assert.ok(Array.isArray(detail.matches));
  assert.ok(Array.isArray(detail.tickets));
  assert.ok(Array.isArray(detail.sessions));
  assert.ok(Array.isArray(detail.tokens));
  assert.ok(Array.isArray(detail.assets));
  assert.ok(Array.isArray(detail.reports));
  assert.ok(Array.isArray(detail.audit));
  assert.ok(detail.sanctions && Array.isArray(detail.sanctions.active) && Array.isArray(detail.sanctions.history));
  assert.ok(detail.stats && typeof detail.stats.coins === 'number');
  assert.ok(detail.tickets.some((ticket) => ticket.id === liveTicket));

  const adminView = await api('GET', '/api/admin/users/' + U.p1.id, { token: U.admin.token });
  assert.equal(adminView.body.data.user.email, 'p1@example.com');
  assert.equal(adminView.body.data.user.failedLoginCount, 3);
  assert.equal(adminView.body.data.viewerCanSeeSecurity, true);

  const missing = await api('GET', '/api/admin/users/99999999', { token: U.admin.token });
  assert.equal(missing.status, 404);

  await api('POST', '/api/admin/tickets/close', { token: U.ops.token, body: { ticketIds: [liveTicket] } });
});

test('改角色与封禁：ops 不能改角色、不能碰管理员；admin 改角色后旧 JWT 失效', async () => {
  const opsRole = await api('PATCH', '/api/admin/users/' + U.p1.id, { token: U.ops.token, body: { role: 'creator' } });
  assert.equal(opsRole.status, 403);
  assert.match(opsRole.body.message, /只有管理员可以调整权限/);

  const opsOnAdmin = await api('PATCH', '/api/admin/users/' + U.admin.id, { token: U.ops.token, body: { status: 'banned' } });
  assert.equal(opsOnAdmin.status, 403);
  assert.match(opsOnAdmin.body.message, /运营只能处理玩家或作者账号/);

  const onOwner = await api('PATCH', '/api/admin/users/' + U.owner.id, { token: U.admin.token, body: { status: 'banned' } });
  assert.equal(onOwner.status, 403);
  assert.match(onOwner.body.message, /不能修改所有者/);

  const self = await api('PATCH', '/api/admin/users/' + U.admin.id, { token: U.admin.token, body: { role: 'ops' } });
  assert.equal(self.status, 400);
  assert.match(self.body.message, /不能修改自己的权限或状态/);

  const before = await one('SELECT token_version FROM users WHERE id = ?', [U.p1.id]);
  const ok = await api('PATCH', '/api/admin/users/' + U.p1.id, {
    token: U.admin.token,
    body: { role: 'creator', reason: '测试改角色' },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.data.user.role, 'creator');
  const after = await one('SELECT role, token_version FROM users WHERE id = ?', [U.p1.id]);
  assert.equal(after.role, 'creator');
  assert.equal(Number(after.token_version), Number(before.token_version) + 1);

  const ban = await api('PATCH', '/api/admin/users/' + U.p2.id, { token: U.ops.token, body: { status: 'banned', reason: '测试封禁' } });
  assert.equal(ban.status, 200);
  const banned = await one('SELECT status FROM users WHERE id = ?', [U.p2.id]);
  assert.equal(banned.status, 'banned');

  const unban = await api('PATCH', '/api/admin/users/' + U.p2.id, { token: U.ops.token, body: { status: 'active' } });
  assert.equal(unban.status, 200);
  const active = await one('SELECT status FROM users WHERE id = ?', [U.p2.id]);
  assert.equal(active.status, 'active');
});

test('批量处置：逐个校验、逐个返回；解封会一并撤销还生效的封禁处罚', async () => {
  const warn = await api('POST', '/api/admin/users/batch', {
    token: U.ops.token,
    body: { userIds: [U.p1.id, U.p2.id, U.admin.id, 99999999], action: 'warn', reason: '批量测试' },
  });
  assert.equal(warn.status, 200, JSON.stringify(warn.body));
  assert.equal(warn.body.data.total, 4);
  assert.equal(warn.body.data.ok, 2);
  assert.equal(warn.body.data.failed, 2);
  const byId = new Map(warn.body.data.results.map((item) => [item.id, item]));
  assert.equal(byId.get(U.p1.id).ok, true);
  assert.equal(byId.get(U.p2.id).ok, true);
  assert.equal(byId.get(U.admin.id).ok, false);
  assert.match(byId.get(U.admin.id).error, /运营只能处置玩家或作者账号/);
  assert.equal(byId.get(99999999).error, '账号不存在');

  const opsRole = await api('POST', '/api/admin/users/batch', {
    token: U.ops.token,
    body: { userIds: [U.p2.id], action: 'role', role: 'creator' },
  });
  assert.equal(opsRole.body.data.ok, 0);
  assert.match(opsRole.body.data.results[0].error, /只有管理员可以调整角色/);

  const adminRole = await api('POST', '/api/admin/users/batch', {
    token: U.admin.token,
    body: { userIds: [U.p2.id], action: 'role', role: 'creator', reason: '批量提作者' },
  });
  assert.equal(adminRole.body.data.ok, 1);
  const p2 = await one('SELECT role FROM users WHERE id = ?', [U.p2.id]);
  assert.equal(p2.role, 'creator');

  const ban = await api('POST', '/api/admin/users/batch', {
    token: U.ops.token,
    body: { userIds: [U.p1.id, U.p2.id], action: 'ban', days: 1, reason: '批量封禁' },
  });
  assert.equal(ban.body.data.ok, 2);
  const activeBans = await q(
    'SELECT id FROM moderation_sanctions WHERE user_id IN (?) AND kind = ? AND revoked_at IS NULL AND expires_at > NOW()',
    [[U.p1.id, U.p2.id], 'ban']
  );
  assert.equal(activeBans.length, 2);

  const unban = await api('POST', '/api/admin/users/batch', {
    token: U.ops.token,
    body: { userIds: [U.p1.id, U.p2.id], action: 'unban', reason: '批量解封' },
  });
  assert.equal(unban.body.data.ok, 2);
  assert.equal(unban.body.data.results[0].sanctionsRevoked, 1);
  const left = await q(
    'SELECT id FROM moderation_sanctions WHERE user_id IN (?) AND kind = ? AND revoked_at IS NULL AND expires_at > NOW()',
    [[U.p1.id, U.p2.id], 'ban']
  );
  assert.equal(left.length, 0);

  const unknown = await api('POST', '/api/admin/users/batch', { token: U.ops.token, body: { userIds: [U.p1.id], action: 'explode' } });
  assert.equal(unknown.status, 400);
});

test('举报处理：ops 可以处理玩家 / 作者被举报的工单，管理员被举报的只有 admin 能处理', async () => {
  const report1 = Number(
    (
      await q(
        "INSERT INTO moderation_reports (kind, target_user_id, reporter_id, reason, body_snapshot) VALUES ('chat', ?, ?, '辱骂', '测试快照')",
        [U.p1.id, U.creator.id]
      )
    ).insertId
  );
  const opsAction = await api('POST', '/api/admin/reports/' + report1 + '/action', {
    token: U.ops.token,
    body: { action: 'warn', note: 'ops 处理' },
  });
  assert.equal(opsAction.status, 200, JSON.stringify(opsAction.body));
  assert.equal(opsAction.body.data.status, 'resolved');

  const report2 = Number(
    (
      await q(
        "INSERT INTO moderation_reports (kind, target_user_id, reporter_id, reason, body_snapshot) VALUES ('chat', ?, ?, '测试', '测试快照二')",
        [U.admin.id, U.creator.id]
      )
    ).insertId
  );
  const opsDenied = await api('POST', '/api/admin/reports/' + report2 + '/action', { token: U.ops.token, body: { action: 'dismiss' } });
  assert.equal(opsDenied.status, 403);
  assert.match(opsDenied.body.message, /运营只能处理玩家或作者被举报的工单/);

  const adminOk = await api('POST', '/api/admin/reports/' + report2 + '/action', {
    token: U.admin.token,
    body: { action: 'dismiss', note: '管理员处理' },
  });
  assert.equal(adminOk.status, 200, JSON.stringify(adminOk.body));

  const sanction = await one('SELECT id FROM moderation_sanctions WHERE user_id = ? ORDER BY id DESC LIMIT 1', [U.p1.id]);
  const opsRevoke = await api('POST', '/api/admin/sanctions/' + sanction.id + '/revoke', { token: U.ops.token });
  assert.equal(opsRevoke.status, 403);
  const adminRevoke = await api('POST', '/api/admin/sanctions/' + sanction.id + '/revoke', { token: U.admin.token });
  assert.equal(adminRevoke.status, 200);
});

/* ---------------- 资源审核 ---------------- */

test('资源审核队列：分页与搜索；批量审核逐个返回结果', async () => {
  assetA1 = await seedAsset({ slug: 'c_' + stamp + '_1', status: 'pending', name: '待审模型一' });
  assetA2 = await seedAsset({ slug: 'c_' + stamp + '_2', status: 'pending', name: '待审模型二' });
  assetA3 = await seedAsset({ slug: 'c_' + stamp + '_3', status: 'approved', name: '已通过模型' });

  const queue = await api(
    'GET',
    '/api/admin/assets/queue?status=pending&q=' + encodeURIComponent('待审模型') + '&page=1&pageSize=1',
    { token: U.ops.token }
  );
  assert.equal(queue.status, 200);
  assert.equal(queue.body.data.total, 2);
  assert.equal(queue.body.data.assets.length, 1);
  assert.equal(queue.body.data.pageCount, 2);
  assert.ok(queue.body.data.counts.pending >= 2);

  const detail = await api('GET', '/api/admin/assets/queue/' + assetA1, { token: U.ops.token });
  assert.equal(detail.status, 200);
  assert.equal(detail.body.data.asset.id, assetA1);
  assert.equal(detail.body.data.versions.length, 1);
  assert.equal(detail.body.data.files.length, 1);
  assert.ok(Array.isArray(detail.body.data.reports));

  const batch = await api('POST', '/api/admin/assets/batch-review', {
    token: U.ops.token,
    body: { assetIds: [assetA1, assetA2, assetA3, 99999999], status: 'approved', note: '批量通过' },
  });
  assert.equal(batch.status, 200, JSON.stringify(batch.body));
  assert.equal(batch.body.data.ok, 2);
  assert.equal(batch.body.data.failed, 2);
  const byId = new Map(batch.body.data.results.map((item) => [item.id, item]));
  assert.equal(byId.get(assetA1).ok, true);
  assert.match(byId.get(assetA3).error, /不是待审/);
  assert.equal(byId.get(99999999).error, '资源不存在');

  const row = await one('SELECT status, review_note, reviewed_by FROM assets WHERE id = ?', [assetA1]);
  assert.equal(row.status, 'approved');
  assert.equal(row.review_note, '批量通过');
  assert.equal(Number(row.reviewed_by), U.ops.id);

  const noNote = await api('POST', '/api/admin/assets/batch-review', {
    token: U.ops.token,
    body: { assetIds: [assetA1], status: 'rejected' },
  });
  assert.equal(noNote.status, 400, JSON.stringify(noNote.body));
  assert.match(noNote.body.message, /驳回需要写理由/);

  const again = await api('POST', '/api/admin/assets/batch-review', {
    token: U.ops.token,
    body: { assetIds: [assetA1], status: 'rejected', note: '重复驳回' },
  });
  assert.equal(again.body.data.ok, 0);

  const denied = await api('GET', '/api/admin/assets/queue', { token: U.creator.token });
  assert.equal(denied.status, 403);
});

test('新版本批量审核：通过后把该版本的文件切成当前版本', async () => {
  await q(
    "INSERT INTO asset_versions (asset_id, version, changelog, total_size, file_count, status, created_by) VALUES (?, '1.1.0', '新版本', 2048, 1, 'pending', ?)",
    [assetA3, U.creator.id]
  );
  await q(
    'INSERT INTO asset_files (asset_id, version, relative_path, stored_path, file_name, file_size, sha256, sort) VALUES (?, ?, ?, ?, ?, ?, ?, 0)',
    [assetA3, '1.1.0', 'models/v2.mdl', 'model/v2.mdl', 'v2.mdl', 2048, 'b'.repeat(64)]
  );

  const res = await api('POST', '/api/admin/asset-versions/batch-review', {
    token: U.ops.token,
    body: {
      items: [
        { assetId: assetA3, version: '1.1.0' },
        { assetId: assetA3, version: '9.9.9' },
      ],
      status: 'approved',
      note: '版本通过',
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.ok, 1);
  assert.equal(res.body.data.failed, 1);
  assert.match(res.body.data.results[1].error, /版本不存在/);

  const asset = await one('SELECT version, target_path, file_size, status FROM assets WHERE id = ?', [assetA3]);
  assert.equal(asset.version, '1.1.0');
  assert.equal(asset.target_path, 'models/v2.mdl');
  assert.equal(Number(asset.file_size), 2048);
  assert.equal(asset.status, 'approved');

  const versionNoNote = await api('POST', '/api/admin/asset-versions/batch-review', {
    token: U.ops.token,
    body: { items: [{ assetId: assetA3, version: '1.1.0' }], status: 'rejected' },
  });
  assert.equal(versionNoNote.status, 400, JSON.stringify(versionNoNote.body));
  assert.match(versionNoNote.body.message, /驳回需要写理由/);

  const again = await api('POST', '/api/admin/asset-versions/batch-review', {
    token: U.ops.token,
    body: { items: [{ assetId: assetA3, version: '1.1.0' }], status: 'approved' },
  });
  assert.equal(again.body.data.ok, 0);
  assert.match(again.body.data.results[0].error, /只有待审版本可以审核/);
});

test('选择器、批量精选 / 下架、合集内容清单、审核记录检索', async () => {
  const search = await api('GET', '/api/admin/assets/search?q=' + encodeURIComponent('已通过模型') + '&status=approved', {
    token: U.ops.token,
  });
  assert.equal(search.status, 200);
  assert.ok(search.body.data.assets.some((asset) => asset.id === assetA3));

  const feature = await api('POST', '/api/admin/assets/batch-featured', { token: U.ops.token, body: { assetIds: [assetA3], value: true } });
  assert.equal(feature.body.data.updated, 1);

  const hide = await api('POST', '/api/admin/assets/batch-visibility', { token: U.ops.token, body: { assetIds: [assetA3], value: true } });
  assert.equal(hide.body.data.updated, 1);
  const hidden = await one('SELECT hidden_at, hidden_by, featured FROM assets WHERE id = ?', [assetA3]);
  assert.ok(hidden.hidden_at);
  assert.equal(Number(hidden.hidden_by), U.ops.id);
  assert.equal(Number(hidden.featured), 1);

  const hiddenQueue = await api('GET', '/api/admin/assets/queue?status=hidden', { token: U.ops.token });
  assert.ok(hiddenQueue.body.data.assets.some((asset) => asset.id === assetA3));

  const unhide = await api('POST', '/api/admin/assets/batch-visibility', { token: U.ops.token, body: { assetIds: [assetA3], value: false } });
  assert.equal(unhide.body.data.updated, 1);
  const shown = await one('SELECT hidden_at FROM assets WHERE id = ?', [assetA3]);
  assert.equal(shown.hidden_at, null);

  const collectionId = Number(
    (
      await q('INSERT INTO asset_collections (slug, title, description, sort, featured, created_by) VALUES (?, ?, ?, 1, 1, ?)', [
        'c_' + stamp + '_col',
        '测试合集',
        '描述',
        U.admin.id,
      ])
    ).insertId
  );
  await q('INSERT INTO asset_collection_items (collection_id, asset_id, sort) VALUES (?, ?, 1)', [collectionId, assetA3]);

  const items = await api('GET', '/api/admin/asset-collections/' + collectionId + '/items', { token: U.ops.token });
  assert.equal(items.status, 200);
  assert.equal(items.body.data.collection.title, '测试合集');
  assert.equal(items.body.data.items.length, 1);
  assert.equal(items.body.data.items[0].assetId, assetA3);

  const missing = await api('GET', '/api/admin/asset-collections/99999999/items', { token: U.ops.token });
  assert.equal(missing.status, 404);

  const reviews = await api('GET', '/api/admin/asset-reviews?action=asset.approve', { token: U.ops.token });
  assert.equal(reviews.status, 200);
  assert.ok(reviews.body.data.logs.length >= 2);
  assert.ok(reviews.body.data.logs.every((log) => log.action === 'asset.approve' && log.category === 'asset'));
  assert.ok(reviews.body.data.logs.every((log) => log.ip === null));

  const byAsset = await api('GET', '/api/admin/asset-reviews?assetId=' + assetA1, { token: U.admin.token });
  assert.ok(byAsset.body.data.logs.length >= 1);
  assert.ok(byAsset.body.data.logs.every((log) => log.targetId === assetA1));
});

/* ---------------- 公告与版本 ---------------- */

test('公告：每次改动留一条历史，可以回滚到某一版', async () => withPlatformLock(async () => {
  const notice1 = '值班台测试公告_' + stamp;
  const notice2 = '第二版公告_' + stamp;

  const patch = await api('PATCH', '/api/admin/platform', {
    token: U.ops.token,
    body: { notice: notice1, maintenance: true, maintenanceText: '维护中', note: '测试改动' },
  });
  assert.equal(patch.status, 200, JSON.stringify(patch.body));
  assert.equal(patch.body.data.notice, notice1);
  assert.equal(patch.body.data.maintenance, true);

  const history = await api('GET', '/api/admin/notices', { token: U.ops.token });
  assert.equal(history.status, 200);
  const latest = history.body.data.notices[0];
  assert.equal(latest.notice, notice1);
  assert.equal(latest.actorName, U.ops.username);
  assert.equal(latest.note, '测试改动');
  assert.equal(latest.maintenance, true);
  assert.equal(history.body.data.current.notice, notice1);

  const second = await api('PATCH', '/api/admin/platform', { token: U.ops.token, body: { notice: notice2, note: '第二次' } });
  assert.equal(second.status, 200);

  const restore = await api('POST', '/api/admin/notices/' + latest.id + '/restore', { token: U.ops.token, body: { note: '回滚测试' } });
  assert.equal(restore.status, 200, JSON.stringify(restore.body));
  assert.equal(restore.body.data.notice, notice1);
  assert.equal(restore.body.data.maintenance, true);

  const afterRestore = await api('GET', '/api/admin/notices', { token: U.ops.token });
  assert.equal(afterRestore.body.data.notices[0].note, '回滚测试');
  assert.equal(afterRestore.body.data.notices[0].notice, notice1);

  const empty = await api('PATCH', '/api/admin/platform', { token: U.ops.token, body: { note: '只有备注' } });
  assert.equal(empty.status, 400);

  const denied = await api('PATCH', '/api/admin/platform', { token: U.creator.token, body: { notice: 'x' } });
  assert.equal(denied.status, 403);

  const missing = await api('POST', '/api/admin/notices/99999999/restore', { token: U.ops.token, body: {} });
  assert.equal(missing.status, 404);
}));

test('版本记录：ops 只读；草稿玩家看不到，发布后可见；设为当前版本会同步 /api/config', async () => withPlatformLock(async () => {
  const opsCreate = await api('POST', '/api/admin/releases', {
    token: U.ops.token,
    body: { version: V1, date: '2026-12-21', summary: '草稿', items: ['条目一'] },
  });
  assert.equal(opsCreate.status, 403);
  assert.match(opsCreate.body.message, /维护版本记录/);

  const created = await api('POST', '/api/admin/releases', {
    token: U.admin.token,
    body: { version: V1, date: '2026-12-21', summary: '草稿版本', items: ['条目一', '条目二'], status: 'draft' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.data.release.id;
  assert.equal(created.body.data.release.status, 'draft');

  const pub1 = await api('GET', '/api/releases');
  assert.equal(pub1.status, 200);
  assert.ok(!pub1.body.data.releases.some((item) => item.version === V1));

  const dup = await api('POST', '/api/admin/releases', { token: U.admin.token, body: { version: V1, date: '2026-12-21', summary: 'x' } });
  assert.equal(dup.status, 409);

  const edited = await api('PATCH', '/api/admin/releases/' + id, {
    token: U.admin.token,
    body: { summary: '改过的摘要', items: ['条目一'] },
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.data.release.summary, '改过的摘要');
  assert.deepEqual(edited.body.data.release.items, ['条目一']);

  const opsPublish = await api('POST', '/api/admin/releases/' + id + '/publish', { token: U.ops.token, body: {} });
  assert.equal(opsPublish.status, 403);
  assert.match(opsPublish.body.message, /发布版本/);

  const published = await api('POST', '/api/admin/releases/' + id + '/publish', { token: U.admin.token, body: { setLatest: false } });
  assert.equal(published.status, 200);
  assert.equal(published.body.data.release.status, 'published');
  assert.equal(published.body.data.release.isLatest, false);

  const pub2 = await api('GET', '/api/releases');
  assert.ok(pub2.body.data.releases.some((item) => item.version === V1));

  const latest = await api('POST', '/api/admin/releases/' + id + '/publish', { token: U.admin.token, body: { setLatest: true } });
  assert.equal(latest.body.data.release.isLatest, true);
  const config = await api('GET', '/api/config');
  assert.equal(config.body.data.latestVersion, V1);

  const delLatest = await api('DELETE', '/api/admin/releases/' + id, { token: U.admin.token });
  assert.equal(delLatest.status, 409);

  const second = await api('POST', '/api/admin/releases', {
    token: U.admin.token,
    body: { version: V2, date: '2026-12-21', summary: '第二条', status: 'draft' },
  });
  assert.equal(second.status, 201);
  const del = await api('DELETE', '/api/admin/releases/' + second.body.data.release.id, { token: U.admin.token });
  assert.equal(del.status, 200);
  assert.equal(del.body.data.deleted, true);

  const badVersion = await api('POST', '/api/admin/releases', { token: U.admin.token, body: { version: 'abc', date: '2026-12-21' } });
  assert.equal(badVersion.status, 400);
  const badDate = await api('POST', '/api/admin/releases', { token: U.admin.token, body: { version: '99.2.1', date: '2026/12/21' } });
  assert.equal(badDate.status, 400);
}));

test('更新包：只有 admin 能看更新源；文件名不合法直接拒绝', async () => {
  const ops = await api('GET', '/api/admin/updates/files', { token: U.ops.token });
  assert.equal(ops.status, 403);
  assert.match(ops.body.message, /上传更新包/);

  const admin = await api('GET', '/api/admin/updates/files', { token: U.admin.token });
  assert.equal(admin.status, 200);
  assert.equal(typeof admin.body.data.dir, 'string');
  assert.ok(Array.isArray(admin.body.data.files));

  const verify = await api('GET', '/api/admin/updates/verify', { token: U.admin.token });
  assert.ok([200, 404].includes(verify.status), '没有 latest.yml 时应 404，有则校验');

  const badName = await api('POST', '/api/admin/update-upload?name=evil.sh', { token: U.admin.token });
  assert.equal(badName.status, 400);
});

/* ---------------- 运维日志 ---------------- */

test('运维日志：ops 看不到安全类与 IP；筛选与分页可用', async () => {
  const adminLogs = await api('GET', '/api/admin/audit?limit=200', { token: U.admin.token });
  assert.equal(adminLogs.status, 200);
  // 并行跑时别的文件也在写审计，最新 200 条里不一定有本文件那几条：按动作筛。
  const roleLogs = await api('GET', '/api/admin/audit?action=user.role&limit=50', { token: U.admin.token });
  assert.ok(roleLogs.body.data.logs.length > 0);
  assert.ok(roleLogs.body.data.logs.every((log) => log.action === 'user.role'));

  const opsLogs = await api('GET', '/api/admin/audit?limit=200', { token: U.ops.token });
  assert.equal(opsLogs.status, 200);
  assert.ok(!opsLogs.body.data.logs.some((log) => log.category === 'security'));
  assert.ok(opsLogs.body.data.logs.every((log) => log.ip === null));

  const roomLogs = await api('GET', '/api/admin/audit?category=room&limit=50', { token: U.ops.token });
  assert.ok(roomLogs.body.data.logs.length > 0);
  assert.ok(roomLogs.body.data.logs.every((log) => log.category === 'room'));

  const resetLogs = await api('GET', '/api/admin/audit?action=room.reset', { token: U.ops.token });
  assert.ok(resetLogs.body.data.total >= 2);
  assert.ok(resetLogs.body.data.logs.every((log) => log.action === 'room.reset'));

  const byActor = await api('GET', '/api/admin/audit?actor=' + U.ops.username + '&category=room', { token: U.ops.token });
  assert.ok(byActor.body.data.logs.length > 0);
  assert.ok(byActor.body.data.logs.every((log) => log.actorName === U.ops.username));

  const byTarget = await api('GET', '/api/admin/audit?targetType=user&targetId=' + U.p1.id, { token: U.admin.token });
  assert.ok(byTarget.body.data.logs.length > 0);
  assert.ok(byTarget.body.data.logs.every((log) => log.targetType === 'user' && log.targetId === U.p1.id));

  const keyword = await api('GET', '/api/admin/audit?q=' + encodeURIComponent('批量测试'), { token: U.ops.token });
  assert.ok(keyword.body.data.logs.length > 0);

  const page1 = await api('GET', '/api/admin/audit?from=2000-01-01&to=2100-01-01&limit=5&offset=0', { token: U.ops.token });
  assert.ok(page1.body.data.logs.length <= 5);
  assert.ok(page1.body.data.total >= 5);
  const page2 = await api('GET', '/api/admin/audit?from=2000-01-01&to=2100-01-01&limit=5&offset=5', { token: U.ops.token });
  assert.equal(page2.body.data.offset, 5);
  assert.ok(page2.body.data.logs.length <= 5);
  // 并行跑时别的文件也在写审计，两页之间的 id 顺序不保证，只验分页结构。

  const player = await api('GET', '/api/admin/audit', { token: U.creator.token });
  assert.equal(player.status, 403);
});

test('运维日志：动作筛选项与导出', async () => {
  const adminFacets = await api('GET', '/api/admin/audit/facets', { token: U.admin.token });
  assert.equal(adminFacets.status, 200);
  assert.ok(adminFacets.body.data.actions.some((item) => item.action === 'user.role' && item.count >= 1));
  assert.equal(adminFacets.body.data.categories.security, '账号与权限');

  const opsFacets = await api('GET', '/api/admin/audit/facets', { token: U.ops.token });
  assert.ok(!opsFacets.body.data.actions.some((item) => item.category === 'security'));

  const csv = await api('GET', '/api/admin/audit/export?format=csv&category=room', { token: U.ops.token, raw: true });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.ok(csv.bytes[0] === 0xef && csv.bytes[1] === 0xbb && csv.bytes[2] === 0xbf, 'CSV 应带 BOM，Excel 直接打开不乱码');
  assert.ok(csv.text.startsWith('id,createdAt,actor,action,category,targetType,targetId,ip,detail'));
  assert.ok(csv.text.includes('room.reset'));

  const json = await api('GET', '/api/admin/audit/export?format=json&category=room', { token: U.ops.token, raw: true });
  assert.equal(json.status, 200);
  const parsed = JSON.parse(json.text);
  assert.ok(Array.isArray(parsed.logs));
  assert.ok(parsed.exportedAt);
  assert.ok(parsed.logs.every((log) => log.category === 'room' && log.ip === null));
});

test('事件视图：对局 / 票据 / 凭证 / 管理台处置按时间线汇到一起，可按类型与服务器筛选', async () => {
  const all = await api('GET', '/api/admin/events?days=7&limit=200', { token: U.ops.token });
  assert.equal(all.status, 200, JSON.stringify(all.body));
  const types = new Set(all.body.data.events.map((event) => event.type));
  for (const type of ['match', 'ticket', 'token', 'admin']) assert.ok(types.has(type), '应包含 ' + type);
  assert.ok(all.body.data.events.some((event) => event.event === 'finished'));
  assert.equal(all.body.data.windowDays, 7);

  const matches = await api('GET', '/api/admin/events?type=match&serverKey=' + KEY_A + '&limit=100', { token: U.ops.token });
  assert.ok(matches.body.data.events.length > 0);
  assert.ok(matches.body.data.events.every((event) => event.type === 'match' && event.serverKey === KEY_A));

  const adminEvents = await api('GET', '/api/admin/events?type=admin&serverKey=' + KEY_A + '&limit=100', { token: U.ops.token });
  assert.ok(adminEvents.body.data.events.some((event) => event.event === 'room.reset'));
  assert.ok(adminEvents.body.data.events.every((event) => event.type === 'admin' && event.serverKey === KEY_A));

  const tickets = await api('GET', '/api/admin/events?type=ticket&limit=100', { token: U.ops.token });
  assert.ok(tickets.body.data.events.every((event) => event.type === 'ticket'));
  assert.ok(tickets.body.data.note);
  assert.match(tickets.body.data.note, /updated_at|最近更新/);

  const ticketRow = await one('SELECT id FROM arena_tickets WHERE server_key = ? ORDER BY id DESC LIMIT 1', [KEY_A]);
  assert.ok(ticketRow, '应有票据样本');
  await q('UPDATE arena_tickets SET updated_at = DATE_ADD(created_at, INTERVAL 1 SECOND) WHERE id = ?', [ticketRow.id]);
  const updated = await api('GET', '/api/admin/events?type=ticket&limit=200', { token: U.ops.token });
  assert.ok(
    updated.body.data.events.some(
      (event) => event.type === 'ticket' && event.event === 'updated' && event.refId === Number(ticketRow.id)
    ),
    '票据状态变化应使用 arena_tickets.updated_at 显示为 updated 事件'
  );
});

/* ---------------- 概览与兼容接口 ---------------- */

test('概览带房间与待办计数；占用看板对 ops 开放；配置里公布管理台地址', async () => {
  const overview = await api('GET', '/api/admin/overview', { token: U.ops.token });
  assert.equal(overview.status, 200);
  for (const key of ['waitingMatches', 'liveMatches', 'staleWaitingMatches', 'activeTickets', 'staleTickets']) {
    assert.ok(key in overview.body.data.rooms, 'rooms.' + key);
  }
  assert.ok('pendingVersions' in overview.body.data.assets);
  assert.ok('openReports' in overview.body.data.assets);

  const occupancy = await api('GET', '/api/admin/occupancy', { token: U.ops.token });
  assert.equal(occupancy.status, 200);
  assert.ok(Array.isArray(occupancy.body.data.rooms));
  assert.ok(Array.isArray(occupancy.body.data.matches));

  const config = await api('GET', '/api/config');
  assert.equal(config.status, 200);
  const url = config.body.data.adminConsoleUrl;
  assert.ok(url === null || /\/admin\/$/.test(url), '没构建前端包时为 null，构建后是 /admin/ 结尾的地址');
});
