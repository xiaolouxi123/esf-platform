'use strict';

// 启动失败上报接口的回归（方案《点进服必须真的连到票指定的房间》§3.5 / §3.6）。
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
const PASSWORD = 'LaunchReport!2026';

// 地址口径（2027-01-01 起 address 落服务端按票取的权威地址）的用例都围绕这个房间：
//   权威地址 = 票绑的 servers.ip:servers.port（与签票返回值同源）
//   客户端上报值 → claimed_address（照收，但不当权威）
const SRV_KEY = 'lr-test-1';
const SRV_IP = '10.20.30.40';
const SRV_PORT = 27020;
const SRV_ADDRESS = SRV_IP + ':' + SRV_PORT;
const TEST_TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const TEST_TOKEN2 = '0f1e2d3c4b5a69788796a5b4c3d2e1f0';

const nameMain = 'lr_main_' + stamp;
const nameExtra = 'lr_extra_' + stamp;
const nameBurst = 'lr_burst_' + stamp;
// 第四个账号：专供地址口径的新用例。限流按用户 10 条/分钟，
// 新用例塞进已有账号会把后面的 400 用例挤成 429。
const nameAddr = 'lr_addr_' + stamp;

// 登录限流按 IP 计（登录时还没有 req.user），每个账号给一个自己的来源 IP，
// 免得 RATE_LIMIT_ENFORCE=1 时互相挤占登录额度。
const ipMain = '203.0.113.31';
const ipExtra = '203.0.113.32';
const ipBurst = '203.0.113.33';
const ipAddr = '203.0.113.34';

let idMain;
let idExtra;
let idBurst;
let idAddr;
let tokenMain;
let tokenExtra;
let tokenBurst;
let tokenAddr;
let server;
let base;

async function api(method, path, { token, body, ip } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = 'Bearer ' + token;
  if (ip) headers['x-forwarded-for'] = ip;
  const res = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json };
}

async function login(username, ip) {
  const res = await api('POST', '/api/auth/login', { body: { username, password: PASSWORD }, ip });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.accessToken;
}

/** 上报一条（默认字段合法，extra 覆盖） */
async function report(extra, token) {
  return api('POST', '/api/launch-report', {
    token: token || tokenMain,
    body: { stage: 'spawn', reasonCode: 'ARGS_DROPPED', ...extra },
  });
}

async function countReports() {
  const rows = await q('SELECT COUNT(*) AS n FROM launch_reports');
  return Number(rows[0].n);
}

