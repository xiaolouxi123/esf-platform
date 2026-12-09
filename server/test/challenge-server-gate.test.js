'use strict';

// 约战建房闸门：平台服直接放行；社区服要已验证、开放约战、不超并发、在开放时段。
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, ping, close } = require('../src/db');

const stamp = Date.now().toString(36);
const keys = [];
const roomIds = [];
const userIds = [];
let server;
let base;
let userToken;
let userId;

async function api(method, path, { token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json };
}

async function makeServer({
  hostType = 'community',
  claimStatus = 'verified',
  allowChallenge = 1,
  maxRooms = 1,
  schedule = null,
} = {}) {
  const key = `gate_${stamp}_${keys.length + 1}`;
  const inserted = await q(
    `INSERT INTO servers (server_key, name, ip, port, enabled, sort, is_challenge, is_match,
                          host_type, claim_status, allow_challenge, max_concurrent_rooms, open_schedule)
     VALUES (?, ?, ?, ?, 1, 900, 1, 0, ?, ?, ?, ?, ?)`,
    [key, key, '127.0.0.1', 27015 + keys.length, hostType, claimStatus, allowChallenge, maxRooms, schedule]
  );
  await q(
    'INSERT INTO server_status (server_id, online, players, max_players) VALUES (?, 1, 0, 16)',
    [inserted.insertId]
  );
  keys.push(key);
  return key;
}

async function openRoom(serverKey, token = userToken) {
  const res = await api('POST', '/api/challenges', {
    token,
    body: { mode: '1v1', serverKey },
  });
  if (res.status === 201) roomIds.push(res.body.data.room.id);
  return res;
}

/** 建一个干净的登录用户，返回 token（房间占用是按 host 的） */
async function freshUser(suffix) {
  const username = `gate_${suffix}_${stamp}`;
  const password = 'GatePassw0rd';
  const inserted = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, bcrypt.hashSync(password, 4), `闸门${suffix}_${stamp}`, 'user']
  );
  const login = await api('POST', '/api/auth/login', { body: { username, password } });
  assert.equal(login.status, 200, `登录失败: ${JSON.stringify(login.body)}`);
  userIds.push(inserted.insertId);
  return { id: inserted.insertId, token: login.body.data.accessToken };
}

/** 两小时后的一小时窗口，保证当前时间不在其中 */
function outsideWindow() {
  const at = new Date(Date.now() + 2 * 3600 * 1000);
  const from = String(at.getHours()).padStart(2, '0');
  const to = String((at.getHours() + 1) % 24).padStart(2, '0');
  return `${from}:00-${to}:00`;
}

before(async () => {
  const dbUp = await ping();
  assert.ok(dbUp, '数据库不可用：请先 npm run db:start 并 npm run migrate');

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });

  const username = `gate_${stamp}`;
  const password = 'GatePassw0rd';
  const inserted = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, bcrypt.hashSync(password, 4), `闸门测试员_${stamp}`, 'user']
  );
  userId = inserted.insertId;
  const login = await api('POST', '/api/auth/login', { body: { username, password } });
  assert.equal(login.status, 200, `登录失败: ${JSON.stringify(login.body)}`);
  userToken = login.body.data.accessToken;
});

after(async () => {
  if (roomIds.length > 0) await q('DELETE FROM challenge_rooms WHERE id IN (?)', [roomIds]);
  if (keys.length > 0) await q('DELETE FROM servers WHERE server_key IN (?)', [keys]);
  if (userIds.length > 0) await q('DELETE FROM users WHERE id IN (?)', [userIds]);
  if (userId) await q('DELETE FROM users WHERE id = ?', [userId]);
  await new Promise((resolve) => server.close(resolve));
  await close();
});

test('社区服未验证：不能开约战', async () => {
  const key = await makeServer({ claimStatus: 'pending' });
  const res = await openRoom(key);
  assert.equal(res.status, 400);
  assert.match(res.body.message, /还没通过验证/);
});

test('社区服已验证但未开放约战：被拒', async () => {
  const key = await makeServer({ allowChallenge: 0 });
  const res = await openRoom(key);
  assert.equal(res.status, 400);
  assert.match(res.body.message, /没有开放约战/);
});

test('社区服开放时段外：被拒', async () => {
  const key = await makeServer({ schedule: outsideWindow() });
  const res = await openRoom(key);
  assert.equal(res.status, 400);
  assert.match(res.body.message, /只在 .* 开放约战/);
});

test('社区服并发上限：第二间房被拒', async () => {
  const key = await makeServer({ maxRooms: 1 });
  const first = await openRoom(key);
  assert.equal(first.status, 201, JSON.stringify(first.body));

  // 换一个用户开第二间，避免「你已经在约战房间中」抢先报错
  const other = await freshUser('b');
  const res = await openRoom(key, other.token);
  assert.equal(res.status, 409);
  assert.match(res.body.message, /已达上限/);
});

test('平台服不受社区服限制：直接开房', async () => {
  const key = await makeServer({ hostType: 'platform', claimStatus: 'unclaimed', allowChallenge: 0 });
  const user = await freshUser('c');
  const res = await openRoom(key, user.token);
  assert.equal(res.status, 201, JSON.stringify(res.body));
});
