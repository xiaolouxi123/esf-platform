'use strict';

process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

/**
 * 池打满时的行为（A1）。
 *
 * db.js 的连接池参数是**模块加载时**从环境变量读的，
 * 所以这里用子进程起一个「池上限 1、取连接超时 50ms」的实例，
 * 让它并发跑一批慢查询，验证：
 *   1) 拿不到连接时抛的是 ApiError(503, 'DB_BUSY')，而不是无限排队；
 *   2) 错误带 status=503 / code='DB_BUSY'，全局 errorHandler 会原样吐给客户端。
 */
const DB_DIR = path.join(__dirname, '..');

const script = [
  "const { q } = require('./src/db');",
  "const results = { ok: 0, busy: 0, other: 0, samples: [] };",
  "const tasks = [];",
  "for (let i = 0; i < 12; i += 1) {",
  "  tasks.push(q('SELECT SLEEP(0.4) AS s').then(() => { results.ok += 1; }, (err) => {",
  "    if (err && err.code === 'DB_BUSY') { results.busy += 1; results.samples.push({ status: err.status, code: err.code }); }",
  "    else { results.other += 1; results.samples.push({ status: err && err.status, code: err && err.code, message: err && err.message }); }",
  "  }));",
  "}",
  "Promise.all(tasks).then(() => { console.log(JSON.stringify(results)); process.exit(0); });",
].join('\n');

test('连接池打满时返回 503 DB_BUSY，不再无限排队', () => {
  const result = spawnSync(process.execPath, ['-e', script], {
    cwd: DB_DIR,
    encoding: 'utf8',
    env: {
      ...process.env,
      DB_CONNECTION_LIMIT: '1',
      DB_QUEUE_LIMIT: '2',
      DB_ACQUIRE_TIMEOUT_MS: '50',
    },
  });
  assert.equal(result.status, 0, '子进程异常退出: ' + (result.stderr || ''));

  const line = String(result.stdout || '').trim().split('\n').pop();
  const parsed = JSON.parse(line);
  console.log('[db-busy] ' + JSON.stringify(parsed));

  assert.ok(parsed.busy > 0, '池满时应有请求被判为 DB_BUSY，实际 ' + JSON.stringify(parsed));
  assert.equal(parsed.other, 0, '不应出现其它错误: ' + JSON.stringify(parsed.samples));
  for (const sample of parsed.samples) {
    if (sample.code === 'DB_BUSY') {
      assert.equal(sample.status, 503, 'DB_BUSY 必须是 HTTP 503');
    }
  }
});