/** JSON 列可能按字符串回来，统一解析 */
function parseMaybeJson(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

before(async () => {
  assert.ok(await ping(), '数据库不可用：请先 npm run db:start 并 npm run migrate');
  const tables = await q("SHOW TABLES LIKE 'launch_reports'");
  assert.equal(tables.length, 1, 'launch_reports 表不存在：请先执行 npm run migrate');

  const addressCol = await q("SHOW COLUMNS FROM launch_reports LIKE 'address'");
  assert.equal(addressCol.length, 1, 'launch_reports.address 列不存在：请先执行 npm run migrate（064 迁移）');

  const claimedCol = await q("SHOW COLUMNS FROM launch_reports LIKE 'claimed_address'");
  assert.equal(
    claimedCol.length,
    1,
    'launch_reports.claimed_address 列不存在：请先执行 npm run migrate（065 迁移）'
  );

  const hash = bcrypt.hashSync(PASSWORD, 4);
  idMain = Number(
    (await q('INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)', [
      nameMain,
      hash,
      '上报甲_' + stamp,
      'user',
    ])).insertId
  );
  idExtra = Number(
    (await q('INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)', [
      nameExtra,
      hash,
      '上报乙_' + stamp,
      'user',
    ])).insertId
  );
  idBurst = Number(
    (await q('INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)', [
      nameBurst,
      hash,
      '上报丙_' + stamp,
      'user',
    ])).insertId
  );
  idAddr = Number(
    (await q('INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)', [
      nameAddr,
      hash,
      '上报丁_' + stamp,
      'user',
    ])).insertId
  );

  // 测试房间 + 两张票：idMain 与 idAddr 各持一张 → 按票能解析出权威地址；
  // idExtra / idBurst 一张票都没有 → 查不到票，address 落 NULL。
  await q(
    `INSERT INTO servers (server_key, name, ip, port, enabled, mode, is_match)
     VALUES (?, ?, ?, ?, 1, '混战', 0)`,
    [SRV_KEY, '上报测试房_' + stamp, SRV_IP, SRV_PORT]
  );
  await q(
    `INSERT INTO launch_tokens (token, user_id, server_key, purpose, expires_at)
     VALUES (?, ?, ?, 'join', (NOW() + INTERVAL 5 MINUTE))`,
    [TEST_TOKEN, idAddr, SRV_KEY]
  );
  await q(
    `INSERT INTO launch_tokens (token, user_id, server_key, purpose, expires_at)
     VALUES (?, ?, ?, 'join', (NOW() + INTERVAL 5 MINUTE))`,
    [TEST_TOKEN2, idMain, SRV_KEY]
  );

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = 'http://127.0.0.1:' + server.address().port;

  tokenMain = await login(nameMain, ipMain);
  tokenExtra = await login(nameExtra, ipExtra);
  tokenBurst = await login(nameBurst, ipBurst);
  tokenAddr = await login(nameAddr, ipAddr);
});

after(async () => {
  try {
    if (server) await new Promise((resolve) => server.close(resolve));
    const ids = [idMain, idExtra, idBurst, idAddr].filter((id) => Number.isFinite(id));
    if (ids.length > 0) {
      await q('DELETE FROM launch_reports WHERE user_id IN (?)', [ids]).catch(() => {});
      await q('DELETE FROM users WHERE id IN (?)', [ids]).catch(() => {});
    }
    await q('DELETE FROM launch_tokens WHERE token IN (?, ?)', [TEST_TOKEN, TEST_TOKEN2]).catch(() => {});
    await q('DELETE FROM servers WHERE server_key = ?', [SRV_KEY]).catch(() => {});
  } finally {
    await close();
  }
});

test('正常上报：落库字段与客户端契约一致', async () => {
  const res = await api('POST', '/api/launch-report', {
    token: tokenMain,
    body: {
      serverKey: SRV_KEY,
      address: SRV_ADDRESS,
      purpose: 'join',
      stage: 'connect-watch',
      reasonCode: 'CONNECT_TIMEOUT',
      detail: '连接超时，已脱敏',
      launcherVersion: '0.6.73',
      entryExe: 'hl.exe',
      realExe: 'no_hl.exe',
      argsDelivered: false,
      missingArgs: ['+connect', '+setinfo'],
      signals: { engineLog: 'timeout', tokenUsed: false, a2s: 'absent' },
      elapsedMs: 90210,
      clientOs: 'win10',
    },
  });

  assert.ok(res.status === 200 || res.status === 201, 'HTTP ' + res.status + ' ' + JSON.stringify(res.body));
  assert.equal(res.body.ok, true);
  assert.ok(res.body.data.id, '响应里必须带回落库 id');

  const rows = await q('SELECT * FROM launch_reports WHERE id = ?', [res.body.data.id]);
  assert.equal(rows.length, 1, '上报必须落库');
  const row = rows[0];
  assert.equal(Number(row.user_id), idMain);
  assert.equal(row.stage, 'connect-watch');
  assert.equal(row.reason_code, 'CONNECT_TIMEOUT');
  assert.equal(Number(row.args_delivered), 0);
  assert.equal(row.entry_exe, 'hl.exe');
  assert.equal(row.real_exe, 'no_hl.exe');
  assert.equal(row.server_key, SRV_KEY);
  assert.equal(row.address, SRV_ADDRESS, 'address 落的是服务端按票取的权威地址');
  assert.equal(row.claimed_address, SRV_ADDRESS, '客户端上报的地址原样留在 claimed_address');
  assert.equal(row.purpose, 'join');
  assert.equal(row.detail, '连接超时，已脱敏');
  assert.equal(row.launcher_version, '0.6.73');
  assert.equal(row.client_os, 'win10');
  assert.equal(Number(row.elapsed_ms), 90210);
  assert.deepEqual(parseMaybeJson(row.missing_args), ['+connect', '+setinfo']);
  assert.deepEqual(parseMaybeJson(row.signals), { engineLog: 'timeout', tokenUsed: false, a2s: 'absent' });
});

test('客户端谎报 address：落库的是票上的权威地址，谎报值进 claimed_address', async () => {
  const res = await report({ serverKey: SRV_KEY, address: '203.0.113.99:9999' }, tokenAddr);
  assert.ok(res.status === 200 || res.status === 201, 'HTTP ' + res.status + ' ' + JSON.stringify(res.body));
  const rows = await q('SELECT address, claimed_address FROM launch_reports WHERE id = ?', [res.body.data.id]);
  assert.equal(rows.length, 1, '上报必须落库');
  assert.equal(rows[0].address, SRV_ADDRESS, 'address 必须听服务端按票解析的，不听客户端的');
  assert.equal(rows[0].claimed_address, '203.0.113.99:9999', '客户端声称的地址原样留在 claimed_address');
});

test('客户端不报 address：address 仍落票上的权威地址，claimed_address 为 NULL', async () => {
  const res = await report({ serverKey: SRV_KEY }, tokenAddr);
  assert.ok(res.status === 200 || res.status === 201, 'HTTP ' + res.status + ' ' + JSON.stringify(res.body));
  const rows = await q('SELECT address, claimed_address FROM launch_reports WHERE id = ?', [res.body.data.id]);
  assert.equal(rows.length, 1, '上报必须落库');
  assert.equal(rows[0].address, SRV_ADDRESS, '客户端没报地址，服务端照样按票落权威地址');
  assert.equal(rows[0].claimed_address, null);
});

test('查不到票：address 落 NULL，客户端上报的值仍留在 claimed_address', async () => {
  const res = await report({ serverKey: SRV_KEY, address: '198.51.100.7:27015' }, tokenExtra);
  assert.ok(res.status === 200 || res.status === 201, 'HTTP ' + res.status + ' ' + JSON.stringify(res.body));
  const rows = await q('SELECT address, claimed_address FROM launch_reports WHERE id = ?', [res.body.data.id]);
  assert.equal(rows.length, 1, '上报必须落库');
  assert.equal(rows[0].address, null, '查不到票就不猜：address 落 NULL，不拿客户端的值顶替');
  assert.equal(rows[0].claimed_address, '198.51.100.7:27015');
});

test('未登录：401 且不落库', async () => {
  const before = await countReports();
  const res = await api('POST', '/api/launch-report', {
    body: { stage: 'spawn', reasonCode: 'DIRECT_LAUNCH_FAILED' },
  });
  assert.equal(res.status, 401, JSON.stringify(res.body));
  assert.equal(res.body.ok, false);
  assert.equal(await countReports(), before, '未登录的上报不得落库');
});

test('body 里带 32 位 hex 凭证：400 且不落库', async () => {
  const before = await countReports();
  const res = await report({
    detail: '+setinfo _platform_token 0123456789abcdef0123456789abcdef',
  });
  assert.equal(res.status, 400, JSON.stringify(res.body));
  assert.equal(res.body.ok, false);
  assert.equal(res.body.code, 'VALIDATION_FAILED');
  assert.equal(await countReports(), before, '带凭证明文的上报不得落库');
});

test('凭证藏在 signals 里也一样被拒：400 且不落库', async () => {
  const before = await countReports();
  const res = await report(
    { signals: { engineLog: 'deadbeefdeadbeefdeadbeefdeadbeef' } },
    tokenExtra
  );
  assert.equal(res.status, 400, JSON.stringify(res.body));
  assert.equal(await countReports(), before, '带凭证明文的上报不得落库');
});

test('detail 里带 IP 形态：400 且不落库', async () => {
  const before = await countReports();

  const withPort = await report({ detail: 'connect 192.168.1.10:27015 failed' });
  assert.equal(withPort.status, 400, JSON.stringify(withPort.body));
  assert.equal(withPort.body.ok, false);

  const bare = await report({ detail: 'server 10.0.0.5 unreachable' });
  assert.equal(bare.status, 400, JSON.stringify(bare.body));

  assert.equal(await countReports(), before, '带 IP 的上报不得落库');
});

test('entryExe / realExe 带路径：400 且不落库', async () => {
  const before = await countReports();
  const res = await report({
    entryExe: 'C:\\Games\\FCX\\hl.exe',
    realExe: '..\\no_hl.exe',
  });
  assert.equal(res.status, 400, JSON.stringify(res.body));
  const paths = (res.body.details || []).map((item) => item.path);
  assert.ok(paths.includes('entryExe'), 'entryExe 必须被拒: ' + JSON.stringify(res.body.details));
  assert.ok(paths.includes('realExe'), 'realExe 必须被拒: ' + JSON.stringify(res.body.details));
  assert.equal(await countReports(), before, '带路径的上报不得落库');
});

test('stage 超长 / purpose 非法：400', async () => {
  const res = await report({ stage: 'x'.repeat(33), purpose: 'not-a-purpose' });
  assert.equal(res.status, 400, JSON.stringify(res.body));
  const paths = (res.body.details || []).map((item) => item.path);
  assert.ok(paths.includes('stage'), 'stage 超长必须被拒: ' + JSON.stringify(res.body.details));
  assert.ok(paths.includes('purpose'), '非法 purpose 必须被拒: ' + JSON.stringify(res.body.details));
});

test('signals 超键数 / 超体积：400', async () => {
  const tooManyKeys = { a: 'v', b: 'v', c: 'v', d: 'v', e: 'v', f: 'v', g: 'v', h: 'v', i: 'v' };
  const tooFat = { a: 'x'.repeat(1100) };
  const res = await report({ signals: { ...tooManyKeys, ...tooFat } });
  assert.equal(res.status, 400, JSON.stringify(res.body));
  const messages = (res.body.details || []).map((item) => item.message).join(' | ');
  assert.ok(messages.includes('8'), '键数超限必须被拒: ' + messages);
  assert.ok(messages.includes('1024'), '体积超限必须被拒: ' + messages);
});

test('detail 超 2048：400', async () => {
  const res = await report({ detail: 'x'.repeat(2049) });
  assert.equal(res.status, 400, JSON.stringify(res.body));
});

test('未知字段（玩家 IP / 昵称）：400 且不落库', async () => {
  const before = await countReports();
  const res = await report({ playerIp: '1.2.3.4', nickname: '某人' });
  assert.equal(res.status, 400, JSON.stringify(res.body));
  assert.equal(await countReports(), before, '未知字段不得落库');
});

test('限流：同一用户连续高频上报触发 429', async () => {
  const statuses = [];
  let limited = null;

  for (let i = 0; i < 12; i += 1) {
    const res = await api('POST', '/api/launch-report', {
      token: tokenBurst,
      body: { stage: 'spawn', reasonCode: 'ARGS_DROPPED' },
    });
    statuses.push(res.status);
    if (res.status === 429 && !limited) limited = res;
    if (res.status !== 200 && res.status !== 201 && res.status !== 429) {
      assert.fail('意外的响应: ' + res.status + ' ' + JSON.stringify(res.body));
    }
  }

  assert.ok(limited, '高频上报应该被限流，实际状态码: ' + statuses.join(','));
  assert.equal(limited.body.ok, false);
  assert.equal(limited.body.code, 'RATE_LIMITED');
  assert.equal(typeof limited.body.message, 'string');
  assert.ok(limited.body.message.length > 0, 'message 不能为空');
  assert.equal(statuses.filter((status) => status === 200 || status === 201).length, 10);
  assert.equal(statuses.filter((status) => status === 429).length, 2);
});
