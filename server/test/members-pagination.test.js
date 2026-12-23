'use strict';

// 必须在 require 项目模块之前设置，限流器会读它
process.env.NODE_ENV = 'test';

/**
 * 成员名册的游标分页。
 *
 * 背景：改造前 GET /api/members 与 GET /api/members/presence 都是
 * `ORDER BY u.id ASC LIMIT 500`，注册 id 大于 500 的成员永远不出现在名册里。
 * 现在改成 ?cursor=<上一页最后一条的 user id>&limit=<每页条数> 的游标分页。
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, ping, close } = require('../src/db');

const stamp = Date.now().toString(36);
const PASSWORD = 'Passw0rd_page';
// 521 个账号共用同一份已 hash 的密码：bcrypt 只跑一次，不要跑 521 次
const HASH = bcrypt.hashSync(PASSWORD, 4);
// 造 520 个普通账号 + 1 个登录账号 = 521 个，稳稳超过 500
const CREATED = 520;

const loginUsername = `pg_${stamp}_in`;
const createdUsernames = [loginUsername];

/** /api/members 每个成员对象的字段集合：保留改造前全部字段，并加入跨端同步的 presenceMode。 */
const MEMBER_FIELDS = [
  'id',
  'username',
  'gameName',
  'avatar',
  'avatarUrl',
  'titleId',
  'combatLevel',
  'role',
  'online',
  'state',
  'statusText',
  'presenceMode',
  'serverKey',
  'serverName',
  'serverMap',
  'ranked',
  'challenge',
  'updatedAt',
];

/** /api/members/presence 只回状态类字段，不带头像与资料 */
const PRESENCE_FIELDS = [
  'id',
  'online',
  'state',
  'statusText',
  'presenceMode',
  'serverKey',
  'serverName',
  'serverMap',
  'ranked',
  'challenge',
  'updatedAt',
];

let server;
let base;
let token;
let createdIds = [];

async function api(method, path, { token: t, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (t) headers.authorization = `Bearer ${t}`;

  const res = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json };
}

