'use strict';

/**
 * 审计导出的 CSV 安全（评审方案 §6.3 / P1-05）：
 * 用户可控字段（操作人、动作、详情）以 = + - @ 或制表符开头时，Excel 会当公式执行；
 * 导出时必须转义成文本。带逗号、引号、换行的单元格要按 RFC 4180 加引号。
 *
 * 前提：数据库已启动并跑过 migrate。用法：node --test test/admin-audit-csv.test.js
 */

process.env.NODE_ENV = 'test';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { q, close } = require('../src/db');
const { csvCell, toCsv } = require('../src/services/audit');

const stamp = Date.now().toString(36);
const PASSWORD = 'CsvPass_1';
let server;
let base;
let admin;
let auditId;

async function api(method, path, options) {
  const opts = options || {};
  const headers = { 'content-type': 'application/json' };
  if (opts.token) headers.authorization = 'Bearer ' + opts.token;
  const res = await fetch(base + path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  return res;
}

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;

  const username = 'csv_admin_' + stamp;
  const result = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, bcrypt.hashSync(PASSWORD, 4), '导出管理员_' + stamp, 'admin']
  );
  admin = { id: Number(result.insertId), username, token: null };
  const login = await api('POST', '/api/auth/login', { body: { username, password: PASSWORD } });
  const body = await login.json();
  assert.equal(login.status, 200);
  admin.token = body.data.accessToken;

  const inserted = await q(
    "INSERT INTO audit_logs (actor_id, actor_name, action, target_type, target_id, detail, ip) VALUES (?, ?, ?, 'user', ?, ?, '127.0.0.1')",
    [admin.id, '=1+1', '@SUM(A1)', 1, JSON.stringify({ note: '-cmd|"/c calc"!A0', plain: '正常内容' })]
  );
  auditId = Number(inserted.insertId);
});

after(async () => {
  if (auditId) await q('DELETE FROM audit_logs WHERE id = ?', [auditId]).catch(() => {});
  if (admin) {
    await q('DELETE FROM user_sessions WHERE user_id = ?', [admin.id]).catch(() => {});
    await q('DELETE FROM users WHERE id = ?', [admin.id]).catch(() => {});
  }
  if (server) await new Promise((resolve) => server.close(resolve));
  await close();
});

test('csvCell：公式前缀加单引号；逗号、引号、换行按 RFC 4180 加引号', () => {
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell('+cmd'), "'+cmd");
  assert.equal(csvCell('-2'), "'-2");
  assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(csvCell('\tstart'), "'\tstart");
  assert.equal(csvCell('正常内容'), '正常内容');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('line1\nline2'), '"line1\nline2"');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(0), '0');
});

test('toCsv：带 BOM，表头固定，危险单元格不会以公式字符开头', () => {
  const text = toCsv([
    {
      id: 1,
      createdAt: '2026-12-22T00:00:00.000Z',
      actorName: '=1+1',
      action: '+x',
      category: 'other',
      targetType: 'user',
      targetId: 1,
      ip: '127.0.0.1',
      detail: { note: '-y' },
    },
  ]);
  assert.ok(text.startsWith('\uFEFFid,createdAt,actor,action,category,targetType,targetId,ip,detail\r\n'));
  const row = text.split('\r\n')[1];
  assert.ok(row.startsWith("1,2026-12-22T00:00:00.000Z,'=1+1,'+x,"), '危险单元格必须被转义，实际：' + row);
  assert.ok(!/(^|,)[=+\-@]/.test(row), '不能有单元格以公式字符开头：' + row);
});

test('导出接口：造一条带公式前缀的审计，导出的 CSV 里它被转义', async () => {
  const res = await api('GET', '/api/admin/audit/export?action=@SUM(A1)', { token: admin.token });
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(text.includes("'=1+1"), '操作人字段应被转义');
  assert.ok(text.includes("'@SUM(A1)"), '动作字段应被转义');
  assert.ok(!/\r\n=SUM/.test(text), '不能出现未转义的公式单元格');
});
