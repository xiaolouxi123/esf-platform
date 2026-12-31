'use strict';

// 排位结算鉴权修复（方案 docs/PLAN-RANKED-SETTLE-AUTH-2026-12-30.md §3）
//
// 客户端自报胜方这条路径带出四个漏洞，改动前都在 POST /api/ranked/settle 上：
//   (a) 参赛者自报获胜；(b) 还能给对手打 AFK 标记；
//   (c) waiting 局（没开赛）也能结算；(d) 不限 match_type，擂台局同样中招。
//
// 本文件覆盖：
//   1) 四条漏洞路径全部被拒（4xx）且**不产生任何结算**；
//   2) 每次被拒都写 audit_logs（ranked.settle.rejected）；
//   3) 每次权威结算都写 audit_logs（ranked.settled，在 settle_ranked_match 过程内写，
//      与结算同事务：结算回滚审计也回滚）；
//   4) 三条权威路径不受影响：插件 DB 直连 CALL、服务端推导（cancelMatch /
//      expireStaleLiveMatches）、管理员 POST /api/ranked/finish。
//
// 单独运行（本轮不进 package.json 测试清单，避免与另一条任务的改动清单冲突）：
//   cd server && node --test test/ranked-settle-auth.test.js

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, one, ping, close } = require('../src/db');
const rankedService = require('../src/services/ranked');

const stamp = Date.now().toString(36);
const password = 'SettleAuth_1';
const serverKey = `t_rsa_${stamp}`.slice(0, 32);

let server;
let base;
let adminToken;
let outsiderToken;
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
  const username = `${tag}_${stamp}`.slice(0, 48);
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

// 一场可结算的排位：两名参赛者（a/b 队）+ 三名押注者。
// matchType 传 'arena' 即擂台局；status 传 'waiting' 即未开赛局。
async function makeMatch(tag, { status = 'live', matchType = 'queue' } = {}) {
  const pa = await makeUser('user', `${tag}_pa`);
  const pb = await makeUser('user', `${tag}_pb`);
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
    `INSERT INTO ranked_matches (mode, server_key, status, match_type, started_at)
     VALUES ('1v1', ?, ?, ?, ${status === 'live' ? 'NOW()' : 'NULL'})`,
    [serverKey, status, matchType]
  );
  const matchId = Number(created.insertId);
  matchIds.push(matchId);
  await q(
    `INSERT INTO ranked_match_players (match_id, user_id, team, slot, ready, rating_before)
     VALUES (?, ?, 'a', 1, 1, 1000), (?, ?, 'b', 1, 1, 1000)`,
    [matchId, pa.id, matchId, pb.id]
  );

  const bettors = [];
  for (const bet of [
    { tag: 'b1', team: 'a', amount: 50 },
    { tag: 'b2', team: 'b', amount: 50 },
    { tag: 'b3', team: 'a', amount: 100 },
  ]) {
    const bettor = await makeUser('user', `${tag}_${bet.tag}`);
    await q('INSERT INTO wallets (user_id, coins, total_earned) VALUES (?, 1000, 0)', [bettor.id]);
    await q('INSERT INTO ranked_bets (match_id, user_id, team, amount) VALUES (?, ?, ?, ?)', [
      matchId,
      bettor.id,
      bet.team,
      bet.amount,
    ]);
    bettors.push({ ...bettor, team: bet.team, amount: bet.amount });
  }

  const paToken = await login(pa.username);
  const pbToken = await login(pb.username);
  return { matchId, pa, pb, paToken, pbToken, bettors };
}

