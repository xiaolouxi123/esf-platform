'use strict';

// 发 3 / 方案 D：users.game_name 唯一索引（uk_game_name）
//
// 覆盖：
//   1) 唯一索引 uk_game_name 确实在库里（非唯一索引不算）
//   2) 并发注册：同一个 gameName 同时发 2 个注册请求 → 恰好 1 个 201、1 个 409（code=CONFLICT）
//   3) 数据库兜底：两条并发 INSERT 写同一个 game_name → 只有一条成功，另一条 ER_DUP_ENTRY
//
// 前提：先跑 node scripts/migrate.js（054 加唯一索引）。

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, ping, close } = require('../src/db');

const stamp = Date.now().toString(36);
const password = 'RacePass_1';

let server;
let base;
const usernames = [];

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

before(async () => {
  assert.ok(await ping(), '数据库不可用：请先 npm run db:start 并 npm run migrate');
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  for (const name of usernames) {
    await q('DELETE FROM users WHERE username = ?', [name]).catch(() => {});
  }
  await close();
});

test('唯一索引 uk_game_name 已在库里', async () => {
  // information_schema 的列名返回是大写，这里显式取别名，免得拿到 undefined。
  const rows = await q(
    `SELECT index_name AS index_name, non_unique AS is_non_unique
       FROM information_schema.statistics
      WHERE table_schema = DATABASE() AND table_name = 'users' AND index_name = 'uk_game_name'`
  );
  assert.ok(rows.length > 0, 'uk_game_name 索引不存在：先跑 node scripts/migrate.js');
  assert.equal(Number(rows[0].is_non_unique), 0, 'uk_game_name 必须是唯一索引');
});

test('并发注册同一个游戏昵称：恰好 1 个 201、1 个 409', async () => {
  const gameName = `并发昵称_${stamp}`;
  const u1 = `race_a_${stamp}`;
  const u2 = `race_b_${stamp}`;
  usernames.push(u1, u2);

  const [r1, r2] = await Promise.all([
    api('POST', '/api/auth/register', { body: { username: u1, password, gameName } }),
    api('POST', '/api/auth/register', { body: { username: u2, password, gameName } }),
  ]);

  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [201, 409], `期望一个 201 一个 409，实际 ${JSON.stringify([r1, r2])}`);

  const failed = r1.status === 409 ? r1 : r2;
  assert.equal(failed.body.code, 'CONFLICT');
  assert.match(failed.body.message, /昵称/);

  const rows = await q('SELECT id, username FROM users WHERE game_name = ?', [gameName]);
  assert.equal(rows.length, 1, '库里只能有一个同名玩家');
});

test('数据库兜底：并发写同一个 game_name 只有一条成功', async () => {
  const gameName = `并发直写_${stamp}`;
  const u1 = `race_c_${stamp}`;
  const u2 = `race_d_${stamp}`;
  usernames.push(u1, u2);
  const hash = bcrypt.hashSync(password, 4);

  const insert = (username) =>
    q('INSERT INTO users (username, password_hash, game_name) VALUES (?, ?, ?)', [
      username,
      hash,
      gameName,
    ]);

  const results = await Promise.allSettled([insert(u1), insert(u2)]);
  const ok = results.filter((r) => r.status === 'fulfilled');
  const failed = results.filter((r) => r.status === 'rejected');
  assert.equal(ok.length, 1, '只能有一条插入成功');
  assert.equal(failed.length, 1);
  assert.equal(failed[0].reason.code, 'ER_DUP_ENTRY');
});

test('并发改昵称到同一个名字：恰好 1 个成功、1 个 409', async () => {
  const hash = bcrypt.hashSync(password, 4);
  const users = [];
  for (const tag of ['e', 'f']) {
    const username = `race_${tag}_${stamp}`;
    usernames.push(username);
    await q('INSERT INTO users (username, password_hash, game_name) VALUES (?, ?, ?)', [
      username,
      hash,
      `改名${tag}_${stamp}`,
    ]);
    const res = await api('POST', '/api/auth/login', { body: { username, password } });
    assert.equal(res.status, 200, `登录失败: ${JSON.stringify(res.body)}`);
    users.push(res.body.data.accessToken);
  }

  const target = `同名目标_${stamp}`;
  const [r1, r2] = await Promise.all([
    api('PATCH', '/api/me', { token: users[0], body: { gameName: target } }),
    api('PATCH', '/api/me', { token: users[1], body: { gameName: target } }),
  ]);

  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [200, 409], `期望一个 200 一个 409，实际 ${JSON.stringify([r1, r2])}`);

  const failed = r1.status === 409 ? r1 : r2;
  assert.equal(failed.body.code, 'CONFLICT');
  assert.match(failed.body.message, /昵称/);

  const rows = await q('SELECT id FROM users WHERE game_name = ?', [target]);
  assert.equal(rows.length, 1, '库里只能有一个同名玩家');
});
