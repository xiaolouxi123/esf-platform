'use strict';

// 发 2 / 方案 B：排位结算统一到存储过程 settle_ranked_match
//
// 覆盖：
//   1) 管理员 HTTP 结算（POST /api/ranked/finish）与插件路径（直接 CALL settle_ranked_match）逐字段一致
//   2) 幂等：同一场连调两次只生效一次
//   3) 竞猜派彩金额正确
//   4) total_earned 不再累计（本次拍板的"接受差异"，写死断言防止以后被无声改掉）
//   5) 非管理员 403、已结束的比赛再结算被拒

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, one, ping, close } = require('../src/db');

const stamp = Date.now().toString(36);
const password = 'SettlePass_1';
const serverKey = `t_rs_${stamp}`;

let server;
let base;
let adminToken;
let userToken;
const userIds = [];
const matchIds = [];
const serverIds = [];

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

async function makeUser(role, tag) {
  const username = `${tag}_${stamp}`;
  const result = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, bcrypt.hashSync(password, 4), username, role]
  );
  userIds.push(Number(result.insertId));
  return { id: Number(result.insertId), username };
}

function ph(count) {
  return new Array(count).fill('?').join(',');
}

// 下注布局：两个押 a 的、一个押 b 的，总池 200
const BETS = [
  { tag: 'b1', team: 'a', amount: 50 },
  { tag: 'b2', team: 'b', amount: 50 },
  { tag: 'b3', team: 'a', amount: 100 },
];

async function makeMatch(tag) {
  const pa = await makeUser('user', `${tag}_pa`);
  const pb = await makeUser('user', `${tag}_pb`);
  // 旧表只留一份存量快照：新结算不得改它。新积分池按 mode 隔离，两个池都先置 1000。
  await q('INSERT INTO ranked_profiles (user_id, rating) VALUES (?, 1000), (?, 1000)', [
    pa.id,
    pb.id,
  ]);
  for (const id of [pa.id, pb.id]) {
    for (const mode of ['1v1', '2v2']) {
      await q('INSERT INTO ranked_mode_profiles (user_id, mode, rating) VALUES (?, ?, 1000)', [
        id,
        mode,
      ]);
    }
  }
  const created = await q(
    "INSERT INTO ranked_matches (mode, server_key, status) VALUES ('1v1', ?, 'live')",
    [serverKey]
  );
  const matchId = Number(created.insertId);
  matchIds.push(matchId);
  await q(
    `INSERT INTO ranked_match_players (match_id, user_id, team, slot, rating_before)
     VALUES (?, ?, 'a', 1, 1000), (?, ?, 'b', 1, 1000)`,
    [matchId, pa.id, matchId, pb.id]
  );
  const bettors = [];
  for (const bet of BETS) {
    const bettor = await makeUser('user', `${tag}_${bet.tag}`);
    await q('INSERT INTO wallets (user_id, coins, total_earned) VALUES (?, 1000, 0)', [bettor.id]);
    await q('INSERT INTO ranked_bets (match_id, user_id, team, amount) VALUES (?, ?, ?, ?)', [
      matchId,
      bettor.id,
      bet.team,
      bet.amount,
    ]);
    bettors.push({ ...bettor, tag: bet.tag, team: bet.team, amount: bet.amount });
  }
  return { matchId, pa, pb, bettors };
}

