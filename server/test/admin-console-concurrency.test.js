'use strict';

/**
 * 高风险操作的并发与幂等（评审方案 §5、§9.3）：
 *   1. 两个管理员同时取消同一场 waiting 比赛
 *   2. 同一个取消请求重复提交 3 次
 *   3. 取消比赛与结算同时执行
 *   4. 两个运营同时清理同一玩家票据
 *   5. 房间复位执行中客户端断开 / 两个复位并发
 *   6. 批量封禁中某个目标已被另一位管理员封禁
 *   7. 两个管理员同时发布同一版本
 *   另：复位预览（dryRun）不改数据；对象级限制（运营不能动管理员的票据）；审计带请求 ID 与 IP。
 *
 * 前提：数据库已启动并跑过 migrate。用法：node --test test/admin-console-concurrency.test.js
 */

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, one, close, getConnection } = require('../src/db');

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
const ranked = require('../src/services/ranked');

const stamp = Date.now().toString(36);
const PASSWORD = 'RacePass_1';
const KEY = 'rc_' + stamp;
const U = {};
const created = { matches: [], tickets: [], users: [], releases: [] };
let server;
let base;
let serverId;
let settingsBefore = null;
let latestBefore = [];

async function api(method, path, options) {
  const opts = options || {};
  const headers = Object.assign({}, opts.headers || {});
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = 'Bearer ' + opts.token;
  const res = await fetch(base + path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body, headers: res.headers };
}

async function makeUser(key, role) {
  const username = 'race_' + key + '_' + stamp;
  const result = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, bcrypt.hashSync(PASSWORD, 4), '并发' + key + '_' + stamp, role]
  );
  const id = Number(result.insertId);
  created.users.push(id);
  await q('INSERT IGNORE INTO wallets (user_id, coins) VALUES (?, 0)', [id]);
  U[key] = { id, username, role, token: null };
  return U[key];
}

async function login(user) {
  const res = await api('POST', '/api/auth/login', { body: { username: user.username, password: PASSWORD } });
  assert.equal(res.status, 200, '登录失败: ' + JSON.stringify(res.body));
  user.token = res.body.data.accessToken;
}

async function seedMatch(status, options) {
  const opts = options || {};
  const result = await q(
    "INSERT INTO ranked_matches (mode, server_key, map, status, match_type, created_at, started_at) VALUES ('1v1', ?, 'de_dust2', ?, 'queue', NOW(), ?)",
    [KEY, status, status === 'live' ? new Date() : null]
  );
  const matchId = Number(result.insertId);
  created.matches.push(matchId);
  const players = opts.players || [];
  for (let index = 0; index < players.length; index += 1) {
    await q('INSERT INTO ranked_match_players (match_id, user_id, team, slot, ready) VALUES (?, ?, ?, ?, 1)', [
      matchId,
      players[index],
      index === 0 ? 'a' : 'b',
      index + 1,
    ]);
  }
  for (const bet of opts.bets || []) {
    await q('INSERT INTO ranked_bets (match_id, user_id, team, amount, settled) VALUES (?, ?, ?, ?, 0)', [
      matchId,
      bet.userId,
      bet.team,
      bet.amount,
    ]);
  }
  return matchId;
}

let ticketSeq = 0;

async function seedTicket(userId, state, matchId) {
  ticketSeq += 1;
  const token = ('rc' + stamp + ticketSeq).padEnd(32, '0').slice(0, 32);
  const result = await q(
    'INSERT INTO arena_tickets (user_id, server_key, token, purpose, state, ready, match_id) VALUES (?, ?, ?, ?, ?, 0, ?)',
    [userId, KEY, token, 'join', state, matchId || null]
  );
  const id = Number(result.insertId);
  created.tickets.push(id);
  return id;
}

async function coins(userId) {
  const row = await one('SELECT coins FROM wallets WHERE user_id = ? LIMIT 1', [userId]);
  return row ? Number(row.coins) : 0;
}

