'use strict';

/**
 * 认证与会话（评审方案 §4.4、§5.6、§7）：
 *   JWT 声明与校验、值班台短会话、撤销与失效策略、临时密码（有效期 / 强制改密 / 只出现一次）、
 *   两步验证与其它设备失效、安全响应头、请求 ID。
 *
 * 前提：数据库已启动并跑过 migrate（含 061）。用法：node --test test/admin-auth-session.test.js
 */

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = require('../src/app');
const env = require('../src/env');
const { q, one, close } = require('../src/db');
const totp = require('../src/services/totp');
const permissions = require('../src/services/permissions');

const stamp = Date.now().toString(36);
const PASSWORD = 'AuthPass_1';
const NEW_PASSWORD = 'AuthPass_2';
const U = {};
const created = [];
let server;
let base;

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
  const username = 'auth_' + key + '_' + stamp;
  const result = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, bcrypt.hashSync(PASSWORD, 4), '认证' + key + '_' + stamp, role]
  );
  const id = Number(result.insertId);
  created.push(id);
  U[key] = { id, username, role, token: null };
  return U[key];
}

async function login(user, password, client) {
  const body = { username: user.username, password: password || PASSWORD };
  if (client) body.client = client;
  const res = await api('POST', '/api/auth/login', { body });
  if (res.status === 200 && res.body.data.accessToken) user.token = res.body.data.accessToken;
  return res;
}

function craftToken(user, options) {
  const opts = options || {};
  const payload = { sub: user.id, tv: opts.tv === undefined ? 1 : opts.tv, username: user.username, scope: 'access' };
  const signOptions = { algorithm: 'HS256', expiresIn: opts.expiresIn === undefined ? 600 : opts.expiresIn };
  if (opts.issuer) signOptions.issuer = opts.issuer;
  if (opts.audience) signOptions.audience = opts.audience;
  if (opts.algorithm) signOptions.algorithm = opts.algorithm;
  return jwt.sign(payload, opts.secret === undefined ? env.jwtSecret : opts.secret, signOptions);
}

async function tokenVersion(user) {
  const row = await one('SELECT token_version FROM users WHERE id = ? LIMIT 1', [user.id]);
  return Number(row.token_version);
}

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;

  const stale = await q("SELECT id FROM users WHERE username LIKE 'auth\\_%'");
  for (const row of stale) created.push(Number(row.id));

  await makeUser('admin', 'admin');
  await makeUser('p1', 'user');
  await makeUser('p2', 'user');
  await makeUser('p3', 'user');
  await makeUser('p4', 'user');
  for (const key of ['admin', 'p1', 'p2', 'p3', 'p4']) {
    const res = await login(U[key]);
    assert.equal(res.status, 200, key + ' 登录失败');
  }
});

after(async () => {
  for (const id of created) {
    // 先查主键、再按主键删：按非索引列直接 DELETE 会全表扫描并锁住整张表，堵住并行跑的其他测试文件。
    for (const [table, pk, column] of [
      ['user_sessions', 'id', 'user_id'],
      ['moderation_sanctions', 'id', 'user_id'],
      ['moderation_reports', 'id', 'target_user_id'],
      ['moderation_reports', 'id', 'reporter_id'],
      ['arena_tickets', 'id', 'user_id'],
      ['launch_tokens', 'id', 'user_id'],
      ['ranked_match_players', 'match_id', 'user_id'],
      ['coin_transactions', 'id', 'user_id'],
    ]) {
      const rows = await q('SELECT ' + pk + ' FROM ' + table + ' WHERE ' + column + ' = ?', [id]).catch(() => []);
      const ids = rows.map((row) => Number(row[pk]));
      if (ids.length) await q('DELETE FROM ' + table + ' WHERE ' + pk + ' IN (?)', [ids]).catch(() => {});
    }
    await q('DELETE FROM password_reset_grants WHERE user_id = ?', [id]).catch(() => {});
    await q('DELETE FROM wallets WHERE user_id = ?', [id]).catch(() => {});
    await q('DELETE FROM users WHERE id = ?', [id]).catch(() => {});
  }
  if (server) await new Promise((resolve) => server.close(resolve));
  await close();
});

