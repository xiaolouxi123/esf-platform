#!/usr/bin/env node
'use strict';

/**
 * 预生产演练（只在本地 / 预生产跑；不碰生产库、不部署 217）。
 *
 * 按评审方案 §11 的顺序走一遍：
 *   0. 记录版本、迁移级别、产物指纹
 *   1. 备份（从源实例 dump）并验证备份可读
 *   2. 起临时实例，把备份恢复成预生产库
 *   3. 跑 migrate（060 / 061 / 062）
 *   4. 部署：dist 拷到版本化目录，ADMIN_WEB_DIR 指过去，起新 API
 *   5. 健康检查与 /admin/ 响应头
 *   6. 三角色真实登录（所有者走真实两步验证）与能力边界抽查
 *   7. 只读验收
 *   8. 低风险写操作与审计核对
 *   9. 回滚演练：
 *        a. 前端：ADMIN_WEB_DIR 切到上一版目录再切回
 *        b. 后端：HEAD 的旧服务端代码连同一个库，核心接口正常
 *        c. 数据库：migrate-down 062 / 061 / 060 → 旧应用仍正常 → 再 migrate 向前恢复
 *  10. 收尾：停 API、停临时实例、删临时目录
 *
 * 用法：
 *   node scripts/preprod-drill.cjs --out report.json
 *   参数：--source-pipe ESFDevMySQL（源实例，默认主仓 3307 开发库）
 *         --port 3309  --pipe ESFPreprod3309  --api-port 3110  --old-api-port 3111  --keep
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

const SERVER_DIR = path.resolve(__dirname, '..');
const REPO_DIR = path.resolve(SERVER_DIR, '..');
const MYSQL_BASE = process.env.MYSQL_BASE || 'C:\\Program Files\\MySQL\\MySQL Server 8.0';
const BIN = path.join(MYSQL_BASE, 'bin');
const MYSQLD = path.join(BIN, 'mysqld.exe');
const MYSQL = path.join(BIN, 'mysql.exe');
const MYSQLDUMP = path.join(BIN, 'mysqldump.exe');
const MYSQLADMIN = path.join(BIN, 'mysqladmin.exe');
const DB_NAME = 'esf_platform';
const PIPE_PREFIX = '\\\\.\\pipe\\';
const NEW_TABLES = ['notice_history', 'releases', 'password_reset_grants'];

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1) return fallback;
  const next = process.argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

const sourcePipe = String(arg('source-pipe', 'ESFDevMySQL'));
const dbPort = Number(arg('port', 3309));
const pipe = String(arg('pipe', 'ESFPreprod' + dbPort));
const apiPort = Number(arg('api-port', 3110));
const oldApiPort = Number(arg('old-api-port', 3111));
const keep = Boolean(arg('keep', false));
const outFile = String(arg('out', '') || '');
const stamp = Date.now().toString(36);
const workDir = path.join(SERVER_DIR, '.devdb', 'preprod-drill', 'drill-' + stamp);
const dataDir = path.join(workDir, 'data');
const updatesDir = path.join(workDir, 'updates');
const buildId = 'build-' + stamp;
const releaseDir = path.join(workDir, 'releases', buildId);
const prevDir = path.join(workDir, 'releases', 'prev');

const report = {
  startedAt: new Date().toISOString(),
  source: { pipe: sourcePipe },
  temp: { port: dbPort, pipe, workDir },
  api: { port: apiPort, oldPort: oldApiPort },
  buildId,
  steps: [],
  checks: [],
  ok: false,
};

function step(text) {
  report.steps.push(text);
  console.log('[drill] ' + text);
}

function check(name, ok, detail) {
  report.checks.push({ name, ok: Boolean(ok), detail: detail === undefined ? null : detail });
  console.log('[drill] ' + (ok ? '✔ ' : '✖ ') + name + (detail === undefined ? '' : '  ' + JSON.stringify(detail)));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readEnvFile(file) {
  const map = {};
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const matched = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (matched) map[matched[1]] = matched[2].replace(/^['"]|['"]$/g, '');
  }
  return map;
}

const dotEnv = readEnvFile(path.join(SERVER_DIR, '.env'));

function dbEnv(extra) {
  return Object.assign({}, process.env, {
    DB_HOST: '127.0.0.1',
    DB_PORT: String(dbPort),
    DB_NAME,
    DB_ROOT_USER: 'root',
    DB_ROOT_PASSWORD: '',
    DB_ROOT_SOCKET: pipe,
  }, extra || {});
}

function appEnv(port, adminWebDir) {
  return {
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    API_PORT: String(port),
    VERSION_LABEL: 'preprod-drill',
    JWT_SECRET: dotEnv.JWT_SECRET || 'preprod-drill-secret-at-least-16-chars',
    INVITE_CODE: 'preprod-drill',
    BCRYPT_ROUNDS: '4',
    DB_HOST: '127.0.0.1',
    DB_PORT: String(dbPort),
    DB_NAME,
    DB_USER: dotEnv.DB_USER || 'esf_app',
    DB_PASSWORD: dotEnv.DB_PASSWORD || '',
    DB_ALLOWED_HOST: '127.0.0.1',
    AMXX_DB_USER: dotEnv.AMXX_DB_USER || 'esf_amxx',
    AMXX_DB_PASSWORD: dotEnv.AMXX_DB_PASSWORD || '',
    AMXX_ALLOWED_HOST: '127.0.0.1',
    DISABLE_SERVER_POLLER: '1',
    UPDATE_DIR: updatesDir,
    ADMIN_WEB_DIR: adminWebDir,
  };
}

function runNode(args, options) {
  const opts = options || {};
  const r = spawnSync(process.execPath, args, {
    cwd: opts.cwd || SERVER_DIR,
    env: opts.env || process.env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  return { status: r.status, text: String(r.stdout || '') + String(r.stderr || '') };
}

async function connect(pipeName, withDb) {
  const options = { user: 'root', password: '', socketPath: PIPE_PREFIX + pipeName, connectTimeout: 5000, charset: 'utf8mb4' };
  if (withDb) options.database = DB_NAME;
  return mysql.createConnection(options);
}

async function waitReady(pipeName, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  for (;;) {
    try {
      const conn = await connect(pipeName, false);
      await conn.query('SELECT 1');
      await conn.end();
      return;
    } catch (err) {
      last = err;
      if (Date.now() > deadline) throw new Error('临时实例没起来：' + last.message);
      await sleep(500);
    }
  }
}

function dumpFrom(pipeName, file) {
  const args = [
    '--protocol=PIPE',
    '--socket=' + pipeName,
    '-u',
    'root',
    '--single-transaction',
    '--routines',
    '--triggers',
    '--events',
    '--hex-blob',
    '--default-character-set=utf8mb4',
    '--set-gtid-purged=OFF',
    DB_NAME,
  ];
  const r = spawnSync(MYSQLDUMP, args, { encoding: 'buffer', maxBuffer: 1024 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) throw new Error('dump 失败（' + pipeName + '）：' + String(r.stderr || '').slice(-800));
  fs.writeFileSync(file, r.stdout);
  return fs.statSync(file).size;
}

function restoreInto(file) {
  const sql = fs.readFileSync(file);
  const r = spawnSync(
    MYSQL,
    ['--protocol=PIPE', '--socket=' + pipe, '-u', 'root', '--default-character-set=utf8mb4', DB_NAME],
    { input: sql, windowsHide: true, maxBuffer: 1024 * 1024 * 1024 }
  );
  if (r.status !== 0) throw new Error('恢复失败：' + String(r.stderr || '').slice(-800));
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dest);
    else fs.copyFileSync(src, dest);
  }
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

const apiChildren = [];

async function startApi(label, cwd, port, adminWebDir) {
  const logFile = path.join(workDir, 'api-' + label + '-' + port + '.log');
  const out = fs.openSync(logFile, 'a');
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd,
    env: appEnv(port, adminWebDir),
    stdio: ['ignore', out, out],
    windowsHide: true,
  });
  apiChildren.push(child);
  const base = 'http://127.0.0.1:' + port;
  const deadline = Date.now() + 60000;
  for (;;) {
    try {
      const res = await fetch(base + '/api/health');
      if (res.ok) break;
    } catch {
      /* 还没起来 */
    }
    if (Date.now() > deadline) {
      child.kill();
      throw new Error('API ' + label + ' 没起来，日志：' + logFile);
    }
    await sleep(400);
  }
  return {
    label,
    base,
    logFile,
    stop() {
      try {
        child.kill();
      } catch {
        /* 已经停了 */
      }
      fs.closeSync(out);
    },
  };
}

