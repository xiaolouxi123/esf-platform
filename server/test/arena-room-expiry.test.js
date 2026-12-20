'use strict';

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, one, ping, close } = require('../src/db');
const arena = require('../src/services/arena');
const ranked = require('../src/services/ranked');
const tokenService = require('../src/services/tokenService');
const serverPoller = require('../src/services/serverPoller');
const policy = require('../src/services/matchPolicy');
const { bumpRoomState } = require('../src/services/roomState');

const stamp = Date.now().toString(36);
const password = 'RoomFix_2026';
const userCount = 24;
const usernames = Array.from({ length: userCount }, (_, i) => `t_rm_${i}_${stamp}`);
const ids = [];
const accessTokens = [];

const arenaKey = `t_rm_arena_${stamp}`;
const rankedKey = `t_rm_rank_${stamp}`;
const publicKey = `t_rm_pub_${stamp}`;
const newbieKey = `t_rm_new_${stamp}`;
const challengeKey = `t_rm_chal_${stamp}`;
const unknownKey = `t_rm_unk_${stamp}`;
const testServerKeys = [arenaKey, rankedKey, publicKey, newbieKey, challengeKey, unknownKey];

let httpServer;
let base;

const token = () => crypto.randomBytes(16).toString('hex');

async function api(method, path, { accessToken, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  const res = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function insertServer(key, { isMatch = 0, isChallenge = 0, mode = '混战', players = 0 } = {}) {
  const created = await q(
    `INSERT INTO servers (server_key, name, ip, port, enabled, mode, is_match, is_challenge)
     VALUES (?, ?, '127.0.0.1', 27100, 1, ?, ?, ?)`,
    [key, `测试服_${key}`, mode, isMatch, isChallenge]
  );
  await q(
    `INSERT INTO server_status (server_id, name, map, players, max_players, ping_ms, online)
     VALUES (?, ?, 'esf_cell', ?, 12, 10, 1)`,
    [created.insertId, `测试服_${key}`, players]
  );
  return created.insertId;
}

async function setServerStatus(serverKey, { players = 0, online = 1, updatedAgoSec = 0 } = {}) {
  await q(
    `UPDATE server_status st JOIN servers s ON s.id = st.server_id
        SET st.players = ?, st.online = ?, st.updated_at = DATE_SUB(NOW(), INTERVAL ? SECOND)
      WHERE s.server_key = ?`,
    [players, online, updatedAgoSec, serverKey]
  );
}

async function clearLaunchTokens(serverKey) {
  await q('DELETE FROM launch_tokens WHERE server_key = ? AND user_id IN (?)', [serverKey, ids]);
}

async function ticketStateOf(userId, serverKey) {
  const row = await one(
    'SELECT state FROM arena_tickets WHERE user_id = ? AND server_key = ? ORDER BY id DESC LIMIT 1',
    [userId, serverKey]
  );
  return row ? row.state : null;
}

async function resetMatches(serverKey) {
  await q('DELETE FROM arena_tickets WHERE server_key = ?', [serverKey]);
  await q(
    'DELETE FROM ranked_match_players WHERE match_id IN (SELECT id FROM ranked_matches WHERE server_key = ?)',
    [serverKey]
  );
  const matches = await q('SELECT id FROM ranked_matches WHERE server_key = ?', [serverKey]);
  for (const row of matches) {
    await q('DELETE FROM ranked_bets WHERE match_id = ?', [row.id]);
  }
  await q('DELETE FROM ranked_matches WHERE server_key = ?', [serverKey]);
  bumpRoomState();
}

async function insertMatch(serverKey, userA, userB, options = {}) {
  const {
    matchType = 'arena',
    status = 'waiting',
    createdAgoSec = 0,
    mode = '1v1',
  } = options;
  const created = await q(
    `INSERT INTO ranked_matches (mode, server_key, map, status, match_type, created_at, started_at)
     VALUES (?, ?, 'esf_cell', ?, ?, DATE_SUB(NOW(), INTERVAL ? SECOND), IF(? = 'live', NOW(), NULL))`,
    [mode, serverKey, status, matchType, createdAgoSec, status]
  );
  const matchId = created.insertId;
  if (userA) {
    await q(
      `INSERT INTO ranked_match_players (match_id, user_id, team, slot, ready, rating_before)
       VALUES (?, ?, 'a', 1, 0, 1000), (?, ?, 'b', 1, 0, 1000)`,
      [matchId, userA, matchId, userB]
    );
  }
  bumpRoomState();
  return matchId;
}

async function insertTicket(options) {
  const {
    userId,
    serverKey = arenaKey,
    purpose = 'join',
    state = 'waiting',
    matchId = null,
    ready = 0,
    createdAgoSec = 0,
    updatedAgoSec = createdAgoSec,
  } = options;
  await q(
    `INSERT INTO arena_tickets (token, user_id, server_key, purpose, state, match_id, ready, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, DATE_SUB(NOW(), INTERVAL ? SECOND), DATE_SUB(NOW(), INTERVAL ? SECOND))`,
    [token(), userId, serverKey, purpose, state, matchId, ready, createdAgoSec, updatedAgoSec]
  );
}

async function issue(userId, serverKey, options = {}) {
  try {
    const data = await tokenService.issueLaunchToken(userId, serverKey, options);
    return { ok: true, data };
  } catch (err) {
    return { ok: false, code: err.code, status: err.status, message: err.message };
  }
}

before(async () => {
  assert.ok(await ping(), '数据库不可用：请先启动 3307 开发库副本');
  const hash = bcrypt.hashSync(password, 4);
  for (let i = 0; i < userCount; i++) {
    const created = await q(
      'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
      [usernames[i], hash, `房测${i}_${stamp}`, 'user']
    );
    ids.push(created.insertId);
  }
  await insertServer(arenaKey, { isMatch: 1, mode: '单挑' });
  await insertServer(rankedKey, { isMatch: 1, mode: '单挑' });
  await insertServer(publicKey, { isMatch: 0, mode: '混战' });
  await insertServer(newbieKey, { isMatch: 0, mode: '新手' });
  await insertServer(challengeKey, { isMatch: 0, isChallenge: 1, mode: '单挑' });
  await insertServer(unknownKey, { isMatch: 1, mode: '单挑' });
  await q(
    'DELETE st FROM server_status st JOIN servers s ON s.id = st.server_id WHERE s.server_key = ?',
    [unknownKey]
  );

  httpServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => httpServer.once('listening', resolve));
  base = `http://127.0.0.1:${httpServer.address().port}`;
  for (let i = 0; i < 8; i++) {
    const res = await api('POST', '/api/auth/login', {
      body: { username: usernames[i], password },
    });
    assert.equal(res.status, 200, `登录失败: ${usernames[i]}`);
    accessTokens.push(res.body.data.accessToken);
  }
});

after(async () => {
  if (httpServer) await new Promise((resolve) => httpServer.close(resolve));
  const matchIds = [];
  for (const key of testServerKeys) {
    const rows = await q('SELECT id FROM ranked_matches WHERE server_key = ?', [key]);
    for (const row of rows) matchIds.push(Number(row.id));
  }
  for (const id of matchIds) {
    await q('DELETE FROM ranked_bets WHERE match_id = ?', [id]).catch(() => {});
  }
  await q('DELETE FROM coin_transactions WHERE user_id IN (?)', [ids]).catch(() => {});
  await q('DELETE FROM ranked_bets WHERE user_id IN (?)', [ids]).catch(() => {});
  await q('DELETE FROM wallets WHERE user_id IN (?)', [ids]).catch(() => {});
  await q('DELETE FROM ranked_mode_profiles WHERE user_id IN (?)', [ids]).catch(() => {});
  await q('DELETE FROM ranked_queue WHERE user_id IN (?)', [ids]).catch(() => {});
  await q('DELETE FROM arena_tickets WHERE user_id IN (?)', [ids]).catch(() => {});
  await q(
    'DELETE p FROM ranked_match_players p JOIN ranked_matches m ON m.id = p.match_id WHERE m.server_key IN (?)',
    [testServerKeys]
  ).catch(() => {});
  await q('DELETE FROM ranked_matches WHERE server_key IN (?)', [testServerKeys]).catch(() => {});
  await q(
    'DELETE p FROM challenge_room_players p JOIN challenge_rooms r ON r.id = p.room_id WHERE r.server_key = ?',
    [challengeKey]
  ).catch(() => {});
  await q(
    'DELETE s FROM challenge_spectators s JOIN challenge_rooms r ON r.id = s.room_id WHERE r.server_key = ?',
    [challengeKey]
  ).catch(() => {});
  await q('DELETE FROM challenge_rooms WHERE server_key = ?', [challengeKey]).catch(() => {});
  await q('DELETE FROM launch_tokens WHERE user_id IN (?)', [ids]).catch(() => {});
  await q(
    'DELETE st FROM server_status st JOIN servers s ON s.id = st.server_id WHERE s.server_key IN (?)',
    [testServerKeys]
  ).catch(() => {});
  await q('DELETE FROM servers WHERE server_key IN (?)', [testServerKeys]).catch(() => {});
  await q('DELETE FROM users WHERE id IN (?)', [ids]).catch(() => {});
  await close();
});

test('matchPolicy：平台等待 60 秒 / 进游戏 180 秒 / 弃权开关默认关闭', () => {
  const saved = {
    PLATFORM_WAIT_TIMEOUT_SEC: process.env.PLATFORM_WAIT_TIMEOUT_SEC,
    INGAME_FORFEIT_SEC: process.env.INGAME_FORFEIT_SEC,
    INGAME_FORFEIT_ENABLED: process.env.INGAME_FORFEIT_ENABLED,
    INGAME_PRACTICE_GRACE_SEC: process.env.INGAME_PRACTICE_GRACE_SEC,
  };
  delete process.env.PLATFORM_WAIT_TIMEOUT_SEC;
  delete process.env.INGAME_FORFEIT_SEC;
  delete process.env.INGAME_FORFEIT_ENABLED;
  delete process.env.INGAME_PRACTICE_GRACE_SEC;
  try {
    assert.equal(policy.platformWaitTimeoutSeconds(), 60);
    assert.equal(policy.ingameForfeitSeconds(), 180);
    assert.equal(policy.ingameForfeitEnabled(), false);
    assert.equal(policy.ingamePracticeGraceSeconds(), 0);
    process.env.PLATFORM_WAIT_TIMEOUT_SEC = '45';
    process.env.INGAME_FORFEIT_SEC = '90';
    process.env.INGAME_FORFEIT_ENABLED = '1';
    process.env.INGAME_PRACTICE_GRACE_SEC = '15';
    assert.equal(policy.platformWaitTimeoutSeconds(), 45);
    assert.equal(policy.ingameForfeitSeconds(), 90);
    assert.equal(policy.ingameForfeitEnabled(), true);
    assert.equal(policy.ingamePracticeGraceSeconds(), 15);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('matchPolicy：擂台有人进服兜底等待默认 900 秒，可用 ARENA_OCCUPIED_WAIT_TIMEOUT_SEC 覆盖', () => {
  const saved = process.env.ARENA_OCCUPIED_WAIT_TIMEOUT_SEC;
  delete process.env.ARENA_OCCUPIED_WAIT_TIMEOUT_SEC;
  try {
    assert.equal(policy.DEFAULT_ARENA_OCCUPIED_WAIT_SECONDS, 900);
    assert.equal(policy.arenaOccupiedWaitTimeoutSeconds(), 900);
    process.env.ARENA_OCCUPIED_WAIT_TIMEOUT_SEC = '1200';
    assert.equal(policy.arenaOccupiedWaitTimeoutSeconds(), 1200);
    process.env.ARENA_OCCUPIED_WAIT_TIMEOUT_SEC = '0';
    assert.equal(policy.arenaOccupiedWaitTimeoutSeconds(), 900, '非法值回落默认 900');
  } finally {
    if (saved === undefined) delete process.env.ARENA_OCCUPIED_WAIT_TIMEOUT_SEC;
    else process.env.ARENA_OCCUPIED_WAIT_TIMEOUT_SEC = saved;
  }
});

test('participant 只认真实参赛者：观战/排队票不再被当成参赛者', async () => {
  await resetMatches(arenaKey);
  const matchId = await insertMatch(arenaKey, ids[0], ids[1], { status: 'waiting' });

  // 旧数据形状：排队/观战票曾被写入 match_id
  await insertTicket({ userId: ids[2], purpose: 'join', state: 'queued', matchId });
  await insertTicket({ userId: ids[3], purpose: 'spectate', state: 'spectating', matchId });

  const queuedState = await arena.getArenaState(ids[2], arenaKey);
  assert.equal(queuedState.participant, false, '排队票不得算参赛者');
  assert.equal(queuedState.queued, true);

  const spectatingState = await arena.getArenaState(ids[3], arenaKey);
  assert.equal(spectatingState.participant, false, '观战票不得算参赛者');
  assert.equal(spectatingState.spectating, true);

  const playerState = await arena.getArenaState(ids[0], arenaKey);
  assert.equal(playerState.participant, true, 'ranked_match_players 里的真实选手才是参赛者');

  const batchQueued = await arena.getArenaStatesForUser(ids[2], [arenaKey]);
  assert.equal(batchQueued.get(arenaKey).participant, false);
  const batchPlayer = await arena.getArenaStatesForUser(ids[0], [arenaKey]);
  assert.equal(batchPlayer.get(arenaKey).participant, true, '批量查询也必须认参赛名单');

  // 票面佐证：仅 purpose=join 且 matched/in_server 且 match_id 指向当前局才算
  assert.equal(
    arena.ticketProvesParticipant(
      { purpose: 'join', state: 'matched', match_id: matchId },
      { id: matchId }
    ),
    true
  );
  assert.equal(
    arena.ticketProvesParticipant(
      { purpose: 'join', state: 'matched', match_id: matchId + 1 },
      { id: matchId }
    ),
    false
  );
  assert.equal(
    arena.ticketProvesParticipant(
      { purpose: 'spectate', state: 'matched', match_id: matchId },
      { id: matchId }
    ),
    false
  );

  // 旧 bug 复现路径：持观战票的用户点「加入」不能再落入 RANKED_LOCKED
  const res = await issue(ids[3], arenaKey);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.data.purpose, 'spectate');
  const ticketRow = await one(
    'SELECT purpose, state, match_id FROM arena_tickets WHERE user_id = ? AND server_key = ? ORDER BY id DESC LIMIT 1',
    [ids[3], arenaKey]
  );
  assert.equal(ticketRow.match_id, null, '观战票不得写 match_id');
  const stateAfter = await arena.getArenaState(ids[3], arenaKey);
  assert.equal(stateAfter.participant, false);
});

test('观战席位 4 人上限在事务内生效，第 5 人 409；满席时加入意图返回 ARENA_LOCKED', async () => {
  await resetMatches(arenaKey);
  await insertMatch(arenaKey, ids[0], ids[1], { status: 'waiting' });

  for (let i = 0; i < 4; i++) {
    const res = await issue(ids[5 + i], arenaKey, { purpose: 'spectate' });
    assert.equal(res.ok, true, `第 ${i + 1} 个观战应成功: ${JSON.stringify(res)}`);
    assert.equal(res.data.purpose, 'spectate');
  }
  const tickets = await q(
    "SELECT purpose, state, match_id FROM arena_tickets WHERE server_key = ? AND state = 'spectating'",
    [arenaKey]
  );
  assert.equal(tickets.length, 4);
  assert.ok(tickets.every((row) => row.purpose === 'spectate' && row.match_id === null));

  const fifthSpectate = await issue(ids[9], arenaKey, { purpose: 'spectate' });
  assert.equal(fifthSpectate.ok, false);
  assert.equal(fifthSpectate.status, 409);
  assert.equal(fifthSpectate.code, 'ARENA_SPECTATE_FULL');

  const fifthJoin = await issue(ids[9], arenaKey);
  assert.equal(fifthJoin.ok, false);
  assert.equal(fifthJoin.status, 409);
  assert.equal(fifthJoin.code, 'ARENA_LOCKED', '满席时不能签 join token（会被插件踢）');
  const countFifth = await one(
    'SELECT COUNT(*) AS n FROM arena_tickets WHERE user_id = ? AND server_key = ?',
    [ids[9], arenaKey]
  );
  assert.equal(Number(countFifth.n), 0, '被拒绝时不得留下票据');

  // 参赛者仍可正常签 join
  const participant = await issue(ids[0], arenaKey);
  assert.equal(participant.ok, true, JSON.stringify(participant));
  assert.equal(participant.data.purpose, 'join');
  const participantTicket = await one(
    'SELECT state, match_id FROM arena_tickets WHERE user_id = ? AND server_key = ? ORDER BY id DESC LIMIT 1',
    [ids[0], arenaKey]
  );
  assert.equal(participantTicket.state, 'matched');
  assert.ok(Number(participantTicket.match_id) > 0);

  // 排队满 6：joinMode 变为 locked，观战与加入都返回 ARENA_LOCKED
  const stateBefore = await arena.getArenaState(ids[16], arenaKey);
  assert.equal(stateBefore.joinMode, 'queue');
  for (let i = 0; i < 6; i++) {
    await insertTicket({ userId: ids[10 + i], purpose: 'join', state: 'queued', ready: 0 });
  }
  const fullState = await arena.getArenaState(ids[16], arenaKey);
  assert.equal(fullState.spectatorCount, 4);
  assert.equal(fullState.queueLength, 6);
  assert.equal(fullState.joinMode, 'locked');
  const spectateFull = await issue(ids[16], arenaKey, { purpose: 'spectate' });
  assert.equal(spectateFull.code, 'ARENA_LOCKED');
  const joinFull = await issue(ids[16], arenaKey);
  assert.equal(joinFull.code, 'ARENA_LOCKED');
});

test('台账只统计当前局票据（旧局观战/未准备排队不计，ready=1 计入）', async () => {
  await resetMatches(arenaKey);
  const matchId = await insertMatch(arenaKey, ids[0], ids[1], { status: 'live', createdAgoSec: 60 });
  await insertTicket({ userId: ids[2], purpose: 'spectate', state: 'spectating', createdAgoSec: 600 });
  await insertTicket({ userId: ids[3], purpose: 'spectate', state: 'spectating', createdAgoSec: 0 });
  await insertTicket({ userId: ids[4], purpose: 'join', state: 'queued', ready: 0, createdAgoSec: 600 });
  await insertTicket({ userId: ids[5], purpose: 'join', state: 'queued', ready: 1, createdAgoSec: 600 });
  await insertTicket({ userId: ids[6], purpose: 'join', state: 'queued', ready: 0, createdAgoSec: 0 });

  const state = await arena.getArenaState(ids[7], arenaKey);
  assert.equal(state.matchId, matchId);
  assert.equal(state.spectatorCount, 1, '旧局观战票不计入当前局');
  assert.equal(state.queueLength, 2, 'ready=1 与当前局排队计入，旧局未准备排队不计');
  assert.equal(state.joinMode, 'spectate');

  const batch = (await arena.getArenaStatesForUser(ids[7], [arenaKey])).get(arenaKey);
  assert.equal(batch.spectatorCount, 1);
  assert.equal(batch.queueLength, 2);

  // 观战票属于旧局时，本人状态也不该显示为「观战中」
  const oldSpectator = await arena.getArenaState(ids[2], arenaKey);
  assert.equal(oldSpectator.spectating, false);
});

test('四条路径 Token：约战锁服与观战 / 公开服 / 新手房 / 真实排位锁服', async () => {
  // 约战路径
  const room = await q(
    `INSERT INTO challenge_rooms (host_id, title, mode, server_key, status, max_players, best_of)
     VALUES (?, '测试约战房', '1v1', ?, 'live', 2, 1)`,
    [ids[0], challengeKey]
  );
  await q(
    `INSERT INTO challenge_room_players (room_id, user_id, team, ready)
     VALUES (?, ?, 'a', 1), (?, ?, 'b', 1)`,
    [room.insertId, ids[0], room.insertId, ids[1]]
  );
  const challengeOutsider = await issue(ids[2], challengeKey);
  assert.equal(challengeOutsider.ok, false);
  assert.equal(challengeOutsider.code, 'CHALLENGE_LOCKED');
  const challengePlayer = await issue(ids[0], challengeKey);
  assert.equal(challengePlayer.ok, true, JSON.stringify(challengePlayer));
  assert.equal(challengePlayer.data.purpose, 'join');
  const challengeSpectator = await issue(ids[3], challengeKey, { purpose: 'spectate' });
  assert.equal(challengeSpectator.ok, true, JSON.stringify(challengeSpectator));
  assert.equal(challengeSpectator.data.purpose, 'spectate');
  const spectatorRow = await one(
    'SELECT user_id FROM challenge_spectators WHERE room_id = ? AND user_id = ?',
    [room.insertId, ids[3]]
  );
  assert.ok(spectatorRow, '约战观战席位必须落库');

  // 公开服
  const publicJoin = await issue(ids[4], publicKey);
  assert.equal(publicJoin.ok, true);
  const publicSpectate = await issue(ids[4], publicKey, { purpose: 'spectate' });
  assert.equal(publicSpectate.ok, false);
  assert.match(publicSpectate.message, /不支持观战/);

  // 新手房
  const newbieJoin = await issue(ids[5], newbieKey);
  assert.equal(newbieJoin.ok, true);
  await q('UPDATE users SET combat_level = 1 WHERE id = ?', [ids[5]]);
  const newbieDenied = await issue(ids[5], newbieKey);
  assert.equal(newbieDenied.ok, false);
  assert.match(newbieDenied.message, /不能进入新手房/);
  await q('UPDATE users SET combat_level = 0 WHERE id = ?', [ids[5]]);

  // 真实排位（match_type='queue'）
  await resetMatches(rankedKey);
  await insertMatch(rankedKey, ids[6], ids[7], { matchType: 'queue', status: 'waiting' });
  const rankedOutsider = await issue(ids[8], rankedKey);
  assert.equal(rankedOutsider.ok, false);
  assert.equal(rankedOutsider.status, 400);
  assert.equal(rankedOutsider.code, 'RANKED_LOCKED');
  const rankedPlayer = await issue(ids[6], rankedKey);
  assert.equal(rankedPlayer.ok, true, JSON.stringify(rankedPlayer));
  assert.equal(rankedPlayer.data.purpose, 'join');

  // 过期 waiting 排位行不再造成 RANKED_LOCKED，也不出现在 /api/servers 的 ranked 字段
  await resetMatches(rankedKey);
  await insertMatch(rankedKey, ids[6], ids[7], {
    matchType: 'queue',
    status: 'waiting',
    createdAgoSec: 120,
  });
  const expiredJoin = await issue(ids[8], rankedKey);
  assert.equal(expiredJoin.ok, true, JSON.stringify(expiredJoin));
  const activeMap = await ranked.activeMatchesByServer();
  assert.equal(activeMap.has(rankedKey), false, '过期排位等待局不得下发');
});

test('GET /api/servers：擂台不再冒充排位，锁字段与观战门控分离', async () => {
  await resetMatches(arenaKey);
  await resetMatches(rankedKey);
  await insertMatch(arenaKey, ids[0], ids[1], { matchType: 'arena', status: 'waiting' });
  await insertMatch(rankedKey, ids[2], ids[3], { matchType: 'queue', status: 'waiting' });
  await q("UPDATE server_status st JOIN servers s ON s.id = st.server_id SET st.players = 0 WHERE s.server_key = ?", [arenaKey]);
  await q("UPDATE server_status st JOIN servers s ON s.id = st.server_id SET st.players = 0 WHERE s.server_key = ?", [rankedKey]);
  bumpRoomState();

  const outsiderList = await api('GET', '/api/servers', { accessToken: accessTokens[4] });
  assert.equal(outsiderList.status, 200);
  const arenaRow = outsiderList.body.data.servers.find((row) => row.serverKey === arenaKey);
  const rankedRow = outsiderList.body.data.servers.find((row) => row.serverKey === rankedKey);

  assert.equal(arenaRow.ranked, null, '擂台局不得出现在 ranked 字段');
  assert.equal(arenaRow.locked, false, '擂台不产生排位/约战锁');
  assert.equal(arenaRow.lockType, null);
  assert.equal(arenaRow.canJoin, true);
  assert.equal(arenaRow.arena.phase, 'waiting');
  assert.equal(arenaRow.arena.participant, false);
  assert.equal(arenaRow.arena.joinMode, 'spectate');
  assert.equal(arenaRow.arenaLocked, false);
  assert.equal(arenaRow.canSpectate, true);

  assert.ok(rankedRow.ranked, '真实排位局仍下发 ranked');
  assert.equal(rankedRow.locked, true);
  assert.equal(rankedRow.lockType, 'ranked');
  assert.equal(rankedRow.canJoin, false);

  const participantList = await api('GET', '/api/servers', { accessToken: accessTokens[0] });
  const participantArena = participantList.body.data.servers.find((row) => row.serverKey === arenaKey);
  assert.equal(participantArena.arena.participant, true);
  assert.equal(participantArena.canSpectate, false, '参赛者不给观战入口');

  // 观战满 4 人：arenaLocked=true（客户端据此显示「擂台满员」并禁用）
  for (let i = 0; i < 4; i++) {
    await insertTicket({ userId: ids[5 + i], purpose: 'spectate', state: 'spectating' });
  }
  bumpRoomState();
  const fullList = await api('GET', '/api/servers', { accessToken: accessTokens[4] });
  const fullArena = fullList.body.data.servers.find((row) => row.serverKey === arenaKey);
  assert.equal(fullArena.arena.spectatorCount, 4);
  assert.equal(fullArena.arena.joinMode, 'queue');
  assert.equal(fullArena.arenaLocked, true);
});

test('expireStaleArena：等待超 60 秒取消擂台局并关票；live 参赛票不被误关', async () => {
  await resetMatches(arenaKey);
  await clearLaunchTokens(arenaKey);
  await setServerStatus(arenaKey, { players: 0, online: 1, updatedAgoSec: 0 });
  const staleId = await insertMatch(arenaKey, ids[0], ids[1], {
    matchType: 'arena',
    status: 'waiting',
    createdAgoSec: 120,
  });
  await insertTicket({ userId: ids[0], purpose: 'join', state: 'matched', matchId: staleId });
  await insertTicket({ userId: ids[2], purpose: 'spectate', state: 'spectating', matchId: staleId });
  await insertTicket({ userId: ids[3], purpose: 'join', state: 'queued', matchId: staleId });

  const expired = await arena.expireStaleArena({ waitTimeoutSec: 60, serverKey: arenaKey });
  assert.ok(expired.cancelledMatches >= 1);
  assert.ok(expired.closedTickets >= 3);
  const staleRow = await one('SELECT status, finished_at FROM ranked_matches WHERE id = ?', [staleId]);
  assert.equal(staleRow.status, 'cancelled');
  assert.ok(staleRow.finished_at);
  const closedCount = await one(
    "SELECT COUNT(*) AS n FROM arena_tickets WHERE match_id = ? AND state <> 'closed'",
    [staleId]
  );
  assert.equal(Number(closedCount.n), 0);

  // live 局：参赛者的 in_server 票即使很久没更新也不能被回收
  await resetMatches(arenaKey);
  const liveId = await insertMatch(arenaKey, ids[0], ids[1], {
    matchType: 'arena',
    status: 'live',
    createdAgoSec: 600,
  });
  await insertTicket({
    userId: ids[0],
    purpose: 'join',
    state: 'in_server',
    matchId: liveId,
    createdAgoSec: 600,
    updatedAgoSec: 300,
  });
  await insertTicket({
    userId: ids[4],
    purpose: 'join',
    state: 'waiting',
    matchId: null,
    createdAgoSec: 300,
    updatedAgoSec: 300,
  });
  await insertTicket({
    userId: ids[2],
    purpose: 'join',
    state: 'queued',
    ready: 0,
    createdAgoSec: 700,
  });
  await insertTicket({
    userId: ids[3],
    purpose: 'join',
    state: 'queued',
    ready: 1,
    createdAgoSec: 700,
  });
  await insertTicket({ userId: ids[5], purpose: 'spectate', state: 'spectating', createdAgoSec: 700 });
  await insertTicket({ userId: ids[6], purpose: 'spectate', state: 'spectating', createdAgoSec: 0 });
  await insertTicket({
    userId: ids[7],
    purpose: 'join',
    state: 'matched',
    matchId: liveId + 99999,
    createdAgoSec: 0,
  });

  await arena.expireStaleArena({ waitTimeoutSec: 60, serverKey: arenaKey });
  const stateOf = async (userId) => {
    const row = await one(
      'SELECT state FROM arena_tickets WHERE user_id = ? AND server_key = ? ORDER BY id DESC LIMIT 1',
      [userId, arenaKey]
    );
    return row && row.state;
  };
  assert.equal(await stateOf(ids[0]), 'in_server', '当前 live 局参赛票必须保留');
  assert.equal(await stateOf(ids[4]), 'closed', '无对局的超时等待票应回收');
  assert.equal(await stateOf(ids[2]), 'closed', '上一场未准备排队票应回收');
  assert.equal(await stateOf(ids[3]), 'queued', 'ready=1 的胜者自动排队票应保留');
  assert.equal(await stateOf(ids[5]), 'closed', '上一场观战票应回收');
  assert.equal(await stateOf(ids[6]), 'spectating', '当前局观战票应保留');
  assert.equal(await stateOf(ids[7]), 'closed', '绑定非活跃局的参赛票应回收');
  const liveRow = await one('SELECT status FROM ranked_matches WHERE id = ?', [liveId]);
  assert.equal(liveRow.status, 'live');

  // 无活跃局：观战票立即回收，等待/排队超时回收
  await resetMatches(arenaKey);
  await insertTicket({ userId: ids[0], purpose: 'spectate', state: 'spectating', createdAgoSec: 0 });
  await insertTicket({
    userId: ids[1],
    purpose: 'join',
    state: 'queued',
    ready: 1,
    createdAgoSec: 300,
    updatedAgoSec: 300,
  });
  await insertTicket({
    userId: ids[2],
    purpose: 'join',
    state: 'waiting',
    createdAgoSec: 300,
    updatedAgoSec: 300,
  });
  await arena.expireStaleArena({ waitTimeoutSec: 60, serverKey: arenaKey });
  for (const userId of [ids[0], ids[1], ids[2]]) {
    const row = await one(
      'SELECT state FROM arena_tickets WHERE user_id = ? AND server_key = ? ORDER BY id DESC LIMIT 1',
      [userId, arenaKey]
    );
    assert.equal(row.state, 'closed', `用户 ${userId} 的票据应已关闭`);
  }
});

test('expireStaleArena：waiting 仅确认无人在服才按 60 秒取消；状态未知保守保留', async () => {
  // a) A2S 新鲜且明确 0 人、无参赛票/进服 token 证据 → 超过 60 秒取消并关票
  await resetMatches(arenaKey);
  await clearLaunchTokens(arenaKey);
  await setServerStatus(arenaKey, { players: 0, online: 1, updatedAgoSec: 0 });
  const emptyId = await insertMatch(arenaKey, ids[0], ids[1], {
    matchType: 'arena',
    status: 'waiting',
    createdAgoSec: 120,
  });
  await insertTicket({ userId: ids[0], purpose: 'join', state: 'matched', matchId: emptyId });
  await insertTicket({ userId: ids[1], purpose: 'join', state: 'matched', matchId: emptyId });
  await insertTicket({ userId: ids[2], purpose: 'spectate', state: 'spectating', matchId: emptyId });
  const expired = await arena.expireStaleArena({
    waitTimeoutSec: 60,
    occupiedWaitTimeoutSec: 900,
    serverKey: arenaKey,
  });
  assert.ok(expired.cancelledMatches >= 1, JSON.stringify(expired));
  assert.equal(expired.keptOccupiedMatches, 0);
  const emptyRow = await one('SELECT status, finished_at FROM ranked_matches WHERE id = ?', [emptyId]);
  assert.equal(emptyRow.status, 'cancelled');
  assert.ok(emptyRow.finished_at);
  for (const userId of [ids[0], ids[1], ids[2]]) {
    assert.equal(await ticketStateOf(userId, arenaKey), 'closed');
  }

  // b) A2S 样本超过 60 秒（无法确认）→ 不按 60 秒误杀
  await resetMatches(arenaKey);
  await clearLaunchTokens(arenaKey);
  await setServerStatus(arenaKey, { players: 0, online: 1, updatedAgoSec: 120 });
  const staleA2sId = await insertMatch(arenaKey, ids[0], ids[1], {
    matchType: 'arena',
    status: 'waiting',
    createdAgoSec: 120,
  });
  await insertTicket({ userId: ids[0], purpose: 'join', state: 'matched', matchId: staleA2sId });
  let kept = await arena.expireStaleArena({
    waitTimeoutSec: 60,
    occupiedWaitTimeoutSec: 900,
    serverKey: arenaKey,
  });
  assert.equal(kept.cancelledMatches, 0, JSON.stringify(kept));
  assert.equal(kept.keptOccupiedMatches, 1);
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [staleA2sId])).status, 'waiting');
  assert.equal(await ticketStateOf(ids[0], arenaKey), 'matched', '保留局的参赛票不得回收');

  // c) A2S 离线（online=0）→ 同样无法确认，保守保留
  await resetMatches(arenaKey);
  await clearLaunchTokens(arenaKey);
  await setServerStatus(arenaKey, { players: 0, online: 0, updatedAgoSec: 0 });
  const offlineId = await insertMatch(arenaKey, ids[0], ids[1], {
    matchType: 'arena',
    status: 'waiting',
    createdAgoSec: 120,
  });
  await insertTicket({ userId: ids[0], purpose: 'join', state: 'matched', matchId: offlineId });
  kept = await arena.expireStaleArena({
    waitTimeoutSec: 60,
    occupiedWaitTimeoutSec: 900,
    serverKey: arenaKey,
  });
  assert.equal(kept.cancelledMatches, 0, JSON.stringify(kept));
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [offlineId])).status, 'waiting');

  // d) 完全没有 server_status 记录 → 同样按可能有人保留
  await resetMatches(unknownKey);
  await clearLaunchTokens(unknownKey);
  const noStatusId = await insertMatch(unknownKey, ids[0], ids[1], {
    matchType: 'arena',
    status: 'waiting',
    createdAgoSec: 120,
  });
  await insertTicket({
    userId: ids[0],
    serverKey: unknownKey,
    purpose: 'join',
    state: 'matched',
    matchId: noStatusId,
  });
  kept = await arena.expireStaleArena({
    waitTimeoutSec: 60,
    occupiedWaitTimeoutSec: 900,
    serverKey: unknownKey,
  });
  assert.equal(kept.cancelledMatches, 0, JSON.stringify(kept));
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [noStatusId])).status, 'waiting');

  // e) 旧 token（早于本局开局 180 秒窗口）与 authorized_until 都不算本次进服证据 → 仍按 60 秒取消
  await resetMatches(arenaKey);
  await clearLaunchTokens(arenaKey);
  await setServerStatus(arenaKey, { players: 0, online: 1, updatedAgoSec: 0 });
  const oldTokenMatchId = await insertMatch(arenaKey, ids[0], ids[1], {
    matchType: 'arena',
    status: 'waiting',
    createdAgoSec: 120,
  });
  await q(
    `INSERT INTO launch_tokens (token, user_id, server_key, purpose, expires_at, used_at, authorized_until)
     VALUES (?, ?, ?, 'join', DATE_SUB(NOW(), INTERVAL 700 SECOND), DATE_SUB(NOW(), INTERVAL 720 SECOND), DATE_ADD(NOW(), INTERVAL 12 HOUR))`,
    [token(), ids[0], arenaKey]
  );
  await insertTicket({ userId: ids[0], purpose: 'join', state: 'matched', matchId: oldTokenMatchId });
  const expiredOldToken = await arena.expireStaleArena({
    waitTimeoutSec: 60,
    occupiedWaitTimeoutSec: 900,
    serverKey: arenaKey,
  });
  assert.ok(expiredOldToken.cancelledMatches >= 1, JSON.stringify(expiredOldToken));
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [oldTokenMatchId])).status, 'cancelled');
  assert.equal(await ticketStateOf(ids[0], arenaKey), 'closed');
});

