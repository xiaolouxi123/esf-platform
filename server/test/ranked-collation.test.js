'use strict';

// 059 回归：线上 1267（结算存储过程里的 utf8mb4_unicode_ci 与 utf8mb4_0900_ai_ci 混用）。
// 在隔离的临时库里复刻生产 collation，并用真正的 settle_ranked_match.sql 走一次结算。
// 绝不动共享 dev 库的表/排序规则/数据。
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
require('../src/env');

const database = 'esf_collation_059_' + process.pid + '_' + (Date.now() % 1e6);
const sqlDir = path.join(__dirname, '..', 'sql');
const migration = fs.readFileSync(path.join(sqlDir, '059_ranked_mode_collation.sql'), 'utf8');
const procedureSql = fs.readFileSync(path.join(sqlDir, 'procedures', 'settle_ranked_match.sql'), 'utf8')
  .split(/\r?\n/)
  .filter((line) => !/^\s*DELIMITER\b/i.test(line))
  .map((line) => line.replace(/\$\$\s*$/, ''))
  .join('\n');
let conn;

async function createDb() {
  const admin = await mysql.createConnection({
    socketPath: process.env.DB_ROOT_SOCKET ? (String.fromCharCode(92,92,46,92,112,105,112,101,92) + process.env.DB_ROOT_SOCKET) : undefined, host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_ROOT_USER || 'root', password: process.env.DB_ROOT_PASSWORD || '',
    multipleStatements: true,
  });
  const name = '`' + database + '`';
  await admin.query('CREATE DATABASE ' + name + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci');
  await admin.query('USE ' + name);
  for (const table of ['ranked_matches','ranked_match_players','ranked_mode_profiles','ranked_bets','wallets','coin_transactions']) {
    await admin.query('CREATE TABLE ' + table + ' LIKE `' + process.env.DB_NAME + '`.' + table);
  }
  // 线上旧表（056 前的全部排名/钱包/流水）都是 0900；只有 056 新建的 ranked_mode_profiles 是 unicode。
  for (const table of ['ranked_matches','ranked_match_players','ranked_bets','wallets','coin_transactions']) {
    await admin.query('ALTER TABLE ' + table + ' CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci');
  }
  await admin.query(procedureSql);
  await admin.end();
}

before(async () => { await createDb(); conn = await mysql.createConnection({ socketPath: process.env.DB_ROOT_SOCKET ? (String.fromCharCode(92,92,46,92,112,105,112,101,92) + process.env.DB_ROOT_SOCKET) : undefined, host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306), user: process.env.DB_ROOT_USER || 'root', password: process.env.DB_ROOT_PASSWORD || '', database, multipleStatements: true }); });
after(async () => {
  if (conn) await conn.end();
  const admin = await mysql.createConnection({ socketPath: process.env.DB_ROOT_SOCKET ? (String.fromCharCode(92,92,46,92,112,105,112,101,92) + process.env.DB_ROOT_SOCKET) : undefined, host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306), user: process.env.DB_ROOT_USER || 'root', password: process.env.DB_ROOT_PASSWORD || '' });
  await admin.query('DROP DATABASE IF EXISTS `' + database + '`');
  await admin.end();
});

test('059：线上 collation 错配的结算 1267 被修复且不改变数据', async () => {
  const collation = async (table) => (await conn.query('SELECT COLLATION_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=\'mode\'', [table]))[0][0].c;
  assert.equal(await collation('ranked_matches'), 'utf8mb4_0900_ai_ci');
  assert.equal(await collation('ranked_mode_profiles'), 'utf8mb4_unicode_ci', '应已复刻线上错配');
  await conn.query("INSERT INTO ranked_matches (id, mode, server_key, status, winner) VALUES (990001,'1v1','collation_test','live',NULL)");
  await conn.query("INSERT INTO ranked_match_players (match_id,user_id,team,slot,ready,afk,rating_before) VALUES (990001,1,'a',1,1,0,1000),(990001,2,'b',1,1,0,1000)");
  await conn.query("INSERT INTO ranked_mode_profiles (user_id,mode,rating,wins,losses,matches) VALUES (1,'1v1',1000,0,0,0),(2,'1v1',1000,0,0,0)");

  await conn.query('START TRANSACTION');
  try { await conn.query("CALL settle_ranked_match(990001,'a')"); assert.fail('错配时本应抛 1267'); }
  catch (err) { assert.equal(err.code, 'ER_CANT_AGGREGATE_2COLLATIONS'); assert.match(err.message, /Illegal mix of collations/); }
  await conn.query('ROLLBACK');
  let [[match]] = await conn.query('SELECT status, winner FROM ranked_matches WHERE id=990001');
  assert.deepEqual([match.status, match.winner], ['live', null]);

  await conn.query(migration);
  assert.equal(await collation('ranked_mode_profiles'), 'utf8mb4_0900_ai_ci');
  let [before] = await conn.query('SELECT user_id, rating, wins, losses, matches FROM ranked_mode_profiles ORDER BY user_id');
  assert.deepEqual(before.map((r) => [r.user_id, r.rating, r.wins, r.losses, r.matches]), [[1,1000,0,0,0],[2,1000,0,0,0]]);
  await conn.query(migration); // 幂等：再跑一次不应报错或改列
  assert.equal(await collation('ranked_mode_profiles'), 'utf8mb4_0900_ai_ci');

  await conn.query("CALL settle_ranked_match(990001,'a')");
  [[match]] = await conn.query('SELECT status, winner FROM ranked_matches WHERE id=990001');
  assert.deepEqual([match.status, match.winner], ['finished', 'a']);
  const [profiles] = await conn.query('SELECT user_id, rating, wins, losses, matches FROM ranked_mode_profiles ORDER BY user_id');
  assert.deepEqual(profiles.map((r) => [r.user_id, r.rating, r.wins, r.losses, r.matches]), [[1,1020,1,0,1],[2,980,0,1,1]]);
});
