'use strict';

process.env.NODE_ENV = 'test';

// 057 回归：056 把旧 1v1 快照复制到 2v2。补丁必须
//  1) 把 056 留下的复制行恢复成赛季初始 1000/0/0/0；
//  2) 不碰 1v1、旧 ranked_profiles 快照和任何真实 2v2 战绩；
//  3) 重复执行幂等。
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { q, one, ping, close, getConnection } = require('../src/db');

// 057 现在和 056 一样带 information_schema 守卫（旧表不存在就 DO 0），文件里是多条语句。
// 这里按 migrate 的方式逐条执行：同一条连接上 SET → PREPARE → EXECUTE → DEALLOCATE，
// 取 EXECUTE（真正执行 UPDATE 的那一条）的结果。
async function runMigrationFile(sql) {
  const conn = await getConnection();
  try {
    let updated = { affectedRows: 0 };
    const statements = sql
      .split(/;\s*(?:\r?\n|$)/)
      .map((part) => part.trim())
      .filter(Boolean);
    for (const statement of statements) {
      const [result] = await conn.query(statement);
      if (/^(EXECUTE|UPDATE)\b/i.test(statement)) updated = result;
    }
    return updated;
  } finally {
    conn.release();
  }
}


const sqlPath = path.join(__dirname, '..', 'sql', '057_ranked_2v2_initial_rating.sql');
const updateSql = fs.readFileSync(sqlPath, 'utf8')
  .split('\n')
  .filter((line) => !line.startsWith('--') && !/^SET NAMES\b/i.test(line))
  .join('\n')
  .trim();

const stamp = Date.now().toString(36);
const names = ['copy', 'real', 'fresh', 'changed', 'oneChanged'];
const ids = [];
const serverKey = 't_r057_' + stamp;
let matchId = null;
const matchIds = [];

async function mkUser(tag) {
  const username = 't_r057_' + tag + '_' + stamp;
  const res = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, 'not-a-login-account', username, 'user']
  );
  ids.push(Number(res.insertId));
  return ids[ids.length - 1];
}

async function putLegacy(id, [rating, wins, losses, matches]) {
  await q('INSERT INTO ranked_profiles (user_id, rating, wins, losses, matches) VALUES (?, ?, ?, ?, ?)', [id, rating, wins, losses, matches]);
}
async function putProfile(id, mode, [rating, wins, losses, matches]) {
  await q('INSERT INTO ranked_mode_profiles (user_id, mode, rating, wins, losses, matches) VALUES (?, ?, ?, ?, ?, ?)', [id, mode, rating, wins, losses, matches]);
}
async function readProfiles(id) {
  const rows = await q('SELECT mode, rating, wins, losses, matches FROM ranked_mode_profiles WHERE user_id = ? ORDER BY mode', [id]);
  return Object.fromEntries(rows.map((r) => [r.mode, [r.rating, r.wins, r.losses, r.matches]]));
}

before(async () => {
  assert.ok(await ping(), '数据库不可用：请先启动本机开发实例并跑 migrate');
  for (const tag of names) await mkUser(tag);
  const [copy, real, fresh, changed, oneChanged] = ids;

  // 056 的复制行：旧快照、1v1 和 2v2 全是 870 分 2 胜 7 负 9 场（没有 2v2 比赛）。
  await putLegacy(copy, [870, 2, 7, 9]);
  await putProfile(copy, '1v1', [870, 2, 7, 9]);
  await putProfile(copy, '2v2', [870, 2, 7, 9]);

  // 即便数值碰巧和旧快照一样，只要存在真实 2v2 比赛记录，就绝不能重置。
  await putLegacy(real, [1125, 3, 1, 4]);
  await putProfile(real, '1v1', [1125, 3, 1, 4]);
  await putProfile(real, '2v2', [1125, 3, 1, 4]);
  const mr = await q("INSERT INTO ranked_matches (mode, server_key, status, finished_at) VALUES ('2v2', ?, 'finished', NOW())", [serverKey]);
  matchId = Number(mr.insertId);
  matchIds.push(matchId);
  await q("INSERT INTO ranked_match_players (match_id, user_id, team, slot, rating_before, rating_after) VALUES (?, ?, 'a', 1, 1125, 1125)", [matchId, real]);

  // 已是默认分 / 2v2 本来就与旧快照不同：均不应被改。
  await putLegacy(fresh, [1000, 0, 0, 0]);
  await putProfile(fresh, '1v1', [1000, 0, 0, 0]);
  await putProfile(fresh, '2v2', [1000, 0, 0, 0]);
  await putLegacy(changed, [1000, 0, 0, 0]);
  await putProfile(changed, '1v1', [1050, 1, 0, 1]);
  await putProfile(changed, '2v2', [1050, 1, 0, 1]);

  // 1v1 已在 056 后继续打过（1125），2v2 还是旧快照 870：2v2 必须仍被修回 1000。
  await putLegacy(oneChanged, [870, 2, 7, 9]);
  await putProfile(oneChanged, '1v1', [1125, 3, 1, 4]);
  await putProfile(oneChanged, '2v2', [870, 2, 7, 9]);
});