test('expireStaleArena：waiting 有人进服未超 15 分钟保留，matched/in_server 参赛票不回收', async () => {
  // a) A2S 有人在服，局已创建 840 秒（14 分钟）：覆盖插件 WAIT + 3 分钟练习 + 5 秒倒数整段，仍未到 15 分钟兜底
  await resetMatches(arenaKey);
  await clearLaunchTokens(arenaKey);
  await setServerStatus(arenaKey, { players: 2, online: 1, updatedAgoSec: 0 });
  const occupiedId = await insertMatch(arenaKey, ids[0], ids[1], {
    matchType: 'arena',
    status: 'waiting',
    createdAgoSec: 840,
  });
  await insertTicket({ userId: ids[0], purpose: 'join', state: 'matched', matchId: occupiedId });
  await insertTicket({ userId: ids[1], purpose: 'join', state: 'in_server', matchId: occupiedId });
  await insertTicket({ userId: ids[2], purpose: 'spectate', state: 'spectating', matchId: null });
  await insertTicket({ userId: ids[3], purpose: 'join', state: 'queued', ready: 0, matchId: null });
  const kept = await arena.expireStaleArena({
    waitTimeoutSec: 60,
    occupiedWaitTimeoutSec: 900,
    serverKey: arenaKey,
  });
  assert.equal(kept.cancelledMatches, 0, JSON.stringify(kept));
  assert.ok(kept.keptOccupiedMatches >= 1);
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [occupiedId])).status, 'waiting');
  assert.equal(await ticketStateOf(ids[0], arenaKey), 'matched', '当前局参赛票不得回收');
  assert.equal(await ticketStateOf(ids[1], arenaKey), 'in_server', '当前局 in_server 参赛票不得回收');
  assert.equal(await ticketStateOf(ids[2], arenaKey), 'spectating', '当前局观战票保留');
  assert.equal(await ticketStateOf(ids[3], arenaKey), 'queued', '当前局排队票保留');

  // b) A2S 明确 0 人，但本局选手在开局窗口内消费过 launch_token → 判定有人进服，保留
  await resetMatches(arenaKey);
  await clearLaunchTokens(arenaKey);
  await setServerStatus(arenaKey, { players: 0, online: 1, updatedAgoSec: 0 });
  const tokenId = await insertMatch(arenaKey, ids[0], ids[1], {
    matchType: 'arena',
    status: 'waiting',
    createdAgoSec: 300,
  });
  await q(
    `INSERT INTO launch_tokens (token, user_id, server_key, purpose, expires_at, used_at)
     VALUES (?, ?, ?, 'join', DATE_ADD(NOW(), INTERVAL 120 SECOND), DATE_SUB(NOW(), INTERVAL 5 SECOND))`,
    [token(), ids[0], arenaKey]
  );
  await insertTicket({ userId: ids[0], purpose: 'join', state: 'matched', matchId: tokenId });
  const kept2 = await arena.expireStaleArena({
    waitTimeoutSec: 60,
    occupiedWaitTimeoutSec: 900,
    serverKey: arenaKey,
  });
  assert.equal(kept2.cancelledMatches, 0, JSON.stringify(kept2));
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [tokenId])).status, 'waiting');
  assert.equal(await ticketStateOf(ids[0], arenaKey), 'matched');

  // c) A2S 明确 0 人，但存在绑定当前局的 in_server 参赛票 → 同样判定有人进服，保留
  await resetMatches(arenaKey);
  await clearLaunchTokens(arenaKey);
  await setServerStatus(arenaKey, { players: 0, online: 1, updatedAgoSec: 0 });
  const inServerId = await insertMatch(arenaKey, ids[0], ids[1], {
    matchType: 'arena',
    status: 'waiting',
    createdAgoSec: 300,
  });
  await insertTicket({ userId: ids[0], purpose: 'join', state: 'in_server', matchId: inServerId });
  const kept3 = await arena.expireStaleArena({
    waitTimeoutSec: 60,
    occupiedWaitTimeoutSec: 900,
    serverKey: arenaKey,
  });
  assert.equal(kept3.cancelledMatches, 0, JSON.stringify(kept3));
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [inServerId])).status, 'waiting');
  assert.equal(await ticketStateOf(ids[0], arenaKey), 'in_server');
});

