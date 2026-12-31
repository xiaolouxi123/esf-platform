'use strict';

/**
 * 更新包上传的安全约束（评审方案 §6）：
 *   名字（路径 / 盘符 / 控制字符 / 点开头 / 扩展名）、大小（空文件 / 超限）、
 *   内容（exe 缺 MZ 头、latest.yml 缺字段）、原子性（中断上传后线上文件不变、没有临时文件残留）、
 *   并发同名上传不写花、旧令牌入口同样写审计。
 *
 * 这个文件自己准备临时 UPDATE_DIR，并把上传上限调到 1 MB 方便测「超限」。
 * 前提：数据库已启动并跑过 migrate。
 */

process.env.NODE_ENV = 'test';
process.env.UPDATE_UPLOAD_TOKEN = 'test-update-token';
process.env.UPDATE_UPLOAD_MAX_MB = '1';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esf-upload-'));
process.env.UPDATE_DIR = tempDir;

const app = require('../src/app');
const { q, close } = require('../src/db');

const stamp = Date.now().toString(36);
const PASSWORD = 'UploadPass_1';
let server;
let base;
let admin = null;

function upload(name, body, headers) {
  const options = {
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/octet-stream' }, headers || {}),
    body,
  };
  if (body && typeof body.getReader === 'function') options.duplex = 'half';
  return fetch(base + '/api/admin/update-upload?name=' + encodeURIComponent(name), options);
}

function listDir() {
  return fs.readdirSync(tempDir).sort();
}

function noTempFiles() {
  return listDir().filter((name) => name.indexOf('.uploading-') === 0);
}

function yml(version, file, sha512) {
  return 'version: ' + version + '\npath: ' + file + '\nsha512: ' + sha512 + '\n';
}

function exe(marker, size) {
  return Buffer.concat([Buffer.from('MZ'), Buffer.alloc(size || 2048, marker)]);
}

function sha512Base64(buffer) {
  return crypto.createHash('sha512').update(buffer).digest('base64');
}

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port;

  const username = 'upload_admin_' + stamp;
  const result = await q(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    [username, bcrypt.hashSync(PASSWORD, 4), '上传管理员_' + stamp, 'admin']
  );
  admin = { id: Number(result.insertId), username, token: null };
  const login = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD }),
  });
  const body = await login.json();
  assert.equal(login.status, 200, '管理员登录失败: ' + JSON.stringify(body));
  admin.token = body.data.accessToken;
});

