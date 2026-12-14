'use strict';

// 必须在 require 项目模块之前设置：
//   NODE_ENV=test         —— 限流在测试环境默认跳过
//   RATE_LIMIT_ENFORCE=1  —— 这里显式打开，否则限流逻辑没有任何覆盖
// env.nodeEnv 与限流阈值都在模块加载时定型，所以这两行必须放在最前面。
process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_ENFORCE = '1';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, ping, close } = require('../src/db');

const stamp = Date.now().toString(36);
const password = 'RateLimitPass_1';

const POLLER_COUNT = 10;   // 模拟 10 个客户端
const POLL_ROUNDS = 24;    // 客户端 2.5s 轮询一次 → 60s 窗口内 24 次
const HEARTBEAT_ROUNDS = 3; // 客户端 20s 一次心跳 → 60s 窗口内 3 次
const BURST = 200;          // 单用户高频打同一个端点

const usernames = Array.from(
  { length: POLLER_COUNT + 2 },
  (_, i) => `t_rl_${i}_${stamp}`
);

let server;
let base;
const ids = [];
const tokens = [];
const ips = [];

async function api(method, path, { token, body, ip } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  // 登录限流按 IP 计数（登录时还没有 req.user），
  // 所以给每个账号一个不同的来源 IP，模拟「不同客户端各自登录」。
  if (ip) headers['x-forwarded-for'] = ip;

  const res = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function login(username, ip) {
  const res = await api('POST', '/api/auth/login', {
    body: { username, password },
    ip,
  });
  assert.equal(res.status, 200, `登录失败: ${username}`);
  assert.ok(res.body.data.accessToken, '登录应返回 accessToken');
  return res.body.data.accessToken;
}

before(async () => {
  assert.ok(await ping(), '数据库不可用');
  const hash = bcrypt.hashSync(password, 4);

  for (let i = 0; i < usernames.length; i++) {
    const result = await q(
      'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
      [usernames[i], hash, `限流${i}_${stamp}`, 'user']
    );
    ids.push(result.insertId);
    ips.push(`203.0.113.${i + 1}`);
  }

  // 最后两个用户（打满的那个 + 用来对照的那个）故意用同一个来源 IP，
  // 这样「用户 B 不受影响」才能真正证明限流是按 userId 而不是按 IP 计数。
  ips[POLLER_COUNT + 1] = ips[POLLER_COUNT];

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  for (let i = 0; i < usernames.length; i++) {
    tokens.push(await login(usernames[i], ips[i]));
  }
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  // 删 users 会级联清掉 presence / wallets / coin_transactions /
  // ranked_profiles / user_sessions
  await q('DELETE FROM users WHERE id IN (?)', [ids]).catch(() => {});
  await close();
});

test('10 个客户端按真实轮询频率拉 /api/ranked/state：0 次 429', async () => {
  let limited = 0;

  for (let round = 0; round < POLL_ROUNDS; round++) {
    for (let i = 0; i < POLLER_COUNT; i++) {
      const res = await api('GET', '/api/ranked/state', { token: tokens[i] });
      if (res.status === 429) limited++;
      else assert.equal(res.status, 200, JSON.stringify(res.body));
    }
  }

  assert.equal(limited, 0, `正常轮询不该被限流，实际拦了 ${limited} 次`);
});

test('10 个客户端按真实心跳频率打 /api/presence：0 次 429', async () => {
  let limited = 0;

  for (let round = 0; round < HEARTBEAT_ROUNDS; round++) {
    for (let i = 0; i < POLLER_COUNT; i++) {
      const res = await api('POST', '/api/presence', {
        token: tokens[i],
        body: { state: 'lobby' },
      });
      if (res.status === 429) limited++;
      else assert.equal(res.status, 200, JSON.stringify(res.body));

      const list = await api('GET', '/api/presence', { token: tokens[i] });
      if (list.status === 429) limited++;
      else assert.equal(list.status, 200, JSON.stringify(list.body));
    }
  }

  assert.equal(limited, 0, `正常心跳不该被限流，实际拦了 ${limited} 次`);
});

test('单个用户高频打 /api/ranked/state：触发 429 且响应体结构固定', async () => {
  const abuser = tokens[POLLER_COUNT];
  const statuses = [];

  for (let i = 0; i < BURST; i++) {
    const res = await api('GET', '/api/ranked/state', { token: abuser });
    statuses.push(res);
    if (res.status === 429) {
      // 响应体结构严格是 { ok:false, code:'RATE_LIMITED', message:<非空字符串> }
      assert.deepEqual(Object.keys(res.body).sort(), ['code', 'message', 'ok']);
      assert.equal(res.body.ok, false);
      assert.equal(res.body.code, 'RATE_LIMITED');
      assert.equal(typeof res.body.message, 'string');
      assert.ok(res.body.message.length > 0, 'message 不能为空');
      break;
    }
  }

  const limited = statuses.filter((res) => res.status === 429);
  assert.ok(
    limited.length > 0,
    `高频请求应该被限流，实际状态码: ${statuses.map((r) => r.status).join(',')}`
  );
});

test('一个用户被打满后，同 IP 的另一个用户仍然正常：按 userId 而不是 IP 计数', async () => {
  // 复用上一个用例里被打满的用户，再打一次仍然 429
  const abuser = tokens[POLLER_COUNT];
  const again = await api('GET', '/api/ranked/state', { token: abuser });
  assert.equal(again.status, 429, '被打满的用户应继续被限流');
  assert.equal(again.body.code, 'RATE_LIMITED');

  // 另一个用户：来源 IP 与被打满的用户完全相同，但自己只打过一次 → 200
  const other = tokens[POLLER_COUNT + 1];
  const res = await api('GET', '/api/ranked/state', { token: other, ip: ips[POLLER_COUNT] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.ok, true);
});