test('expireStaleArena：waiting 有人进服超过 15 分钟兜底取消并关票，阈值可由环境变量覆盖', async () => {
  // a) 默认 900 秒：A2S 有人且已超 15 分钟 → 兜底取消并关闭所有绑定票据
  await resetMatches(arenaKey);
  await clearLaunchTokens(arenaKey);
  await setServerStatus(arenaKey, { players: 2, online: 1, updatedAgoSec: 0 });
  const overId = await insertMatch(arenaKey, ids[0], ids[1], {
    matchType: 'arena',
    status: 'waiting',
    createdAgoSec: 920,
  });
  await insertTicket({ userId: ids[0], purpose: 'join', state: 'matched', matchId: overId });
  await insertTicket({ userId: ids[1], purpose: 'join', state: 'in_server', matchId: overId });
  await insertTicket({ userId: ids[2], purpose: 'spectate', state: 'spectating', matchId: overId });
  await insertTicket({ userId: ids[3], purpose: 'join', state: 'queued', matchId: overId });
  const expired = await arena.expireStaleArena({
    waitTimeoutSec: 60,
    occupiedWaitTimeoutSec: 900,
    serverKey: arenaKey,
  });
  assert.ok(expired.cancelledMatches >= 1, JSON.stringify(expired));
  assert.equal(expired.keptOccupiedMatches, 0);
  const overRow = await one('SELECT status, finished_at FROM ranked_matches WHERE id = ?', [overId]);
  assert.equal(overRow.status, 'cancelled');
  assert.ok(overRow.finished_at);
  for (const userId of [ids[0], ids[1], ids[2], ids[3]]) {
    assert.equal(await ticketStateOf(userId, arenaKey), 'closed');
  }

  // b) ARENA_OCCUPIED_WAIT_TIMEOUT_SEC=1200：950 秒仍保留；恢复默认后同样数据被取消
  const saved = process.env.ARENA_OCCUPIED_WAIT_TIMEOUT_SEC;
  process.env.ARENA_OCCUPIED_WAIT_TIMEOUT_SEC = '1200';
  try {
    await resetMatches(arenaKey);
    await clearLaunchTokens(arenaKey);
    await setServerStatus(arenaKey, { players: 2, online: 1, updatedAgoSec: 0 });
    const delayedId = await insertMatch(arenaKey, ids[0], ids[1], {
      matchType: 'arena',
      status: 'waiting',
      createdAgoSec: 950,
    });
    await insertTicket({ userId: ids[0], purpose: 'join', state: 'matched', matchId: delayedId });
    const keptEnv = await arena.expireStaleArena({ waitTimeoutSec: 60, serverKey: arenaKey });
    assert.equal(keptEnv.occupiedWaitTimeoutSec, 1200);
    assert.equal(keptEnv.cancelledMatches, 0, JSON.stringify(keptEnv));
    assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [delayedId])).status, 'waiting');
  } finally {
    if (saved === undefined) delete process.env.ARENA_OCCUPIED_WAIT_TIMEOUT_SEC;
    else process.env.ARENA_OCCUPIED_WAIT_TIMEOUT_SEC = saved;
  }
  await resetMatches(arenaKey);
  await clearLaunchTokens(arenaKey);
  await setServerStatus(arenaKey, { players: 2, online: 1, updatedAgoSec: 0 });
  const defaultId = await insertMatch(arenaKey, ids[0], ids[1], {
    matchType: 'arena',
    status: 'waiting',
    createdAgoSec: 950,
  });
  await insertTicket({ userId: ids[0], purpose: 'join', state: 'matched', matchId: defaultId });
  const expiredDefault = await arena.expireStaleArena({ waitTimeoutSec: 60, serverKey: arenaKey });
  assert.equal(expiredDefault.occupiedWaitTimeoutSec, 900);
  assert.ok(expiredDefault.cancelledMatches >= 1, JSON.stringify(expiredDefault));
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [defaultId])).status, 'cancelled');
  assert.equal(await ticketStateOf(ids[0], arenaKey), 'closed');
});