after(async () => {
  if (admin) {
    await q('DELETE FROM user_sessions WHERE user_id = ?', [admin.id]).catch(() => {});
    await q('DELETE FROM users WHERE id = ?', [admin.id]).catch(() => {});
  }
  if (server) await new Promise((resolve) => server.close(resolve));
  await close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('文件名带路径 / 盘符 / 控制字符 / 以点开头 / 扩展名不对，一律拒绝且不留文件', async () => {
  const names = [
    '../evil.exe',
    '..\\evil.exe',
    'C:\\evil.exe',
    'sub/dir.exe',
    '.hidden.exe',
    'evil.exe\u0000',
    'evil.html',
    'evil.exe.txt',
  ];
  for (const name of names) {
    const res = await upload(name, exe(1), { authorization: 'Bearer ' + admin.token });
    assert.equal(res.status, 400, name + ' 应被拒绝');
  }
  assert.deepEqual(listDir(), []);
});

test('空文件与超限文件被拒', async () => {
  const empty = await upload('empty.exe', Buffer.alloc(0), { authorization: 'Bearer ' + admin.token });
  assert.equal(empty.status, 400);

  const tooBig = await upload('big.exe', exe(2, 2 * 1024 * 1024), { authorization: 'Bearer ' + admin.token });
  assert.equal(tooBig.status, 400);
  assert.deepEqual(listDir(), []);
});

test('exe 没有 MZ 头被拒，线上旧文件不变，临时文件清掉', async () => {
  const good = exe(3);
  const ok = await upload('ESF-Setup-test.exe', good, { authorization: 'Bearer ' + admin.token });
  assert.equal(ok.status, 200);

  const bad = await upload('ESF-Setup-test.exe', Buffer.from('not an executable'), { authorization: 'Bearer ' + admin.token });
  assert.equal(bad.status, 400);
  assert.deepEqual(fs.readFileSync(path.join(tempDir, 'ESF-Setup-test.exe')), good);
  assert.deepEqual(noTempFiles(), []);
});

test('latest.yml 缺字段或不是文本被拒', async () => {
  const missing = await upload('latest.yml', 'version: 1.0.0\n', { authorization: 'Bearer ' + admin.token });
  assert.equal(missing.status, 400);

  const binary = Buffer.concat([Buffer.from('version: 1.0.0\npath: a.exe\nsha512: x\n'), Buffer.from([0, 1, 2])]);
  const notText = await upload('latest.yml', binary, { authorization: 'Bearer ' + admin.token });
  assert.equal(notText.status, 400);
  assert.equal(fs.existsSync(path.join(tempDir, 'latest.yml')), false);
});

test('正常上传返回 sha512；校验接口与平台版本比对可用', async () => {
  const installer = exe(4, 4096);
  const sha = sha512Base64(installer);
  const up = await upload('ESF-Setup-1.0.0.exe', installer, { authorization: 'Bearer ' + admin.token });
  assert.equal(up.status, 200);
  const upBody = await up.json();
  assert.equal(upBody.data.sha512, sha);

  const ymlRes = await upload('latest.yml', yml('1.0.0', 'ESF-Setup-1.0.0.exe', sha), { authorization: 'Bearer ' + admin.token });
  assert.equal(ymlRes.status, 200);

  const verify = await fetch(base + '/api/admin/updates/verify', { headers: { authorization: 'Bearer ' + admin.token } });
  assert.equal(verify.status, 200);
  const verifyBody = await verify.json();
  assert.equal(verifyBody.data.match, true);
  assert.equal(verifyBody.data.version, '1.0.0');
  assert.equal(typeof verifyBody.data.matchesPlatformVersion, 'boolean');
});

test('并发同名上传不写花：最终文件完整等于其中一份', async () => {
  const a = exe(0x41, 30000);
  const b = exe(0x42, 20000);
  const [resA, resB] = await Promise.all([
    upload('ESF-Setup-race.exe', a, { authorization: 'Bearer ' + admin.token }),
    upload('ESF-Setup-race.exe', b, { authorization: 'Bearer ' + admin.token }),
  ]);
  assert.equal(resA.status, 200);
  assert.equal(resB.status, 200);
  const final = fs.readFileSync(path.join(tempDir, 'ESF-Setup-race.exe'));
  assert.ok(final.equals(a) || final.equals(b), '最终文件必须是完整的一份，不能是两段拼起来');
  assert.deepEqual(noTempFiles(), []);
});

test('中断上传：线上文件不变，没有临时文件残留', async () => {
  const good = exe(5);
  const ok = await upload('ESF-Setup-abort.exe', good, { authorization: 'Bearer ' + admin.token });
  assert.equal(ok.status, 200);

  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(exe(6, 4096));
      setTimeout(() => controller.error(new Error('模拟客户端断线')), 20);
    },
  });
  await upload('ESF-Setup-abort.exe', stream, { authorization: 'Bearer ' + admin.token }).catch(() => null);
  // 给服务端一点时间走完清理
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(fs.readFileSync(path.join(tempDir, 'ESF-Setup-abort.exe')), good);
  assert.deepEqual(noTempFiles(), []);
});

test('旧令牌入口上传成功并写审计（via = x-update-token）', async () => {
  const res = await upload('ESF-Setup-token.exe', exe(7), { 'x-update-token': 'test-update-token' });
  assert.equal(res.status, 200);

  const rows = await q(
    "SELECT actor_name, detail FROM audit_logs WHERE action = 'update.upload' ORDER BY id DESC LIMIT 1"
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].actor_name, null);
  const detail = typeof rows[0].detail === 'string' ? JSON.parse(rows[0].detail) : rows[0].detail;
  assert.equal(detail.via, 'x-update-token');
  assert.equal(detail.name, 'ESF-Setup-token.exe');
});
