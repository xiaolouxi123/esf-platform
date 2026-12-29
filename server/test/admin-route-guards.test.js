'use strict';

/**
 * 路由守卫与能力矩阵（静态 + 运行时）。
 *
 * 1) 源码扫描：src/routes/ 里不再出现旧式角色守卫（requireRole / requireAtLeast / middleware/roles），
 *    唯一例外是头衔模块（能力矩阵里没有「头衔管理」这项能力），例外必须带理由。
 * 2) 路由枚举：从 Express 应用里列出所有 /api/admin/* 路由，逐条断言
 *    「先 requireAuth、再 requireCapability」，且能力名在矩阵里存在。
 *    新增管理路由而忘了加能力守卫，这个测试直接失败。
 * 3) 运行时：无 Token → 401；玩家 Token → 403（update-upload 无 Token 时按旧约定回 403）。
 * 4) 能力矩阵：43 项、ops 28 / admin 40 / owner 43、对象级规则、指纹稳定。
 *
 * 前提：数据库已启动并跑过 migrate。用法：node --test test/admin-route-guards.test.js
 */

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, close } = require('../src/db');
const { requireAuth } = require('../src/middleware/auth');
const { adminWriteLimiter } = require('../src/middleware/rateLimit');
const permissions = require('../src/services/permissions');

const ROUTES_DIR = path.join(__dirname, '..', 'src', 'routes');
/** 允许保留角色守卫的路由文件，以及理由（评审要求「无未解释的旧式角色守卫」）。 */
const ROLE_GUARD_EXCEPTIONS = {
  'titles.js': '能力矩阵（定稿 43 项）里没有「头衔管理」能力；对象级限制已改走 canActOnRole',
};
/** 无 Token 时不回 401 的管理路由，以及理由。 */
const NO_TOKEN_NOT_401 = {
  '/api/admin/update-upload': '兼容运维脚本的 x-update-token 入口：无 Bearer 时按旧约定回 403「上传令牌无效」',
};

const stamp = Date.now().toString(36);
const PASSWORD = 'GuardPass_1';
let server;
let base;
let player = null;

function mountPathOf(layer) {
  const source = layer.regexp && layer.regexp.source ? layer.regexp.source : '';
  const matched = /^\^((?:\\\/[^\\(?]+)+)/.exec(source);
  return matched ? matched[1].replace(/\\\//g, '/') : '';
}

function listRoutes(stack, prefix, inherited, out) {
  const middlewares = inherited.slice();
  for (const layer of stack) {
    if (layer.route) {
      const routePath = typeof layer.route.path === 'string' ? layer.route.path : String(layer.route.path);
      out.push({
        path: prefix + routePath,
        methods: Object.keys(layer.route.methods),
        handlers: middlewares.concat(layer.route.stack.map((item) => item.handle)),
      });
      continue;
    }
    if (layer.handle && Array.isArray(layer.handle.stack)) {
      listRoutes(layer.handle.stack, prefix + mountPathOf(layer), middlewares, out);
      continue;
    }
    if (typeof layer.handle === 'function') middlewares.push(layer.handle);
  }
  return out;
}

function adminRoutes() {
  const all = listRoutes(app._router.stack, '', [], []);
  return all.filter((route) => route.path.indexOf('/api/admin') === 0);
}

function fillPath(routePath) {
  return routePath.replace(/:([A-Za-z0-9_]+)/g, (match, name) => {
    if (name === 'version') return '1.0.0';
    if (name === 'serverKey') return 'guard_none';
    return '1';
  });
}

async function call(method, url, token) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  const res = await fetch(base + url, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : '{}',
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;

  const username = 'guard_player_' + stamp;
  const result = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, bcrypt.hashSync(PASSWORD, 4), '守卫玩家_' + stamp, 'user']
  );
  player = { id: Number(result.insertId), username, token: null };
  const res = await call('POST', '/api/auth/login', null);
  assert.equal(res.status, 400, '空登录体应被参数校验拒绝');
  const login = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD }),
  });
  const body = await login.json();
  assert.equal(login.status, 200, '玩家登录失败: ' + JSON.stringify(body));
  player.token = body.data.accessToken;
});

after(async () => {
  if (player) {
    await q('DELETE FROM user_sessions WHERE user_id = ?', [player.id]).catch(() => {});
    await q('DELETE FROM users WHERE id = ?', [player.id]).catch(() => {});
  }
  if (server) await new Promise((resolve) => server.close(resolve));
  await close();
});