// 把一场比赛结算后的全部落库状态拍平成可比对的结构（用户 id 换成角色名）
async function snapshot(sc) {
  const labels = new Map();
  labels.set(sc.pa.id, 'player-a');
  labels.set(sc.pb.id, 'player-b');
  for (const bettor of sc.bettors) labels.set(bettor.id, `bettor-${bettor.tag}`);

  const bettorIds = sc.bettors.map((b) => b.id);
  const match = await one('SELECT status, winner FROM ranked_matches WHERE id = ?', [sc.matchId]);
  const players = await q(
    'SELECT user_id, team, rating_before, rating_after FROM ranked_match_players WHERE match_id = ? ORDER BY team',
    [sc.matchId]
  );
  const profiles = await q(
    `SELECT user_id, rating, wins, losses, matches FROM ranked_mode_profiles
      WHERE mode = '1v1' AND user_id IN (${ph(2)}) ORDER BY user_id`,
    [sc.pa.id, sc.pb.id]
  );
  const legacyProfiles = await q(
    `SELECT user_id, rating, wins, losses, matches FROM ranked_profiles
      WHERE user_id IN (${ph(2)}) ORDER BY user_id`,
    [sc.pa.id, sc.pb.id]
  );
  const bets = await q(
    'SELECT user_id, team, amount, settled, payout FROM ranked_bets WHERE match_id = ? ORDER BY user_id',
    [sc.matchId]
  );
  const wallets = await q(
    `SELECT user_id, coins, total_earned FROM wallets WHERE user_id IN (${ph(bettorIds.length)}) ORDER BY user_id`,
    bettorIds
  );
  const txs = await q(
    `SELECT user_id, amount, reason FROM coin_transactions WHERE user_id IN (${ph(bettorIds.length)})
      ORDER BY user_id, amount`,
    bettorIds
  );

  return {
    match: { status: match.status, winner: match.winner },
    players: players.map((row) => ({
      role: labels.get(Number(row.user_id)),
      team: row.team,
      ratingBefore: Number(row.rating_before),
      ratingAfter: row.rating_after === null ? null : Number(row.rating_after),
    })),
    profiles: profiles.map((row) => ({
      role: labels.get(Number(row.user_id)),
      rating: Number(row.rating),
      wins: Number(row.wins),
      losses: Number(row.losses),
      matches: Number(row.matches),
    })),
    legacyProfiles: legacyProfiles.map((row) => ({
      role: labels.get(Number(row.user_id)),
      rating: Number(row.rating),
      wins: Number(row.wins),
      losses: Number(row.losses),
      matches: Number(row.matches),
    })),
    bets: bets.map((row) => ({
      role: labels.get(Number(row.user_id)),
      team: row.team,
      amount: Number(row.amount),
      settled: Number(row.settled),
      payout: Number(row.payout),
    })),
    wallets: wallets.map((row) => ({
      role: labels.get(Number(row.user_id)),
      coins: Number(row.coins),
      totalEarned: Number(row.total_earned),
    })),
    transactions: txs.map((row) => ({
      role: labels.get(Number(row.user_id)),
      amount: Number(row.amount),
      reason: row.reason,
    })),
  };
}

before(async () => {
  assert.ok(await ping(), '数据库不可用：请先 npm run db:start 并 npm run migrate');
  const admin = await makeUser('admin', 'rs_admin');
  const plain = await makeUser('user', 'rs_plain');
  const srv = await q(
    `INSERT INTO servers (server_key, name, ip, port, enabled, mode, is_match)
     VALUES (?, '排位结算测试服', '127.0.0.1', 27099, 1, '单挑', 1)`,
    [serverKey]
  );
  serverIds.push(Number(srv.insertId));
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  adminToken = await login(admin.username);
  userToken = await login(plain.username);
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  const ids = userIds;
  for (const id of ids) {
    await q('DELETE FROM coin_transactions WHERE user_id = ?', [id]).catch(() => {});
  }
  for (const id of matchIds) {
    await q('DELETE FROM ranked_bets WHERE match_id = ?', [id]).catch(() => {});
    await q('DELETE FROM ranked_match_players WHERE match_id = ?', [id]).catch(() => {});
  }
  await q(`DELETE FROM ranked_matches WHERE id IN (${ph(matchIds.length)})`, matchIds).catch(() => {});
  await q(`DELETE FROM ranked_mode_profiles WHERE user_id IN (${ph(ids.length)})`, ids).catch(() => {});
  await q(`DELETE FROM ranked_profiles WHERE user_id IN (${ph(ids.length)})`, ids).catch(() => {});
  await q(`DELETE FROM wallets WHERE user_id IN (${ph(ids.length)})`, ids).catch(() => {});
  await q(`DELETE FROM users WHERE id IN (${ph(ids.length)})`, ids).catch(() => {});
  await q(`DELETE FROM servers WHERE id IN (${ph(serverIds.length)})`, serverIds).catch(() => {});
  await close();
});