test('maybeCreateArenaMatch 不重复开局；/api/servers 不把“有人在服等待开赛”显示成异常', async () => {
  await resetMatches(arenaKey);
  await clearLaunchTokens(arenaKey);
  await setServerStatus(arenaKey, { players: 0, online: 1, updatedAgoSec: 0 });
  await insertTicket({ userId: ids[0], purpose: 'join', state: 'waiting' });
  await insertTicket({ userId: ids[1], purpose: 'join', state: 'waiting' });
  const createdId = await arena.maybeCreateArenaMatch(arenaKey);
  assert.ok(Number(createdId) > 0, '两张 waiting 票应生成等待局');
  const activeCount = async () => {
    const row = await one(
      "SELECT COUNT(*) AS n FROM ranked_matches WHERE server_key = ? AND match_type = 'arena' AND status IN ('waiting','live')",
      [arenaKey]
    );
    return Number(row.n);
  };
  assert.equal(await activeCount(), 1);

  // 模拟有人在服且已超过 60 秒：回收保留该局（不取消）
  await q('UPDATE ranked_matches SET created_at = DATE_SUB(NOW(), INTERVAL 300 SECOND) WHERE id = ?', [
    createdId,
  ]);
  await setServerStatus(arenaKey, { players: 2, online: 1, updatedAgoSec: 0 });
  const kept = await arena.expireStaleArena({
    waitTimeoutSec: 60,
    occupiedWaitTimeoutSec: 900,
    serverKey: arenaKey,
  });
  assert.equal(kept.cancelledMatches, 0, JSON.stringify(kept));
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [createdId])).status, 'waiting');

  // 保留期间再次调用 maybeCreateArenaMatch / 签票：仍返回同一局，不会给同服再开一局
  const againId = await arena.maybeCreateArenaMatch(arenaKey);
  assert.equal(Number(againId), Number(createdId), '已有活跃 waiting 局时必须复用，不得新建');
  const participant = await issue(ids[0], arenaKey);
  assert.equal(participant.ok, true, JSON.stringify(participant));
  const thirdId = await arena.maybeCreateArenaMatch(arenaKey);
  assert.equal(Number(thirdId), Number(createdId));
  assert.equal(await activeCount(), 1, '同服活跃擂台局必须始终只有 1 个');

  // 房间列表展示：参赛者看到「等待开赛」语义，非参赛者按观战席处理，都不是异常锁服
  await setServerStatus(arenaKey, { players: 1, online: 1, updatedAgoSec: 0 });
  bumpRoomState();
  const participantList = await api('GET', '/api/servers', { accessToken: accessTokens[0] });
  assert.equal(participantList.status, 200);
  const participantRow = participantList.body.data.servers.find((row) => row.serverKey === arenaKey);
  assert.equal(participantRow.arena.phase, 'waiting');
  assert.equal(participantRow.arena.participant, true);
  assert.equal(participantRow.arenaLocked, false);
  assert.equal(participantRow.locked, false);
  assert.equal(participantRow.lockType, null);
  assert.equal(participantRow.canJoin, true);
  assert.equal(participantRow.canSpectate, false);

  const outsiderList = await api('GET', '/api/servers', { accessToken: accessTokens[4] });
  assert.equal(outsiderList.status, 200);
  const outsiderRow = outsiderList.body.data.servers.find((row) => row.serverKey === arenaKey);
  assert.equal(outsiderRow.arena.phase, 'waiting');
  assert.equal(outsiderRow.arena.participant, false);
  assert.equal(outsiderRow.arena.joinMode, 'spectate');
  assert.equal(outsiderRow.arenaLocked, false);
  assert.equal(outsiderRow.locked, false);
  assert.equal(outsiderRow.canJoin, true);
  assert.equal(outsiderRow.canSpectate, true);
});