test('JWT 声明：新 Token 带齐 iss / aud / sub / exp / iat / jti / scope', async () => {
  const res = await login(U.p1);
  const decoded = jwt.decode(res.body.data.accessToken);
  assert.equal(decoded.iss, env.jwtIssuer);
  assert.equal(decoded.aud, env.jwtAudience);
  assert.equal(decoded.sub, U.p1.id);
  assert.equal(decoded.scope, 'access');
  assert.ok(decoded.jti && decoded.jti.length >= 16);
  assert.ok(decoded.exp > decoded.iat);
  assert.equal(decoded.exp - decoded.iat, env.jwtTtlSeconds);
  assert.equal(res.body.data.expiresIn, env.jwtTtlSeconds);
});

test('JWT 校验：伪造签名 / 过期 / 错签发者 / 错受众 / alg=none 一律 401', async () => {
  const tv = await tokenVersion(U.p1);
  const cases = {
    '伪造签名': craftToken(U.p1, { tv, secret: 'wrong-secret-wrong-secret' }),
    '已过期': craftToken(U.p1, { tv, expiresIn: -10 }),
    '错签发者': craftToken(U.p1, { tv, issuer: 'evil', audience: env.jwtAudience }),
    '错受众': craftToken(U.p1, { tv, issuer: env.jwtIssuer, audience: 'evil' }),
    'alg=none': craftToken(U.p1, { tv, algorithm: 'none', secret: '' }),
    '令牌版本不符': craftToken(U.p1, { tv: tv + 100 }),
  };
  for (const name of Object.keys(cases)) {
    const res = await api('GET', '/api/me', { token: cases[name] });
    assert.equal(res.status, 401, name + ' 应回 401，实际 ' + res.status);
  }
});

test('旧 Token（没有 iss / aud）：宽限期内可用，超过宽限期后 401', async () => {
  const tv = await tokenVersion(U.p1);
  const legacy = craftToken(U.p1, { tv });

  const before = await api('GET', '/api/me', { token: legacy });
  assert.equal(before.status, 200, '宽限期内旧 Token 应可用');

  const saved = env.jwtLegacyAcceptUntil;
  env.jwtLegacyAcceptUntil = Math.floor(Date.now() / 1000) - 1;
  try {
    const after = await api('GET', '/api/me', { token: legacy });
    assert.equal(after.status, 401, '超过宽限期后旧 Token 应失效');
  } finally {
    env.jwtLegacyAcceptUntil = saved;
  }
});

test('值班台会话：单独受众 + 更短有效期，能正常访问管理接口', async () => {
  const res = await login(U.admin, PASSWORD, 'admin-console');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.expiresIn, env.adminConsoleTokenTtlSeconds);
  const decoded = jwt.decode(res.body.data.accessToken);
  assert.equal(decoded.aud, env.adminConsoleAudience);
  assert.equal(decoded.exp - decoded.iat, env.adminConsoleTokenTtlSeconds);
  assert.ok(env.adminConsoleTokenTtlSeconds < env.jwtTtlSeconds, '值班台会话应比普通会话短');

  const caps = await api('GET', '/api/admin/capabilities', { token: res.body.data.accessToken });
  assert.equal(caps.status, 200);
  // 版本号跟着能力矩阵走（新增 ranked.settle 后为 2），别再写死数字。
  assert.equal(caps.body.data.version, permissions.CAPABILITIES_VERSION);
  assert.match(caps.body.data.digest, /^[0-9a-f]{16}$/);
});