after(async () => {
  try {
    for (const id of matchIds) await q('DELETE FROM ranked_matches WHERE id = ?', [id]);
    if (ids.length) await q('DELETE FROM ranked_mode_profiles WHERE user_id IN (' + ids.map(() => '?').join(',') + ')', ids);
    if (ids.length) await q('DELETE FROM ranked_profiles WHERE user_id IN (' + ids.map(() => '?').join(',') + ')', ids);
    if (ids.length) await q('DELETE FROM users WHERE id IN (' + ids.map(() => '?').join(',') + ')', ids);
  } finally {
    await close();
  }
});

test('057：只重置 056 抄到 2v2 的旧 1v1 快照，真实 2v2 战绩受保护', async () => {
  const [copy, real, fresh, changed, oneChanged] = ids;
  const result = await runMigrationFile(updateSql);
  assert.equal(Number(result.affectedRows), 2, '应只更新 copy 与 oneChanged 两行');

  assert.deepEqual((await readProfiles(copy))['2v2'], [1000, 0, 0, 0]);
  assert.deepEqual((await readProfiles(copy))['1v1'], [870, 2, 7, 9], '1v1 不得被改');
  assert.deepEqual((await readProfiles(oneChanged))['2v2'], [1000, 0, 0, 0]);
  assert.deepEqual((await readProfiles(oneChanged))['1v1'], [1125, 3, 1, 4], '1v1 后续战绩不得被改');

  assert.deepEqual((await readProfiles(real))['2v2'], [1125, 3, 1, 4], '已有真实 2v2 记录的用户不得被重置');
  assert.deepEqual((await readProfiles(fresh))['2v2'], [1000, 0, 0, 0]);
  assert.deepEqual((await readProfiles(changed))['2v2'], [1050, 1, 0, 1], '非旧快照的 2v2 数据不得被覆盖');

  const legacy = await one('SELECT rating, wins, losses, matches FROM ranked_profiles WHERE user_id = ?', [copy]);
  assert.deepEqual([legacy.rating, legacy.wins, legacy.losses, legacy.matches], [870, 2, 7, 9], '旧表快照不得被改');

  const again = await runMigrationFile(updateSql);
  assert.equal(Number(again.affectedRows), 0, '重复执行必须幂等');
  assert.deepEqual((await readProfiles(copy))['2v2'], [1000, 0, 0, 0]);
  assert.deepEqual((await readProfiles(real))['2v2'], [1125, 3, 1, 4]);
});


async function putMatchFor(userId, mode) {
  const mr = await q('INSERT INTO ranked_matches (mode, server_key, status, finished_at) VALUES (?, ?, \'finished\', NOW())', [mode, serverKey]);
  const id = Number(mr.insertId);
  matchIds.push(id);
  await q("INSERT INTO ranked_match_players (match_id, user_id, team, slot, rating_before, rating_after) VALUES (?, ?, 'a', 1, 1000, 1000)", [id, userId]);
}

