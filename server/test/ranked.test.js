'use strict';

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, ping, close } = require('../src/db');

const stamp = Date.now().toString(36);
const password = 'RankedPass_1';
const usernames = Array.from({ length: 5 }, (_, i) => `t_rank_${i}_${stamp}`);
const serverKey = `t_rank_${stamp}`;
let server;
let base;
let ids = [];
let tokens = [];
let matchId;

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

async function login(username) {
  const res = await api('POST', '/api/auth/login', { body: { username, password } });
  assert.equal(res.status, 200, `登录失败: ${username}`);
  return res.body.data.accessToken;
}

before(async () => {
  assert.ok(await ping(), '数据库不可用');
  const hash = bcrypt.hashSync(password, 4);
  for (let i = 0; i < usernames.length; i++) {
    const result = await q(
      'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
      [usernames[i], hash, `排位${i}_${stamp}`, i === 0 ? 'owner' : 'user']
    );
    ids.push(result.insertId);
  }

  const srv = await q(
    `INSERT INTO servers (server_key, name, ip, port, enabled, mode, is_match)
     VALUES (?, '测试排位服', '127.0.0.1', 27098, 1, '单挑', 1)`,
    [serverKey]
  );
  await q(
    `INSERT INTO server_status (server_id, name, map, players, max_players, ping_ms, online)
     VALUES (?, '测试排位服', 'esf_cell', 0, 12, 10, 1)`,
    [srv.insertId]
  );

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const name of usernames) tokens.push(await login(name));
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  if (matchId) await q('DELETE FROM ranked_matches WHERE id = ?', [matchId]);
  await q('DELETE FROM ranked_queue WHERE user_id IN (?, ?, ?, ?, ?)', ids);
  await q('DELETE FROM servers WHERE server_key = ?', [serverKey]);
  await q('DELETE FROM users WHERE id IN (?, ?, ?, ?, ?)', ids);
  await close();
});

test('四人快速匹配生成 2v2 对局并锁定服务器', async () => {
  for (let i = 0; i < 4; i++) {
    const res = await api('POST', '/api/ranked/queue', {
      token: tokens[i],
      body: { mode: '2v2' },
    });
    assert.equal(res.status, 200);
  }

  const state = await api('GET', '/api/ranked/state', { token: tokens[0] });
  assert.equal(state.status, 200, JSON.stringify(state.body));
  assert.equal(state.body.data.state, 'matched');
  assert.equal(state.body.data.match.mode, '2v2');
  assert.equal(state.body.data.match.playerCount, 4);
  assert.equal(state.body.data.mode, '2v2');
  assert.equal(state.body.data.profile.mode, '2v2');
  assert.equal(state.body.data.profile.rating, 1000);
  assert.equal(state.body.data.profiles['1v1'].rating, 1000);
  assert.equal(state.body.data.profiles['1v1'].matches, 0);
  assert.equal(state.body.data.profiles['2v2'].matches, 0);
  matchId = state.body.data.match.id;

  const servers = await api('GET', '/api/servers', { token: tokens[4] });
  const target = servers.body.data.servers.find((item) => item.serverKey === serverKey);
  assert.ok(target.ranked, '服务器应显示排位比赛');
  assert.equal(target.locked, true);

  const denied = await api('POST', '/api/launch-token', {
    token: tokens[4],
    body: { serverKey },
  });
  // 真实排位对局（match_type='queue'）只允许本场参赛者加入；观战需显式 purpose=spectate
  assert.equal(denied.status, 400);
  assert.equal(denied.body.code, 'RANKED_LOCKED');

  const allowed = await api('POST', '/api/launch-token', {
    token: tokens[0],
    body: { serverKey },
  });
  assert.equal(allowed.status, 200);
});