test('失效策略：改角色 / 封禁 / 改密码后，旧 Token 立即 401', async () => {
  const target = U.p3;
  await login(target);

  const role = await api('PATCH', '/api/admin/users/' + target.id, { token: U.admin.token, body: { role: 'creator' } });
  assert.equal(role.status, 200);
  assert.equal((await api('GET', '/api/me', { token: target.token })).status, 401, '改角色后旧 Token 应失效');

  await login(target);
  const ban = await api('PATCH', '/api/admin/users/' + target.id, { token: U.admin.token, body: { status: 'banned' } });
  assert.equal(ban.status, 200);
  assert.equal((await api('GET', '/api/me', { token: target.token })).status, 401, '封禁后旧 Token 应失效');

  const unban = await api('PATCH', '/api/admin/users/' + target.id, { token: U.admin.token, body: { status: 'active' } });
  assert.equal(unban.status, 200);
  await login(target);
  const changed = await api('PATCH', '/api/me', { token: target.token, body: { oldPassword: PASSWORD, newPassword: NEW_PASSWORD } });
  assert.equal(changed.status, 200);
  assert.equal((await api('GET', '/api/me', { token: target.token })).status, 401, '改密码后旧 Token 应失效');
  const relogin = await login(target, NEW_PASSWORD);
  assert.equal(relogin.status, 200);
  // 改回原密码，后面的用例不受影响
  const back = await api('PATCH', '/api/me', { token: target.token, body: { oldPassword: NEW_PASSWORD, newPassword: PASSWORD } });
  assert.equal(back.status, 200);
});

test('临时密码：只出现一次、有有效期、改密前只放行改密码 / 登出 / 读资料', async () => {
  const target = U.p1;
  const reset = await api('POST', '/api/admin/users/' + target.id + '/reset-password', { token: U.admin.token });
  assert.equal(reset.status, 200);
  const temp = reset.body.data.tempPassword;
  assert.match(temp, /^ESF-/);
  assert.equal(reset.body.data.mustChangePassword, true);
  assert.ok(reset.body.data.expiresAt, '应返回临时密码的过期时间');

  // 审计里不能有临时密码
  const audit = await one(
    "SELECT detail FROM audit_logs WHERE action = 'user.reset_password' AND target_id = ? ORDER BY id DESC LIMIT 1",
    [target.id]
  );
  const detailText = typeof audit.detail === 'string' ? audit.detail : JSON.stringify(audit.detail);
  assert.ok(!detailText.includes(temp), '审计里不能出现临时密码');
  assert.ok(detailText.includes('expiresAt'));

  // 旧会话全部失效
  assert.equal((await api('GET', '/api/me', { token: target.token })).status, 401);

  const logged = await api('POST', '/api/auth/login', { body: { username: target.username, password: temp } });
  assert.equal(logged.status, 200);
  assert.equal(logged.body.data.user.mustChangePassword, true);
  const tempToken = logged.body.data.accessToken;

  assert.equal((await api('GET', '/api/me', { token: tempToken })).status, 200, '读自己的资料应放行');
  const blocked = await api('GET', '/api/servers', { token: tempToken });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, 'PASSWORD_CHANGE_REQUIRED');
  const profile = await api('PATCH', '/api/me', { token: tempToken, body: { gameName: '偷改昵称' } });
  assert.equal(profile.status, 403, '改密前不能改资料');
  assert.equal((await api('POST', '/api/auth/logout', { token: tempToken })).status, 200, '登出应放行');

  // 用临时密码重新登录 → 改密
  const again = await api('POST', '/api/auth/login', { body: { username: target.username, password: temp } });
  assert.equal(again.status, 200);
  const changed = await api('PATCH', '/api/me', {
    token: again.body.data.accessToken,
    body: { oldPassword: temp, newPassword: NEW_PASSWORD },
  });
  assert.equal(changed.status, 200);

  const withTemp = await api('POST', '/api/auth/login', { body: { username: target.username, password: temp } });
  assert.equal(withTemp.status, 401, '改密后临时密码不能再用');
  const withNew = await api('POST', '/api/auth/login', { body: { username: target.username, password: NEW_PASSWORD } });
  assert.equal(withNew.status, 200);
  assert.equal(withNew.body.data.user.mustChangePassword, false);

  const grant = await one('SELECT user_id FROM password_reset_grants WHERE user_id = ? LIMIT 1', [target.id]);
  assert.equal(grant, null, '改密后有效期登记应作废');
});

