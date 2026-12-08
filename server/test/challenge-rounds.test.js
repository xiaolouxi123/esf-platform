'use strict';

// 发 2 / 方案 C：约战回合统一到存储过程 report_challenge_round
//
// 覆盖：
//   1) HTTP 上报回合（POST /api/challenges/:id/rounds）与直接 CALL report_challenge_round 状态一致
//   2) 未达标：round_no 递增 + 单局计时重置 + 不写最终结果
//   3) BO3 达标：写 challenge_results 并关闭房间
//   4) 同一局重复上报只保留一行
//   5) 非成员 403、已结束房间 409、房间不存在 404
//   6) 非法 winner 仍按 a 处理（容错保持现状，本次不改）

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, one, ping, close } = require('../src/db');

const stamp = Date.now().toString(36);
const password = 'RoundsPass_1';

let server;
let base;
const userIds = [];
const roomIds = [];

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

async function makeUser(tag) {
  const username = `${tag}_${stamp}`;
  const result = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, bcrypt.hashSync(password, 4), username, 'user']
  );
  userIds.push(Number(result.insertId));
  return { id: Number(result.insertId), username };
}

// 造一个 live 房：房主 a 位、客位 b 位，best_of=3，单局时限 900 秒
async function makeRoom(tag, { status = 'live', bestOf = 3 } = {}) {
  const host = await makeUser(`${tag}_h`);
  const guest = await makeUser(`${tag}_g`);
  const created = await q(
    `INSERT INTO challenge_rooms (host_id, title, mode, status, max_players, best_of, round_no, started_at, time_limit_sec)
     VALUES (?, ?, '1v1', ?, 2, ?, 1, DATE_SUB(NOW(), INTERVAL 10 MINUTE), 900)`,
    [host.id, `rounds-${tag}-${stamp}`, status, bestOf]
  );
  const roomId = Number(created.insertId);
  roomIds.push(roomId);
  await q(
    "INSERT INTO challenge_room_players (room_id, user_id, team) VALUES (?, ?, 'a'), (?, ?, 'b')",
    [roomId, host.id, roomId, guest.id]
  );
  const hostToken = await login(host.username);
  const guestToken = await login(guest.username);
  return { roomId, host, guest, hostToken, guestToken };
}

// 把一个房间的回合状态拍平成可比对的结构
async function snapshot(roomId) {
  const room = await one(
    'SELECT status, round_no, best_of, started_at, closed_at FROM challenge_rooms WHERE id = ?',
    [roomId]
  );
  const rounds = await q(
    'SELECT round_no, winner, score_a, score_b FROM challenge_rounds WHERE room_id = ? ORDER BY round_no',
    [roomId]
  );
  const results = await q(
    'SELECT winner, score_a, score_b, victory_type, victory_limit FROM challenge_results WHERE room_id = ?',
    [roomId]
  );
  const startedAt = room.started_at ? new Date(room.started_at).getTime() : null;
  return {
    room: {
      status: room.status,
      roundNo: Number(room.round_no),
      bestOf: Number(room.best_of),
      // 单局计时是否被刷新（60 秒内算"刚重置"）
      startedAtFresh: startedAt === null ? false : Date.now() - startedAt < 60 * 1000,
      closed: Boolean(room.closed_at),
    },
    rounds: rounds.map((row) => ({
      roundNo: Number(row.round_no),
      winner: row.winner,
      scoreA: Number(row.score_a),
      scoreB: Number(row.score_b),
    })),
    results: results.map((row) => ({
      winner: row.winner,
      scoreA: Number(row.score_a),
      scoreB: Number(row.score_b),
      victoryType: row.victory_type,
      victoryLimit: Number(row.victory_limit),
    })),
  };
}

before(async () => {
  assert.ok(await ping(), '数据库不可用：请先 npm run db:start 并 npm run migrate');
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  for (const id of roomIds) {
    await q('DELETE FROM challenge_rounds WHERE room_id = ?', [id]).catch(() => {});
    await q('DELETE FROM challenge_results WHERE room_id = ?', [id]).catch(() => {});
    await q('DELETE FROM challenge_room_players WHERE room_id = ?', [id]).catch(() => {});
    await q('DELETE FROM challenge_rooms WHERE id = ?', [id]).catch(() => {});
  }
  if (userIds.length) {
    const list = userIds.map(() => '?').join(',');
    await q(`DELETE FROM users WHERE id IN (${list})`, userIds).catch(() => {});
  }
  await close();
});