async function countRows(sql, params) {
  const rows = await q(sql, params);
  return Number(rows[0].c);
}

// 一律「先查主键、再按主键删」：按非索引列直接 DELETE 会全表扫描并锁住整张表，
// 并行跑的其他测试文件会被堵住（moderation / challenges 等都在写同样的表）。
async function purgeBy(table, pk, where, params) {
  const rows = await q('SELECT ' + pk + ' FROM ' + table + ' WHERE ' + where, params);
  const ids = rows.map((row) => Number(row[pk]));
  if (!ids.length) return;
  await q('DELETE FROM ' + table + ' WHERE ' + pk + ' IN (?)', [ids]).catch((err) => {
    console.error('[cleanup] ' + table + ': ' + err.message);
  });
}

async function purgeUser(id) {
  for (const [table, pk, column] of [
    ['coin_transactions', 'id', 'user_id'],
    ['ranked_bets', 'id', 'user_id'],
    ['ranked_queue', 'id', 'user_id'],
    ['ranked_match_players', 'match_id', 'user_id'],
    ['arena_tickets', 'id', 'user_id'],
    ['launch_tokens', 'id', 'user_id'],
    ['moderation_sanctions', 'id', 'user_id'],
    ['moderation_reports', 'id', 'target_user_id'],
    ['moderation_reports', 'id', 'reporter_id'],
    ['user_sessions', 'id', 'user_id'],
  ]) {
    await purgeBy(table, pk, column + ' = ?', [id]);
  }
  await q('DELETE FROM wallets WHERE user_id = ?', [id]).catch(() => {});
  await q('DELETE FROM password_reset_grants WHERE user_id = ?', [id]).catch(() => {});
  await q('DELETE FROM users WHERE id = ?', [id]).catch(() => {});
}

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;

  // 上一次运行中途失败留下的房间状态（服务器标识 rc_ 开头）先清掉。
  const stale = await q("SELECT id, server_key FROM servers WHERE server_key LIKE 'rc\\_%'");
  for (const row of stale) {
    await purgeBy('arena_tickets', 'id', 'server_key = ?', [row.server_key]);
    await purgeBy('ranked_matches', 'id', 'server_key = ?', [row.server_key]);
    await purgeBy('challenge_queue', 'id', 'server_key = ?', [row.server_key]);
    await purgeBy('challenge_rooms', 'id', 'server_key = ?', [row.server_key]);
    await q('DELETE FROM server_status WHERE server_id = ?', [row.id]).catch(() => {});
    await q('DELETE FROM servers WHERE id = ?', [row.id]).catch(() => {});
  }
  const staleUsers = await q("SELECT id FROM users WHERE username LIKE 'race\\_%'");
  for (const row of staleUsers) await purgeUser(Number(row.id));

  const inserted = await q(
    "INSERT INTO servers (server_key, name, ip, port, mode, enabled, is_match) VALUES (?, ?, '127.0.0.1', 27015, '混战', 1, 1)",
    [KEY, '并发演练服_' + stamp]
  );
  serverId = Number(inserted.insertId);

  await makeUser('owner', 'owner');
  await makeUser('admin', 'admin');
  await makeUser('admin2', 'admin');
  await makeUser('ops', 'ops');
  await makeUser('ops2', 'ops');
  await makeUser('p1', 'user');
  await makeUser('p2', 'user');
  await makeUser('p3', 'user');
  for (const key of ['owner', 'admin', 'admin2', 'ops', 'ops2']) await login(U[key]);

  const keys = ['release_latest_version', 'release_notes', 'release_download_url'];
  settingsBefore = {};
  for (const key of keys) {
    const row = await one('SELECT setting_value FROM platform_settings WHERE setting_key = ? LIMIT 1', [key]);
    settingsBefore[key] = row ? row.setting_value : null;
  }
  const latest = await q('SELECT id FROM releases WHERE is_latest = 1');
  latestBefore = latest.map((row) => Number(row.id));
});

