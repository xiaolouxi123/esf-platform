'use strict';

// 协作者动态：GitHub → 平台事件入口，与管理台只读列表
process.env.NODE_ENV = 'test';
process.env.PULL_WEBHOOK_SECRET = 'test-secret-' + process.pid;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, ping, close } = require('../src/db');

const SECRET = process.env.PULL_WEBHOOK_SECRET;
const stamp = Date.now().toString(36);
let staffToken;
let staffId;
let server;
let base;

async function api(method, path, { token, body, secret } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  if (secret) headers['x-esf-secret'] = secret;
  const res = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json };
}

before(async () => {
  if (!(await ping())) throw new Error('数据库未启动');
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;

  const hash = await bcrypt.hash('Ops!2026test', 4);
  const rows = await q(
    'INSERT INTO users (username, password_hash, game_name, role, status) VALUES (?, ?, ?, ?, ?)',
    [`ops_${stamp}`, hash, `动态测试员_${stamp}`, 'ops', 'active']
  );
  staffId = rows.insertId;
  const login = await api('POST', '/api/auth/login', {
    body: { username: `ops_${stamp}`, password: 'Ops!2026test' },
  });
  staffToken = login.body.data.accessToken;
});

after(async () => {
  if (staffId) {
    await q('DELETE FROM ops_events WHERE actor = ?', ['tester-' + stamp]);
    await q('DELETE FROM users WHERE id = ?', [staffId]);
  }
  if (server) await new Promise((resolve) => server.close(resolve));
  await close();
});

test('没有密钥的事件被拒绝', async () => {
  const res = await api('POST', '/api/ops/pull-events', {
    body: { kind: 'pr', repo: 'esf', ref: '1', title: 'x' },
  });
  assert.equal(res.status, 401);
});

test('带密钥的事件写入后能在管理台读到', async () => {
  const actor = 'tester-' + stamp;
  const created = await api('POST', '/api/ops/pull-events', {
    secret: SECRET,
    body: {
      kind: 'pr',
      repo: 'xiaolouxi123/esf-platform',
      ref: '42',
      title: 'feat: 协作者分支测试',
      url: 'https://github.com/xiaolouxi123/esf-platform/pull/42',
      actor,
      action: 'opened',
    },
  });
  assert.equal(created.status, 200);
  assert.equal(created.body.ok, true);

  const list = await api('GET', '/api/admin/pull-events', { token: staffToken });
  assert.equal(list.status, 200);
  const hit = list.body.data.events.find((item) => item.actor === actor);
  assert.ok(hit, '新事件应在列表里');
  assert.equal(hit.kind, 'pr');
  assert.equal(hit.title, 'feat: 协作者分支测试');
});

test('未知 kind 归一为 pr，超长字段被截断', async () => {
  const actor = 'tester-' + stamp;
  const res = await api('POST', '/api/ops/pull-events', {
    secret: SECRET,
    body: { kind: 'weird', repo: 'r'.repeat(200), ref: '9', title: 't', actor },
  });
  assert.equal(res.status, 200);
  const rows = await q(
    'SELECT kind, repo FROM ops_events WHERE actor = ? ORDER BY id DESC LIMIT 1',
    [actor]
  );
  assert.equal(rows[0].kind, 'pr');
  assert.equal(rows[0].repo.length, 120);
});

test('普通玩家看不到协作者动态', async () => {
  const hash = await bcrypt.hash('Player!2026test', 4);
  const rows = await q(
    'INSERT INTO users (username, password_hash, game_name, role, status) VALUES (?, ?, ?, ?, ?)',
    [`ply_${stamp}`, hash, `普通玩家_${stamp}`, 'user', 'active']
  );
  const login = await api('POST', '/api/auth/login', {
    body: { username: `ply_${stamp}`, password: 'Player!2026test' },
  });
  const res = await api('GET', '/api/admin/pull-events', {
    token: login.body.data.accessToken,
  });
  assert.equal(res.status, 403);
  await q('DELETE FROM users WHERE id = ?', [rows.insertId]);
});
