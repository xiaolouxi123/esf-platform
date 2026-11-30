'use strict';

// 约战自动结算防白给：0:0 的结算（对手没来/掉线/中途进服）不能记胜负
process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const { q, ping, close } = require('../src/db');

const stamp = Date.now().toString(36);
const rooms = [];
let hostId;

async function makeUser(prefix) {
  const username = `${prefix}_${stamp}`;
  const result = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, bcrypt.hashSync('SettlePassw0rd', 4), username, 'user']
  );
  return result.insertId;
}

async function makeRoom(status) {
  const result = await q(
    `INSERT INTO challenge_rooms (host_id, title, mode, status, max_players, started_at)
     VALUES (?, ?, '1v1', ?, 2, IF(? = 'live', NOW(), NULL))`,
    [hostId, `settle-${stamp}`, status, status]
  );
  rooms.push(result.insertId);
  return result.insertId;
}

async function roomStatus(roomId) {
  const rows = await q('SELECT status FROM challenge_rooms WHERE id = ?', [roomId]);
  return rows[0] && rows[0].status;
}

async function resultCount(roomId) {
  const rows = await q('SELECT COUNT(*) AS n FROM challenge_results WHERE room_id = ?', [roomId]);
  return Number(rows[0].n);
}

before(async () => {
  const up = await ping();
  assert.ok(up, '数据库不可用：请先 npm run db:start 并 npm run migrate');
  hostId = await makeUser('settle_host');
});

after(async () => {
  for (const id of rooms) {
    await q('DELETE FROM challenge_rounds WHERE room_id = ?', [id]);
    await q('DELETE FROM challenge_results WHERE room_id = ?', [id]);
    await q('DELETE FROM challenge_rooms WHERE id = ?', [id]);
  }
  await q('DELETE FROM users WHERE id = ?', [hostId]).catch(() => {});
  await close();
});

test('0:0 自动结算只作废房间，不写胜负', async () => {
  const roomId = await makeRoom('live');
  await q('CALL settle_challenge_match(?, ?, ?, ?, ?, ?)', [roomId, 'a', 0, 0, 'kills', 10]);
  assert.equal(await roomStatus(roomId), 'cancelled');
  assert.equal(await resultCount(roomId), 0);
});

test('有比分时照常结算并关闭房间', async () => {
  const roomId = await makeRoom('live');
  await q('CALL settle_challenge_match(?, ?, ?, ?, ?, ?)', [roomId, 'b', 7, 10, 'kills', 10]);
  assert.equal(await roomStatus(roomId), 'closed');
  assert.equal(await resultCount(roomId), 1);
});

test('已关闭的房间不会被 0:0 结算改写', async () => {
  const roomId = await makeRoom('closed');
  await q('CALL settle_challenge_match(?, ?, ?, ?, ?, ?)', [roomId, 'a', 0, 0, 'kills', 10]);
  assert.equal(await roomStatus(roomId), 'closed');
  assert.equal(await resultCount(roomId), 0);
});