after(async () => {
  // 恢复版本记录与平台设置（测试自己改的，原样放回去）
  // 只动自己造的那条版本记录和它顶掉的旧 latest，不做整表 UPDATE（会锁住所有版本行）。
  await withPlatformLock(async () => {
    for (const id of created.releases) {
      await q('UPDATE releases SET is_latest = 0 WHERE id = ?', [id]).catch(() => {});
      await q('DELETE FROM releases WHERE id = ?', [id]).catch(() => {});
    }
    for (const id of latestBefore) {
      await q('UPDATE releases SET is_latest = 1 WHERE id = ?', [id]).catch(() => {});
    }
    for (const key of Object.keys(settingsBefore || {})) {
      const value = settingsBefore[key];
      if (value === null) await q('DELETE FROM platform_settings WHERE setting_key = ?', [key]).catch(() => {});
      else {
        await q(
          'INSERT INTO platform_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
          [key, value]
        ).catch(() => {});
      }
    }
  });

  for (const id of created.tickets) await q('DELETE FROM arena_tickets WHERE id = ?', [id]).catch(() => {});
  for (const id of created.matches) {
    await q('DELETE FROM ranked_bets WHERE match_id = ?', [id]).catch(() => {});
    await q('DELETE FROM ranked_match_players WHERE match_id = ?', [id]).catch(() => {});
    await q('DELETE FROM ranked_spectators WHERE match_id = ?', [id]).catch(() => {});
    await purgeBy('ranked_queue', 'id', 'matched_match_id = ?', [id]);
    await purgeBy('arena_tickets', 'id', 'match_id = ?', [id]);
    await q('DELETE FROM ranked_matches WHERE id = ?', [id]).catch(() => {});
  }
  for (const id of created.users) await purgeUser(id);
  if (serverId) {
    await q('DELETE FROM server_status WHERE server_id = ?', [serverId]).catch(() => {});
    await q('DELETE FROM servers WHERE id = ?', [serverId]).catch(() => {});
  }
  if (server) await new Promise((resolve) => server.close(resolve));
  await close();
});

test('并发：两个管理员同时取消同一场 waiting 比赛 → 恰好一个成功，退款只发生一次', async () => {
  const matchId = await seedMatch('waiting', {
    players: [U.p1.id, U.p2.id],
    bets: [
      { userId: U.p1.id, team: 'a', amount: 50 },
      { userId: U.p2.id, team: 'b', amount: 30 },
    ],
  });

  const [first, second] = await Promise.all([
    api('POST', '/api/admin/matches/' + matchId + '/cancel', { token: U.admin.token, body: { reason: '并发取消 A' } }),
    api('POST', '/api/admin/matches/' + matchId + '/cancel', { token: U.admin2.token, body: { reason: '并发取消 B' } }),
  ]);

  assert.deepEqual([first.status, second.status].sort(), [200, 409]);
  const winner = first.status === 200 ? first : second;
  assert.equal(winner.body.data.betsRefunded, 2);
  assert.equal(winner.body.data.refundAmount, 80);

  assert.equal(await coins(U.p1.id), 50);
  assert.equal(await coins(U.p2.id), 30);
  assert.equal(
    await countRows("SELECT COUNT(*) AS c FROM coin_transactions WHERE reason = 'ranked_refund' AND user_id IN (?)", [[U.p1.id, U.p2.id]]),
    2
  );
  assert.equal(
    await countRows("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'room.match.cancel' AND target_id = ?", [matchId]),
    1
  );
  const match = await one('SELECT status FROM ranked_matches WHERE id = ? LIMIT 1', [matchId]);
  assert.equal(match.status, 'cancelled');
});