test('057 属性：随机旧快照/2v2战绩组合下，仅符合迁移指纹的无战绩 2v2 行归零', async () => {
  // 固定种子：属性测试也要可重复；随机生成每一类边界，再用同一句可执行不变量判定黄金答案。
  let seed = 0x57c0ffee;
  const rand = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  const int = (n) => Math.floor(rand() * n);
  const sameTuple = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const isDefault = (t) => sameTuple(t, [1000, 0, 0, 0]);
  const nonDefault = () => {
    const matches = 1 + int(20);
    const wins = int(matches + 1);
    const t = [800 + int(700), wins, matches - wins, matches];
    if (isDefault(t)) t[0] = 1001;
    return t;
  };
  const distinct = (a) => { let t = nonDefault(); while (sameTuple(t, a)) t = nonDefault(); return t; };
  const cases = [];
  for (let i = 0; i < 28; i += 1) {
    const id = await mkUser('prop' + i);
    const cat = i % 7;
    let legacy = nonDefault();
    let one = legacy;
    let two = legacy;
    let matchMode = null;
    if (cat === 1) one = distinct(legacy); // 056 后 1v1 已打新分，2v2 仍是旧快照
    if (cat === 2) matchMode = '2v2'; // 有真实 2v2 记录：受保护
    if (cat === 3) matchMode = '1v1'; // 只有 1v1 记录：仍可重置
    if (cat === 4) two = distinct(legacy); // 2v2 非复制值：不动
    if (cat === 5) two = [1000, 0, 0, 0]; // 已是默认：无变化
    if (cat === 6) legacy = null; // 没有旧快照：不进入迁移
    if (legacy) await putLegacy(id, legacy);
    await putProfile(id, '1v1', one);
    await putProfile(id, '2v2', two);
    if (matchMode) await putMatchFor(id, matchMode);
    cases.push({ id, cat, has2v2: matchMode === '2v2', legacy });
  }
  const idsP = cases.map((c) => c.id);
  const ph = idsP.map(() => '?').join(',');
  const snapshot = async () => {
    const rows = await q('SELECT user_id, mode, rating, wins, losses, matches FROM ranked_mode_profiles WHERE user_id IN (' + ph + ')', idsP);
    return new Map(rows.map((r) => [r.user_id + '|' + r.mode, [Number(r.rating), Number(r.wins), Number(r.losses), Number(r.matches)]]));
  };
  const legacySnap = async () => {
    const rows = await q('SELECT user_id, rating, wins, losses, matches FROM ranked_profiles WHERE user_id IN (' + ph + ')', idsP);
    return new Map(rows.map((r) => [r.user_id, [Number(r.rating), Number(r.wins), Number(r.losses), Number(r.matches)]]));
  };
  const before = await snapshot();
  const legacyBefore = await legacySnap();
  const expected = new Set();
  for (const c of cases) {
    const t = before.get(c.id + '|2v2');
    if (c.legacy && !c.has2v2 && t && !isDefault(t) && sameTuple(t, c.legacy)) expected.add(c.id);
  }
  assert.equal(expected.size, 12, '应覆盖 4 类可重置情形 × 4 个样本');
  await runMigrationFile(updateSql);
  const after = await snapshot();
  for (const c of cases) {
    for (const mode of ['1v1', '2v2']) {
      const k = c.id + '|' + mode;
      if (mode === '2v2' && expected.has(c.id)) assert.deepEqual(after.get(k), [1000, 0, 0, 0], '复制指纹且无 2v2 记录才归零 ' + c.id);
      else assert.deepEqual(after.get(k), before.get(k), '范围外行不得变 ' + k);
    }
  }
  assert.deepEqual(await legacySnap(), legacyBefore, '旧 ranked_profiles 快照必须原封不动');
  const actualChanged = cases.filter((c) => !sameTuple(before.get(c.id + '|2v2'), after.get(c.id + '|2v2'))).map((c) => c.id).sort((a, b) => a - b);
  assert.deepEqual(actualChanged, [...expected].sort((a, b) => a - b));
  await runMigrationFile(updateSql);
  assert.deepEqual(await snapshot(), after, '重复执行幂等：整张样本快照不变');
});