// 把一场比赛的全部落库状态拍平成可比对的结构
async function snapshot(sc) {
  const match = await one('SELECT status, winner FROM ranked_matches WHERE id = ?', [sc.matchId]);
  const players = await q(
    `SELECT user_id, team, rating_before, rating_after, afk
       FROM ranked_match_players WHERE match_id = ? ORDER BY user_id`,
    [sc.matchId]
  );
  const profiles = await q(
    `SELECT user_id, mode, rating, wins, losses, matches
       FROM ranked_mode_profiles WHERE user_id IN (?, ?) ORDER BY user_id, mode`,
    [sc.pa.id, sc.pb.id]
  );
  const bets = await q(
    'SELECT user_id, amount, settled, payout FROM ranked_bets WHERE match_id = ? ORDER BY user_id',
    [sc.matchId]
  );
  const ids = [sc.pa.id, sc.pb.id, ...sc.bettors.map((b) => b.id)];
  const wallets = await q(
    `SELECT user_id, coins FROM wallets WHERE user_id IN (${ph(ids.length)}) ORDER BY user_id`,
    ids
  );
  const txs = await q(
    `SELECT user_id, amount, reason FROM coin_transactions WHERE user_id IN (${ph(ids.length)})
      ORDER BY user_id, amount`,
    ids
  );
  return {
    match: { status: match.status, winner: match.winner },
    players: players.map((r) => ({
      userId: Number(r.user_id),
      team: r.team,
      ratingBefore: Number(r.rating_before),
      ratingAfter: r.rating_after === null ? null : Number(r.rating_after),
      afk: Number(r.afk),
    })),
    profiles: profiles.map((r) => ({
      userId: Number(r.user_id),
      mode: r.mode,
      rating: Number(r.rating),
      wins: Number(r.wins),
      losses: Number(r.losses),
      matches: Number(r.matches),
    })),
    bets: bets.map((r) => ({
      userId: Number(r.user_id),
      amount: Number(r.amount),
      settled: Number(r.settled),
      payout: Number(r.payout),
    })),
    wallets: wallets.map((r) => ({ userId: Number(r.user_id), coins: Number(r.coins) })),
    transactions: txs.map((r) => ({
      userId: Number(r.user_id),
      amount: Number(r.amount),
      reason: r.reason,
    })),
  };
}

async function auditRows(action, targetId) {
  const rows = await q('SELECT * FROM audit_logs WHERE action = ? AND target_id = ? ORDER BY id', [
    action,
    targetId,
  ]);
  return rows.map((row) => ({
    actorId: row.actor_id === null ? null : Number(row.actor_id),
    actorName: row.actor_name,
    action: row.action,
    targetId: row.target_id === null ? null : Number(row.target_id),
    detail: typeof row.detail === 'string' ? JSON.parse(row.detail) : row.detail,
  }));
}

before(async () => {
  assert.ok(await ping(), '数据库不可用：请先 npm run db:start 并 npm run migrate');
  const admin = await makeUser('admin', 'rsa_admin');
  const outsider = await makeUser('user', 'rsa_outsider');
  const srv = await q(
    `INSERT INTO servers (server_key, name, ip, port, enabled, mode, is_match)
     VALUES (?, '排位鉴权测试服', '127.0.0.1', 27097, 1, '单挑', 1)`,
    [serverKey]
  );
  serverIds.push(Number(srv.insertId));
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  adminToken = await login(admin.username);
  outsiderToken = await login(outsider.username);
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  const ids = userIds;
  if (matchIds.length) {
    await q(`DELETE FROM ranked_bets WHERE match_id IN (${ph(matchIds.length)})`, matchIds).catch(() => {});
    await q(`DELETE FROM ranked_match_players WHERE match_id IN (${ph(matchIds.length)})`, matchIds).catch(() => {});
    await q(`DELETE FROM ranked_matches WHERE id IN (${ph(matchIds.length)})`, matchIds).catch(() => {});
    await q(`DELETE FROM audit_logs WHERE target_id IN (${ph(matchIds.length)})`, matchIds).catch(() => {});
  }
  if (ids.length) {
    await q(`DELETE FROM ranked_queue WHERE user_id IN (${ph(ids.length)})`, ids).catch(() => {});
    await q(`DELETE FROM ranked_mode_profiles WHERE user_id IN (${ph(ids.length)})`, ids).catch(() => {});
    await q(`DELETE FROM ranked_profiles WHERE user_id IN (${ph(ids.length)})`, ids).catch(() => {});
    await q(`DELETE FROM coin_transactions WHERE user_id IN (${ph(ids.length)})`, ids).catch(() => {});
    await q(`DELETE FROM wallets WHERE user_id IN (${ph(ids.length)})`, ids).catch(() => {});
    await q(`DELETE FROM audit_logs WHERE actor_id IN (${ph(ids.length)})`, ids).catch(() => {});
    await q(`DELETE FROM users WHERE id IN (${ph(ids.length)})`, ids).catch(() => {});
  }
  if (serverIds.length) {
    await q(`DELETE FROM servers WHERE id IN (${ph(serverIds.length)})`, serverIds).catch(() => {});
  }
  await close();
});

