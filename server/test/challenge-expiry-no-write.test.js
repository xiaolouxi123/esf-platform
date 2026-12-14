'use strict';

// 必须先设置：限流器会读它
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, ping, close } = require('../src/db');
const { expireChallenges } = require('../src/services/serverPoller');

const stamp = Date.now().toString(36);
const username = 'ex_' + stamp;
const password = 'Passw0rd_test';

const roomIds = [];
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

async function snapshotRooms() {
  const rows = await q(
    'SELECT id, status, updated_at, closed_at FROM challenge_rooms WHERE id IN (?, ?) ORDER BY id',
    roomIds
  );
  return rows.map((row) => ({
    id: Number(row.id),
    status: row.status,
    updatedAt: new Date(row.updated_at).getTime(),
    closedAt: row.closed_at ? new Date(row.closed_at).getTime() : null,
  }));
}

before(async () => {
  assert.ok(await ping(), '数据库不可用：请先起本机开发实例并跑 migrate');
  const hash = bcrypt.hashSync(password, 4);
  const inserted = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, hash, '过期回收_' + stamp, 'user']
  );
  userId = inserted.insertId;

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;

  const login = await api('POST', '/api/auth/login', { body: { username, password } });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  token = login.body.data.accessToken;

  // 房 1：live 且已超时（started_at 早于「单局时限 + 宽限」）
  // day_date / day_seq 显式给值：uniq_challenge_day_seq 是唯一键，留 NULL 会拿间隙锁。
  const live = await withDeadlockRetry(() =>
    q(
      "INSERT INTO challenge_rooms (host_id, title, mode, status, started_at, max_players, time_limit_sec, day_date, day_seq) VALUES (?, ?, '1v1', 'live', DATE_SUB(NOW(), INTERVAL 2000 SECOND), 2, 900, CURDATE(), ?)",
      [userId, '超时直播房_' + stamp, 900100]
    )
  );
  roomIds.push(Number(live.insertId));
  await q("INSERT INTO challenge_room_players (room_id, user_id, team, ready) VALUES (?, ?, 'a', 1)", [
    Number(live.insertId),
    userId,
  ]);

  // 房 2：waiting 且空房超时（创建超过 10 分钟仍没坐满）
  const waiting = await withDeadlockRetry(() =>
    q(
      "INSERT INTO challenge_rooms (host_id, title, mode, status, created_at, max_players, time_limit_sec, day_date, day_seq) VALUES (?, ?, '1v1', 'waiting', DATE_SUB(NOW(), INTERVAL 1200 SECOND), 2, 900, CURDATE(), ?)",
      [userId, '空房超时_' + stamp, 900101]
    )
  );
  roomIds.push(Number(waiting.insertId));
});

after(async () => {
  if (roomIds.length) {
    await q('DELETE FROM challenge_rooms WHERE id IN (' + roomIds.map(() => '?').join(',') + ')', roomIds);
  }
  await q('DELETE FROM users WHERE username = ?', [username]);
  await new Promise((resolve) => server.close(resolve));
  await close();
});

test('GET /api/challenges：读接口不再写库（房态零写入）', async () => {
  const before = await snapshotRooms();

  const res = await api('GET', '/api/challenges', { token });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const after = await snapshotRooms();
  assert.deepEqual(after, before, '读接口不能改 challenge_rooms 的任何字段（status / updated_at / closed_at）');
});

test('GET /api/challenges：过期的房在读接口里就不出现（读时判定过期）', async () => {
  const res = await api('GET', '/api/challenges', { token });
  assert.equal(res.status, 200);

  const liveRooms = res.body.data.liveRooms || [];
  const rooms = res.body.data.rooms || [];
  assert.ok(
    !liveRooms.some((room) => Number(room.id) === roomIds[0]),
    '超时的 live 房不该出现在 liveRooms 里'
  );
  assert.ok(
    !rooms.some((room) => Number(room.id) === roomIds[1]),
    '空房超时的 waiting 房不该出现在 rooms 里'
  );
});

test('过期回收由定时器驱动：没人访问也会被回收成终态', async () => {
  const before = await snapshotRooms();
  assert.equal(before[0].status, 'live');

  // 模拟 serverPoller 的 15s 定时器触发一次
  await expireChallenges();

  const after = await snapshotRooms();
  assert.equal(after[0].status, 'closed', '超时的 live 房应被回收为 closed');
  assert.equal(after[1].status, 'closed', '空房超时的 waiting 房应被回收为 closed');
  assert.ok(after[0].closedAt, 'closed_at 应被写入');
});

test('回收是幂等的：再跑一次不会报错也不会重复改', async () => {
  const before = await snapshotRooms();
  await expireChallenges();
  const after = await snapshotRooms();
  assert.deepEqual(after, before, '重复回收不应再改动任何行');
});
