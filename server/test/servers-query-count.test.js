'use strict';

// 必须先设置：限流器会读它
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

// ---------------------------------------------------------------------
// 查询计数器
//
// 路由模块在加载时就把 { q, one } 解构走了，所以必须**在 require app 之前**
// 给 db 的导出打补丁，否则改不到已经解构的引用。
// 每个测试文件是独立进程（node --test），计数器不会串台。
// ---------------------------------------------------------------------
const db = require('../src/db');
let queryCount = 0;
let queryLog = [];
const originalQ = db.q;
const originalOne = db.one;
db.q = async (...args) => {
  queryCount += 1;
  queryLog.push(String(args[0]).replace(/\s+/g, ' ').slice(0, 90));
  return originalQ(...args);
};
db.one = async (...args) => {
  queryCount += 1;
  queryLog.push(String(args[0]).replace(/\s+/g, ' ').slice(0, 90));
  return originalOne(...args);
};

const { requireAuth } = require('../src/middleware/auth');

/**
 * 认证中间件本身要查库（会话表、用户表、封禁表）。
 * 端点自身的查询数 = 请求总查询数 - 认证基线，
 * 这样口径和计划书里的「单次 GET /api/servers 的查询数」一致。
 */
async function measureAuthBaseline() {
  queryCount = 0;
  queryLog = [];
  const req = { headers: { authorization: 'Bearer ' + token } };
  await new Promise((resolve, reject) => {
    requireAuth(req, {}, (err) => (err ? reject(err) : resolve()));
  });
  return queryCount;
}

const app = require('../src/app');
const { q, ping, close } = require('../src/db');
const serversCache = require('../src/services/serversCache');
const { bumpRoomState } = require('../src/services/roomState');

const stamp = Date.now().toString(36);
const username = 'sq_' + stamp;
const password = 'Passw0rd_test';

const SERVER_KEYS = ['fcx-1v1-1', 'stress_a_' + stamp, 'stress_b_' + stamp, 'stress_c_' + stamp];
const createdServerKeys = [];
const createdRoomIds = [];
const createdMatchIds = [];
const createdTicketIds = [];
let userId = null;
let token = null;
let server = null;
let base = null;

/** 并行跑测试文件时偶发 ER_LOCK_DEADLOCK，重试几次即可 */
async function withDeadlockRetry(fn, attempts) {
  const max = attempts || 5;
  let lastError = null;
  for (let i = 0; i < max; i += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (err && err.code === 'ER_LOCK_DEADLOCK') continue;
      throw err;
    }
  }
  throw lastError;
}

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
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json };
}

/**
 * 造最坏态：4 台服务器，每台都是「有约战房 + 是比赛服 + 有进行中对局」。
 * 改造前这个状态的查询数是 3 + R + Σ每台(0|3|4|7) = 3 + 4 + 4×7 = 35。
 */
async function buildWorstCase() {
  const hash = bcrypt.hashSync(password, 4);
  const owner = await q(
    "INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)",
    ['sq_host_' + stamp, hash, '压测房主_' + stamp, 'user']
  );
  const opponent = await q(
    "INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)",
    ['sq_guest_' + stamp, hash, '压测对手_' + stamp, 'user']
  );

  let index = 0;
  for (const key of SERVER_KEYS) {
    index += 1;
    if (key !== 'fcx-1v1-1') {
      const inserted = await q(
        "INSERT INTO servers (server_key, name, ip, port, enabled, sort, mode, is_match, is_challenge) VALUES (?, ?, '127.0.0.1', ?, 1, 900, '单挑', 1, 1)",
        [key, key, 27050 + index]
      );
      createdServerKeys.push(key);
      await q(
        "INSERT INTO server_status (server_id, name, map, players, max_players, ping_ms, online) VALUES (?, ?, 'esf_cell', 4, 16, 10, 1)",
        [inserted.insertId, key]
      );
    }

    // 约战房：live + 有人在座 + 有观战
    // day_date / day_seq 显式给值：uniq_challenge_day_seq 是唯一键，
    // 留 NULL 会拿间隙锁，和并行跑的其它测试文件互锁（ER_LOCK_DEADLOCK）。
    const room = await withDeadlockRetry(() =>
      q(
        "INSERT INTO challenge_rooms (host_id, title, mode, server_key, status, started_at, max_players, time_limit_sec, day_date, day_seq) VALUES (?, ?, '1v1', ?, 'live', NOW(), 2, 900, CURDATE(), ?)",
        [owner.insertId, '压测房_' + key, key, 900000 + index]
      )
    );
    createdRoomIds.push(Number(room.insertId));
    await q("INSERT INTO challenge_room_players (room_id, user_id, team, ready) VALUES (?, ?, 'a', 1)", [
      Number(room.insertId),
      owner.insertId,
    ]);
    await q("INSERT INTO challenge_spectators (room_id, user_id) VALUES (?, ?)", [
      Number(room.insertId),
      opponent.insertId,
    ]);

    // 排位对局：live + 两名选手
    const match = await q(
      "INSERT INTO ranked_matches (mode, server_key, map, status) VALUES ('1v1', ?, 'esf_cell', 'live')",
      [key]
    );
    createdMatchIds.push(Number(match.insertId));
    await q(
      "INSERT INTO ranked_match_players (match_id, user_id, team, slot, ready, rating_before) VALUES (?, ?, 'a', 1, 1, 1000), (?, ?, 'b', 2, 1, 1000)",
      [Number(match.insertId), owner.insertId, Number(match.insertId), opponent.insertId]
    );

    // 擂台票据：观战 + 排队（擂台态的观战人数/排队人数都来自票据）
    const spectatorTicket = await q(
      "INSERT INTO arena_tickets (token, user_id, server_key, purpose, state, match_id) VALUES (?, ?, ?, 'spectate', 'spectating', ?)",
      ['t' + String(index).padStart(31, '0'), opponent.insertId, key, Number(match.insertId)]
    );
    createdTicketIds.push(Number(spectatorTicket.insertId));
    const queueTicket = await q(
      "INSERT INTO arena_tickets (token, user_id, server_key, purpose, state) VALUES (?, ?, ?, 'join', 'queued')",
      ['q' + String(index).padStart(31, '0'), userId, key]
    );
    createdTicketIds.push(Number(queueTicket.insertId));
  }
}