// ---------------------------------------------------------------------------
// 一、四条漏洞路径：全部被拒且不产生结算
// ---------------------------------------------------------------------------

test('参赛者自报获胜：回 4xx，比赛与段位/竞猜/流水全部不变', async () => {
  const sc = await makeMatch('rsaA');
  const before = await snapshot(sc);

  const res = await api('POST', '/api/ranked/settle', {
    token: sc.paToken,
    body: { matchId: sc.matchId, winner: 'a', players: [] },
  });
  assert.ok(res.status >= 400 && res.status < 500, `应当 4xx，实际 ${res.status}`);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.code, 'SETTLE_BY_CLIENT_DISABLED');

  const after = await snapshot(sc);
  assert.deepEqual(after, before, '被拒后不得有任何落库变化');
  assert.equal(after.match.status, 'live');
  assert.equal(after.match.winner, null);
  assert.ok(after.profiles.every((p) => p.rating === 1000 && p.wins === 0 && p.losses === 0 && p.matches === 0));
  assert.ok(after.bets.every((b) => b.settled === 0));
  assert.equal(after.transactions.length, 0);
});

test('客户端不能给对手打 AFK 标记：afk 仍为 0，且不结算', async () => {
  const sc = await makeMatch('rsaB');
  const res = await api('POST', '/api/ranked/settle', {
    token: sc.paToken,
    body: { matchId: sc.matchId, winner: 'a', players: [{ userId: sc.pb.id, afk: true }] },
  });
  assert.ok(res.status >= 400 && res.status < 500, `应当 4xx，实际 ${res.status}`);

  const rows = await q('SELECT user_id, afk FROM ranked_match_players WHERE match_id = ?', [sc.matchId]);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => Number(r.afk) === 0), '客户端不得写入任何 AFK 标记');

  const snap = await snapshot(sc);
  assert.equal(snap.match.status, 'live');
  assert.equal(snap.match.winner, null);
  assert.ok(snap.profiles.every((p) => p.matches === 0));
});

test('waiting 局（还没开赛）不可被客户端结算', async () => {
  const sc = await makeMatch('rsaC', { status: 'waiting' });
  const res = await api('POST', '/api/ranked/settle', {
    token: sc.paToken,
    body: { matchId: sc.matchId, winner: 'a', players: [] },
  });
  assert.ok(res.status >= 400 && res.status < 500, `应当 4xx，实际 ${res.status}`);

  const snap = await snapshot(sc);
  assert.equal(snap.match.status, 'waiting');
  assert.equal(snap.match.winner, null);
  assert.ok(snap.profiles.every((p) => p.matches === 0));
});

test('擂台局（match_type=arena）同样不可被客户端结算', async () => {
  const sc = await makeMatch('rsaD', { status: 'live', matchType: 'arena' });
  const res = await api('POST', '/api/ranked/settle', {
    token: sc.paToken,
    body: { matchId: sc.matchId, winner: 'a', players: [] },
  });
  assert.ok(res.status >= 400 && res.status < 500, `应当 4xx，实际 ${res.status}`);

  const snap = await snapshot(sc);
  assert.equal(snap.match.status, 'live');
  assert.equal(snap.match.winner, null);
  assert.ok(snap.profiles.every((p) => p.matches === 0));
  assert.ok(snap.bets.every((b) => b.settled === 0));
});

test('非参赛者：仍被拒绝，且不泄露比赛详情', async () => {
  const sc = await makeMatch('rsaE');
  const res = await api('POST', '/api/ranked/settle', {
    token: outsiderToken,
    body: { matchId: sc.matchId, winner: 'a', players: [] },
  });
  assert.equal(res.status, 400, JSON.stringify(res.body));
  assert.equal(res.body.ok, false);
  assert.match(res.body.message, /只有参赛玩家/);
  assert.ok(!res.body.data?.match, '不应返回比赛详情');

  const snap = await snapshot(sc);
  assert.equal(snap.match.status, 'live');
  assert.equal(snap.match.winner, null);
});

