'use strict';

// 发 3 返工：注销账号写常量昵称与 uk_game_name 唯一索引冲突
//
// 覆盖：
//   1) 连续注销两个账号都成功（回归：旧代码写常量 '已注销账号'，
//      第二个注销账号会撞 ER_DUP_ENTRY → 409「数据已存在」，注销功能不可用）
//   2) 两条注销记录的 game_name 互不相同，且不再占用玩家昵称
//   3) duplicateConflict 按唯一键名**精确**匹配：
//      'users.uk_game_name_history' 不能被当成昵称冲突（旧的子串匹配会误判）
//
// 前提：先跑 node scripts/migrate.js（054 加唯一索引 uk_game_name）。

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, ping, close } = require('../src/db');
const { duplicateConflict } = require('../src/lib/errors');

const stamp = Date.now().toString(36);
const password = 'DeletePass_1';

const ownerUsername = `del_owner_${stamp}`;
const ownerPassword = 'OwnerPass_1';
const target1 = `del_t1_${stamp}`;
const target2 = `del_t2_${stamp}`;

const createdIds = [];

let server;
let base;
let ownerToken;

async function api(method, path, { token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function insertUser(name, pwd, nick, role) {
  const result = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [name, bcrypt.hashSync(pwd, 4), nick, role]
  );
  createdIds.push(result.insertId);
  return result.insertId;
}

before(async () => {
  assert.ok(await ping(), '数据库不可用：请先 npm run db:start 并 npm run migrate');
  await insertUser(ownerUsername, ownerPassword, `注销测试所有者_${stamp}`, 'owner');
  await insertUser(target1, password, `待注销一_${stamp}`, 'user');
  await insertUser(target2, password, `待注销二_${stamp}`, 'user');

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  const login = await api('POST', '/api/auth/login', {
    body: { username: ownerUsername, password: ownerPassword },
  });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  ownerToken = login.body.data.accessToken;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  // 注销后 username / game_name 都被改写过，只能按 id 清理。
  if (createdIds.length) {
    await q('DELETE FROM users WHERE id IN (?)', [createdIds]).catch(() => {});
  }
  await q('DELETE FROM audit_logs WHERE target_id IN (?)', [createdIds]).catch(() => {});
  await close();
});

test('连续注销两个账号都成功，且两条 game_name 互不相同', async () => {
  const rows = await q('SELECT id FROM users WHERE username IN (?, ?) ORDER BY id', [
    target1,
    target2,
  ]);
  assert.equal(rows.length, 2);

  const first = await api('DELETE', `/api/admin/users/${rows[0].id}`, { token: ownerToken });
  assert.equal(first.status, 200, `第一次注销失败: ${JSON.stringify(first.body)}`);

  // 回归点：旧代码把 game_name 写成常量 '已注销账号'，这一条会 409。
  const second = await api('DELETE', `/api/admin/users/${rows[1].id}`, { token: ownerToken });
  assert.equal(second.status, 200, `第二次注销失败: ${JSON.stringify(second.body)}`);

  const after = await q(
    'SELECT id, game_name, username, status, deleted_at FROM users WHERE id IN (?, ?) ORDER BY id',
    [rows[0].id, rows[1].id]
  );
  assert.equal(after.length, 2);

  const names = after.map((row) => row.game_name);
  assert.notEqual(names[0], names[1], `两条注销记录的昵称必须不同，实际都是 ${names[0]}`);
  for (const name of names) {
    assert.ok(name.startsWith('已注销账号_'), `注销昵称应带前缀，实际 ${name}`);
    assert.ok(name.length <= 32, `注销昵称不能超过 32 字符，实际 ${name.length}`);
  }

  // 注销行仍然是软删除：账号保留、状态 banned、注销时间写上。
  for (const row of after) {
    assert.equal(row.status, 'banned');
    assert.ok(row.deleted_at, 'deleted_at 应写上');
  }
});

test('duplicateConflict 精确匹配键名：uk_game_name_history 不算昵称冲突', () => {
  const keyMap = { uk_game_name: '游戏昵称已被使用，请换一个' };

  const exact = duplicateConflict(
    { code: 'ER_DUP_ENTRY', sqlMessage: "Duplicate entry 'x' for key 'users.uk_game_name'" },
    keyMap
  );
  assert.ok(exact, 'users.uk_game_name 应翻译成昵称冲突');
  assert.equal(exact.status, 409);
  assert.equal(exact.message, '游戏昵称已被使用，请换一个');

  // 不带表名前缀的键名也要认
  const bare = duplicateConflict(
    { code: 'ER_DUP_ENTRY', sqlMessage: "Duplicate entry 'x' for key 'uk_game_name'" },
    keyMap
  );
  assert.ok(bare, 'uk_game_name 应翻译成昵称冲突');

  // 旧实现用 includes 子串匹配，会把这个索引名误判成昵称冲突。
  const history = duplicateConflict(
    {
      code: 'ER_DUP_ENTRY',
      sqlMessage: "Duplicate entry 'x' for key 'users.uk_game_name_history'",
    },
    keyMap
  );
  assert.equal(history, null, 'uk_game_name_history 不应被当成昵称冲突');

  // 其它唯一键也不该被误判
  const other = duplicateConflict(
    { code: 'ER_DUP_ENTRY', sqlMessage: "Duplicate entry 'x' for key 'users.uk_username'" },
    keyMap
  );
  assert.equal(other, null, 'uk_username 不应被当成昵称冲突');
});