before(async () => {
  assert.ok(await ping(), '数据库不可用：请先起本机开发实例并跑 migrate');
  const hash = bcrypt.hashSync(password, 4);
  const inserted = await q(
    "INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)",
    [username, hash, '查询计数_' + stamp, 'user']
  );
  userId = inserted.insertId;

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;

  const login = await api('POST', '/api/auth/login', {
    body: { username, password },
  });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  token = login.body.data.accessToken;

  await buildWorstCase();
});

after(async () => {
  if (createdTicketIds.length) {
    await q('DELETE FROM arena_tickets WHERE id IN (' + createdTicketIds.map(() => '?').join(',') + ')', createdTicketIds);
  }
  if (createdMatchIds.length) {
    await q('DELETE FROM ranked_matches WHERE id IN (' + createdMatchIds.map(() => '?').join(',') + ')', createdMatchIds);
  }
  if (createdRoomIds.length) {
    await q('DELETE FROM challenge_rooms WHERE id IN (' + createdRoomIds.map(() => '?').join(',') + ')', createdRoomIds);
  }
  if (createdServerKeys.length) {
    await q('DELETE FROM servers WHERE server_key IN (' + createdServerKeys.map(() => '?').join(',') + ')', createdServerKeys);
  }
  await q('DELETE FROM users WHERE username LIKE ?', ['sq_%' + stamp]);
  await new Promise((resolve) => server.close(resolve));
  await close();
});

test('GET /api/servers：最坏态下单请求查询数不超过 8 条', async () => {
  process.env.SERVERS_CACHE_MS = '0';
  serversCache.clear();
  bumpRoomState();

  const authBaseline = await measureAuthBaseline();

  queryCount = 0;
  queryLog = [];
  const started = Date.now();
  const res = await api('GET', '/api/servers', { token });
  const elapsed = Date.now() - started;

  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(res.body.data.servers.length >= 4, '至少要能看到 4 台服务器');

  const endpointQueries = queryCount - authBaseline;
  // 改造前的口径：3 + 活跃排位局数 + Σ每台服务器(0|3|4|7)
  const oldFormula = 3 + createdMatchIds.length + SERVER_KEYS.length * 7;
  assert.ok(
    endpointQueries <= 8,
    '端点自身查询数应 ≤ 8，实际 ' + endpointQueries + '（请求总数 ' + queryCount + '，认证基线 ' + authBaseline + '；改造前口径约 ' + oldFormula + ' 条）'
  );
  console.log(
    '[query-count] 最坏态：端点查询数=' + endpointQueries +
      '，请求总数=' + queryCount + '（认证基线 ' + authBaseline + '），旧口径约 ' + oldFormula +
      ' 条，耗时 ' + elapsed + 'ms'
  );
  console.log('[query-count] 查询清单:\n  ' + queryLog.join('\n  '));
});

test('GET /api/servers：5s 短缓存命中时不再打数据库', async () => {
  process.env.SERVERS_CACHE_MS = '5000';
  serversCache.clear();
  bumpRoomState();

  const first = await api('GET', '/api/servers', { token });
  assert.equal(first.status, 200);

  const authBaseline = await measureAuthBaseline();
  queryCount = 0;
  const second = await api('GET', '/api/servers', { token });
  assert.equal(second.status, 200);
  const endpointQueries = queryCount - authBaseline;
  assert.ok(endpointQueries <= 1, '缓存命中时端点查询数应 ≤ 1，实际 ' + endpointQueries);
  assert.deepEqual(second.body.data.servers, first.body.data.servers, '缓存返回的内容必须与首次一致');
});

test('GET /api/servers：房态变化后缓存立刻失效（不出现锁服了还能进）', async () => {
  process.env.SERVERS_CACHE_MS = '5000';
  serversCache.clear();
  bumpRoomState();

  const before = await api('GET', '/api/servers', { token });
  assert.equal(before.status, 200);

  // 模拟一次写操作（房态版本 +1）
  bumpRoomState();

  const authBaseline = await measureAuthBaseline();
  queryCount = 0;
  const after = await api('GET', '/api/servers', { token });
  assert.equal(after.status, 200);
  const endpointQueries = queryCount - authBaseline;
  assert.ok(endpointQueries > 1, '房态变了就必须重新查库，实际端点查询数 ' + endpointQueries);
});