test('HTTP 上报回合与直接 CALL report_challenge_round 的库状态完全一致', async () => {
  const viaHttp = await makeRoom('crA');
  const viaCall = await makeRoom('crB');

  const res = await api('POST', `/api/challenges/${viaHttp.roomId}/rounds`, {
    token: viaHttp.hostToken,
    body: { winner: 'a', scoreA: 10, scoreB: 5 },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  await q('CALL report_challenge_round(?, ?, ?, ?)', [viaCall.roomId, 'a', 10, 5]);

  assert.deepEqual(await snapshot(viaHttp.roomId), await snapshot(viaCall.roomId));
});

test('未达标：写一行回合、round_no 递增、单局计时重置、不写最终结果', async () => {
  const room = await makeRoom('crC');
  const res = await api('POST', `/api/challenges/${room.roomId}/rounds`, {
    token: room.hostToken,
    body: { winner: 'a', scoreA: 10, scoreB: 5 },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.roundNo, 1);
  assert.equal(res.body.data.nextRoundNo, 2);
  assert.equal(res.body.data.finished, false);
  assert.equal(res.body.data.finalWinner, null);

  const snap = await snapshot(room.roomId);
  assert.equal(snap.rounds.length, 1);
  assert.equal(snap.rounds[0].roundNo, 1);
  assert.equal(snap.rounds[0].winner, 'a');
  assert.equal(snap.rounds[0].scoreA, 10);
  assert.equal(snap.rounds[0].scoreB, 5);
  assert.equal(snap.room.status, 'live');
  assert.equal(snap.room.roundNo, 2);
  assert.equal(snap.results.length, 0);
  // 单局计时重置：房间原本 started_at 是 10 分钟前，上报后应被刷新
  assert.equal(snap.room.startedAtFresh, true);
});

test('BO3 达标：写 challenge_results 并关闭房间', async () => {
  const room = await makeRoom('crD');
  const first = await api('POST', `/api/challenges/${room.roomId}/rounds`, {
    token: room.hostToken,
    body: { winner: 'a', scoreA: 10, scoreB: 5 },
  });
  assert.equal(first.status, 200);
  assert.equal(first.body.data.finished, false);

  const second = await api('POST', `/api/challenges/${room.roomId}/rounds`, {
    token: room.guestToken,
    body: { winner: 'a', scoreA: 8, scoreB: 11 },
  });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.data.roundNo, 2);
  assert.equal(second.body.data.finished, true);
  assert.equal(second.body.data.finalWinner, 'a');

  const snap = await snapshot(room.roomId);
  assert.equal(snap.rounds.length, 2);
  assert.equal(snap.room.status, 'closed');
  assert.equal(snap.room.closed, true);
  assert.equal(snap.results.length, 1);
  assert.equal(snap.results[0].winner, 'a');
  assert.equal(snap.results[0].scoreA, 2);
  assert.equal(snap.results[0].scoreB, 0);
  assert.equal(snap.results[0].victoryType, 'series');
  assert.equal(snap.results[0].victoryLimit, 2);
});

test('同一局重复上报只保留一行（过程按 room_id + round_no 幂等）', async () => {
  const room = await makeRoom('crE');
  await q('CALL report_challenge_round(?, ?, ?, ?)', [room.roomId, 'a', 10, 5]);

  // 模拟客户端重试同一局：把 round_no 拨回 1 再报一次
  await q('UPDATE challenge_rooms SET round_no = 1 WHERE id = ?', [room.roomId]);
  await q('CALL report_challenge_round(?, ?, ?, ?)', [room.roomId, 'a', 10, 5]);

  const snap = await snapshot(room.roomId);
  assert.equal(snap.rounds.length, 1, '同一局不该写出两行');
  assert.equal(snap.rounds[0].roundNo, 1);
  assert.equal(snap.room.status, 'live', '1:0 不该提前结束');
  assert.equal(snap.results.length, 0);
});

test('非参赛成员上报被拒（403）', async () => {
  const room = await makeRoom('crF');
  const outsider = await makeUser('crF_out');
  const token = await login(outsider.username);
  const res = await api('POST', `/api/challenges/${room.roomId}/rounds`, {
    token,
    body: { winner: 'a', scoreA: 10, scoreB: 0 },
  });
  assert.equal(res.status, 403);
  const snap = await snapshot(room.roomId);
  assert.equal(snap.rounds.length, 0);
});

test('已结束的房间上报被拒（409）', async () => {
  const room = await makeRoom('crG', { status: 'closed' });
  const res = await api('POST', `/api/challenges/${room.roomId}/rounds`, {
    token: room.hostToken,
    body: { winner: 'a', scoreA: 10, scoreB: 0 },
  });
  assert.equal(res.status, 409);
  const snap = await snapshot(room.roomId);
  assert.equal(snap.rounds.length, 0);
});

test('房间不存在返回 404', async () => {
  const room = await makeRoom('crH');
  const res = await api('POST', `/api/challenges/${room.roomId + 999999}/rounds`, {
    token: room.hostToken,
    body: { winner: 'a', scoreA: 10, scoreB: 0 },
  });
  assert.equal(res.status, 404);
});

test('非法 winner 仍按 a 记录（容错保持现状，本次不改）', async () => {
  const room = await makeRoom('crI');
  const res = await api('POST', `/api/challenges/${room.roomId}/rounds`, {
    token: room.hostToken,
    body: { winner: 'x', scoreA: 10, scoreB: 0 },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const snap = await snapshot(room.roomId);
  assert.equal(snap.rounds.length, 1);
  assert.equal(snap.rounds[0].winner, 'a');
});
