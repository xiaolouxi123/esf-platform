#!/usr/bin/env node
'use strict';

/**
 * 迁移演练（本地 / 预生产用；不碰生产库）。
 *
 *   fresh      全新空库 → 跑完整迁移链（不移动、不跳过任何迁移文件）
 *   upgrade    存量副本 → 升级到当前代码（副本来自 --dump 文件，或从 --source-pipe 指向的实例 dump）
 *   idempotent 同一库连续跑两次 migrate，结构与数据都不变
 *   restore    migrate 之后 dump → 删库 → 恢复 → 逐表 CHECKSUM 一致
 *
 * 每个场景都起一个临时 MySQL 实例（独立 datadir、独立端口与命名管道），跑完即停即删。
 * 库名固定 esf_platform：sql/001…047 里写死了 USE esf_platform，换库名会让迁移写进另一个库
 * （migrate.js 已拒绝非 esf_platform 的 DB_NAME）。
 *
 * 用法：
 *   node scripts/verify-migrations.cjs --scenario fresh
 *   node scripts/verify-migrations.cjs --scenario upgrade --dump D:\backup\esf_platform.sql
 *   node scripts/verify-migrations.cjs --scenario idempotent
 *   node scripts/verify-migrations.cjs --scenario restore
 *   公共参数：--port 3309  --pipe ESFMigDrill3309  --out report.json  --keep（保留临时实例）
 *             --source-pipe ESFDevMySQL3308（upgrade 没给 --dump 时从哪个实例 dump）
 *
 * 退出码：0 = 全部检查通过；1 = 有检查没过或 migrate 失败。
 */

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const mysql = require('mysql2/promise');

const SERVER_DIR = path.resolve(__dirname, '..');
const MYSQL_BASE = process.env.MYSQL_BASE || 'C:\\Program Files\\MySQL\\MySQL Server 8.0';
const BIN = path.join(MYSQL_BASE, 'bin');
const MYSQLD = path.join(BIN, 'mysqld.exe');
const MYSQL = path.join(BIN, 'mysql.exe');
const MYSQLDUMP = path.join(BIN, 'mysqldump.exe');
const MYSQLADMIN = path.join(BIN, 'mysqladmin.exe');
const DB_NAME = 'esf_platform';
const PIPE_PREFIX = '\\\\.\\pipe\\';

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1) return fallback;
  const next = process.argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

const scenario = String(arg('scenario', 'fresh'));
const port = Number(arg('port', 3309));
const pipe = String(arg('pipe', 'ESFMigDrill' + port));
const keep = Boolean(arg('keep', false));
const outFile = String(arg('out', '') || '');
const dumpFile = String(arg('dump', '') || '');
const sourcePipe = String(arg('source-pipe', 'ESFDevMySQL3308'));
const workDir = path.join(SERVER_DIR, '.devdb', 'mig-drill', scenario + '-' + Date.now());
const dataDir = path.join(workDir, 'data');
const errLog = path.join(workDir, 'mysqld.err');
const pidFile = path.join(workDir, 'mysqld.pid');