/** 拉一页名册并断言 HTTP 200 */
async function listPage(query = '') {
  const res = await api('GET', `/api/members${query}`, { token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data;
}

/** 拉一页在线状态并断言 HTTP 200 */
async function presencePage(query = '') {
  const res = await api('GET', `/api/members/presence${query}`, { token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data;
}

before(async () => {
  const dbUp = await ping();
  assert.ok(dbUp, '数据库不可用：请先 npm run db:start 并 npm run migrate');

  // 一次性批量插入：username 与 game_name 都唯一，密码 hash 复用同一份
  const placeholders = [];
  const params = [];
  for (let i = 0; i < CREATED; i += 1) {
    const username = `pg_${stamp}_${i}`;
    const gameName = `分页_${stamp}_${i}`;
    createdUsernames.push(username);
    placeholders.push('(?, ?, ?, ?)');
    params.push(username, HASH, gameName, 'user');
  }
  placeholders.push('(?, ?, ?, ?)');
  params.push(loginUsername, HASH, `分页_${stamp}_in`, 'user');

  await q(
    `INSERT INTO users (username, password_hash, game_name, role) VALUES ${placeholders.join(', ')}`,
    params
  );

  const inserted = await q(
    `SELECT id FROM users WHERE username IN (${createdUsernames.map(() => '?').join(', ')})`,
    createdUsernames
  );
  createdIds = inserted.map((row) => Number(row.id)).sort((a, b) => a - b);
  assert.equal(createdIds.length, CREATED + 1, '造的账号数不对');

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;

  const login = await api('POST', '/api/auth/login', {
    body: { username: loginUsername, password: PASSWORD },
  });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  token = login.body.data.accessToken;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  // 先查主键、再按主键分批删：一次 DELETE 521 个用户名会走全表扫描并锁住整张 users 表
  // （外键还要给 dm_participants / chat_messages 等子表加间隙锁），并行跑的其他测试文件会被死锁。
  const rows = await q('SELECT id FROM users WHERE username IN (?)', [createdUsernames]).catch(() => []);
  const ids = rows.map((row) => Number(row.id));
  for (let i = 0; i < ids.length; i += 50) {
    await q('DELETE FROM users WHERE id IN (?)', [ids.slice(i, i + 50)]).catch(() => {});
  }
  await q('DELETE FROM login_logs WHERE username IN (?)', [loginUsername]).catch(() => {});
  await close();
});

test('分页：501 号之后的成员也能出现在名册里（旧实现必然缺席）', async () => {
  const first = await listPage('?limit=500');

  assert.equal(first.members.length, 500, '第一页应该正好 500 条');
  assert.equal(first.hasMore, true, '第一页之后还有更多成员');
  assert.equal(typeof first.nextCursor, 'number', 'nextCursor 必须是数字');
  assert.ok(first.total >= createdIds.length, `total 至少要覆盖造出来的账号：${first.total}`);

  // 造出来的账号 id 最大，旧实现（固定 LIMIT 500）根本看不到它们
  const maxCreatedId = createdIds[createdIds.length - 1];
  const firstPageIds = new Set(first.members.map((item) => Number(item.id)));
  assert.equal(firstPageIds.has(maxCreatedId), false, '第一页里不该出现最大的新账号');
  assert.ok(
    createdIds.some((id) => !firstPageIds.has(id)),
    '至少有一个新账号不在第一页（旧 LIMIT 500 的老实现就停在这儿）'
  );

  // 证据：第一页的最大 id 与「501 号之后」的账号 id
  const firstPageMaxId = Math.max(...firstPageIds);
  console.log(
    `[evidence] 第一页 500 条，最大 id=${firstPageMaxId}；501 号之后的账号 id=${maxCreatedId} 不在第一页里`
  );

  // 顺着游标把整个名册拉完
  const seen = new Set();
  let cursor = null;
  let pages = 0;
  for (;;) {
    const page = await listPage(cursor === null ? '?limit=500' : `?limit=500&cursor=${cursor}`);
    pages += 1;
    for (const item of page.members) seen.add(Number(item.id));
    if (!page.hasMore || page.nextCursor === null) break;
    cursor = page.nextCursor;
    assert.ok(pages < 50, '分页没有收敛');
  }

  assert.ok(pages > 1, '应该不止一页');
  console.log(
    `[evidence] 分页拉完共 ${pages} 页，累计 ${seen.size} 位成员；501 号之后的账号 id=${maxCreatedId} 已出现在名册里`
  );
  for (const id of createdIds) {
    assert.equal(seen.has(id), true, `账号 ${id} 应该出现在名册里`);
  }
  assert.equal(seen.has(maxCreatedId), true, '501 号之后的成员必须能拉到');
});

test('响应体结构：members 数组 + nextCursor + hasMore + total，成员字段与改造前一致', async () => {
  const page = await listPage('?limit=200');

  assert.ok(Array.isArray(page.members), 'members 必须是数组');
  assert.ok('nextCursor' in page, '缺少 nextCursor');
  assert.ok('hasMore' in page, '缺少 hasMore');
  assert.ok('total' in page, '缺少 total');
  assert.equal(typeof page.hasMore, 'boolean');
  assert.equal(typeof page.total, 'number');

  assert.ok(page.members.length > 0, '第一页应该有成员');
  for (const member of page.members) {
    assert.deepEqual(
      Object.keys(member).sort(),
      [...MEMBER_FIELDS].sort(),
      '成员对象的字段集合与改造前不一致'
    );
  }
});

test('presence：分页参数同样生效，且只回状态类字段', async () => {
  const first = await presencePage('?limit=500');

  assert.equal(first.members.length, 500, 'presence 第一页应该正好 500 条');
  assert.equal(first.hasMore, true);
  assert.equal(typeof first.nextCursor, 'number');
  assert.equal(typeof first.total, 'number');

  for (const member of first.members) {
    assert.deepEqual(
      Object.keys(member).sort(),
      [...PRESENCE_FIELDS].sort(),
      'presence 不该带头像与资料字段'
    );
    assert.equal('avatar' in member, false);
    assert.equal('avatarUrl' in member, false);
    assert.equal('username' in member, false);
    assert.equal('gameName' in member, false);
  }

  const maxCreatedId = createdIds[createdIds.length - 1];
  const second = await presencePage(`?limit=500&cursor=${first.nextCursor}`);
  assert.ok(second.members.length > 0, 'presence 第二页应该有成员');
  assert.ok(
    second.members.some((item) => Number(item.id) === maxCreatedId),
    'presence 第二页应该能翻到 501 号之后的成员'
  );
  console.log(
    `[evidence] presence 第二页带回了 501 号之后的账号 id=${maxCreatedId}`
  );
});

test('limit 超过上限时被夹到 500（不能被无限放大）', async () => {
  const over = await listPage('?limit=99999');
  assert.equal(over.members.length, 500, 'limit 超过上限要夹到 500');

  const overPresence = await presencePage('?limit=99999');
  assert.equal(overPresence.members.length, 500, 'presence 的 limit 也要夹到 500');

  const bad = await listPage('?limit=0');
  assert.equal(bad.members.length, 200, 'limit 非法时回落到默认 200');

  const negative = await listPage('?limit=-5');
  assert.equal(negative.members.length, 200, 'limit 为负时回落到默认 200');
});