test('竞猜扣币，全员准备后开赛，结算按奖池派彩', async () => {
  await q('INSERT IGNORE INTO wallets (user_id, coins) VALUES (?, 100)', [ids[4]]);
  await q('UPDATE wallets SET coins = 100 WHERE user_id = ?', [ids[4]]);
  const participantBet = await api('POST', '/api/ranked/bet', {
    token: tokens[0],
    body: { matchId, team: 'a', amount: 10 },
  });
  assert.equal(participantBet.status, 400, '参赛玩家不能下注');

  const bet = await api('POST', '/api/ranked/bet', {
    token: tokens[4],
    body: { matchId, team: 'a', amount: 50 },
  });
  assert.equal(bet.status, 200, JSON.stringify(bet.body));

  for (let i = 0; i < 4; i++) {
    const ready = await api('POST', '/api/ranked/ready', { token: tokens[i] });
    assert.equal(ready.status, 200);
  }

  const live = await api('GET', '/api/ranked/state', { token: tokens[0] });
  assert.equal(live.body.data.match.status, 'live');
  assert.equal(live.body.data.match.allReady, true);

  const finished = await api('POST', '/api/ranked/finish', {
    token: tokens[0],
    body: { matchId, winner: 'a' },
  });
  assert.equal(finished.status, 200);
  assert.equal(finished.body.data.winner, 'a');

  const wallet = await q('SELECT coins FROM wallets WHERE user_id = ?', [ids[4]]);
  assert.ok(Number(wallet[0].coins) > 50, '押中应获得派彩');

  const profile2 = await api('GET', '/api/ranked/state?mode=2v2', { token: tokens[0] });
  assert.equal(profile2.status, 200, JSON.stringify(profile2.body));
  assert.equal(profile2.body.data.mode, '2v2');
  assert.ok(profile2.body.data.profile.rating > 1000);
  assert.equal(profile2.body.data.profile.matches, 1);
  assert.equal(profile2.body.data.state, 'idle');
  const last = profile2.body.data.lastResult;
  assert.equal(last.matchId, matchId);
  assert.equal(last.winner, 'a');
  assert.equal(last.result, last.myTeam === 'a' ? 'win' : 'loss');
  // 本用例四人都是 1000 分、0 场记录 → K=40、期望值 0.5、倍率 1.00 → 胜 +20 / 负 -20。
  // 用户拍板保留动态 Elo；只把段位名称/门槛改为九段，并拆出 1v1/2v2 两套积分池。
  assert.equal(last.ratingDelta, last.myTeam === 'a' ? 20 : -20);

  // 2v2 的分数只落在 2v2 池：默认的 1v1 档案、榜单、历史都完全不受影响。
  const profile1 = await api('GET', '/api/ranked/state', { token: tokens[0] });
  assert.equal(profile1.status, 200);
  assert.equal(profile1.body.data.mode, '1v1');
  assert.equal(profile1.body.data.profile.rating, 1000);
  assert.equal(profile1.body.data.profile.matches, 0);
  assert.equal(profile1.body.data.lastResult, null);
  assert.equal(profile1.body.data.profiles['2v2'].rating, profile2.body.data.profile.rating);

  const board1 = await api('GET', '/api/ranked/leaderboard?mode=1v1', { token: tokens[0] });
  assert.equal(board1.status, 200);
  assert.ok(!board1.body.data.players.some((p) => ids.includes(p.id)), '1v1 榜单不应出现只有 2v2 战绩的玩家');
  const board2 = await api('GET', '/api/ranked/leaderboard?mode=2v2', { token: tokens[0] });
  assert.equal(board2.status, 200);
  assert.equal(board2.body.data.players.filter((p) => ids.includes(p.id)).length, 4);
  assert.equal(board2.body.data.players.find((p) => p.id === ids[0]).rating, profile2.body.data.profile.rating);

  const hist1 = await api('GET', '/api/ranked/history?mode=1v1', { token: tokens[0] });
  assert.equal(hist1.status, 200);
  assert.equal(hist1.body.data.matches.length, 0);
  const hist2 = await api('GET', '/api/ranked/history?mode=2v2', { token: tokens[0] });
  assert.equal(hist2.status, 200);
  assert.ok(hist2.body.data.matches.some((m) => m.matchId === matchId));
  const histAll = await api('GET', '/api/ranked/history', { token: tokens[0] });
  assert.equal(histAll.status, 200);
  assert.ok(histAll.body.data.matches.some((m) => m.matchId === matchId), '不传 mode 保留全模式历史兼容');
});

test('mode 只允许 1v1 / 2v2，非法参数返回 400 且不入队', async () => {
  for (const path of ['/api/ranked/state?mode=3v3', '/api/ranked/leaderboard?mode=abc', '/api/ranked/history?mode=nope']) {
    const res = await api('GET', path, { token: tokens[0] });
    assert.equal(res.status, 400, path + ' ' + JSON.stringify(res.body));
    assert.equal(res.body.code, 'BAD_REQUEST');
  }
  const queue = await api('POST', '/api/ranked/queue', { token: tokens[0], body: { mode: '3v3' } });
  assert.equal(queue.status, 400);
  const state = await api('GET', '/api/ranked/state?mode=1v1', { token: tokens[0] });
  assert.equal(state.body.data.state, 'idle');
});