const report = {
  scenario,
  startedAt: new Date().toISOString(),
  port,
  pipe,
  workDir,
  steps: [],
  checks: [],
  migrate: [],
  snapshots: {},
  ok: false,
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function step(text) {
  report.steps.push(text);
  console.log('[drill] ' + text);
}

function check(name, ok, detail) {
  report.checks.push({ name, ok: Boolean(ok), detail: detail === undefined ? null : detail });
  console.log('[drill] ' + (ok ? '✔ ' : '✖ ') + name + (detail === undefined ? '' : '  ' + JSON.stringify(detail)));
}

function initInstance() {
  fs.mkdirSync(workDir, { recursive: true });
  const r = spawnSync(
    MYSQLD,
    ['--no-defaults', '--initialize-insecure', '--basedir=' + MYSQL_BASE, '--datadir=' + dataDir],
    { stdio: 'pipe', windowsHide: true }
  );
  if (r.status !== 0) {
    throw new Error('临时实例初始化失败：' + String(r.stderr || r.stdout || '').slice(-800));
  }
}

function startInstance() {
  const child = spawn(
    MYSQLD,
    [
      '--no-defaults',
      '--basedir=' + MYSQL_BASE,
      '--datadir=' + dataDir,
      '--port=' + port,
      '--bind-address=127.0.0.1',
      '--mysqlx=OFF',
      '--skip-name-resolve',
      '--enable-named-pipe',
      '--socket=' + pipe,
      '--character-set-server=utf8mb4',
      '--collation-server=utf8mb4_0900_ai_ci',
      '--log-error=' + errLog,
      '--pid-file=' + pidFile,
    ],
    { detached: true, stdio: 'ignore', windowsHide: true }
  );
  child.unref();
  return child;
}

async function connect(pipeName, withDb) {
  const options = { user: 'root', password: '', socketPath: PIPE_PREFIX + pipeName, connectTimeout: 5000, charset: 'utf8mb4' };
  if (withDb) options.database = DB_NAME;
  return mysql.createConnection(options);
}

async function waitReady(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  for (;;) {
    try {
      const conn = await connect(pipe, false);
      await conn.query('SELECT 1');
      await conn.end();
      return;
    } catch (err) {
      lastError = err;
      if (Date.now() > deadline) throw new Error('临时实例没起来：' + lastError.message);
      await sleep(500);
    }
  }
}

function runMigrate(label) {
  const logPath = path.join(workDir, 'migrate-' + label + '.log');
  const env = Object.assign({}, process.env, {
    DB_HOST: '127.0.0.1',
    DB_PORT: String(port),
    DB_NAME,
    DB_ROOT_USER: 'root',
    DB_ROOT_PASSWORD: '',
    DB_ROOT_SOCKET: pipe,
    MIGRATE_LOG_FILE: logPath,
  });
  const r = spawnSync(process.execPath, [path.join('scripts', 'migrate.js')], {
    cwd: SERVER_DIR,
    env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  const text = String(r.stdout || '') + String(r.stderr || '');
  const entry = { label, exitCode: r.status, log: logPath, tail: text.slice(-1500) };
  report.migrate.push(entry);
  return entry;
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
  if (r.status !== 0) {
    throw new Error('dump 失败（' + pipeName + '）：' + String(r.stderr || '').slice(-800));
  }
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
  if (r.status !== 0) {
    throw new Error('恢复失败：' + String(r.stderr || '').slice(-800));
  }
}

async function snapshot(label) {
  const conn = await connect(pipe, true);
  try {
    const [tables] = await conn.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE' ORDER BY table_name",
      [DB_NAME]
    );
    const [views] = await conn.query(
      'SELECT table_name FROM information_schema.views WHERE table_schema = ? ORDER BY table_name',
      [DB_NAME]
    );
    const [routines] = await conn.query(
      "SELECT routine_name FROM information_schema.routines WHERE routine_schema = ? AND routine_type = 'PROCEDURE' ORDER BY routine_name",
      [DB_NAME]
    );
    // MySQL 8 的 information_schema 列名是大写（TABLE_NAME），不同版本/驱动返回不一致，两种都认。
    const names = tables.map((row) => row.table_name || row.TABLE_NAME);
    const counts = {};
    for (const name of names) {
      const [rows] = await conn.query('SELECT COUNT(*) AS c FROM \`' + name + '\`');
      counts[name] = Number(rows[0].c);
    }
    let registered = [];
    if (names.indexOf('schema_migrations') >= 0) {
      const [rows] = await conn.query('SELECT filename FROM schema_migrations ORDER BY filename');
      registered = rows.map((row) => row.filename);
    }
    const checksums = {};
    for (const name of names) {
      const [rows] = await conn.query('CHECKSUM TABLE \`' + name + '\`');
      checksums[name] = rows[0] ? Number(rows[0].Checksum) : null;
    }
    const [grants] = await conn.query("SHOW GRANTS FOR 'esf_amxx'@'127.0.0.1'").catch(() => [[]]);
    const snap = {
      tables: names,
      tableCount: names.length,
      views: views.map((row) => row.table_name || row.TABLE_NAME),
      routines: routines.map((row) => row.routine_name || row.ROUTINE_NAME),
      counts,
      checksums,
      registered,
      registeredCount: registered.length,
      lastMigration: registered.length ? registered[registered.length - 1] : null,
      amxxGrantCount: grants.length,
    };
    report.snapshots[label] = snap;
    return snap;
  } finally {
    await conn.end();
  }
}

function diffCounts(before, after, ignore) {
  const changed = [];
  const skip = ignore || [];
  const keys = Object.keys(before.counts).filter((key) => skip.indexOf(key) < 0);
  for (const key of keys) {
    if (after.counts[key] === undefined) changed.push({ table: key, before: before.counts[key], after: null });
    else if (before.counts[key] !== after.counts[key]) changed.push({ table: key, before: before.counts[key], after: after.counts[key] });
  }
  return changed;
}

function diffChecksums(a, b) {
  const changed = [];
  const keys = Object.keys(a.checksums);
  for (const key of keys) {
    if (b.checksums[key] === undefined) changed.push({ table: key, before: a.checksums[key], after: null });
    else if (a.checksums[key] !== b.checksums[key]) changed.push({ table: key, before: a.checksums[key], after: b.checksums[key] });
  }
  return changed;
}

async function createDatabase() {
  const conn = await connect(pipe, false);
  try {
    await conn.query(
      'CREATE DATABASE IF NOT EXISTS \`' + DB_NAME + '\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'
    );
  } finally {
    await conn.end();
  }
}

async function dropDatabase() {
  const conn = await connect(pipe, false);
  try {
    await conn.query('DROP DATABASE IF EXISTS \`' + DB_NAME + '\`');
  } finally {
    await conn.end();
  }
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

async function main() {
  if (!['fresh', 'upgrade', 'idempotent', 'restore'].includes(scenario)) {
    throw new Error('未知场景：' + scenario + '（fresh / upgrade / idempotent / restore）');
  }
  if (!fs.existsSync(MYSQLD)) throw new Error('找不到 mysqld：' + MYSQLD + '（用 MYSQL_BASE 指到 MySQL 安装目录）');

  step('初始化临时实例 ' + dataDir);
  initInstance();
  step('启动临时实例 127.0.0.1:' + port + '（命名管道 ' + pipe + '）');
  startInstance();
  await waitReady(90000);

  if (scenario === 'fresh') {
    const first = runMigrate('fresh-1');
    check('全新空库：migrate 退出码为 0', first.exitCode === 0, { exitCode: first.exitCode, tail: first.exitCode === 0 ? undefined : first.tail });
    if (first.exitCode !== 0) throw new Error('migrate 失败，停止后续检查');
    const snap = await snapshot('fresh');
    check('登记的迁移数等于 sql 目录里的文件数', snap.registeredCount === fs.readdirSync(path.join(SERVER_DIR, 'sql')).filter((f) => f.endsWith('.sql')).length, {
      registered: snap.registeredCount,
      files: fs.readdirSync(path.join(SERVER_DIR, 'sql')).filter((f) => f.endsWith('.sql')).length,
    });
    check('核心表都在', ['users', 'servers', 'ranked_matches', 'arena_tickets', 'audit_logs', 'schema_migrations'].every((t) => snap.tables.indexOf(t) >= 0), {
      missing: ['users', 'servers', 'ranked_matches', 'arena_tickets', 'audit_logs', 'schema_migrations'].filter((t) => snap.tables.indexOf(t) < 0),
    });
    check('结算存储过程已建', snap.routines.indexOf('settle_ranked_match') >= 0, snap.routines);
    check('esf_amxx 授权已签', snap.amxxGrantCount > 0, { grants: snap.amxxGrantCount });
  }

  if (scenario === 'upgrade') {
    let source = dumpFile;
    if (!source) {
      source = path.join(workDir, 'source.sql');
      const size = dumpFrom(sourcePipe, source);
      step('从 ' + sourcePipe + ' dump 存量库：' + size + ' 字节');
    } else {
      step('使用给定 dump：' + source);
    }
    await createDatabase();
    restoreInto(source);
    const before = await snapshot('before');
    const first = runMigrate('upgrade-1');
    check('存量副本：migrate 退出码为 0', first.exitCode === 0, { exitCode: first.exitCode, tail: first.exitCode === 0 ? undefined : first.tail });
    if (first.exitCode !== 0) throw new Error('migrate 失败，停止后续检查');
    const after = await snapshot('after');
    // schema_migrations 会多一行（新迁移登记），不算数据变化。
    const changed = diffCounts(before, after, ['schema_migrations']);
    check('升级前后各表行数不变（迁移只新增对象）', changed.length === 0, changed);
    const added = after.tables.filter((t) => before.tables.indexOf(t) < 0);
    check('升级后没有丢表', before.tables.every((t) => after.tables.indexOf(t) >= 0), before.tables.filter((t) => after.tables.indexOf(t) < 0));
    check('新迁移已登记', after.registeredCount > before.registeredCount, { before: before.registeredCount, after: after.registeredCount, added });
    check('结算存储过程已重建', after.routines.indexOf('settle_ranked_match') >= 0, after.routines);
  }

  if (scenario === 'idempotent') {
    const first = runMigrate('idem-1');
    check('第一次 migrate 退出码为 0', first.exitCode === 0, { exitCode: first.exitCode, tail: first.exitCode === 0 ? undefined : first.tail });
    if (first.exitCode !== 0) throw new Error('migrate 失败，停止后续检查');
    const before = await snapshot('after-first');
    const second = runMigrate('idem-2');
    check('第二次 migrate 退出码为 0', second.exitCode === 0, { exitCode: second.exitCode, tail: second.exitCode === 0 ? undefined : second.tail });
    const after = await snapshot('after-second');
    check('两次之间表结构不变', JSON.stringify(before.tables) === JSON.stringify(after.tables), {
      added: after.tables.filter((t) => before.tables.indexOf(t) < 0),
      removed: before.tables.filter((t) => after.tables.indexOf(t) < 0),
    });
    check('两次之间各表 CHECKSUM 不变', diffChecksums(before, after).length === 0, diffChecksums(before, after));
  }

  if (scenario === 'restore') {
    const first = runMigrate('restore-1');
    check('migrate 退出码为 0', first.exitCode === 0, { exitCode: first.exitCode, tail: first.exitCode === 0 ? undefined : first.tail });
    if (first.exitCode !== 0) throw new Error('migrate 失败，停止后续检查');
    const before = await snapshot('before-dump');
    const backup = path.join(workDir, 'backup.sql');
    const size = dumpFrom(pipe, backup);
    step('备份完成：' + size + ' 字节');
    await dropDatabase();
    const conn = await connect(pipe, false);
    const [gone] = await conn.query(
      'SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema = ?',
      [DB_NAME]
    );
    await conn.end();
    check('删库后对象数为 0', Number(gone[0].c) === 0, { tables: Number(gone[0].c) });
    await createDatabase();
    restoreInto(backup);
    const after = await snapshot('after-restore');
    check('恢复后表清单一致', JSON.stringify(before.tables) === JSON.stringify(after.tables), {
      added: after.tables.filter((t) => before.tables.indexOf(t) < 0),
      removed: before.tables.filter((t) => after.tables.indexOf(t) < 0),
    });
    check('恢复后逐表 CHECKSUM 一致', diffChecksums(before, after).length === 0, diffChecksums(before, after));
    check('恢复后存储过程齐全', before.routines.every((r) => after.routines.indexOf(r) >= 0), after.routines);
  }

  report.ok = report.checks.length > 0 && report.checks.every((c) => c.ok);
}

main()
  .catch((err) => {
    report.error = String(err && err.message ? err.message : err);
    check('演练流程没有异常中断', false, report.error);
    report.ok = false;
  })
  .then(async () => {
    report.finishedAt = new Date().toISOString();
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
    } else {
      report.instanceStopped = false;
    }
    const json = JSON.stringify(report, null, 2);
    if (outFile) fs.writeFileSync(outFile, json);
    console.log(json);
    process.exit(report.ok ? 0 : 1);
  });
