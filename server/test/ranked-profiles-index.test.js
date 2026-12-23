'use strict';

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { q, one, getConnection, ping, close } = require('../src/db');

const BENCH_ROWS = 10000;
const BENCH_USER_BASE = 900000000;
const benchUserIds = [];

async function explain(sql, params) {
  const rows = await q('EXPLAIN ' + sql, params);
  return rows;
}

/**
 * 并行跑时别的测试文件在增删 ranked_mode_profiles / users，统计信息会变，优化器可能临时换个计划。
 * 先 ANALYZE 再 EXPLAIN；不是预期计划就重新 ANALYZE 再试（最多 3 次）。
 * 一直不对说明索引真的没被用上，第 3 次照样失败。
 */
async function explainStable(sql, params, expected) {
  let rows = [];
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await q('ANALYZE TABLE ranked_mode_profiles, users');
    rows = await explain(sql, params);
    if (expected(rows)) return rows;
  }
  return rows;
}

before(async () => {
  assert.ok(await ping(), '数据库不可用：请先起本机开发实例并跑 migrate');
});

after(async () => {
  if (benchUserIds.length) {
    await q(
      'DELETE FROM ranked_mode_profiles WHERE user_id >= ? AND user_id < ?',
      [BENCH_USER_BASE, BENCH_USER_BASE + BENCH_ROWS + 10]
    );
  }
  await close();
});

test('056：ranked_mode_profiles 上有按模式的排位名次与排行榜所需索引', async () => {
  // information_schema 的字段名默认大写，必须显式取别名
  const rows = await q(
    "SELECT index_name AS idx_name, seq_in_index AS seq, column_name AS col FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'ranked_mode_profiles' ORDER BY idx_name, seq"
  );
  const byIndex = new Map();
  for (const row of rows) {
    if (!byIndex.has(row.idx_name)) byIndex.set(row.idx_name, []);
    byIndex.get(row.idx_name).push(row.col);
  }
  assert.deepEqual(byIndex.get('idx_ranked_mode_rank'), ['mode', 'rating', 'wins'], '应有 idx_ranked_mode_rank (mode, rating, wins)');
  assert.deepEqual(byIndex.get('idx_ranked_mode_matches'), ['mode', 'matches'], '应有 idx_ranked_mode_matches (mode, matches)');
});

test('EXPLAIN：名次统计走索引，不全表扫、无 filesort', async () => {
  // 阈值取「库里最高分 + 1」：名次统计的阈值是玩家自己的分，高分区范围窄、应该走索引；
  // 低分区命中大半张表时优化器选全表扫更省，那一段由下面的压测用例看耗时。
  // （原来写死 1000 分：表几乎为空时能过，有数据后大半行都落在范围内，断言就不成立了。）
  const top = await one('SELECT MAX(rating) AS m FROM ranked_mode_profiles WHERE mode = ?', ['1v1']);
  const threshold = Number(top.m || 0) + 1;
  const rows = await explainStable(
    'SELECT COUNT(*) AS higher FROM ranked_mode_profiles WHERE mode = ? AND matches > 0 AND rating >= ? AND (rating > ? OR wins > ?)',
    ['1v1', threshold, threshold, 5],
    (plan) => plan[0].key === 'idx_ranked_mode_rank' && plan[0].type !== 'ALL' && !/Using filesort/i.test(plan[0].Extra || '')
  );
  const plan = rows[0];
  console.log('[rank-index] 名次统计 EXPLAIN:', JSON.stringify({
    type: plan.type,
    key: plan.key,
    rows: plan.rows,
    extra: plan.Extra,
  }));
  assert.equal(plan.key, 'idx_ranked_mode_rank', '名次统计应命中 idx_ranked_mode_rank');
  assert.notEqual(plan.type, 'ALL', '名次统计不能是全表扫');
  assert.ok(!/Using filesort/i.test(plan.Extra || ''), '名次统计不应有 filesort');
});

test('EXPLAIN：排行榜排序走索引，无 filesort', async () => {
  const rows = await explainStable(
    "SELECT p.rating, p.wins, p.losses, p.matches, u.id, u.username FROM ranked_mode_profiles p JOIN users u ON u.id = p.user_id WHERE p.mode = '1v1' AND u.status = 'active' AND p.matches > 0 ORDER BY p.rating DESC, p.wins DESC LIMIT 20",
    [],
    (plan) => plan[0].key === 'idx_ranked_mode_rank' && !/Using filesort/i.test(plan[0].Extra || '')
  );
  const plan = rows[0];
  console.log('[rank-index] 排行榜 EXPLAIN:', JSON.stringify({
    type: plan.type,
    key: plan.key,
    extra: plan.Extra,
  }));
  assert.equal(plan.key, 'idx_ranked_mode_rank', '排行榜应命中 idx_ranked_mode_rank');
  assert.ok(!/Using filesort/i.test(plan.Extra || ''), '排行榜不应有 filesort');
});

test('压测：1 万行 ranked_mode_profiles（1v1）下名次统计 P95 < 20ms', async () => {
  const conn = await getConnection();
  try {
    // 这些行只用于压测，没有对应的 users 行；临时关掉外键检查
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    const batch = 1000;
    for (let start = 0; start < BENCH_ROWS; start += batch) {
      const values = [];
      const placeholders = [];
      for (let i = 0; i < batch; i += 1) {
        const userId = BENCH_USER_BASE + start + i;
        benchUserIds.push(userId);
        const rating = 800 + ((start + i) % 1200);
        const wins = (start + i) % 40;
        const matches = 1 + ((start + i) % 50);
        placeholders.push("(?, '1v1', ?, ?, ?, ?)");
        values.push(userId, rating, wins, matches % 3, matches);
      }
      await conn.query(
        'INSERT INTO ranked_mode_profiles (user_id, mode, rating, wins, losses, matches) VALUES ' + placeholders.join(', '),
        values
      );
    }
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
  } finally {
    conn.release();
  }

  const countRow = await one("SELECT COUNT(*) AS n FROM ranked_mode_profiles WHERE mode = '1v1'");
  assert.ok(Number(countRow.n) >= BENCH_ROWS, '压测数据应已写入');

  const samples = [];
  for (let i = 0; i < 30; i += 1) {
    const started = Date.now();
    await one(
      'SELECT COUNT(*) AS higher FROM ranked_mode_profiles WHERE mode = ? AND matches > 0 AND rating >= ? AND (rating > ? OR wins > ?)',
      ['1v1', 1000, 1000, 5]
    );
    samples.push(Date.now() - started);
  }
  samples.sort((a, b) => a - b);
  const p95 = samples[Math.min(samples.length - 1, Math.ceil(samples.length * 0.95) - 1)];
  console.log('[rank-index] 名次统计样本(ms):', samples.join(','), '→ P95=' + p95 + 'ms');
  assert.ok(p95 < 20, '名次统计 P95 应 < 20ms，实际 ' + p95 + 'ms');
});