test('幂等：同一个取消请求重复提交 3 次 → 第一次成功，后两次 409，不重复退款', async () => {
  const matchId = await seedMatch('waiting', {
    players: [U.p1.id, U.p2.id],
    bets: [{ userId: U.p1.id, team: 'a', amount: 20 }],
  });
  const before = await coins(U.p1.id);
  const refundsBefore = await countRows(
    "SELECT COUNT(*) AS c FROM coin_transactions WHERE reason = 'ranked_refund' AND user_id = ?",
    [U.p1.id]
  );

  const statuses = [];
  for (let i = 0; i < 3; i += 1) {
    const res = await api('POST', '/api/admin/matches/' + matchId + '/cancel', { token: U.admin.token, body: { reason: '重复提交' } });
    statuses.push(res.status);
  }
  assert.deepEqual(statuses, [200, 409, 409]);
  assert.equal(await coins(U.p1.id), before + 20);
  assert.equal(
    await countRows("SELECT COUNT(*) AS c FROM coin_transactions WHERE reason = 'ranked_refund' AND user_id = ?", [U.p1.id]),
    refundsBefore + 1
  );
});

test('并发：取消比赛与结算同时执行 → 只有一个状态转移成功，退款与派彩不重复', async () => {
  const matchId = await seedMatch('live', {
    players: [U.p1.id, U.p2.id],
    bets: [
      { userId: U.p1.id, team: 'a', amount: 40 },
      { userId: U.p2.id, team: 'b', amount: 40 },
    ],
  });

  const refundsBefore = await countRows(
    "SELECT COUNT(*) AS c FROM coin_transactions WHERE reason = 'ranked_refund' AND user_id IN (?)",
    [[U.p1.id, U.p2.id]]
  );
  const winsBefore = await countRows(
    "SELECT COUNT(*) AS c FROM coin_transactions WHERE reason = 'ranked_win' AND user_id IN (?)",
    [[U.p1.id, U.p2.id]]
  );

  const settle = ranked.finishMatch(matchId, 'a').then(
    () => 'settled',
    (err) => 'settle-failed: ' + err.message
  );
  const cancel = api('POST', '/api/admin/matches/' + matchId + '/cancel', { token: U.admin.token, body: { reason: '与结算并发' } });
  const [settleResult, cancelRes] = await Promise.all([settle, cancel]);

  const match = await one('SELECT status, winner FROM ranked_matches WHERE id = ? LIMIT 1', [matchId]);
  assert.ok(match.status !== 'waiting' && match.status !== 'live', '最终状态必须已经离开 waiting / live，实际 ' + match.status);

  const refunds =
    (await countRows("SELECT COUNT(*) AS c FROM coin_transactions WHERE reason = 'ranked_refund' AND user_id IN (?)", [[U.p1.id, U.p2.id]])) -
    refundsBefore;
  const wins =
    (await countRows("SELECT COUNT(*) AS c FROM coin_transactions WHERE reason = 'ranked_win' AND user_id IN (?)", [[U.p1.id, U.p2.id]])) -
    winsBefore;
  assert.ok(
    (refunds === 2 && wins === 0) || (refunds === 0 && wins >= 1),
    '同一场只能有一种结果：退款 2 条或派彩，实际退款 ' + refunds + ' 条、派彩 ' + wins + ' 条'
  );

  if (match.status === 'cancelled') {
    assert.equal(cancelRes.status, 200);
    assert.match(settleResult, /settle-failed/);
  } else {
    assert.equal(cancelRes.status, 409);
    assert.equal(settleResult, 'settled');
  }
});