test('管理员 HTTP 结算与直接 CALL settle_ranked_match 逐字段一致', async () => {
  const viaHttp = await makeMatch('rsA');
  const viaCall = await makeMatch('rsB');

  const res = await api('POST', '/api/ranked/finish', {
    token: adminToken,
    body: { matchId: viaHttp.matchId, winner: 'a' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  await q('CALL settle_ranked_match(?, ?)', [viaCall.matchId, 'a']);

  assert.deepEqual(await snapshot(viaHttp), await snapshot(viaCall));
});

test('动态 Elo：两人同分时胜 +20 负 -20（不再是改前的 +25 / -20）', async () => {
  const sc = await makeMatch('rsC');
  const res = await api('POST', '/api/ranked/finish', {
    token: adminToken,
    body: { matchId: sc.matchId, winner: 'a' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const snap = await snapshot(sc);
  const a = snap.players.find((p) => p.role === 'player-a');
  const b = snap.players.find((p) => p.role === 'player-b');
  assert.equal(a.ratingAfter, 1020);
  assert.equal(b.ratingAfter, 980);

  const profileA = snap.profiles.find((p) => p.role === 'player-a');
  const profileB = snap.profiles.find((p) => p.role === 'player-b');
  assert.equal(profileA.wins, 1);
  assert.equal(profileA.losses, 0);
  assert.equal(profileA.matches, 1);
  assert.equal(profileB.wins, 0);
  assert.equal(profileB.losses, 1);
  assert.equal(profileB.matches, 1);
});

test('竞猜派彩金额正确：池 200、赢家池 150、抽水 5%', async () => {
  const sc = await makeMatch('rsD');
  const res = await api('POST', '/api/ranked/finish', {
    token: adminToken,
    body: { matchId: sc.matchId, winner: 'a' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const snap = await snapshot(sc);
  const totalPool = 200;
  const winningPool = 150;
  for (const bet of snap.bets) {
    const expected =
      bet.team === 'a' ? Math.floor((bet.amount * totalPool * 0.95) / winningPool) : 0;
    assert.equal(bet.payout, expected, `bettor ${bet.role} 派彩金额不对`);
    assert.equal(bet.settled, 1);
  }
  // 押中的两人到账，押错的原样不动
  assert.equal(snap.wallets.find((w) => w.role === 'bettor-b1').coins, 1000 + 63);
  assert.equal(snap.wallets.find((w) => w.role === 'bettor-b3').coins, 1000 + 126);
  assert.equal(snap.wallets.find((w) => w.role === 'bettor-b2').coins, 1000);
  // 流水只在押中的人身上产生
  assert.equal(snap.transactions.length, 2);
  assert.ok(snap.transactions.every((t) => t.reason === 'ranked_win'));
});

test('total_earned 不再累计（本次拍板接受差异，过程只加 coins）', async () => {
  const sc = await makeMatch('rsE');
  const res = await api('POST', '/api/ranked/finish', {
    token: adminToken,
    body: { matchId: sc.matchId, winner: 'a' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const snap = await snapshot(sc);
  for (const wallet of snap.wallets) {
    assert.equal(wallet.totalEarned, 0, 'total_earned 应保持 0：统一后管理员结算不再累计它');
  }
});

test('幂等：同一场连调两次只生效一次', async () => {
  const sc = await makeMatch('rsF');
  await q('CALL settle_ranked_match(?, ?)', [sc.matchId, 'a']);
  const first = await snapshot(sc);

  // 第二次调用：存储过程内部有 status IN ('waiting','live') 的闸门，不再改任何数据
  await q('CALL settle_ranked_match(?, ?)', [sc.matchId, 'a']);
  const second = await snapshot(sc);
  assert.deepEqual(second, first);

  // HTTP 路径再结算一次：比赛已结束，直接被拒，且不改数据
  const res = await api('POST', '/api/ranked/finish', {
    token: adminToken,
    body: { matchId: sc.matchId, winner: 'a' },
  });
  assert.notEqual(res.status, 200, '已结束的比赛不该能被再次结算');
  assert.deepEqual(await snapshot(sc), first);
});

test('只有管理员能结算排位赛', async () => {
  const sc = await makeMatch('rsG');
  const res = await api('POST', '/api/ranked/finish', {
    token: userToken,
    body: { matchId: sc.matchId, winner: 'a' },
  });
  assert.equal(res.status, 403);

  const snap = await snapshot(sc);
  assert.equal(snap.match.status, 'live');
  assert.equal(snap.match.winner, null);
});

test('非法 winner 被拒（400），比赛状态不变', async () => {
  const sc = await makeMatch('rsH');
  const res = await api('POST', '/api/ranked/finish', {
    token: adminToken,
    body: { matchId: sc.matchId, winner: 'x' },
  });
  assert.equal(res.status, 400);

  const snap = await snapshot(sc);
  assert.equal(snap.match.status, 'live');
  assert.equal(snap.match.winner, null);
});

test('拆池：1v1 结算只改 1v1 池，2v2 池和旧 ranked_profiles 原样不动', async () => {
  const sc = await makeMatch('rsI');
  const res = await api('POST', '/api/ranked/finish', {
    token: adminToken,
    body: { matchId: sc.matchId, winner: 'a' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const pool = async (id, mode) =>
    one('SELECT rating, wins, losses, matches FROM ranked_mode_profiles WHERE user_id = ? AND mode = ?', [id, mode]);
  const a1 = await pool(sc.pa.id, '1v1');
  const a2 = await pool(sc.pa.id, '2v2');
  const legacy = await one('SELECT rating, wins, losses, matches FROM ranked_profiles WHERE user_id = ?', [sc.pa.id]);
  assert.equal(Number(a1.rating), 1020);
  assert.equal(Number(a1.wins), 1);
  assert.equal(Number(a1.matches), 1);
  assert.equal(Number(a2.rating), 1000);
  assert.equal(Number(a2.wins), 0);
  assert.equal(Number(a2.matches), 0);
  assert.equal(Number(legacy.rating), 1000);
  assert.equal(Number(legacy.wins), 0);
  assert.equal(Number(legacy.matches), 0);
});