test('expireStaleRankedMatches：取消超时/无选手 waiting 排位局，退竞猜并清排队', async () => {
  await resetMatches(rankedKey);
  const staleId = await insertMatch(rankedKey, ids[0], ids[1], {
    matchType: 'queue',
    status: 'waiting',
    createdAgoSec: 90,
  });
  const freshId = await insertMatch(rankedKey, ids[2], ids[3], {
    matchType: 'queue',
    status: 'waiting',
    createdAgoSec: 0,
  });
  const liveId = await insertMatch(rankedKey, ids[4], ids[5], {
    matchType: 'queue',
    status: 'live',
    createdAgoSec: 600,
  });
  const emptyId = await insertMatch(rankedKey, null, null, {
    matchType: 'queue',
    status: 'waiting',
    createdAgoSec: 0,
  });

  await q('INSERT IGNORE INTO wallets (user_id, coins) VALUES (?, 100)', [ids[6]]);
  await q('UPDATE wallets SET coins = 100 WHERE user_id = ?', [ids[6]]);
  await q(
    "INSERT INTO ranked_bets (match_id, user_id, team, amount, settled) VALUES (?, ?, 'a', 25, 0)",
    [staleId, ids[6]]
  );
  await q(
    'INSERT INTO ranked_queue (user_id, mode, rating, matched_match_id) VALUES (?, ?, 1000, ?), (?, ?, 1000, ?) ON DUPLICATE KEY UPDATE matched_match_id = VALUES(matched_match_id)',
    [ids[0], '1v1', staleId, ids[1], '1v1', staleId]
  );

  const expired = await ranked.expireStaleRankedMatches({ waitTimeoutSec: 60, serverKey: rankedKey });
  assert.ok(expired.cancelledMatches >= 2, '超时等待局与无选手空局都应处理');
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [staleId])).status, 'cancelled');
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [emptyId])).status, 'cancelled');
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [freshId])).status, 'waiting');
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [liveId])).status, 'live');

  const bet = await one('SELECT settled, payout FROM ranked_bets WHERE match_id = ? AND user_id = ?', [staleId, ids[6]]);
  assert.equal(Number(bet.settled), 1);
  assert.equal(Number(bet.payout), 25);
  const wallet = await one('SELECT coins FROM wallets WHERE user_id = ?', [ids[6]]);
  assert.equal(Number(wallet.coins), 125);
  const refund = await one(
    "SELECT COUNT(*) AS n FROM coin_transactions WHERE user_id = ? AND reason = 'ranked_refund' AND amount = 25",
    [ids[6]]
  );
  assert.ok(Number(refund.n) >= 1);
  const queueRows = await q('SELECT user_id FROM ranked_queue WHERE user_id IN (?, ?)', [ids[0], ids[1]]);
  assert.equal(queueRows.length, 0, '取消后应清理对应 ranked_queue');
});

