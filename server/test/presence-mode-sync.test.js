'use strict';

// 2026-12-15 · 头像状态跨客户端同步的接口回归。
// 客户端 A 发 focus/dnd，客户端 B 拉到在线名册里的同一用户必须看到同一状态；
// 不带 presenceMode 的旧心跳不能把已设置的状态冲回 online；非法枚举被拒绝。
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const app = require('../src/app');
const { q, ping, close } = require('../src/db');

const stamp = Date.now().toString(36);
const PASSWORD = 'Presence!2026';
const nameA = 'ps_a_' + stamp;
const nameB = 'ps_b_' + stamp;
let idA;
let idB;
let tokenA;
let tokenB;
let server;
let base;

async function api(method, path, { token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = 'Bearer ' + token;
  const res = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, body: json };
}

async function peerInPresence(token, id) {
  const res = await api('GET', '/api/members/presence?limit=500', { token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.ok, true);
  return res.body.data.members.find((item) => Number(item.id) === Number(id));
}

async function login(username) {
  const res = await api('POST', '/api/auth/login', { body: { username, password: PASSWORD } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.accessToken;
}

before(async () => {
  assert.ok(await ping(), '数据库不可用：请先 npm run db:start 并 npm run migrate');
  const hash = bcrypt.hashSync(PASSWORD, 4);
  idA = Number((await q('INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)', [nameA, hash, '状态甲_' + stamp, 'user'])).insertId);
  idB = Number((await q('INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)', [nameB, hash, '状态乙_' + stamp, 'user'])).insertId);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = 'http://127.0.0.1:' + server.address().port;
  tokenA = await login(nameA);
  tokenB = await login(nameB);
});

after(async () => {
  try {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (idA || idB) await q('DELETE FROM presence WHERE user_id IN (?, ?)', [idA, idB]);
    if (idA || idB) await q('DELETE FROM users WHERE id IN (?, ?)', [idA, idB]);
  } finally {
    await close();
  }
});

test('A 设置 focus/dnd，B 的在线名册能看到；旧心跳保留状态，非法模式不写入', async () => {
  const focus = await api('POST', '/api/presence', { token: tokenA, body: { state: 'lobby', presenceMode: 'focus' } });
  assert.equal(focus.status, 200, JSON.stringify(focus.body));
  assert.equal(focus.body.data.presenceMode, 'focus');

  const seenByB = await peerInPresence(tokenB, idA);
  assert.equal(seenByB.online, true);
  assert.equal(seenByB.state, 'lobby');
  assert.equal(seenByB.presenceMode, 'focus', '其他客户端必须看到 A 的专注状态');

  const liveByB = await api('GET', '/api/presence', { token: tokenB });
  assert.equal(liveByB.status, 200, JSON.stringify(liveByB.body));
  const liveA = liveByB.body.data.online.find((item) => Number(item.id) === Number(idA));
  assert.ok(liveA, 'A 应在 B 的在线列表里');
  assert.equal(liveA.presenceMode, 'focus');

  const legacy = await api('POST', '/api/presence', { token: tokenA, body: { state: 'lobby' } });
  assert.equal(legacy.status, 200, JSON.stringify(legacy.body));
  assert.equal('presenceMode' in legacy.body.data, false, '旧心跳回包不带 presenceMode');
  assert.equal((await peerInPresence(tokenB, idA)).presenceMode, 'focus', '旧心跳不得把 focus 冲回 online');

  const dnd = await api('POST', '/api/presence', { token: tokenA, body: { state: 'lobby', presenceMode: 'dnd' } });
  assert.equal(dnd.status, 200, JSON.stringify(dnd.body));
  assert.equal((await peerInPresence(tokenB, idA)).presenceMode, 'dnd');

  const bad = await api('POST', '/api/presence', { token: tokenA, body: { state: 'lobby', presenceMode: 'busy' } });
  assert.equal(bad.status, 400, '非法枚举必须被 zod 拒绝');
  assert.equal((await peerInPresence(tokenB, idA)).presenceMode, 'dnd', '非法心跳不得改掉已存状态');

  const back = await api('POST', '/api/presence', { token: tokenA, body: { state: 'lobby', presenceMode: 'online' } });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal((await peerInPresence(tokenB, idA)).presenceMode, 'online', '手动切回 online 必须同步');
});