test('重复提交无副作用；已结算对局同样被拒（幂等短路已下线）', async () => {
  const sc = await makeMatch('rsaF');
  const before = await snapshot(sc);

  for (let i = 0; i < 3; i += 1) {
    const res = await api('POST', '/api/ranked/settle', {
      token: sc.paToken,
      body: { matchId: sc.matchId, winner: 'a', players: [{ userId: sc.pb.id, afk: true }] },
    });
    assert.ok(res.status >= 400 && res.status < 500, `第 ${i + 1} 次应当 4xx，实际 ${res.status}`);
  }
  assert.deepEqual(await snapshot(sc), before, '重复提交不得产生任何副作用');

  // 权威路径结算之后，客户端再提交仍然被拒，且状态不变
  const finished = await api('POST', '/api/ranked/finish', {
    token: adminToken,
    body: { matchId: sc.matchId, winner: 'a' },
  });
  assert.equal(finished.status, 200, JSON.stringify(finished.body));
  const settled = await snapshot(sc);

  const res = await api('POST', '/api/ranked/settle', {
    token: sc.paToken,
    body: { matchId: sc.matchId, winner: 'a', players: [] },
  });
  assert.ok(res.status >= 400 && res.status < 500, `应当 4xx，实际 ${res.status}`);
  assert.deepEqual(await snapshot(sc), settled, '已结算对局不得被客户端再次改动');

  // 已结算对局对非参赛者同样不泄露详情
  const leak = await api('POST', '/api/ranked/settle', {
    token: outsiderToken,
    body: { matchId: sc.matchId, winner: 'a', players: [] },
  });
  assert.equal(leak.status, 400);
  assert.ok(!leak.body.data?.match, '已结算对局也不应向非参赛者泄露详情');
});

// ---------------------------------------------------------------------------
// 二、审计：每次被拒有记录，每次权威结算有记录
// ---------------------------------------------------------------------------

test('审计：客户端自报被拒写 ranked.settle.rejected（含声称的胜方与 AFK 名单）', async () => {
  const sc = await makeMatch('rsaG');
  const res = await api('POST', '/api/ranked/settle', {
    token: sc.paToken,
    body: { matchId: sc.matchId, winner: 'b', players: [{ userId: sc.pb.id, afk: true }] },
  });
  assert.ok(res.status >= 400 && res.status < 500);

  const rows = await auditRows('ranked.settle.rejected', sc.matchId);
  assert.equal(rows.length, 1, '应当恰好留一条被拒审计');
  assert.equal(rows[0].actorId, sc.pa.id, '审计要记下是谁试图自报');
  assert.equal(rows[0].targetId, sc.matchId);
  assert.equal(rows[0].detail.declaredWinner, 'b');
  assert.equal(rows[0].detail.matchId, sc.matchId);
  assert.equal(rows[0].detail.declaredPlayers[0].userId, sc.pb.id);
  assert.equal(rows[0].detail.declaredPlayers[0].afk, 1);
  assert.equal(rows[0].detail.reason, 'SETTLE_BY_CLIENT_DISABLED');
});