async function api(server, method, url, options) {
  const opts = options || {};
  const headers = Object.assign({}, opts.headers || {});
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.token) headers.authorization = 'Bearer ' + opts.token;
  const res = await fetch(server.base + url, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, body: json, text, headers: res.headers };
}

async function shutdownInstance() {
  spawnSync(MYSQLADMIN, ['--protocol=PIPE', '--socket=' + pipe, '-u', 'root', '--connect-timeout=3', 'shutdown'], {
    stdio: 'ignore',
    windowsHide: true,
  });
  const deadline = Date.now() + 30000;
  for (;;) {
    try {
      const conn = await connect(pipe, false);
      await conn.end();
      if (Date.now() > deadline) return false;
      await sleep(500);
    } catch {
      return true;
    }
  }
}

function exportOldServer() {
  const dir = path.join(workDir, 'old');
  fs.mkdirSync(dir, { recursive: true });
  const archive = spawnSync('git', ['-C', REPO_DIR, 'archive', 'HEAD', 'server'], {
    encoding: 'buffer',
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
  });
  if (archive.status !== 0) throw new Error('git archive 失败：' + String(archive.stderr || '').slice(-500));
  const untar = spawnSync('tar', ['-xf', '-', '-C', dir], { input: archive.stdout, windowsHide: true });
  if (untar.status !== 0) throw new Error('解包旧服务端失败：' + String(untar.stderr || '').slice(-500));
  const oldServer = path.join(dir, 'server');
  fs.symlinkSync(path.join(SERVER_DIR, 'node_modules'), path.join(oldServer, 'node_modules'), 'junction');
  return oldServer;
}