test('临时密码过期：不能再登录，只能再找管理员重置', async () => {
  const target = U.p2;
  const reset = await api('POST', '/api/admin/users/' + target.id + '/reset-password', { token: U.admin.token });
  assert.equal(reset.status, 200);
  const temp = reset.body.data.tempPassword;

  await q('UPDATE password_reset_grants SET expires_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE user_id = ?', [target.id]);
  const expired = await api('POST', '/api/auth/login', { body: { username: target.username, password: temp } });
  assert.equal(expired.status, 403);
  assert.equal(expired.body.code, 'TEMP_PASSWORD_EXPIRED');

  const again = await api('POST', '/api/admin/users/' + target.id + '/reset-password', { token: U.admin.token });
  assert.equal(again.status, 200);
  const fresh = await api('POST', '/api/auth/login', { body: { username: target.username, password: again.body.data.tempPassword } });
  assert.equal(fresh.status, 200, '重新重置后的临时密码应可用');
});

test('两步验证：登录要中间票据，动态码通过才发 Token；开启后其它设备会话失效', async () => {
  // 用独立的账号：前面的用例会重置 p2 的密码
  const target = U.p4;
  const other = await api('POST', '/api/auth/login', { body: { username: target.username, password: PASSWORD } });
  assert.equal(other.status, 200);
  const otherToken = other.body.data.accessToken;

  const setup = await api('POST', '/api/auth/2fa/setup', { token: target.token });
  assert.equal(setup.status, 200);
  const secret = setup.body.data.secret;

  const enable = await api('POST', '/api/auth/2fa/enable', { token: target.token, body: { code: totp.codeAt(secret) } });
  assert.equal(enable.status, 200);
  assert.equal(enable.body.data.backupCodes.length, 10);

  assert.equal((await api('GET', '/api/me', { token: otherToken })).status, 401, '开启两步验证后其它设备应失效');
  assert.equal((await api('GET', '/api/me', { token: target.token })).status, 200, '当前设备保留');

  const first = await api('POST', '/api/auth/login', { body: { username: target.username, password: PASSWORD, client: 'admin-console' } });
  assert.equal(first.status, 200);
  assert.equal(first.body.data.twoFactorRequired, true);
  assert.ok(first.body.data.challengeToken);

  const wrong = await api('POST', '/api/auth/2fa/verify', {
    body: { challengeToken: first.body.data.challengeToken, code: '000000' },
  });
  assert.equal(wrong.status, 401);

  const right = await api('POST', '/api/auth/2fa/verify', {
    body: { challengeToken: first.body.data.challengeToken, code: totp.codeAt(secret) },
  });
  assert.equal(right.status, 200);
  const decoded = jwt.decode(right.body.data.accessToken);
  assert.equal(decoded.aud, env.adminConsoleAudience, '中间票据里带着 client，第二步应发值班台会话');

  const disable = await api('POST', '/api/auth/2fa/disable', { token: target.token, body: { password: PASSWORD } });
  assert.equal(disable.status, 200);
  const plain = await api('POST', '/api/auth/login', { body: { username: target.username, password: PASSWORD } });
  assert.equal(plain.status, 200);
  assert.ok(plain.body.data.accessToken);
});

test('安全响应头：/admin/ 有严格 CSP；API 有 nosniff、禁止嵌入与请求 ID', async () => {
  const page = await fetch(base + '/admin/');
  const csp = page.headers.get('content-security-policy') || '';
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');

  const requestId = 'auth-req-' + stamp;
  const caps = await api('GET', '/api/admin/capabilities', { token: U.admin.token, headers: { 'x-request-id': requestId } });
  assert.equal(caps.status, 200);
  assert.equal(caps.headers.get('x-request-id'), requestId);
  assert.equal(caps.headers.get('x-content-type-options'), 'nosniff');
  assert.match(caps.headers.get('content-security-policy') || '', /default-src 'none'/);
});

test('错误响应带请求 ID', async () => {
  const missing = await api('GET', '/api/nope');
  assert.equal(missing.status, 404);
  assert.ok(missing.body.requestId, '404 响应要带 requestId');
  assert.equal(missing.headers.get('x-request-id'), missing.body.requestId);
});