test('并发：两个运营同时清理同一批票据 → 各自报自己的条数，合计等于票据数', async () => {
  const first = await seedTicket(U.p1.id, 'waiting');
  const second = await seedTicket(U.p1.id, 'queued');

  const [a, b] = await Promise.all([
    api('POST', '/api/admin/tickets/close', { token: U.ops.token, body: { ticketIds: [first, second], reason: '并发清票 A' } }),
    api('POST', '/api/admin/tickets/close', { token: U.ops2.token, body: { ticketIds: [first, second], reason: '并发清票 B' } }),
  ]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(a.body.data.closed + b.body.data.closed, 2);

  const rows = await q('SELECT state FROM arena_tickets WHERE id IN (?)', [[first, second]]);
  assert.ok(rows.every((row) => row.state === 'closed'));
});

test('原子性：复位执行中客户端断开 → 库里要么全复位、要么没动，审计与状态一致', async () => {
  const matchId = await seedMatch('waiting', { players: [U.p1.id, U.p2.id] });
  const ticketId = await seedTicket(U.p1.id, 'waiting', matchId);

  const controller = new AbortController();
  const pending = fetch(base + '/api/admin/rooms/' + KEY + '/reset', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + U.admin.token },
    body: JSON.stringify({ confirm: KEY, reason: '断线演练' }),
    signal: controller.signal,
  }).catch(() => null);
  setTimeout(() => controller.abort(), 5);
  await pending;
  await new Promise((resolve) => setTimeout(resolve, 600));

  const match = await one('SELECT status FROM ranked_matches WHERE id = ? LIMIT 1', [matchId]);
  const ticket = await one('SELECT state FROM arena_tickets WHERE id = ? LIMIT 1', [ticketId]);
  const resetDone = match.status === 'cancelled' && ticket.state === 'closed';
  const untouched = match.status === 'waiting' && ticket.state === 'waiting';
  assert.ok(resetDone || untouched, '半截状态：比赛 ' + match.status + '，票据 ' + ticket.state);

  const audits = await countRows(
    "SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'room.reset' AND detail LIKE ?",
    ['%' + KEY + '%']
  );
  assert.equal(audits, resetDone ? 1 : 0, '审计条数要和实际有没有复位一致');
});

test('并发：两个复位同时发 → 只有一次真正动了数据，没有悬空票据', async () => {
  const matchId = await seedMatch('waiting', { players: [U.p1.id, U.p2.id] });
  const ticketId = await seedTicket(U.p1.id, 'waiting', matchId);

  const [a, b] = await Promise.all([
    api('POST', '/api/admin/rooms/' + KEY + '/reset', { token: U.admin.token, body: { confirm: KEY, reason: '并发复位 A' } }),
    api('POST', '/api/admin/rooms/' + KEY + '/reset', { token: U.admin2.token, body: { confirm: KEY, reason: '并发复位 B' } }),
  ]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(a.body.data.matchesCancelled + b.body.data.matchesCancelled, 1);
  assert.equal(a.body.data.ticketsClosed + b.body.data.ticketsClosed, 1);

  const dangling = await countRows(
    'SELECT COUNT(*) AS c FROM arena_tickets t JOIN ranked_matches m ON m.id = t.match_id WHERE t.id = ? AND t.state IN (?) AND m.status = ?',
    [ticketId, ['waiting', 'in_server', 'queued', 'matched', 'spectating'], 'cancelled']
  );
  assert.equal(dangling, 0);
});

test('复位预览（dryRun）：返回影响摘要，不改数据、不写审计、不需要输入服务器标识', async () => {
  const matchId = await seedMatch('waiting', { players: [U.p1.id, U.p2.id] });
  await seedTicket(U.p1.id, 'waiting', matchId);

  const preview = await api('POST', '/api/admin/rooms/' + KEY + '/reset', { token: U.ops.token, body: { dryRun: true } });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.data.dryRun, true);
  assert.equal(preview.body.data.impact.matches, 1);
  assert.equal(preview.body.data.impact.tickets, 1);

  const match = await one('SELECT status FROM ranked_matches WHERE id = ? LIMIT 1', [matchId]);
  assert.equal(match.status, 'waiting');
  assert.equal(
    await countRows("SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'room.reset' AND detail LIKE ? AND detail LIKE ?", ['%' + KEY + '%', '%dryRun%']),
    0
  );
});