test('源码：routes/ 里没有旧式角色守卫（头衔模块是唯一且带理由的例外）', () => {
  const offenders = [];
  const files = fs.readdirSync(ROUTES_DIR).filter((file) => file.endsWith('.js'));
  for (const file of files) {
    const text = fs.readFileSync(path.join(ROUTES_DIR, file), 'utf8');
    const usesRoleGuard = /requireRole\s*\(/.test(text) || /requireAtLeast\s*\(/.test(text) || /middleware\/roles/.test(text);
    if (!usesRoleGuard) continue;
    if (!ROLE_GUARD_EXCEPTIONS[file]) offenders.push(file);
    if (ROLE_GUARD_EXCEPTIONS[file]) {
      assert.ok(/能力矩阵/.test(text), file + ' 保留了角色守卫，必须在文件里写明为什么');
    }
  }
  assert.deepEqual(offenders, [], '这些路由文件还在用角色守卫：' + offenders.join('、'));
  assert.equal(files.filter((file) => ROLE_GUARD_EXCEPTIONS[file]).length, 1);
});

test('路由枚举：每条 /api/admin/* 都有 requireAuth + requireCapability，能力名已定义', () => {
  const routes = adminRoutes();
  assert.ok(routes.length >= 40, '管理路由数量异常：' + routes.length);
  const problems = [];
  for (const route of routes) {
    const authIndex = route.handlers.findIndex((handler) => handler === requireAuth);
    const guardIndex = route.handlers.findIndex((handler) => handler && handler.guard === 'capability');
    const guard = guardIndex >= 0 ? route.handlers[guardIndex] : null;
    // 双认证入口（更新包上传）：守卫自己先认 x-update-token，再走 requireAuth + 能力检查。
    const selfAuth = Boolean(guard && guard.auth === 'token-or-jwt');
    if (authIndex < 0 && !selfAuth) problems.push(route.path + ' 缺 requireAuth');
    if (guardIndex < 0) {
      problems.push(route.path + ' 缺 requireCapability');
      continue;
    }
    if (authIndex >= 0 && authIndex > guardIndex) problems.push(route.path + ' 的能力守卫跑在 requireAuth 前面');
    const capability = guard.capability;
    if (!permissions.CAPABILITIES[capability]) problems.push(route.path + ' 用了未定义的能力 ' + capability);
    if (route.handlers.some((handler) => handler && handler.guard === 'role')) {
      problems.push(route.path + ' 仍在用角色守卫');
    }
    const writeMethods = route.methods.filter((method) => method !== 'get' && method !== 'head');
    if (writeMethods.length && !route.handlers.includes(adminWriteLimiter)) {
      problems.push(writeMethods.join('/').toUpperCase() + ' ' + route.path + ' 写接口缺 adminWriteLimiter');
    }
  }
  assert.deepEqual(problems, [], problems.join('\n'));
});

test('运行时：无 Token → 401；玩家 Token → 403（每条管理路由都拦得住）', async () => {
  const routes = adminRoutes();
  const problems = [];
  let checked = 0;
  for (const route of routes) {
    for (const rawMethod of route.methods) {
      const method = rawMethod.toUpperCase();
      if (method === 'HEAD') continue;
      const url = fillPath(route.path);
      const anonymous = await call(method, url, null);
      const expectedAnonymous = NO_TOKEN_NOT_401[route.path] ? 403 : 401;
      if (anonymous.status !== expectedAnonymous) {
        problems.push(method + ' ' + route.path + ' 无 Token 应回 ' + expectedAnonymous + '，实际 ' + anonymous.status);
      }
      const asPlayer = await call(method, url, player.token);
      if (asPlayer.status !== 403) {
        problems.push(method + ' ' + route.path + ' 玩家 Token 应回 403，实际 ' + asPlayer.status + ' ' + JSON.stringify(asPlayer.body).slice(0, 120));
      }
      checked += 2;
    }
  }
  assert.ok(checked >= 80, '检查的请求数异常：' + checked);
  assert.deepEqual(problems, [], problems.join('\n'));
});

test('能力矩阵：43 项；ops 28 / admin 40 / owner 43；角色集合只含 staff', () => {
  const all = Object.keys(permissions.CAPABILITIES);
  assert.equal(all.length, 43);
  assert.equal(permissions.capabilitiesFor('ops').length, 28);
  assert.equal(permissions.capabilitiesFor('admin').length, 40);
  assert.equal(permissions.capabilitiesFor('owner').length, 43);
  assert.equal(permissions.capabilitiesFor('user').length, 0);
  assert.equal(permissions.capabilitiesFor('creator').length, 0);
  for (const capability of all) {
    const roles = permissions.CAPABILITIES[capability];
    assert.ok(roles.length >= 1, capability + ' 没有角色');
    for (const role of roles) {
      assert.ok(['ops', 'admin', 'owner'].includes(role), capability + ' 给了非 staff 角色 ' + role);
    }
    assert.ok(permissions.CAPABILITY_LABELS[capability], capability + ' 缺中文名');
  }
  const ownerOnly = all.filter((capability) => permissions.CAPABILITIES[capability].length === 1);
  assert.deepEqual(ownerOnly.sort(), ['invites.manage', 'owner.transfer', 'users.delete']);
});

test('对象级：ops 只能处置 user / creator；owner 谁都不能处置', () => {
  assert.equal(permissions.canActOnRole('ops', 'user'), true);
  assert.equal(permissions.canActOnRole('ops', 'creator'), true);
  assert.equal(permissions.canActOnRole('ops', 'ops'), false);
  assert.equal(permissions.canActOnRole('ops', 'admin'), false);
  assert.equal(permissions.canActOnRole('ops', 'owner'), false);
  assert.equal(permissions.canActOnRole('admin', 'admin'), true);
  assert.equal(permissions.canActOnRole('admin', 'owner'), false);
  assert.equal(permissions.canActOnRole('owner', 'owner'), false);
  assert.equal(permissions.canActOnRole('user', 'user'), false);
});

test('能力清单带版本与指纹；指纹与角色无关且稳定', () => {
  const ops = permissions.describeCapabilities('ops');
  const owner = permissions.describeCapabilities('owner');
  assert.equal(ops.version, permissions.CAPABILITIES_VERSION);
  assert.match(ops.digest, /^[0-9a-f]{16}$/);
  assert.equal(ops.digest, owner.digest);
  assert.equal(ops.digest, permissions.capabilitiesDigest());
  assert.deepEqual(ops.limits.opsTargetRoles, ['user', 'creator']);
  assert.equal(ops.capabilities.length, 28);
});

test('requireCapability 对未定义的能力直接抛错（写错能力名会在启动时炸）', () => {
  assert.throws(() => permissions.requireCapability('no.such.capability'), /未定义的能力/);
  const guard = permissions.requireCapability('rooms.view');
  assert.equal(guard.guard, 'capability');
  assert.equal(guard.capability, 'rooms.view');
});