test('审计：权威结算写 ranked.settled（管理员结算路径）', async () => {
  const sc = await makeMatch('rsaH');
  const res = await api('POST', '/api/ranked/finish', {
    token: adminToken,
    body: { matchId: sc.matchId, winner: 'a' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const settled = await auditRows('ranked.settled', sc.matchId);
  assert.equal(settled.length, 1, '权威结算必须留一条 ranked.settled 审计');
  assert.equal(settled[0].detail.winner, 'a');

  const byAdmin = await auditRows('ranked.settle.finished', sc.matchId);
  assert.equal(byAdmin.length, 1, '管理员手动结算要留一条带操作者的审计');
  assert.equal(byAdmin[0].actorId, userIds[0], 'actor 应为管理员本人');
  assert.equal(byAdmin[0].detail.winner, 'a');
});

test('审计：插件直连 CALL settle_ranked_match 也写 ranked.settled', async () => {
  const sc = await makeMatch('rsaI');
  await q('CALL settle_ranked_match(?, ?)', [sc.matchId, 'a']);

  const snap = await snapshot(sc);
  assert.equal(snap.match.status, 'finished');
  assert.equal(snap.match.winner, 'a');

  const settled = await auditRows('ranked.settled', sc.matchId);
  assert.equal(settled.length, 1, '插件路径结算也必须留审计');
  assert.equal(settled[0].detail.winner, 'a');
});

// ---------------------------------------------------------------------------
// 三、三条权威路径不受影响
// ---------------------------------------------------------------------------

test('权威路径一：插件 DB 直连 CALL settle_ranked_match 仍能结算（段位/竞猜照常）', async () => {
  const sc = await makeMatch('rsaJ');
  await q('CALL settle_ranked_match(?, ?)', [sc.matchId, 'a']);

  const snap = await snapshot(sc);
  assert.equal(snap.match.status, 'finished');
  assert.equal(snap.match.winner, 'a');
  const winner = snap.profiles.find((p) => p.userId === sc.pa.id && p.mode === '1v1');
  const loser = snap.profiles.find((p) => p.userId === sc.pb.id && p.mode === '1v1');
  assert.equal(winner.wins, 1);
  assert.equal(winner.matches, 1);
  assert.ok(winner.rating > 1000);
  assert.equal(loser.losses, 1);
  assert.ok(loser.rating < 1000);
  assert.ok(snap.bets.every((b) => b.settled === 1), '竞猜照常派彩');
});

test('权威路径二：服务端推导 cancelMatch（live 局退出）仍按对手获胜结算，退出者记 afk', async () => {
  const sc = await makeMatch('rsaK', { status: 'live' });
  const res = await api('POST', '/api/ranked/cancel', {
    token: sc.paToken,
    body: { matchId: sc.matchId },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const snap = await snapshot(sc);
  assert.equal(snap.match.status, 'finished');
  assert.equal(snap.match.winner, 'b', 'a 队退出 → b 队获胜（服务端推导，不是客户端声明）');
  assert.equal(snap.players.find((p) => p.userId === sc.pa.id).afk, 1, '退出者记 afk');
  assert.equal(snap.players.find((p) => p.userId === sc.pb.id).afk, 0);

  const settled = await auditRows('ranked.settled', sc.matchId);
  assert.equal(settled.length, 1, '服务端推导的结算也要留审计');
});

test('权威路径三：服务端推导 expireStaleLiveMatches 仍能结算并留审计', async () => {
  const sc = await makeMatch('rsaL', { status: 'live' });
  const targetIds = new Set([sc.matchId]);
  const result = await rankedService.expireStaleLiveMatches({
    enabled: true,
    forfeitSec: 180,
    graceSec: 0,
    signalProvider: {
      collectLiveSignals: async ({ matchIds }) =>
        matchIds
          .filter((id) => targetIds.has(Number(id)))
          .map((matchId) => ({
            matchId,
            practiceEndedAtMs: Date.now() - 10 * 60 * 1000,
            forfeitedUserIds: [sc.pa.id],
          })),
    },
  });
  assert.equal(result.settled, 1, JSON.stringify(result));

  const snap = await snapshot(sc);
  assert.equal(snap.match.status, 'finished');
  assert.equal(snap.match.winner, 'b', 'a 队弃权 → b 队获胜');
  assert.equal(snap.players.find((p) => p.userId === sc.pa.id).afk, 1);

  const settled = await auditRows('ranked.settled', sc.matchId);
  assert.equal(settled.length, 1, '服务端推导的结算也要留审计');
});

test('管理员结算行为不变：非管理员 403，非法 winner 400，且不改数据', async () => {
  const sc = await makeMatch('rsaM');
  const denied = await api('POST', '/api/ranked/finish', {
    token: sc.paToken,
    body: { matchId: sc.matchId, winner: 'a' },
  });
  assert.equal(denied.status, 403, JSON.stringify(denied.body));

  const bad = await api('POST', '/api/ranked/finish', {
    token: adminToken,
    body: { matchId: sc.matchId, winner: 'x' },
  });
  assert.equal(bad.status, 400);

  const snap = await snapshot(sc);
  assert.equal(snap.match.status, 'live');
  assert.equal(snap.match.winner, null);
});