test('对象级：运营不能把管理员移出房间、也不能清管理员的票；管理员可以', async () => {
  const ticketId = await seedTicket(U.admin.id, 'waiting');

  const kick = await api('POST', '/api/admin/rooms/' + KEY + '/kick', { token: U.ops.token, body: { userId: U.admin.id } });
  assert.equal(kick.status, 403);
  const close = await api('POST', '/api/admin/tickets/close', { token: U.ops.token, body: { ticketIds: [ticketId] } });
  assert.equal(close.status, 403);

  const ticket = await one('SELECT state FROM arena_tickets WHERE id = ? LIMIT 1', [ticketId]);
  assert.equal(ticket.state, 'waiting');

  const ok = await api('POST', '/api/admin/tickets/close', { token: U.admin2.token, body: { ticketIds: [ticketId], reason: '管理员清票' } });
  assert.equal(ok.status, 200);
});

test('批量：目标已被另一位管理员封禁 → 这一项失败并说明原因，其他人不受影响', async () => {
  const first = await api('PATCH', '/api/admin/users/' + U.p3.id, { token: U.admin.token, body: { status: 'banned', reason: '先封' } });
  assert.equal(first.status, 200);

  const res = await api('POST', '/api/admin/users/batch', {
    token: U.admin2.token,
    body: { userIds: [U.p1.id, U.p3.id, U.p2.id], action: 'ban', reason: '批量封禁' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.ok, 2);
  assert.equal(res.body.data.failed, 1);

  const byId = new Map(res.body.data.results.map((item) => [Number(item.id), item]));
  assert.equal(byId.get(U.p3.id).ok, false);
  assert.match(byId.get(U.p3.id).error, /已经是封禁状态/);
  assert.equal(byId.get(U.p1.id).ok, true);
  assert.equal(byId.get(U.p2.id).ok, true);

  assert.equal(
    await countRows("SELECT COUNT(*) AS c FROM moderation_sanctions WHERE user_id = ? AND kind = 'ban'", [U.p3.id]),
    1
  );
});

test('并发：两个管理员同时把同一版本设为当前版本 → 最终只有一个 is_latest，平台设置与之一致', async () => withPlatformLock(async () => {
  const version = '99.9.' + ((Date.now() % 100000) + 1);
  const created1 = await api('POST', '/api/admin/releases', {
    token: U.admin.token,
    body: { version, releasedAt: '2026-12-22', summary: '并发发布', items: ['并发'], status: 'draft' },
  });
  assert.equal(created1.status, 201);
  const releaseId = created1.body.data.release.id;
  created.releases.push(releaseId);

  const [a, b] = await Promise.all([
    api('POST', '/api/admin/releases/' + releaseId + '/publish', { token: U.admin.token, body: { setLatest: true } }),
    api('POST', '/api/admin/releases/' + releaseId + '/publish', { token: U.admin2.token, body: { setLatest: true } }),
  ]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);

  assert.equal(await countRows('SELECT COUNT(*) AS c FROM releases WHERE is_latest = 1'), 1);
  const row = await one('SELECT is_latest FROM releases WHERE id = ? LIMIT 1', [releaseId]);
  assert.equal(Number(row.is_latest), 1);
  const setting = await one("SELECT setting_value FROM platform_settings WHERE setting_key = 'release_latest_version' LIMIT 1");
  assert.equal(setting.setting_value, version);
}));

test('审计：请求 ID 贯穿响应头与审计详情，管理员能看到来源 IP', async () => {
  const requestId = 'race-req-' + stamp;
  const ticketId = await seedTicket(U.p2.id, 'waiting');
  const res = await api('POST', '/api/admin/tickets/close', {
    token: U.admin.token,
    body: { ticketIds: [ticketId], reason: '审计检查' },
    headers: { 'x-request-id': requestId },
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-request-id'), requestId);

  const row = await one(
    "SELECT detail, ip FROM audit_logs WHERE action = 'room.ticket.close' ORDER BY id DESC LIMIT 1"
  );
  const detail = typeof row.detail === 'string' ? JSON.parse(row.detail) : row.detail;
  assert.equal(detail.requestId, requestId);
  assert.ok(row.ip, '审计要记来源 IP');
});