test('expireStaleLiveMatches：默认关闭；无插件信号跳过；有信号且晚于练习窗口才按弃权结算', async () => {
  await resetMatches(rankedKey);
  await q('DELETE FROM ranked_mode_profiles WHERE user_id IN (?, ?, ?, ?)', [ids[0], ids[1], ids[2], ids[3]]);
  const matchId = await insertMatch(rankedKey, ids[0], ids[1], {
    matchType: 'queue',
    status: 'live',
  });
  await q('UPDATE ranked_matches SET status = ?, started_at = NOW() WHERE id = ?', ['live', matchId]);
  await q('DELETE FROM ranked_mode_profiles WHERE user_id IN (?, ?)', [ids[0], ids[1]]);

  const savedEnabled = process.env.INGAME_FORFEIT_ENABLED;
  delete process.env.INGAME_FORFEIT_ENABLED;
  try {
    const disabled = await ranked.expireStaleLiveMatches({ serverKey: rankedKey });
    assert.equal(disabled.skipped, true);
    assert.equal(disabled.reason, 'disabled');
  } finally {
    if (savedEnabled === undefined) delete process.env.INGAME_FORFEIT_ENABLED;
    else process.env.INGAME_FORFEIT_ENABLED = savedEnabled;
  }

  const noProvider = await ranked.expireStaleLiveMatches({ enabled: true, serverKey: rankedKey });
  assert.equal(noProvider.skipped, true);
  assert.equal(noProvider.reason, 'plugin_signal_not_connected');

  const nowMs = Date.now();
  const runSignal = (signal) =>
    ranked.expireStaleLiveMatches({
      enabled: true,
      nowMs,
      serverKey: rankedKey,
      signalProvider: {
        collectLiveSignals: async () => [{ matchId, ...signal }],
      },
    });

  // 还没超过 180 秒（即使有弃权标记）→ 不结算
  let r = await runSignal({ practiceEndedAtMs: nowMs - 1000, forfeitedUserIds: [ids[0]] });
  assert.equal(r.settled, 0);
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [matchId])).status, 'live');

  // 插件已上报比赛开始 → 不按「未进比赛」判弃权
  r = await runSignal({
    practiceEndedAtMs: nowMs - 500000,
    matchStartedAtMs: nowMs - 400000,
    forfeitedUserIds: [ids[0]],
  });
  assert.equal(r.settled, 0);
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [matchId])).status, 'live');

  // 没有任何弃权信号 → 不结算
  r = await runSignal({ practiceEndedAtMs: nowMs - 500000, forfeitedUserIds: [] });
  assert.equal(r.settled, 0);

  // 弃权者不是本场选手 → 不结算
  r = await runSignal({ practiceEndedAtMs: nowMs - 500000, forfeitedUserIds: [ids[20]] });
  assert.equal(r.settled, 0);

  // 超过 180 秒、无比赛开始信号、A 方全员弃权 → 判 B 胜并结算
  r = await runSignal({ practiceEndedAtMs: nowMs - 181000, forfeitedUserIds: [ids[0]] });
  assert.equal(r.settled, 1, JSON.stringify(r));
  const settled = await one('SELECT status, winner FROM ranked_matches WHERE id = ?', [matchId]);
  assert.equal(settled.status, 'finished');
  assert.equal(settled.winner, 'b');
  const afkRow = await one(
    'SELECT afk FROM ranked_match_players WHERE match_id = ? AND user_id = ?',
    [matchId, ids[0]]
  );
  assert.equal(Number(afkRow.afk), 1, '弃权者应标记 afk');

  // 双方全员弃权 → 取消而不是判某一方胜
  const match2 = await insertMatch(rankedKey, ids[2], ids[3], {
    matchType: 'queue',
    status: 'live',
  });
  const cancelRun = await ranked.expireStaleLiveMatches({
    enabled: true,
    nowMs,
    serverKey: rankedKey,
    signalProvider: {
      collectLiveSignals: async () => [
        { matchId: match2, practiceEndedAtMs: nowMs - 200000, forfeitedUserIds: [ids[2], ids[3]] },
      ],
    },
  });
  assert.equal(cancelRun.cancelled, 1, JSON.stringify(cancelRun));
  assert.equal((await one('SELECT status FROM ranked_matches WHERE id = ?', [match2])).status, 'cancelled');
});

test('serverPoller.expireRankedAndArena 已导出并把 live 弃权保持为默认关闭', async () => {
  assert.equal(typeof serverPoller.expireRankedAndArena, 'function');
  const result = await serverPoller.expireRankedAndArena({ serverKey: rankedKey });
  assert.ok(result.arena && typeof result.arena.closedTickets === 'number');
  assert.ok(result.ranked && typeof result.ranked.cancelledMatches === 'number');
  assert.equal(result.live.skipped, true, '默认不得单方面把正常对局判弃权');
});
