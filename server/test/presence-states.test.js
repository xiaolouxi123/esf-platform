'use strict';

// 2026-12-30 · presence 四态（客户端三态升级）服务端第一步的接口回归。
// 客户端升级为 lobby / starting / ingame / connected 四态上报；
// 本轮服务端收 4 个值，落库前归一化成 2 个值（presence.state 仍是 ENUM('lobby','ingame')，本轮不改列）。
// 断言：四态都能写入、回包回客户端上报的原值、落库被归一化、旧客户端两态不受影响、
// 非法值被 zod 拒绝（且不改已存状态）、金币口径 connected 2 金/分、starting 1 金/分。
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const app = require('../src/app');
const { q, ping, close } = require('../src/db');

const stamp = Date.now().toString(36);
const PASSWORD = 'Presence!2026';
const nameState = 'pstate_' + stamp;
const nameEco = 'peco_' + stamp;
let idState;
let idEco;
let tokenState;
let tokenEco;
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

async function login(username) {
  const res = await api('POST', '/api/auth/login', { body: { username, password: PASSWORD } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.accessToken;
}

/** 读 presence 表里真正存下的 state（归一化之后的样子） */
async function storedRow(userId) {
  const rows = await q('SELECT state, server_key FROM presence WHERE user_id = ?', [userId]);
  return rows.length ? rows[0] : null;
}

before(async () => {
  assert.ok(await ping(), '数据库不可用：请先 npm run db:start 并 npm run migrate');
  const hash = bcrypt.hashSync(PASSWORD, 4);
  idState = Number((await q('INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)', [nameState, hash, '态甲_' + stamp, 'user'])).insertId);
  idEco = Number((await q('INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)', [nameEco, hash, '态乙_' + stamp, 'user'])).insertId);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = 'http://127.0.0.1:' + server.address().port;
  tokenState = await login(nameState);
  tokenEco = await login(nameEco);
});

after(async () => {
  try {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (idState || idEco) await q('DELETE FROM presence WHERE user_id IN (?, ?)', [idState, idEco]);
    if (idState || idEco) await q('DELETE FROM users WHERE id IN (?, ?)', [idState, idEco]);
  } finally {
    await close();
  }
});

test('四个新值都能上报成功，回包回客户端上报的原值', async () => {
  for (const state of ['lobby', 'starting', 'ingame', 'connected']) {
    const res = await api('POST', '/api/presence', { token: tokenState, body: { state } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.ok, true);
    assert.equal(res.body.data.state, state, `回包必须回客户端上报的原值：${state}`);
  }
});

test('落库按旧 ENUM 归一化：starting→lobby，connected→ingame', async () => {
  const starting = await api('POST', '/api/presence', { token: tokenState, body: { state: 'starting' } });
  assert.equal(starting.status, 200, JSON.stringify(starting.body));
  assert.equal(starting.body.data.state, 'starting', '回包仍是上报的原值');
  assert.equal((await storedRow(idState)).state, 'lobby', 'starting 必须落成 lobby');

  const connected = await api('POST', '/api/presence', {
    token: tokenState,
    body: { state: 'connected', serverKey: 'fcx-1v1-1' },
  });
  assert.equal(connected.status, 200, JSON.stringify(connected.body));
  assert.equal(connected.body.data.state, 'connected', '回包仍是上报的原值');
  const row = await storedRow(idState);
  assert.equal(row.state, 'ingame', 'connected 必须落成 ingame');
  assert.equal(row.server_key, 'fcx-1v1-1', 'serverKey 行为不变');
});

test('旧客户端的 lobby / ingame 仍然正常，不受影响', async () => {
  const lobby = await api('POST', '/api/presence', { token: tokenState, body: { state: 'lobby' } });
  assert.equal(lobby.status, 200, JSON.stringify(lobby.body));
  assert.equal(lobby.body.data.state, 'lobby');
  assert.equal((await storedRow(idState)).state, 'lobby');

  const ingame = await api('POST', '/api/presence', {
    token: tokenState,
    body: { state: 'ingame', serverKey: 'fcx-1v1-1' },
  });
  assert.equal(ingame.status, 200, JSON.stringify(ingame.body));
  assert.equal(ingame.body.data.state, 'ingame');
  const row = await storedRow(idState);
  assert.equal(row.state, 'ingame');
  assert.equal(row.server_key, 'fcx-1v1-1');

  // 不带 state 的老心跳：默认 lobby
  const legacy = await api('POST', '/api/presence', { token: tokenState, body: {} });
  assert.equal(legacy.status, 200, JSON.stringify(legacy.body));
  assert.equal(legacy.body.data.state, 'lobby');
  assert.equal((await storedRow(idState)).state, 'lobby');
});

test('非法 state 被 zod 拒绝（400），且不改动已存状态', async () => {
  await api('POST', '/api/presence', { token: tokenState, body: { state: 'ingame', serverKey: 'fcx-1v1-1' } });
  assert.equal((await storedRow(idState)).state, 'ingame');

  for (const bad of ['ingames', 'CONNECTED', '', 123]) {
    const res = await api('POST', '/api/presence', { token: tokenState, body: { state: bad } });
    assert.equal(res.status, 400, `非法 state 必须被 zod 拒绝：${JSON.stringify(bad)}`);
    assert.equal(res.body.ok, false);
  }

  assert.equal((await storedRow(idState)).state, 'ingame', '非法心跳不得改掉已存状态');
});

test('在线名册按归一化后的两态展示', async () => {
  await api('POST', '/api/presence', { token: tokenState, body: { state: 'connected', serverKey: 'fcx-1v1-1' } });
  const list = await api('GET', '/api/presence', { token: tokenState });
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const self = list.body.data.online.find((item) => Number(item.id) === Number(idState));
  assert.ok(self, '自己应该在在线列表里');
  assert.equal(self.state, 'ingame', '名册按落库值展示（列没改前仍是两态）');
  assert.equal(self.serverKey, 'fcx-1v1-1');
});

/**
 * 触发一次心跳并核对金币与流水。
 * 既有逻辑：首次心跳只写 last_earned_at 不发币；一次最多补 5 分钟；
 * UPDATE 带 last_earned_at <= NOW() - INTERVAL 60 SECOND 条件。
 * 所以先把 last_earned_at 挪到 90 秒前 —— 落在 (60s, 120s) 这一档，稳稳是「整 1 分钟」。
 */
async function pingAndAudit(state) {
  await q('INSERT IGNORE INTO wallets (user_id) VALUES (?)', [idEco]);
  await q(
    'UPDATE wallets SET coins = 0, total_earned = 0, last_earned_at = NOW() - INTERVAL 90 SECOND WHERE user_id = ?',
    [idEco]
  );
  const beforeId = Number((await q('SELECT COALESCE(MAX(id), 0) AS id FROM coin_transactions WHERE user_id = ?', [idEco]))[0].id);

  const res = await api('POST', '/api/presence', { token: tokenEco, body: { state } });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const wallet = (await q('SELECT coins FROM wallets WHERE user_id = ?', [idEco]))[0];
  const tx = await q('SELECT amount, reason FROM coin_transactions WHERE user_id = ? AND id > ?', [idEco, beforeId]);
  return { coins: Number(wallet.coins), responseCoins: Number(res.body.data.wallet.coins), tx };
}

test('金币口径：connected 2 金/分，starting 1 金/分（对照 lobby 1 金、ingame 2 金）', async () => {
  const connected = await pingAndAudit('connected');
  assert.equal(connected.coins, 2, 'connected 视同 ingame：2 金/分');
  assert.equal(connected.responseCoins, 2, '回包里的钱包余额同步');
  assert.equal(connected.tx.length, 1, '应该只有一条流水');
  assert.equal(Number(connected.tx[0].amount), 2);
  assert.equal(connected.tx[0].reason, 'game_time', 'connected 记 game_time');

  const ingame = await pingAndAudit('ingame');
  assert.equal(ingame.coins, 2, 'ingame 仍是 2 金/分，不能被改少');
  assert.equal(ingame.tx[0].reason, 'game_time');

  const starting = await pingAndAudit('starting');
  assert.equal(starting.coins, 1, 'starting 按大厅算：1 金/分');
  assert.equal(Number(starting.tx[0].amount), 1);
  assert.equal(starting.tx[0].reason, 'online_time', 'starting 记 online_time');

  const lobby = await pingAndAudit('lobby');
  assert.equal(lobby.coins, 1, 'lobby 仍是 1 金/分');
  assert.equal(lobby.tx[0].reason, 'online_time');
});

test('config 暴露 apiVersion=2（客户端能力协商开关）', async () => {
  const res = await api('GET', '/api/config');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.apiVersion, 2);
});
