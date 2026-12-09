'use strict';

// BYOS：社区服认领 → 验证 → 配置 → 撤销
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, ping, close } = require('../src/db');

const stamp = Date.now().toString(36);
let aliceToken;
let bobToken;
let opsToken;
let aliceId;
let bobId;
let opsId;
let serverKey;
let claimCode;

let server;
let base;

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

async function makeUser(prefix, nick, role = 'user') {
  const username = `${prefix}_${stamp}`;
  const password = 'ByosPassw0rd';
  const result = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, bcrypt.hashSync(password, 4), nick, role]
  );
  const login = await api('POST', '/api/auth/login', { body: { username, password } });
  assert.equal(login.status, 200, `登录失败: ${JSON.stringify(login.body)}`);
  return { id: result.insertId, token: login.body.data.accessToken, username, password };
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

  const alice = await makeUser('byos_a', `服主甲_${stamp}`);
  const bob = await makeUser('byos_b', `玩家乙_${stamp}`);
  const ops = await makeUser('byos_ops', `运营丙_${stamp}`, 'ops');
  aliceId = alice.id;
  aliceToken = alice.token;
  bobId = bob.id;
  bobToken = bob.token;
  opsId = ops.id;
  opsToken = ops.token;
});

after(async () => {
  if (serverKey) await q('DELETE FROM servers WHERE server_key = ?', [serverKey]);
  await q('DELETE FROM users WHERE id IN (?, ?, ?)', [aliceId, bobId, opsId]);
  await new Promise((resolve) => server.close(resolve));
  await close();
});

test('认领：格式校验', async () => {
  const bad = await api('POST', '/api/servers/claim', {
    token: aliceToken,
    body: { ip: 'not-an-ip', port: 27015, name: '我的服', maxPlayers: 16 },
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, 'BAD_REQUEST');
});

test('认领：成功生成一次性认领码', async () => {
  const res = await api('POST', '/api/servers/claim', {
    token: aliceToken,
    body: { ip: '127.0.0.1', port: 1, name: '甲的一号服', maxPlayers: 16 },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.ok(res.body.data.serverKey.startsWith('byo-'));
  assert.match(res.body.data.code, /^\d{6}$/);
  serverKey = res.body.data.serverKey;
  claimCode = res.body.data.code;

  const row = await q('SELECT * FROM servers WHERE server_key = ? LIMIT 1', [serverKey]);
  assert.equal(row[0].claim_status, 'pending');
  assert.equal(Number(row[0].owner_id), Number(aliceId));
  assert.equal(row[0].host_type, 'community');
  assert.ok(row[0].claim_token_hash);
});

test('认领：同地址已被他人认领时冲突', async () => {
  const res = await api('POST', '/api/servers/claim', {
    token: bobToken,
    body: { ip: '127.0.0.1', port: 1, name: '乙抢注', maxPlayers: 16 },
  });
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'CONFLICT');
});

test('验证：认领码错误被拒', async () => {
  const res = await api('POST', '/api/servers/claim/verify', {
    token: aliceToken,
    body: { serverKey, code: '000000' },
  });
  assert.equal(res.status, 400);
});

test('验证：码正确但服务器离线 → 不转 verified', async () => {
  const res = await api('POST', '/api/servers/claim/verify', {
    token: aliceToken,
    body: { serverKey, code: claimCode },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.verified, false);
  assert.equal(res.body.data.reason, 'offline');
  const row = await q('SELECT claim_status FROM servers WHERE server_key = ? LIMIT 1', [serverKey]);
  assert.equal(row[0].claim_status, 'pending');
});

test('我的服务器：返回本人认领列表', async () => {
  const res = await api('GET', '/api/servers/mine', { token: aliceToken });
  assert.equal(res.status, 200);
  const mine = res.body.data.servers;
  assert.ok(mine.some((s) => s.serverKey === serverKey));
  const own = mine.find((s) => s.serverKey === serverKey);
  assert.equal(own.claimStatus, 'pending');
});

test('配置：非认领人不能改', async () => {
  const res = await api('POST', `/api/servers/mine/${serverKey}/settings`, {
    token: bobToken,
    body: { allowChallenge: true, maxConcurrentRooms: 3 },
  });
  assert.equal(res.status, 403);
});

test('配置：认领人可更新开放配置', async () => {
  const res = await api('POST', `/api/servers/mine/${serverKey}/settings`, {
    token: aliceToken,
    body: { allowChallenge: true, allowRanked: false, maxConcurrentRooms: 3, openSchedule: '每日 19:00-24:00' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.server.allowChallenge, true);
  assert.equal(res.body.data.server.maxConcurrentRooms, 3);
  assert.equal(res.body.data.server.openSchedule, '每日 19:00-24:00');
});

test('撤销：普通玩家无权限，运营可撤销', async () => {
  const denied = await api('POST', `/api/servers/claim/${serverKey}/revoke`, { token: aliceToken });
  assert.equal(denied.status, 403);

  const ok = await api('POST', `/api/servers/claim/${serverKey}/revoke`, { token: opsToken });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.data.revoked, true);

  const mine = await api('GET', '/api/servers/mine', { token: aliceToken });
  assert.ok(!mine.body.data.servers.some((s) => s.serverKey === serverKey));
});