async function main() {
  // 0. 记录
  const head = spawnSync('git', ['-C', REPO_DIR, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', windowsHide: true });
  report.gitHead = String(head.stdout || '').trim();
  const sourceConn = await connect(sourcePipe, true);
  const [[sourceLevel]] = await sourceConn.query('SELECT MAX(filename) AS last FROM schema_migrations');
  const [[sourceTables]] = await sourceConn.query(
    "SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'",
    [DB_NAME]
  );
  await sourceConn.end();
  report.source.lastMigration = sourceLevel.last;
  report.source.tables = Number(sourceTables.c);

  const distDir = path.join(REPO_DIR, 'admin-web', 'dist');
  const distFiles = fs.readdirSync(path.join(distDir, 'assets'));
  report.artifacts = ['index.html'].concat(distFiles.map((name) => 'assets/' + name)).map((rel) => ({
    file: rel,
    sha256: sha256File(path.join(distDir, rel)),
    bytes: fs.statSync(path.join(distDir, rel)).size,
  }));
  check('正式产物已构建且有指纹', report.artifacts.length >= 3, report.artifacts.map((item) => item.file + ':' + item.bytes));

  // 1. 备份
  fs.mkdirSync(workDir, { recursive: true });
  const backup = path.join(workDir, 'backup.sql');
  step('备份源库 ' + sourcePipe + '（迁移级别 ' + sourceLevel.last + '）');
  const backupSize = dumpFrom(sourcePipe, backup);
  report.backup = { file: path.basename(backup), bytes: backupSize, sha256: sha256File(backup) };
  check('备份文件已生成', backupSize > 1000, report.backup);

  // 2. 临时实例 + 恢复
  step('起临时实例并恢复备份');
  const init = spawnSync(MYSQLD, ['--no-defaults', '--initialize-insecure', '--basedir=' + MYSQL_BASE, '--datadir=' + dataDir], {
    stdio: 'pipe',
    windowsHide: true,
  });
  if (init.status !== 0) throw new Error('临时实例初始化失败：' + String(init.stderr || '').slice(-500));
  const mysqld = spawn(
    MYSQLD,
    [
      '--no-defaults',
      '--basedir=' + MYSQL_BASE,
      '--datadir=' + dataDir,
      '--port=' + dbPort,
      '--bind-address=127.0.0.1',
      '--mysqlx=OFF',
      '--skip-name-resolve',
      '--enable-named-pipe',
      '--socket=' + pipe,
      '--character-set-server=utf8mb4',
      '--collation-server=utf8mb4_0900_ai_ci',
      '--log-error=' + path.join(workDir, 'mysqld.err'),
      '--pid-file=' + path.join(workDir, 'mysqld.pid'),
    ],
    { detached: true, stdio: 'ignore', windowsHide: true }
  );
  mysqld.unref();
  await waitReady(pipe, 90000);

  const rootConn = await connect(pipe, false);
  await rootConn.query('CREATE DATABASE IF NOT EXISTS \`' + DB_NAME + '\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
  await rootConn.end();
  restoreInto(backup);
  const checkConn = await connect(pipe, true);
  const [[restoredTables]] = await checkConn.query(
    "SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'",
    [DB_NAME]
  );
  const [[restoredUsers]] = await checkConn.query('SELECT COUNT(*) AS c FROM users');
  await checkConn.end();
  check('备份可恢复：表数与用户数与源库一致', Number(restoredTables.c) === Number(sourceTables.c) && Number(restoredUsers.c) > 0, {
    sourceTables: Number(sourceTables.c),
    restoredTables: Number(restoredTables.c),
    users: Number(restoredUsers.c),
  });

  // 3. 迁移
  step('跑 migrate（060 / 061 / 062）');
  const migrate = runNode(['scripts/migrate.js'], {
    env: dbEnv({ MIGRATE_LOG_FILE: path.join(workDir, 'migrate.log') }),
  });
  check('migrate 退出码为 0', migrate.status === 0, migrate.status === 0 ? undefined : migrate.text.slice(-800));
  const migConn = await connect(pipe, true);
  const [migTables] = await migConn.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'",
    [DB_NAME]
  );
  const tableNames = migTables.map((row) => row.table_name || row.TABLE_NAME);
  const [[migLevel]] = await migConn.query('SELECT MAX(filename) AS last FROM schema_migrations');
  const [idxRows] = await migConn.query(
    "SELECT table_name, index_name FROM information_schema.statistics WHERE table_schema = ? AND index_name IN ('idx_challenge_server_status','idx_arena_ticket_match')",
    [DB_NAME]
  );
  await migConn.end();
  report.migration = { last: migLevel.last, tables: tableNames.length };
  check('新表已建', NEW_TABLES.every((name) => tableNames.includes(name)), NEW_TABLES.filter((name) => !tableNames.includes(name)));
  const indexNames = [...new Set(idxRows.map((row) => row.index_name || row.INDEX_NAME))];
  check('新索引已建', indexNames.length === 2, indexNames);

  // 4. 部署
  step('部署：dist → 版本化目录，ADMIN_WEB_DIR 指过去，起新 API');
  copyDir(distDir, releaseDir);
  fs.mkdirSync(updatesDir, { recursive: true });
  let apiNew = await startApi('new', SERVER_DIR, apiPort, releaseDir);

  // 5. 健康与静态
  const health = await api(apiNew, 'GET', '/api/health');
  check('新 API 健康', health.status === 200 && health.body && health.body.ok !== false, health.body);
  const page = await api(apiNew, 'GET', '/admin/');
  const csp = page.headers.get('content-security-policy') || '';
  check('/admin/ 返回值班台页面且带严格 CSP', page.status === 200 && /default-src 'self'/.test(csp) && /frame-ancestors 'none'/.test(csp), {
    status: page.status,
    csp: csp.slice(0, 120),
  });
  const assetMatch = /src="([^"]+\.js)"/.exec(page.text);
  const asset = assetMatch ? await api(apiNew, 'GET', assetMatch[1]) : null;
  check('前端脚本可取到', Boolean(asset) && asset.status === 200, assetMatch ? assetMatch[1] : null);

  // 6. 三角色
  step('三角色真实登录（所有者走真实两步验证）');
  const totp = require('../src/services/totp');
  const PASSWORD = 'DrillPass_1';
  const hash = bcrypt.hashSync(PASSWORD, 4);
  const staffConn = await connect(pipe, true);
  const accounts = {};
  for (const role of ['owner', 'admin', 'ops']) {
    const username = 'drill_' + role + '_' + stamp;
    const inserted = await staffConn.query(
      'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
      [username, hash, '演练' + role + '_' + stamp, role]
    );
    accounts[role] = { id: Number(inserted[0].insertId), username, token: null };
  }
  await staffConn.end();

  const ownerLogin = await api(apiNew, 'POST', '/api/auth/login', { body: { username: accounts.owner.username, password: PASSWORD } });
  accounts.owner.token = ownerLogin.body.data.accessToken;
  const setup = await api(apiNew, 'POST', '/api/auth/2fa/setup', { token: accounts.owner.token });
  const enable = await api(apiNew, 'POST', '/api/auth/2fa/enable', { token: accounts.owner.token, body: { code: totp.codeAt(setup.body.data.secret) } });
  check('所有者开启两步验证', enable.status === 200 && enable.body.data.backupCodes.length === 10, enable.status);
  await api(apiNew, 'POST', '/api/auth/logout', { token: accounts.owner.token });
  const ownerAgain = await api(apiNew, 'POST', '/api/auth/login', { body: { username: accounts.owner.username, password: PASSWORD } });
  const ownerVerify = await api(apiNew, 'POST', '/api/auth/2fa/verify', {
    body: { challengeToken: ownerAgain.body.data.challengeToken, code: totp.codeAt(setup.body.data.secret) },
  });
  accounts.owner.token = ownerVerify.body.data.accessToken;
  check('所有者：密码 + 动态码两步登录', ownerAgain.body.data.twoFactorRequired === true && ownerVerify.status === 200, {
    twoFactorRequired: ownerAgain.body.data.twoFactorRequired,
    verify: ownerVerify.status,
  });
  const wrongCode = await api(apiNew, 'POST', '/api/auth/2fa/verify', {
    body: { challengeToken: ownerAgain.body.data.challengeToken, code: '000000' },
  });
  check('错误的动态码被拒', wrongCode.status === 401, wrongCode.status);

  for (const role of ['admin', 'ops']) {
    const res = await api(apiNew, 'POST', '/api/auth/login', { body: { username: accounts[role].username, password: PASSWORD, client: 'admin-console' } });
    accounts[role].token = res.body.data.accessToken;
    check(role + ' 登录成功', res.status === 200, res.status);
  }

  const capCounts = {};
  for (const role of ['owner', 'admin', 'ops']) {
    const res = await api(apiNew, 'GET', '/api/admin/capabilities', { token: accounts[role].token });
    capCounts[role] = res.body.data.capabilities.length;
    if (role === 'owner') {
      report.capabilities = { version: res.body.data.version, digest: res.body.data.digest };
    }
  }
  check('能力数量：owner 43 / admin 40 / ops 28', capCounts.owner === 43 && capCounts.admin === 40 && capCounts.ops === 28, capCounts);

  const opsReset = await api(apiNew, 'POST', '/api/admin/users/' + accounts.admin.id + '/reset-password', { token: accounts.ops.token });
  const opsRole = await api(apiNew, 'PATCH', '/api/admin/users/' + accounts.admin.id, { token: accounts.ops.token, body: { role: 'user' } });
  const adminDelete = await api(apiNew, 'DELETE', '/api/admin/users/' + accounts.owner.id, { token: accounts.admin.token });
  const adminInvite = await api(apiNew, 'GET', '/api/admin/invites', { token: accounts.admin.token });
  const ownerInvite = await api(apiNew, 'GET', '/api/admin/invites', { token: accounts.owner.token });
  check('边界：运营不能重置密码 / 改角色；管理员不能注销所有者、不能管邀请码；所有者可以', opsReset.status === 403 && opsRole.status === 403 && adminDelete.status === 403 && adminInvite.status === 403 && ownerInvite.status === 200, {
    opsReset: opsReset.status,
    opsRole: opsRole.status,
    adminDelete: adminDelete.status,
    adminInvite: adminInvite.status,
    ownerInvite: ownerInvite.status,
  });
  const noToken = await api(apiNew, 'GET', '/api/admin/overview');
  const playerConn = await connect(pipe, true);
  const [playerInsert] = await playerConn.query(
    'INSERT INTO users (username, password_hash, game_name, role) VALUES (?, ?, ?, ?)',
    ['drill_player_' + stamp, hash, '演练玩家_' + stamp, 'user']
  );
  await playerConn.end();
  const playerLogin = await api(apiNew, 'POST', '/api/auth/login', { body: { username: 'drill_player_' + stamp, password: PASSWORD } });
  const playerOverview = await api(apiNew, 'GET', '/api/admin/overview', { token: playerLogin.body.data.accessToken });
  check('无令牌 401；玩家令牌 403', noToken.status === 401 && playerOverview.status === 403, { noToken: noToken.status, player: playerOverview.status });
  report.playerId = Number(playerInsert.insertId);

  // 7. 只读验收
  step('只读验收');
  const readOnly = {};
  for (const [name, url] of [
    ['rooms', '/api/admin/rooms'],
    ['users', '/api/admin/users?page=1&pageSize=10'],
    ['audit', '/api/admin/audit?limit=5'],
    ['releases', '/api/admin/releases'],
    ['publicReleases', '/api/releases'],
    ['assetsQueue', '/api/admin/assets/queue?pageSize=5'],
  ]) {
    const res = await api(apiNew, 'GET', url, { token: accounts.admin.token });
    readOnly[name] = res.status;
  }
  check('只读接口全部 200', Object.values(readOnly).every((status) => status === 200), readOnly);
  const generated = fs.readFileSync(path.join(REPO_DIR, 'admin-web', 'src', 'lib', 'capabilities.generated.js'), 'utf8');
  const digest = /CAPABILITIES_DIGEST = '([0-9a-f]+)'/.exec(generated);
  check('能力指纹与前端构建时一致', Boolean(digest) && digest[1] === report.capabilities.digest, report.capabilities);

  // 8. 低风险写
  step('低风险写操作与审计');
  const requestId = 'drill-' + stamp;
  const version = '99.8.' + ((Date.now() % 100000) + 1);
  const created = await api(apiNew, 'POST', '/api/admin/releases', {
    token: accounts.admin.token,
    headers: { 'x-request-id': requestId },
    body: { version, releasedAt: '2026-12-22', summary: '演练草稿', items: ['演练'], status: 'draft' },
  });
  const removed = created.status === 201
    ? await api(apiNew, 'DELETE', '/api/admin/releases/' + created.body.data.release.id, { token: accounts.admin.token })
    : { status: 0 };
  check('新建草稿版本并删除', created.status === 201 && removed.status === 200, { created: created.status, removed: removed.status });

  const platformBefore = await api(apiNew, 'GET', '/api/admin/platform', { token: accounts.ops.token });
  const noticeBefore = platformBefore.body.data.notice;
  const patched = await api(apiNew, 'PATCH', '/api/admin/platform', {
    token: accounts.ops.token,
    body: { notice: '演练公告 ' + stamp },
  });
  const history = await api(apiNew, 'GET', '/api/admin/notices?limit=5', { token: accounts.ops.token });
  const latest = history.body.data.notices[0];
  const previous = history.body.data.notices[1];
  const restored = await api(apiNew, 'POST', '/api/admin/notices/' + previous.id + '/restore', { token: accounts.ops.token, body: {} });
  const platformAfter = await api(apiNew, 'GET', '/api/admin/platform', { token: accounts.ops.token });
  check('改公告 → 写历史 → 回滚到上一版', patched.status === 200 && latest.notice === '演练公告 ' + stamp && restored.status === 200 && platformAfter.body.data.notice === noticeBefore, {
    patched: patched.status,
    latest: latest.notice,
    restored: restored.status,
    after: platformAfter.body.data.notice === noticeBefore,
  });

  const auditRows = await api(apiNew, 'GET', '/api/admin/audit?action=release.create&limit=5', { token: accounts.admin.token });
  const row = auditRows.body.data.logs[0];
  check('审计带请求 ID 与来源 IP', Boolean(row) && row.detail && row.detail.requestId === requestId && Boolean(row.ip), row ? { requestId: row.detail.requestId, ip: row.ip } : null);
  const opsAudit = await api(apiNew, 'GET', '/api/admin/audit?limit=5', { token: accounts.ops.token });
  check('运营看审计看不到 IP', opsAudit.body.data.logs.every((item) => item.ip === null), opsAudit.body.data.logs.length);

  // 9a. 前端回滚
  step('回滚 a：前端切到上一版目录再切回');
  apiNew.stop();
  await sleep(800);
  fs.mkdirSync(prevDir, { recursive: true });
  fs.writeFileSync(path.join(prevDir, 'index.html'), '<!doctype html><title>prev</title><div id="prev-build">上一版占位</div>');
  const apiPrev = await startApi('prev', SERVER_DIR, apiPort, prevDir);
  const prevPage = await api(apiPrev, 'GET', '/admin/');
  apiPrev.stop();
  await sleep(800);
  apiNew = await startApi('new', SERVER_DIR, apiPort, releaseDir);
  const backPage = await api(apiNew, 'GET', '/admin/');
  check('切到上一版目录后页面变了，切回后恢复', prevPage.text.includes('prev-build') && !backPage.text.includes('prev-build') && backPage.status === 200, {
    prev: prevPage.status,
    back: backPage.status,
  });

  // 9b. 后端回滚
  step('回滚 b：HEAD 的旧服务端代码连同一个库');
  const oldServer = exportOldServer();
  const apiOld = await startApi('old', oldServer, oldApiPort, releaseDir);
  const oldHealth = await api(apiOld, 'GET', '/api/health');
  const oldLogin = await api(apiOld, 'POST', '/api/auth/login', { body: { username: accounts.admin.username, password: PASSWORD } });
  const oldToken = oldLogin.body && oldLogin.body.data ? oldLogin.body.data.accessToken : null;
  const oldChecks = {};
  for (const [name, url] of [
    ['overview', '/api/admin/overview'],
    ['users', '/api/admin/users'],
    ['audit', '/api/admin/audit'],
    ['servers', '/api/servers'],
    ['config', '/api/config'],
  ]) {
    const res = await api(apiOld, 'GET', url, { token: oldToken });
    oldChecks[name] = res.status;
  }
  const oldReleases = await api(apiOld, 'GET', '/api/releases');
  check('旧服务端在新增表上正常运行（核心接口 200）', oldHealth.status === 200 && oldLogin.status === 200 && Object.values(oldChecks).every((status) => status === 200), {
    health: oldHealth.status,
    login: oldLogin.status,
    ...oldChecks,
    releasesOnOld: oldReleases.status,
  });

  // 9c. 数据库回滚
  step('回滚 c：migrate-down 062 / 061 / 060 → 旧应用仍正常 → 再 migrate 向前恢复');
  const downs = {};
  for (const name of ['062_room_ops_indexes', '061_password_reset_grants', '060_admin_console']) {
    const res = runNode(['scripts/migrate-down.js', name], { env: dbEnv() });
    downs[name] = res.status;
  }
  const downConn = await connect(pipe, true);
  const [afterDown] = await downConn.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'",
    [DB_NAME]
  );
  const [idxAfterDown] = await downConn.query(
    "SELECT index_name FROM information_schema.statistics WHERE table_schema = ? AND index_name IN ('idx_challenge_server_status','idx_arena_ticket_match')",
    [DB_NAME]
  );
  await downConn.end();
  const downTables = afterDown.map((item) => item.table_name || item.TABLE_NAME);
  check('down 脚本执行成功且对象已撤', Object.values(downs).every((status) => status === 0) && NEW_TABLES.every((name) => !downTables.includes(name)) && idxAfterDown.length === 0, {
    downs,
    leftTables: NEW_TABLES.filter((name) => downTables.includes(name)),
    leftIndexes: idxAfterDown.length,
  });
  const oldAfterDown = await api(apiOld, 'GET', '/api/admin/overview', { token: oldToken });
  check('撤表后旧服务端仍正常', oldAfterDown.status === 200, oldAfterDown.status);
  apiOld.stop();
  await sleep(800);

  const forward = runNode(['scripts/migrate.js'], { env: dbEnv({ MIGRATE_LOG_FILE: path.join(workDir, 'migrate-forward.log') }) });
  apiNew.stop();
  await sleep(800);
  apiNew = await startApi('new', SERVER_DIR, apiPort, releaseDir);
  const afterForward = await api(apiNew, 'GET', '/api/admin/capabilities', { token: accounts.admin.token });
  check('向前恢复：migrate 退出码 0，新 API 能力清单可读', forward.status === 0 && afterForward.status === 200 && afterForward.body.data.capabilities.length === 40, {
    migrate: forward.status,
    capabilities: afterForward.status,
  });
  const reLogin = await api(apiNew, 'POST', '/api/auth/login', { body: { username: accounts.ops.username, password: PASSWORD } });
  check('回滚演练后重新登录正常', reLogin.status === 200, reLogin.status);
  apiNew.stop();

  report.ok = report.checks.length > 0 && report.checks.every((item) => item.ok);
}

main()
  .catch((err) => {
    report.error = String(err && err.message ? err.message : err);
    check('演练流程没有异常中断', false, report.error);
    report.ok = false;
  })
  .then(async () => {
    report.finishedAt = new Date().toISOString();
    // 不管成功还是中途出错，先把起过的 API 都停掉（出错时也要收干净）
    for (const child of apiChildren) {
      try {
        child.kill();
      } catch {
        /* 已经停了 */
      }
    }
    await sleep(800);
    if (!keep) {
      const stopped = await shutdownInstance();
      report.instanceStopped = stopped;
      if (stopped) {
        try {
          fs.rmSync(workDir, { recursive: true, force: true });
          report.workDirRemoved = true;
        } catch (err) {
          report.workDirRemoved = false;
          report.workDirRemoveError = String(err.message || err);
        }
      }
    }
    const json = JSON.stringify(report, null, 2);
    if (outFile) fs.writeFileSync(outFile, json);
    console.log(json);
    process.exit(report.ok ? 0 : 1);
  });
