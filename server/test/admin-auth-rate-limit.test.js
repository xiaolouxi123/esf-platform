'use strict';

/**
 * 限速（评审方案 §4.4）：登录与两步验证分开计数；管理台高风险写操作按操作人限速。
 * 这个文件单独开 RATE_LIMIT_ENFORCE=1（测试环境默认不限流），并把管理台写限速调到 3 次方便验证。
 *
 * 准备阶段不通过接口登录（那样会占掉登录限速的额度），直接签一个会话。
 */

process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_ENFORCE = '1';
process.env.ADMIN_WRITE_RATE_LIMIT = '3';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, one, close } = require('../src/db');
const { signAccessToken } = require('../src/middleware/auth');
const sessions = require('../src/services/sessions');

const stamp = Date.now().toString(36);
const PASSWORD = 'RatePass_1';
let server;
let base;
let user;

async function api(method, path, options) {
  const opts = options || {};
  const headers = { 'content-type': 'application/json' };
  if (opts.token) headers.authorization = 'Bearer ' + opts.token;
  const res = await fetch(base + path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;

  const username = 'rate_admin_' + stamp;
  const result = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, bcrypt.hashSync(PASSWORD, 4), '限速管理员_' + stamp, 'admin']
  );
  const id = Number(result.insertId);
  const row = await one('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
  const jti = await sessions.createSession(id, { headers: {}, socket: {} });
  user = { id, username, token: signAccessToken(row, jti) };
});

after(async () => {
  if (user) {
    await q('DELETE FROM user_sessions WHERE user_id = ?', [user.id]).catch(() => {});
    await q('DELETE FROM users WHERE id = ?', [user.id]).catch(() => {});
  }
  if (server) await new Promise((resolve) => server.close(resolve));
  await close();
});

test('登录限速：1 分钟内第 6 次被拦，响应体固定', async () => {
  const statuses = [];
  let last = null;
  for (let i = 0; i < 6; i += 1) {
    last = await api('POST', '/api/auth/login', { body: { username: user.username, password: 'wrong-password' } });
    statuses.push(last.status);
  }
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
  assert.equal(last.body.code, 'RATE_LIMITED');
  assert.ok(last.body.message);
});

test('两步验证单独计数：登录已被限速时 2FA 仍可用；2FA 自己第 6 次被拦', async () => {
  const statuses = [];
  for (let i = 0; i < 6; i += 1) {
    const res = await api('POST', '/api/auth/2fa/verify', { body: { challengeToken: 'not-a-token', code: '123456' } });
    statuses.push(res.status);
  }
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
});

test('管理台高风险写操作按操作人限速；读接口不受影响', async () => {
  const statuses = [];
  for (let i = 0; i < 4; i += 1) {
    const res = await api('PATCH', '/api/admin/users/999999', { token: user.token, body: {} });
    statuses.push(res.status);
  }
  // 账号不存在 → 404（限速器照样计数）
  assert.deepEqual(statuses, [404, 404, 404, 429]);

  const read = await api('GET', '/api/admin/users', { token: user.token });
  assert.equal(read.status, 200);
});
