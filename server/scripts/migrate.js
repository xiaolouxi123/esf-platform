#!/usr/bin/env node
'use strict';

/**
 * 建库 + 建表 + 建账号权限。幂等，可以反复跑。
 *
 * 用 root 连接（开发实例是空密码），执行 sql/*.sql，
 * 然后创建两个账号：
 *   esf_app   —— 应用账号，拥有 esf_platform 的全部权限
 *   esf_amxx  —— 游戏服务器账号，只能读白名单视图、消费 token、写在线时长
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const env = require('../src/env');

const SQL_DIR = path.join(__dirname, '..', 'sql');
const ARGS = new Set(process.argv.slice(2));
const FORCE = ARGS.has('--force');
const BASELINE = ARGS.has('--baseline');

function log(...args) {
  console.log('[migrate]', ...args);
}

/**
 * ------------------------------------------------------------------
 * 日志落盘：脚本自己写一份 UTF-8（无 BOM）日志
 * ------------------------------------------------------------------
 *
 * 217 上跑 migrate 是 PowerShell 5.1 重定向：
 *   & node scripts\migrate.js *> C:\esf\logs\server-bundle-migrate.log
 * 那里叠了两层转码：
 *   1) Node 往 stdout 写的是 UTF-8 字节，PowerShell 按自己那份 ANSI 代码页
 *      （936/GBK）去解，解不出来的字节变成 U+FFFD（显示出来就是 ?）。于是
 *      「完成：36 张表，7 台服务器」会变成「…锛?36 …锛?7 …」——
 *      数字本身没坏，是它前面的全角标点被解成了 ?。
 *   2) `*>` 默认把文件写成 UTF-16LE，乱码被二次编码，肉眼彻底没法看。
 *
 * 这里直接截获 stdout/stderr 的原始字节，按 UTF-8 追加到日志文件，
 * 不经过 PowerShell 的转码。控制台输出保持原样，迁移逻辑一行不动。
 *
 * 日志位置：MIGRATE_LOG_FILE > 已存在的 C:\esf\logs > <server>\logs，
 * 文件名固定 migrate.log。落盘失败只告警，不影响迁移本身。
 */
let logFile = null;

function logFileCandidates() {
  const override = (process.env.MIGRATE_LOG_FILE || '').trim();
  if (override) return [path.resolve(override)];
  const list = [];
  const deployLogDir = 'C:\\esf\\logs';
  if (fs.existsSync(deployLogDir)) list.push(path.join(deployLogDir, 'migrate.log'));
  list.push(path.join(__dirname, '..', 'logs', 'migrate.log'));
  return list;
}

function openLogFile() {
  const header = [
    '# esf migrate 日志（UTF-8，无 BOM）',
    `# 开始时间: ${new Date().toISOString()}`,
    `# 工作目录: ${process.cwd()}`,
    `# Node: ${process.version}`,
    `# 参数: ${process.argv.slice(2).join(' ') || '(无)'}`,
    '',
    '',
  ].join('\n');
  for (const file of logFileCandidates()) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, header, 'utf8');
      logFile = file;
      return true;
    } catch (err) {
      // 换下一个候选路径（目录不存在或没权限）
    }
  }
  return false;
}

function appendLogFile(chunk, encoding) {
  if (!logFile) return;
  try {
    const enc = typeof encoding === 'string' && Buffer.isEncoding(encoding) ? encoding : 'utf8';
    fs.appendFileSync(logFile, Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), enc));
  } catch (err) {
    logFile = null;
  }
}

function hookStream(stream) {
  const original = stream.write.bind(stream);
  stream.write = (chunk, encoding, callback) => {
    appendLogFile(chunk, encoding);
    return original(chunk, encoding, callback);
  };
}

function startLogFile() {
  const ok = openLogFile();
  hookStream(process.stdout);
  hookStream(process.stderr);
  if (ok) {
    log(`日志文件: ${logFile}`);
  } else {
    console.error('[migrate] 日志文件不可写，本次不落盘（控制台输出不受影响）');
  }
}

startLogFile();

/**
 * ------------------------------------------------------------------
 * baseline 核对：从迁移文件文本推导它「应该产出」的对象
 * ------------------------------------------------------------------
 *
 * 为什么要这层：老 baseline 只登记不执行，库里「登记了但对象没建」的坏状态
 * 会被永久跳过，之后再也不会有人发现。这里改成核对式——
 *   对象齐全     -> 登记
 *   有缺失       -> 执行该文件（迁移文件本身是幂等的）再登记
 *   推不出对象   -> 不登记，报错中止，要求人工确认
 *
 * 可核对的对象：表 / 视图 / 存储过程 / ALTER TABLE ADD COLUMN 的列 /
 * ALTER TABLE ADD [UNIQUE] KEY|INDEX 的索引（053 起的新迁移要靠它核对）。
 */

const OBJECT_TABLE = 'table';
const OBJECT_VIEW = 'view';
const OBJECT_ROUTINE = 'routine';
const OBJECT_COLUMN = 'column';
const OBJECT_INDEX = 'index';
const OBJECT_CONSTRAINT = 'constraint';

const OBJECT_LABELS = {
  [OBJECT_TABLE]: '表',
  [OBJECT_VIEW]: '视图',
  [OBJECT_ROUTINE]: '存储过程',
  [OBJECT_COLUMN]: '列',
  [OBJECT_INDEX]: '索引',
  [OBJECT_CONSTRAINT]: '外键约束',
};

// ADD 后面必须跟类型才算「加列」，否则 ADD CONSTRAINT / ADD KEY 会被误判成列
const COLUMN_TYPES = [
  'BIGINT', 'INT', 'INTEGER', 'TINYINT', 'SMALLINT', 'MEDIUMINT',
  'DECIMAL', 'NUMERIC', 'FLOAT', 'DOUBLE', 'BIT',
  'CHAR', 'VARCHAR', 'BINARY', 'VARBINARY',
  'TINYBLOB', 'BLOB', 'MEDIUMBLOB', 'LONGBLOB',
  'TINYTEXT', 'TEXT', 'MEDIUMTEXT', 'LONGTEXT',
  'ENUM', 'SET', 'JSON',
  'DATE', 'DATETIME', 'TIMESTAMP', 'TIME', 'YEAR',
];

/**
 * 去掉注释（-- / # / \/* *\/），但保留字符串字面量里的内容。
 * 050 / 052 / 053 把 DDL 写在 SET @sql := '...' 字符串里，
 * 字符串不能被当成注释吃掉，所以要按引号状态扫描。
 */
function stripSqlComments(sql) {
  let out = '';
  let i = 0;
  let quote = null; // 当前所在字符串的引号字符
  while (i < sql.length) {
    const ch = sql[i];
    if (quote) {
      out += ch;
      if (ch === '\\' && quote !== '`') {
        out += sql[i + 1] || '';
        i += 2;
        continue;
      }
      if (ch === quote) {
        if (sql[i + 1] === quote) {
          out += sql[i + 1]; // SQL 里的转义引号 ''
          i += 2;
          continue;
        }
        quote = null;
      }
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if ((ch === '-' && sql[i + 1] === '-') || ch === '#') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * 文件里还有没有可执行语句。
 * 038 / 041 / 043 只写了说明（内容由 scripts/migrate.js 负责），
 * 这种文件没有可核对的对象，但也确实没有东西需要执行——直接登记即可。
 */
function hasExecutableStatement(sql) {
  let text = stripSqlComments(sql);
  text = text.replace(/\bUSE\s+[A-Za-z0-9_$`]+/gi, '');
  text = text.replace(/[;#]/g, '');
  return text.trim().length > 0;
}

// 列定义里，类型后面可能跟这些修饰词；碰到就算类型结束
const TYPE_STOP_WORDS = [
  'NOT NULL',
  'NULL',
  'DEFAULT',
  'AUTO_INCREMENT',
  'COMMENT',
  'COLLATE',
  'CHARACTER SET',
  'UNIQUE',
  'PRIMARY',
  'KEY',
  'REFERENCES',
  'GENERATED',
  'STORED',
  'VIRTUAL',
  'CHECK',
  'FIRST',
  'AFTER',
];

/**
 * 从「列名后面剩下的部分」里截出声明的类型。
 * 引号里的内容不当作修饰词（ENUM('a','b not null') 也得原样保留）。
 */
function takeDeclaredType(rest) {
  const stopRe = new RegExp('\\b(?:' + TYPE_STOP_WORDS.join('|') + ')\\b', 'i');
  let quote = null;
  let depth = 0;
  let i = 0;
  while (i < rest.length) {
    const ch = rest[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === '(') {
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === ')') {
      depth -= 1;
      i += 1;
      continue;
    }
    if (depth === 0 && /\s/.test(ch)) {
      // 空白之后如果跟的是修饰词，类型就在这里结束
      let k = i;
      while (k < rest.length && /\s/.test(rest[k])) k += 1;
      const m = stopRe.exec(rest.slice(k));
      if (m && m.index === 0) return rest.slice(0, i).trim();
    }
    i += 1;
  }
  return rest.trim();
}

/**
 * 解析 ENUM('a','b') 的取值列表；不是 ENUM 返回 null。
 */
function parseEnumValues(type) {
  const text = String(type || '').trim();
  if (!/^enum\s*\(/i.test(text)) return null;
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open === -1 || close <= open) return null;
  const body = text.slice(open + 1, close);
  const values = [];
  let quote = null;
  let cur = '';
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quote) {
      if (ch === '\\') {
        cur += body[i + 1] === undefined ? '' : body[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) {
        values.push(cur);
        cur = '';
        quote = null;
        continue;
      }
      cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur = '';
      continue;
    }
  }
  return values;
}

/**
 * 声明的类型和库里的实际类型是否「这条迁移的效果已经在」。
 *
 * ENUM 用包含关系：迁移的意图是至少包含这些取值。
 * 后面别的迁移把枚举扩宽了，不算这条迁移没生效（更不该反过来改窄）。
 */
function typeMatches(declared, actual) {
  const declaredValues = parseEnumValues(declared);
  const actualValues = parseEnumValues(actual);
  if (declaredValues) {
    if (!actualValues) return false;
    return declaredValues.every((value) => actualValues.includes(value));
  }
  if (actualValues) return false;
  const norm = (s) => String(s).toLowerCase().replace(/\s+/g, '');
  return norm(declared) === norm(actual);
}

/**
 * 从迁移文件文本推导它应该产出的对象列表。
 * 返回 [{ kind, name, table }]，table 只对列/索引有意义。
 */
function deriveExpectedObjects(sql) {
  const text = stripSqlComments(sql);
  const objects = [];
  const seen = new Set();

  const push = (kind, name, table, extra) => {
    if (!name) return;
    const key = `${kind}|${table || ''}|${name}`;
    if (seen.has(key)) {
      // 同一个列既被 ADD 又被 MODIFY 过：保留更严格的那条（带类型声明的）。
      const exist = objects.find((o) => `${o.kind}|${o.table || ''}|${o.name}` === key);
      if (exist && !exist.type && extra && extra.type) exist.type = extra.type;
      return;
    }
    seen.add(key);
    objects.push({ kind, name, table: table || null, ...(extra || {}) });
  };

  const tableRe = /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([A-Za-z0-9_$]+)`?/gi;
  for (const m of text.matchAll(tableRe)) push(OBJECT_TABLE, m[1]);

  const viewRe =
    /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:ALGORITHM\s*=\s*\w+\s+)?(?:DEFINER\s*=\s*\S+\s+)?VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([A-Za-z0-9_$]+)`?/gi;
  for (const m of text.matchAll(viewRe)) push(OBJECT_VIEW, m[1]);

  const routineRe =
    /\bCREATE\s+(?:DEFINER\s*=\s*\S+\s+)?PROCEDURE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?([A-Za-z0-9_$]+)`?/gi;
  for (const m of text.matchAll(routineRe)) push(OBJECT_ROUTINE, m[1]);

  const alterRe = /\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?`?([A-Za-z0-9_$]+)`?/gi;
  // \x60 就是反引号：正则里要匹配反引号包起来的标识符，
  // 但它不能出现在模板字符串里（会把模板串提前结束）。
  const columnRe = new RegExp(
    '\\bADD\\s+(?:COLUMN\\s+)?\\x60?([A-Za-z0-9_$]+)\\x60?\\s+(?:' +
      COLUMN_TYPES.join('|') +
      ')\\b',
    'gi'
  );
  const indexRe = /\bADD\s+(?:UNIQUE\s+)?(?:KEY|INDEX)\s+`?([A-Za-z0-9_$]+)`?/gi;
  const constraintRe =
    /\bADD\s+CONSTRAINT\s+`?([A-Za-z0-9_$]+)`?\s+FOREIGN\s+KEY\b/gi;
  const modifyRe =
    /\bMODIFY\s+(?:COLUMN\s+)?`?([A-Za-z0-9_$]+)`?\s+([\s\S]+)/gi;
  const changeRe =
    /\bCHANGE\s+(?:COLUMN\s+)?`?([A-Za-z0-9_$]+)`?\s+`?([A-Za-z0-9_$]+)`?\s+([\s\S]+)/gi;
  for (const m of text.matchAll(alterRe)) {
    const table = m[1];
    // 只看这条 ALTER 语句本身（到分号为止；字符串里的内容原样保留）
    const rest = text.slice(m.index + m[0].length);
    const semi = rest.indexOf(';');
    const stmt = semi === -1 ? rest : rest.slice(0, semi);
    for (const c of stmt.matchAll(columnRe)) push(OBJECT_COLUMN, c[1], table);
    for (const i of stmt.matchAll(indexRe)) push(OBJECT_INDEX, i[1], table);
    for (const k of stmt.matchAll(constraintRe)) push(OBJECT_CONSTRAINT, k[1], table);
    // MODIFY / CHANGE 会改列的类型，光看「列在不在」不够：
    // 类型没改到就等于这条迁移没生效（例如 ENUM 少一个取值）。
    for (const d of stmt.matchAll(modifyRe)) {
      push(OBJECT_COLUMN, d[1], table, { type: takeDeclaredType(d[2]) });
    }
    for (const d of stmt.matchAll(changeRe)) {
      push(OBJECT_COLUMN, d[2], table, { type: takeDeclaredType(d[3]) });
    }
  }

  return objects;
}

function formatObject(obj) {
  const label = OBJECT_LABELS[obj.kind] || obj.kind;
  return obj.table ? `${label} ${obj.table}.${obj.name}` : `${label} ${obj.name}`;
}

/**
 * 对象在库里到底存不存在。全部走 information_schema，不猜。
 *
 * 返回三态：
 *   'exists'  在
 *   'missing' 不在（该建没建）
 *   'skipped' 没法判断（列/索引挂在的表本身都不在，
 *              这个对象随表一起建，先不计入缺失）
 */
async function objectStatus(conn, obj) {
  if (obj.kind === OBJECT_TABLE) {
    const [rows] = await conn.query(
      `SELECT 1 FROM information_schema.tables
        WHERE table_schema = ? AND table_name = ? AND table_type = 'BASE TABLE' LIMIT 1`,
      [env.db.name, obj.name]
    );
    return rows.length > 0 ? 'exists' : 'missing';
  }
  if (obj.kind === OBJECT_VIEW) {
    const [rows] = await conn.query(
      `SELECT 1 FROM information_schema.views
        WHERE table_schema = ? AND table_name = ? LIMIT 1`,
      [env.db.name, obj.name]
    );
    return rows.length > 0 ? 'exists' : 'missing';
  }
  if (obj.kind === OBJECT_ROUTINE) {
    const [rows] = await conn.query(
      `SELECT 1 FROM information_schema.routines
        WHERE routine_schema = ? AND routine_name = ? AND routine_type = 'PROCEDURE' LIMIT 1`,
      [env.db.name, obj.name]
    );
    return rows.length > 0 ? 'exists' : 'missing';
  }
  // 列 / 索引：宿主表都不在时，这个对象随表一起建，算「暂时没法判断」
  const [tableRows] = await conn.query(
    `SELECT 1 FROM information_schema.tables
      WHERE table_schema = ? AND table_name = ? LIMIT 1`,
    [env.db.name, obj.table]
  );
  if (tableRows.length === 0) return 'skipped';
  if (obj.kind === OBJECT_COLUMN) {
    const [rows] = await conn.query(
      // information_schema 的字段名默认是大写，必须显式取别名
      `SELECT column_type AS declared_column_type FROM information_schema.columns
        WHERE table_schema = ? AND table_name = ? AND column_name = ? LIMIT 1`,
      [env.db.name, obj.table, obj.name]
    );
    if (rows.length === 0) return 'missing';
    // 声明了类型就连类型一起核对：列在但类型没改到，等于这条迁移没生效
    if (obj.type && !typeMatches(obj.type, rows[0].declared_column_type)) return 'missing';
    return 'exists';
  }
  if (obj.kind === OBJECT_INDEX) {
    const [rows] = await conn.query(
      `SELECT 1 FROM information_schema.statistics
        WHERE table_schema = ? AND table_name = ? AND index_name = ? LIMIT 1`,
      [env.db.name, obj.table, obj.name]
    );
    return rows.length > 0 ? 'exists' : 'missing';
  }
  if (obj.kind === OBJECT_CONSTRAINT) {
    const [rows] = await conn.query(
      `SELECT 1 FROM information_schema.table_constraints
        WHERE constraint_schema = ? AND table_name = ? AND constraint_name = ?
          AND constraint_type = 'FOREIGN KEY' LIMIT 1`,
      [env.db.name, obj.table, obj.name]
    );
    return rows.length > 0 ? 'exists' : 'missing';
  }
  return 'missing';
}

/**
 * 执行一个迁移文件。DELIMITER 是 mysql 客户端的指令，驱动不接受；
 * 存储过程本身可以用分号。
 */
async function executeSqlFile(conn, raw) {
  let sql = raw;
  if (/^\s*DELIMITER\b/im.test(sql)) {
    sql = sql
      .split(/\r?\n/)
      .filter((line) => !/^\s*DELIMITER\b/i.test(line))
      .map((line) => line.replace(/\$\$\s*$/, ''))
      .join('\n');
  }
  await conn.query(sql);
}

async function recordMigration(conn, file, checksum, touchAppliedAt) {
  await conn.query(
    `INSERT INTO schema_migrations (filename, checksum) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE checksum = VALUES(checksum)${touchAppliedAt ? ', applied_at = NOW()' : ''}`,
    [file, checksum]
  );
}

/**
 * 全量复核：schema_migrations 里登记过的文件，它声明的对象必须真的存在。
 * 少了就是「登记了但对象没建」的坏状态，直接报错中止并列出缺失项。
 */
async function verifyRegisteredObjects(conn) {
  const [rows] = await conn.query('SELECT filename FROM schema_migrations ORDER BY filename');
  const missing = [];
  for (const row of rows) {
    const file = row.filename;
    const filePath = path.join(SQL_DIR, file);
    if (!fs.existsSync(filePath)) {
      log(`提醒：${file} 已登记但 sql 目录里没有对应文件，跳过核对`);
      continue;
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const obj of deriveExpectedObjects(raw)) {
      if ((await objectStatus(conn, obj)) === 'missing') missing.push({ file, obj });
    }
  }
  return { total: rows.length, missing };
}

/**
 * 用 root 连开发实例。
 * 开发实例初始化时只创建了 root@localhost，而 TCP 连接匹配不到它，
 * 所以本地走命名管道（DB_ROOT_SOCKET）；生产环境不设置该变量，直接 TCP + 密码。
 */
function rootConnectionOptions() {
  const base = {
    user: (process.env.DB_ROOT_USER || 'root').trim(),
    password: process.env.DB_ROOT_PASSWORD || '',
    multipleStatements: true,
    charset: 'utf8mb4',
  };
  const socket = (process.env.DB_ROOT_SOCKET || '').trim();
  if (socket) {
    return { ...base, socketPath: `\\\\.\\pipe\\${socket}` };
  }
  return { ...base, host: env.db.host, port: env.db.port };
}

async function createAccount(conn, user, host, password) {
  await conn.query('CREATE USER IF NOT EXISTS ?@? IDENTIFIED WITH mysql_native_password BY ?', [user, host, password]);
  await conn.query('ALTER USER ?@? IDENTIFIED WITH mysql_native_password BY ?', [user, host, password]);
  log(`账号就绪: '${user}'@'${host}' (mysql_native_password)`);
}

/**
 * 对象在不在库里（授权前先查，避免 GRANT 打在还不存在的对象上）。
 * kind: table | view | routine
 */
async function objectExists(conn, kind, name) {
  if (kind === 'view') {
    const [rows] = await conn.query(
      'SELECT 1 FROM information_schema.views WHERE table_schema = ? AND table_name = ? LIMIT 1',
      [env.db.name, name]
    );
    return rows.length > 0;
  }
  if (kind === 'routine') {
    const [rows] = await conn.query(
      "SELECT 1 FROM information_schema.routines WHERE routine_schema = ? AND routine_name = ? AND routine_type = 'PROCEDURE' LIMIT 1",
      [env.db.name, name]
    );
    return rows.length > 0;
  }
  const [rows] = await conn.query(
    "SELECT 1 FROM information_schema.tables WHERE table_schema = ? AND table_name = ? AND table_type = 'BASE TABLE' LIMIT 1",
    [env.db.name, name]
  );
  return rows.length > 0;
}

/**
 * 给游戏服账号（esf_amxx）签发最小权限。
 *
 * includeRoutines = false：只签表/视图级授权。
 *   过程重建之前调用 —— 此时过程可能还不存在（全新库），过程级授权签不了。
 * includeRoutines = true：连过程级 GRANT EXECUTE 一起签。
 *   过程重建之后调用 —— DROP + CREATE 会把过程上的授权删掉，必须补签。
 *
 * 只给「库里确实存在」的对象授权：全新库有些表是 migrate.js 的内联 DDL 建的，
 * 建表在授权之后；先记下来，后面那次补签会补上。
 */
async function grantAmxxPrivileges(conn, { includeRoutines = false } = {}) {
  const db = '`' + env.db.name + '`';
  const targets = [
    { kind: 'view', name: 'v_platform_users', grant: 'GRANT SELECT ON ' + db + '.`v_platform_users` TO ?@?' },
    { kind: 'table', name: 'launch_tokens', grant: 'GRANT SELECT, UPDATE ON ' + db + '.`launch_tokens` TO ?@?' },
    { kind: 'table', name: 'play_sessions', grant: 'GRANT SELECT, INSERT, UPDATE ON ' + db + '.`play_sessions` TO ?@?' },
    { kind: 'table', name: 'servers', grant: 'GRANT SELECT ON ' + db + '.`servers` TO ?@?' },
    { kind: 'table', name: 'ranked_matches', grant: 'GRANT SELECT ON ' + db + '.`ranked_matches` TO ?@?' },
    { kind: 'table', name: 'ranked_match_players', grant: 'GRANT SELECT ON ' + db + '.`ranked_match_players` TO ?@?' },
    { kind: 'table', name: 'challenge_rooms', grant: 'GRANT SELECT ON ' + db + '.`challenge_rooms` TO ?@?' },
    { kind: 'table', name: 'challenge_room_players', grant: 'GRANT SELECT ON ' + db + '.`challenge_room_players` TO ?@?' },
    { kind: 'table', name: 'challenge_configs', grant: 'GRANT SELECT ON ' + db + '.`challenge_configs` TO ?@?' },
    { kind: 'table', name: 'challenge_player_stats', grant: 'GRANT SELECT, INSERT, UPDATE ON ' + db + '.`challenge_player_stats` TO ?@?' },
    { kind: 'table', name: 'amxx_builds', grant: 'GRANT SELECT, INSERT, UPDATE, DELETE ON ' + db + '.`amxx_builds` TO ?@?' },
  ];
  if (includeRoutines) {
    targets.push(
      { kind: 'routine', name: 'settle_ranked_match', grant: 'GRANT EXECUTE ON PROCEDURE ' + db + '.settle_ranked_match TO ?@?' },
      { kind: 'routine', name: 'settle_challenge_match', grant: 'GRANT EXECUTE ON PROCEDURE ' + db + '.settle_challenge_match TO ?@?' },
      { kind: 'routine', name: 'report_challenge_round', grant: 'GRANT EXECUTE ON PROCEDURE ' + db + '.report_challenge_round TO ?@?' }
    );
  }

  // 游戏服务器可能早于本次迁移创建过 'esf_amxx'@'<公网IP>' 账号；
  // 只授权 allowedHost 会让这些账号缺新表权限，锁服/约战查询直接报 SELECT denied。
  const amxxHosts = new Set([env.amxx.allowedHost]);
  try {
    const [amxxRows] = await conn.query('SELECT Host FROM mysql.user WHERE User = ?', [
      env.amxx.user,
    ]);
    for (const row of amxxRows) amxxHosts.add(row.Host);
  } catch (err) {
    log(`[warn] 无法枚举 ${env.amxx.user} 的已有主机，只授权 ${env.amxx.allowedHost}：${err.message}`);
  }

  const missing = [];
  for (const target of targets) {
    if (!(await objectExists(conn, target.kind, target.name))) {
      missing.push(target.name);
      continue;
    }
    for (const host of amxxHosts) {
      await conn.query(target.grant, [env.amxx.user, host]);
    }
  }
  log(
    `已授予 '${env.amxx.user}' 最小权限（${includeRoutines ? '表/视图 + 过程' : '表/视图'}；主机数 ${amxxHosts.size}` +
      `；跳过尚未创建的对象 ${missing.length} 个${missing.length ? '：' + missing.join('、') : ''}）`
  );
  return missing;
}


/**
 * 给已有库补列。CREATE TABLE IF NOT EXISTS 不会改动已存在的表，
 * 所以结构演进要靠这里（MySQL 8 的 ADD COLUMN 没有 IF NOT EXISTS）。
 */
async function ensureColumn(conn, dbName, table, column, definition) {
  // Fresh installs create some legacy tables later in this script; skip the
  // early column patch instead of failing on a table that does not exist yet.
  const [tables] = await conn.query(
    `SELECT 1 FROM information_schema.tables
      WHERE table_schema = ? AND table_name = ? LIMIT 1`,
    [dbName, table]
  );
  if (tables.length === 0) return false;

  const [rows] = await conn.query(
    `SELECT 1 FROM information_schema.columns
      WHERE table_schema = ? AND table_name = ? AND column_name = ? LIMIT 1`,
    [dbName, table, column]
  );
  if (rows.length > 0) return false;

  await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
  log(`已补列: ${table}.${column}`);
  return true;
}

/**
 * 某些迁移文件必须先做前置检查才能执行。
 * 查重不通过就报错中止 —— 绝不静默跳过（跳过等于没修，这个缺陷还在库里）。
 */
const MIGRATION_PRECHECKS = {
  '054_users_game_name_unique.sql': checkGameNameDuplicates,
};

/**
 * users.game_name 的重复昵称清单（唯一索引 uk_game_name 的前置条件）。
 * 返回 [{ game_name, n, rows: [{ id, username, created_at }] }]
 *
 * 判定口径与唯一索引一致：NULL 不算重复（MySQL 唯一索引允许多个 NULL），
 * 空串算重复（索引上 '' 只会留一条）。
 */
async function findDuplicateGameNames(conn) {
  const [rows] = await conn.query(
    `SELECT game_name, COUNT(*) AS n
       FROM users
      WHERE game_name IS NOT NULL
      GROUP BY game_name
     HAVING COUNT(*) > 1
      ORDER BY n DESC, game_name`
  );
  // deleted_at 是软删除时间列，由 migrate 的 ensureColumn 阶段补 ——
  // 而 054 的前置查重跑在迁移文件循环里，比 ensureColumn 早，
  // 全新库上这一列还不存在，所以要先探一下列在不在。
  const [cols] = await conn.query(
    `SELECT COUNT(*) AS n FROM information_schema.columns
      WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'deleted_at'`
  );
  const hasDeletedAt = Number(cols[0] && cols[0].n) > 0;

  const result = [];
  for (const row of rows) {
    const [members] = await conn.query(
      `SELECT id, username,
              DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
              ${hasDeletedAt ? "DATE_FORMAT(deleted_at, '%Y-%m-%d %H:%i:%s')" : 'NULL'} AS deleted_at
         FROM users
        WHERE game_name = ?
        ORDER BY id`,
      [row.game_name]
    );
    result.push({ game_name: row.game_name, n: Number(row.n), rows: members });
  }
  return result;
}

/**
 * 加 uk_game_name 之前必须先查重。
 * 有重复昵称 → 明确报错中止，并把重复清单（昵称 + id/username/created_at）打出来，
 * 让人能直接照着处理；本次迁移不会执行、也不会登记，不会留下半完成状态。
 */
async function checkGameNameDuplicates(conn) {
  const duplicates = await findDuplicateGameNames(conn);
  if (duplicates.length === 0) return;

  const lines = [];
  for (const item of duplicates) {
    lines.push(`    「${item.game_name}」×${item.n}`);
    for (const row of item.rows) {
      const tag = row.deleted_at ? '  [已注销]' : '';
      lines.push(
        `      id=${row.id}  username=${row.username}  created_at=${row.created_at}${tag}`
      );
    }
  }
  // 注销账号写的是同一个常量昵称时，这批重复行不是「两个真人同名」，
  // 处理方式完全不同（改历史行，不是让真人改名）。
  const onlyDeleted = duplicates.every((item) => item.rows.every((row) => row.deleted_at));
  if (onlyDeleted) {
    lines.push(
      '    提示：这些重复行都是已注销账号（注销流程写的是同一个常量昵称），'
    );
    lines.push(
      '    处理方式与「真人同名」不同：需要改这几条历史行的昵称（带 id 后缀即可），'
    );
    lines.push('    由用户拍板后执行，不要去改真实玩家的昵称。');
  }
  const message = [
    'users.game_name 存在重复值，本次不加唯一索引 uk_game_name：',
    ...lines,
    '请人工处理重复昵称后重跑 migrate（去重策略见 docs/kb/decision/account-security.md）。',
    '本次迁移没有执行、也没有登记，不会留下半完成状态。',
  ].join('\n');
  // 不在这里 log：抛出去后由 main().catch 统一打印，避免同一段话出现两遍。
  throw new Error(message);
}

async function runPrecheck(conn, file) {
  const check = MIGRATION_PRECHECKS[file];
  if (check) await check(conn);
}

async function main() {
  // sql/001…047 里写死了 USE esf_platform：迁移链只能落在名为 esf_platform 的库上。
  // 换个 DB_NAME 只会让「登记 / 复核」对着一个空库跑，而表全建进了 esf_platform，
  // 复核必然报「对象不存在」——更糟的是它会顺手把现有 esf_platform 重新执行一遍。
  if (env.db.name !== 'esf_platform') {
    throw new Error(
      '迁移链写死了库名 esf_platform（sql/001…047 里的 USE），当前 DB_NAME=' +
        env.db.name +
        '；请改 .env，或在独立实例上用 esf_platform 演练（见 scripts/verify-migrations.cjs）。'
    );
  }

  const conn = await mysql.createConnection(rootConnectionOptions());

  try {
    // 0. 迁移记录表：已执行过的文件只登记不重放。
    //    历史脚本里有 UPDATE/INSERT 数据修补，重跑会改写线上数据。
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${env.db.name}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await conn.query(`USE \`${env.db.name}\``);
    await conn.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         filename VARCHAR(64) NOT NULL PRIMARY KEY,
         checksum CHAR(64) NOT NULL,
         applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    const [appliedRows] = await conn.query('SELECT filename, checksum FROM schema_migrations');
    const applied = new Map(appliedRows.map((row) => [row.filename, row.checksum]));
    const [[{ legacyTables }]] = await conn.query(
      `SELECT COUNT(*) AS legacyTables FROM information_schema.tables
        WHERE table_schema = ? AND table_name = 'users' LIMIT 1`,
      [env.db.name]
    );

    let mode = 'apply';
    if (BASELINE) mode = 'baseline';
    else if (!FORCE && applied.size === 0 && legacyTables > 0) {
      mode = 'baseline';
      log(
        '检测到已有数据库但没有迁移记录：本次按对象核对登记，缺的对象会补执行' +
          '（确认要整体重放请加 --force）'
      );
    }

    // 1. 结构 + 初始数据
    const files = fs
      .readdirSync(SQL_DIR)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    // baseline 下推不出可核对对象的文件：只登记不执行是不允许的，
    // 但也不该让整个流程半途失败而不给全貌，所以先记下来，循环结束后统一报错。
    const unverifiable = [];

    for (const file of files) {
      const raw = fs.readFileSync(path.join(SQL_DIR, file), 'utf8');
      const checksum = crypto.createHash('sha256').update(raw).digest('hex');
      const recorded = applied.get(file);

      if (mode === 'baseline') {
        const expected = deriveExpectedObjects(raw);
        if (expected.length === 0) {
          if (!hasExecutableStatement(raw)) {
            // 只有说明文字、没有任何可执行语句：没有可核对的对象，也没有东西要执行
            await recordMigration(conn, file, checksum, false);
            log(`已登记 ${file}（baseline：文件内无可执行语句，无需核对）`);
            continue;
          }
          if (recorded) {
            // 之前已经登记过（执行过或人工确认过），这次不重复打扰
            log(`已登记 ${file}（此前已登记，文件内无可核对对象，跳过核对）`);
            continue;
          }
          unverifiable.push({ file, checksum });
          log(`无法核对 ${file}：文件里没有可核对的对象，暂不登记`);
          continue;
        }

        const missing = [];
        for (const obj of expected) {
          if ((await objectStatus(conn, obj)) === 'missing') missing.push(obj);
        }

        if (missing.length === 0) {
          // 对象齐全：直接登记，不用再跑一遍 SQL。
          await recordMigration(conn, file, checksum, false);
          log(`已登记 ${file}（baseline：${expected.length} 个对象都在）`);
          continue;
        }

        // 有缺失：执行该文件补建（迁移文件本身是幂等的），核对通过后再登记。
        log(
          `baseline 核对 ${file}：缺 ${missing.map(formatObject).join('、')}，执行该文件补建`
        );
        await runPrecheck(conn, file);
        try {
          await executeSqlFile(conn, raw);
        } catch (err) {
          throw new Error(file + ' 补建失败：' + err.message);
        }
        const stillMissing = [];
        for (const obj of expected) {
          if ((await objectStatus(conn, obj)) === 'missing') stillMissing.push(obj);
        }
        if (stillMissing.length > 0) {
          throw new Error(
            `${file} 执行后仍缺少对象：${stillMissing.map(formatObject).join('、')}`
          );
        }
        await recordMigration(conn, file, checksum, true);
        log(`已执行并登记 ${file}`);
        continue;
      }

      if (recorded && !FORCE) {
        if (recorded !== checksum) log(`提醒：${file} 内容有变化，但已执行过，跳过`);
        continue;
      }

      if (!hasExecutableStatement(raw)) {
        // 只有说明文字、没有任何可执行语句（过程定义搬去 sql/procedures/ 之后的 037/039/042）：
        // 没有东西要执行，直接登记，和 baseline 的处理保持一致。
        await recordMigration(conn, file, checksum, false);
        log(`已登记 ${file}（文件内无可执行语句，无需执行）`);
        continue;
      }

      await runPrecheck(conn, file);
      await executeSqlFile(conn, raw);
      await recordMigration(conn, file, checksum, true);
      log(`已执行 ${file}`);
    }

    // 全量复核：登记过的文件，对象必须真的存在。
    // 少一个就是「登记了但对象没建」的静默坏状态。
    //
    // 这里先自愈再报错：把「缺对象」的文件重跑一遍（迁移文件按约定都是幂等的），
    // 补不上才中止并列出缺失项。
    // 这条自愈路径正是 down 脚本回滚之后需要的闭环：
    //   node server/scripts/migrate-down.js 055_xxx  →  回滚结构
    //   node server/scripts/migrate.js               →  把结构补回来
    let { total: registeredCount, missing: missingObjects } = await verifyRegisteredObjects(conn);
    if (missingObjects.length > 0) {
      const brokenFiles = [...new Set(missingObjects.map((item) => item.file))];
      log(
        `复核发现 ${missingObjects.length} 个对象缺失（涉及 ${brokenFiles.length} 个迁移文件），` +
          '先补执行这些幂等文件'
      );
      for (const file of brokenFiles) {
        const filePath = path.join(SQL_DIR, file);
        if (!fs.existsSync(filePath)) continue;
        const raw = fs.readFileSync(filePath, 'utf8');
        await runPrecheck(conn, file);
        await executeSqlFile(conn, raw);
        log(`已补执行 ${file}`);
      }
      ({ total: registeredCount, missing: missingObjects } = await verifyRegisteredObjects(conn));
    }
    if (missingObjects.length === 0) {
      log(`全量复核通过：${registeredCount} 个已登记迁移的对象都在`);
    }

    // 推不出可核对对象的文件：宁可不登记，也不静默登记。
    // 两者都是「中止」，但一次把清单给全，别让人来回试。
    if (missingObjects.length > 0 || unverifiable.length > 0) {
      const parts = [];
      if (missingObjects.length > 0) {
        parts.push(
          `已登记迁移的对象在库里不存在（${missingObjects.length} 项）：\n  - ` +
            missingObjects.map((m) => `${m.file} → ${formatObject(m.obj)}`).join('\n  - ') +
            '\n请先补齐这些对象（或用 --force 重放对应迁移）再继续。'
        );
      }
      if (unverifiable.length > 0) {
        parts.push(
          `以下迁移文件无法自动核对对象，未登记，需人工确认（${unverifiable.length} 个）：\n  - ` +
            unverifiable.map((u) => `${u.file}  checksum=${u.checksum}`).join('\n  - ') +
            '\n这些文件只含数据修补或纯 ALTER，无法从 information_schema 核对。' +
            '人工确认它们在库里的效果已生效后，可执行：\n' +
            unverifiable
              .map(
                (u) =>
                  `INSERT INTO schema_migrations (filename, checksum) VALUES ('${u.file}', '${u.checksum}');`
              )
              .join('\n') +
            '\n或用 --force 整体重放。'
        );
      }
      throw new Error(parts.join('\n\n'));
    }

    // 1.4 账号与授权签发 —— 放在过程重建之前（T5）。
    //
    //     为什么要前移：1.5 的过程重建是 DROP + CREATE，MySQL 会**连带删掉**
    //     这些过程上的 GRANT EXECUTE。授权先签一次，重建之后立刻补签过程级授权，
    //     这样两头都有授权：即使这次 migrate 在中间某步失败退出，
    //     游戏服账号也不会裸奔（没有过程级 EXECUTE，插件结算会直接失败）。
    //
    //     注意：过程级授权不能在这一步签 —— 全新库此时过程还没建，
    //     GRANT EXECUTE ON PROCEDURE 会报 ER_SP_DOES_NOT_EXIST。
    await createAccount(conn, env.db.user, env.db.allowedHost, env.db.password);
    await conn.query(`GRANT ALL PRIVILEGES ON \`${env.db.name}\`.* TO ?@?`, [
      env.db.user,
      env.db.allowedHost,
    ]);
    await createAccount(conn, env.amxx.user, env.amxx.allowedHost, env.amxx.password);
    await grantAmxxPrivileges(conn, { includeRoutines: false });

    // 1.5 存储过程：唯一权威副本在 sql/procedures/，每次 migrate 都重建（DROP + CREATE），
    //     不登记进 schema_migrations —— 改结算口径只改这个目录，线上一定与仓库一致。
    //     手改线上过程会被下一次 migrate 冲掉，这是刻意设计。
    const PROC_DIR = path.join(SQL_DIR, 'procedures');
    if (fs.existsSync(PROC_DIR)) {
      const procFiles = fs.readdirSync(PROC_DIR).filter((f) => f.endsWith('.sql')).sort();
      for (const file of procFiles) {
        const raw = fs.readFileSync(path.join(PROC_DIR, file), 'utf8');
        await executeSqlFile(conn, raw);
        log(`已重建存储过程 ${file}`);
      }
    }

    // 1.6 过程级授权补签：1.5 的 DROP + CREATE 把过程上的 GRANT EXECUTE 删掉了，
    //     这里立刻补签回去。过程级授权单独一步、紧贴重建，
    //     中间不夹其它耗时操作，窗口最小。
    await grantAmxxPrivileges(conn, { includeRoutines: true });

    // 1.7 版本记录种子：releases 表为空时，从客户端打包的 releases.json 导入一次。
    //     线上只部署服务端 bundle 时找不到这个文件，就跳过，之后由管理台维护。
    //     只在表为空时导入，不会覆盖管理台改过的记录。
    const seedReleases = async () => {
      try {
        const [[count]] = await conn.query('SELECT COUNT(*) AS c FROM releases');
        if (Number(count.c) > 0) return;
        const jsonPath = path.join(__dirname, '..', '..', 'esf-launcher', 'src', 'data', 'releases.json');
        if (!fs.existsSync(jsonPath)) return;
        const list = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
        if (!Array.isArray(list) || !list.length) return;

        const [[latestRow]] = await conn.query(
          "SELECT setting_value FROM platform_settings WHERE setting_key = 'release_latest_version' LIMIT 1"
        );
        const latestVersion = (latestRow && latestRow.setting_value) || env.latestVersion || list[0].version;

        for (const item of list) {
          if (!item || !item.version) continue;
          await conn.query(
            `INSERT IGNORE INTO releases (version, released_at, summary, notes, status, is_latest)
             VALUES (?, ?, ?, ?, 'published', ?)`,
            [
              String(item.version),
              String(item.date || '1970-01-01').slice(0, 10),
              String(item.summary || '').slice(0, 300),
              JSON.stringify(Array.isArray(item.items) ? item.items : []),
              String(item.version) === String(latestVersion) ? 1 : 0,
            ]
          );
        }
        log(`已导入 ${list.length} 条版本记录`);
      } catch (err) {
        log(`版本记录导入跳过：${err.message}`);
      }
    };
    await seedReleases();

    // 1.8 公告基线：notice_history 为空时，把当前公告与维护模式记成第一条历史。
    //     历史每行记的是「改完之后的状态」，没有基线的话，第一次改动之后就没法回滚到部署前的样子。
    const seedNoticeBaseline = async () => {
      try {
        const [[count]] = await conn.query('SELECT COUNT(*) AS c FROM notice_history');
        if (Number(count.c) > 0) return;
        const [rows] = await conn.query(
          "SELECT setting_key, setting_value FROM platform_settings WHERE setting_key IN ('notice','maintenance','maintenance_text')"
        );
        const map = Object.fromEntries(rows.map((row) => [row.setting_key, row.setting_value]));
        await conn.query(
          'INSERT INTO notice_history (notice, maintenance, maintenance_text, note, actor_name) VALUES (?, ?, ?, ?, ?)',
          [map.notice || '', map.maintenance === '1' ? 1 : 0, map.maintenance_text || null, '部署值班台时的基线', 'system']
        );
        log('已写入公告基线历史');
      } catch (err) {
        log('公告基线写入跳过：' + err.message);
      }
    };
    await seedNoticeBaseline();

    // 2. 结构演进（给老库补列）
    //
    // 注意：内联 CREATE TABLE 一律显式写 COLLATE utf8mb4_unicode_ci，
    // 和上面建库时的 COLLATE 一致。MySQL 8 里 DEFAULT CHARSET=utf8mb4 固定对应
    // utf8mb4_0900_ai_ci（与 collation-server 无关），而 sql/*.sql 建的表继承库默认，
    // 两者不一致时 JOIN servers.server_key = ranked_matches.server_key 会报
    // Illegal mix of collations，/api/servers 直接 500。
    // 已存在的表不会被改动（CREATE TABLE IF NOT EXISTS 是空操作），线上无影响。
    await ensureColumn(
      conn,
      env.db.name,
      'launch_tokens',
      'authorized_until',
      'DATETIME NULL COMMENT "已在本服放行过的复用窗口" AFTER used_at'
    );
    await ensureColumn(
      conn,
      env.db.name,
      'launch_tokens',
      'purpose',
      "ENUM('join','spectate') NOT NULL DEFAULT 'join' COMMENT '连服用途' AFTER server_key"
    );
    await ensureColumn(
      conn,
      env.db.name,
      'users',
      'avatar',
      "VARCHAR(16) NOT NULL DEFAULT '' COMMENT '头像（emoji 或留空）' AFTER game_name"
    );
    await ensureColumn(
      conn,
      env.db.name,
      'users',
      'game_name_updated_at',
      "DATETIME NULL COMMENT '游戏昵称最近修改时间（自然日限改一次）' AFTER game_name"
    );
    // 资源封面（支持动图，原样保存）
    const coverColumns = [
      ['cover_name', 'VARCHAR(255) NULL AFTER sha256'],
      ['cover_mime', 'VARCHAR(64) NULL AFTER cover_name'],
      ['cover_size', 'INT UNSIGNED NULL AFTER cover_mime'],
      ['cover_sha256', 'CHAR(64) NULL AFTER cover_size'],
    ];
    for (const [column, definition] of coverColumns) {
      await ensureColumn(conn, env.db.name, 'assets', column, definition);
    }

    // 资源库 v2：整包、标签、兼容版本、评分、审核备注、合集推荐
    const assetColumns = [
      ['compat', "ENUM('all','fcx','evm') NOT NULL DEFAULT 'all' COMMENT '适用整合包' AFTER version"],
      ['tags', "VARCHAR(255) NOT NULL DEFAULT '' COMMENT '逗号分隔标签' AFTER description"],
      ['featured', 'TINYINT(1) NOT NULL DEFAULT 0 COMMENT "首页推荐" AFTER tags'],
      ['file_count', 'INT UNSIGNED NOT NULL DEFAULT 1 COMMENT "当前版本文件数" AFTER file_size'],
      ['rating_sum', 'INT UNSIGNED NOT NULL DEFAULT 0 COMMENT "评分总和" AFTER downloads'],
      ['rating_count', 'INT UNSIGNED NOT NULL DEFAULT 0 COMMENT "评分人数" AFTER rating_sum'],
      ['comment_count', 'INT UNSIGNED NOT NULL DEFAULT 0 COMMENT "评论数" AFTER rating_count'],
      ['review_note', 'VARCHAR(255) NULL COMMENT "审核备注/驳回原因" AFTER status'],
      ['reviewed_by', 'BIGINT UNSIGNED NULL AFTER review_note'],
      ['reviewed_at', 'DATETIME NULL AFTER reviewed_by'],
    ];
    for (const [column, definition] of assetColumns) {
      await ensureColumn(conn, env.db.name, 'assets', column, definition);
    }
    await conn.query(
      "UPDATE assets SET file_count = 1 WHERE file_count = 0 AND stored_name IS NOT NULL AND stored_name <> ''"
    );

    // 版本审核状态（新版本可以由作者提交，管理员通过后才切换当前版本）
    const versionColumns = [
      ['status', "ENUM('pending','approved','rejected') NOT NULL DEFAULT 'approved' AFTER file_count"],
      ['review_note', 'VARCHAR(255) NULL AFTER status'],
      ['reviewed_by', 'BIGINT UNSIGNED NULL AFTER review_note'],
      ['reviewed_at', 'DATETIME NULL AFTER reviewed_by'],
    ];
    for (const [column, definition] of versionColumns) {
      await ensureColumn(conn, env.db.name, 'asset_versions', column, definition);
    }

    // 服务器模式（用于大厅分类）
    await ensureColumn(
      conn,
      env.db.name,
      'servers',
      'mode',
      "VARCHAR(24) NOT NULL DEFAULT '混战' AFTER port"
    );
    await conn.query(
      "UPDATE servers SET mode = '单挑' WHERE server_key = 'fcx-1v1-1' AND mode = '混战'"
    );
    await conn.query(
      "UPDATE servers SET mode = '新手' WHERE server_key = 'fcx-1v1-2' AND mode = '混战'"
    );

    // 约战房号按自然日重置：day_date + day_seq（唯一键防并发撞号）
    const addedDayDate = await ensureColumn(
      conn,
      env.db.name,
      'challenge_rooms',
      'day_date',
      'DATE NULL COMMENT "开房日期（房号按天重置）" AFTER id'
    );
    const addedDaySeq = await ensureColumn(
      conn,
      env.db.name,
      'challenge_rooms',
      'day_seq',
      'INT UNSIGNED NULL COMMENT "当天的第几号房" AFTER day_date'
    );
    if (addedDayDate || addedDaySeq) {
      const [rooms] = await conn.query(
        'SELECT id, created_at FROM challenge_rooms ORDER BY created_at ASC, id ASC'
      );
      const dayOf = (value) => {
        const at = value instanceof Date ? value : new Date(value);
        if (Number.isNaN(at.getTime())) return null;
        const pad = (n) => String(n).padStart(2, '0');
        return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
      };
      const counters = new Map();
      for (const room of rooms) {
        const day = dayOf(room.created_at) || dayOf(new Date()) || '1970-01-01';
        const next = (counters.get(day) || 0) + 1;
        counters.set(day, next);
        await conn.query(
          'UPDATE challenge_rooms SET day_date = ?, day_seq = ? WHERE id = ?',
          [day, next, room.id]
        );
      }
      log(`已回填约战房号 day_date/day_seq（${rooms.length} 个房间）`);
    }
    const [daySeqIndex] = await conn.query(
      `SELECT 1 FROM information_schema.statistics
        WHERE table_schema = ? AND table_name = 'challenge_rooms'
          AND index_name = 'uniq_challenge_day_seq' LIMIT 1`,
      [env.db.name]
    );
    if (daySeqIndex.length === 0) {
      await conn.query(
        'ALTER TABLE challenge_rooms ADD UNIQUE KEY uniq_challenge_day_seq (day_date, day_seq)'
      );
      log('已加索引: challenge_rooms.uniq_challenge_day_seq');
    }

    // 头衔与自定义头像
    await ensureColumn(conn, env.db.name, 'users', 'avatar_url', 'MEDIUMTEXT NULL');
    await ensureColumn(conn, env.db.name, 'users', 'title_id', 'INT NULL AFTER role');
    await ensureColumn(
      conn,
      env.db.name,
      'users',
      'combat_level',
      "TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '格斗等级，0=未定级' AFTER title_id"
    );

    // 自定义状态依赖 combat_level，必须等上面的列补完再加。
    await ensureColumn(
      conn,
      env.db.name,
      'users',
      'status_text',
      "VARCHAR(48) NULL COMMENT '自定义状态（Discord 式，最多 48 字）' AFTER combat_level"
    );

    // 0.4.15 账号安全：邮箱绑定 / 登录锁定 / 强制改密
    await ensureColumn(
      conn,
      env.db.name,
      'users',
      'email',
      'VARCHAR(190) NULL COMMENT "绑定邮箱（找回密码用）" AFTER username'
    );
    await ensureColumn(conn, env.db.name, 'users', 'email_verified_at', 'DATETIME NULL AFTER email');
    await ensureColumn(
      conn,
      env.db.name,
      'users',
      'must_change_password',
      'TINYINT(1) NOT NULL DEFAULT 0 COMMENT "下次登录必须改密（管理员重置后置 1）"'
    );
    await ensureColumn(
      conn,
      env.db.name,
      'users',
      'failed_login_count',
      'INT UNSIGNED NOT NULL DEFAULT 0 COMMENT "连续登录失败次数"'
    );
    await ensureColumn(conn, env.db.name, 'users', 'locked_until', 'DATETIME NULL COMMENT "锁定截止时间"');

    // 0.4.16 第二批安全：TOTP 两步验证 + 设备会话
    await ensureColumn(
      conn,
      env.db.name,
      'users',
      'totp_secret',
      'VARCHAR(64) NULL COMMENT "TOTP 密钥（base32）" AFTER locked_until'
    );
    await ensureColumn(
      conn,
      env.db.name,
      'users',
      'totp_enabled',
      'TINYINT(1) NOT NULL DEFAULT 0 COMMENT "是否启用两步验证"'
    );
    await ensureColumn(conn, env.db.name, 'users', 'totp_backup_codes', 'TEXT NULL COMMENT "备用码哈希（JSON 数组）"');

    // 0.5.22 注销账号：软删除标记，列表与统计都排除
    await ensureColumn(conn, env.db.name, 'users', 'deleted_at', 'DATETIME NULL COMMENT "注销时间（软删除）"');
    await ensureColumn(conn, env.db.name, 'ranked_match_players', 'afk', 'TINYINT(1) NOT NULL DEFAULT 0');
    await ensureColumn(conn, env.db.name, 'ranked_matches', 'match_type', "ENUM('queue','arena') NOT NULL DEFAULT 'queue' AFTER status");
    await ensureColumn(conn, env.db.name, 'challenge_player_stats', 'afk', 'TINYINT(1) NOT NULL DEFAULT 0');

    // 0.6.4 约战多局：房间当前局号（1-3）
    await ensureColumn(conn, env.db.name, 'challenge_rooms', 'round_no', 'INT UNSIGNED NOT NULL DEFAULT 1');
    await ensureColumn(conn, env.db.name, 'challenge_rooms', 'best_of', 'TINYINT UNSIGNED NOT NULL DEFAULT 3');

    // 0.6.61 私密房：密码哈希只存在服务端，列表只暴露 is_private
    await ensureColumn(conn, env.db.name, 'challenge_rooms', 'is_private', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER best_of');
    await ensureColumn(conn, env.db.name, 'challenge_rooms', 'password_hash', 'VARCHAR(255) NULL AFTER is_private');

    // 0.6.56 比赛服池：只在列首次创建时写入种子，之后由管理台决定，避免迁移覆盖配置
    const addedIsMatch = await ensureColumn(conn, env.db.name, 'servers', 'is_match', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER mode');
    const addedIsChallenge = await ensureColumn(
      conn,
      env.db.name,
      'servers',
      'is_challenge',
      'TINYINT(1) NOT NULL DEFAULT 0 AFTER is_match'
    );
    if (addedIsMatch) {
      await conn.query("UPDATE servers SET is_match = IF(server_key = 'fcx-1v1-1', 1, 0)");
    }
    if (addedIsChallenge) {
      await conn.query("UPDATE servers SET is_challenge = IF(server_key IN ('fcx-1v1-3', 'fcx-1v1-4'), 1, 0)");
    }

    // 0.5.23 约战限时：默认 15 分钟一局
    await ensureColumn(
      conn,
      env.db.name,
      'challenge_rooms',
      'time_limit_sec',
      'INT UNSIGNED NOT NULL DEFAULT 900 COMMENT "单局时长上限（秒）"'
    );
    await conn.query(
      `CREATE TABLE IF NOT EXISTS user_sessions (
         id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
         user_id BIGINT UNSIGNED NOT NULL,
         jti CHAR(32) NOT NULL,
         user_agent VARCHAR(255) NULL,
         ip VARCHAR(45) NULL,
         created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
         last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
         revoked_at DATETIME NULL,
         UNIQUE KEY uk_jti (jti),
         KEY idx_user (user_id, revoked_at),
         CONSTRAINT fk_session_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci`
    );

    await conn.query(
      `CREATE TABLE IF NOT EXISTS invite_codes (
         code VARCHAR(32) NOT NULL PRIMARY KEY,
         created_by BIGINT UNSIGNED NULL,
         used_count INT UNSIGNED NOT NULL DEFAULT 0,
         last_used_at DATETIME NULL,
         disabled TINYINT(1) NOT NULL DEFAULT 0,
         created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
         KEY idx_created (created_at)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci`
    );

    const emailIndex = await conn.query(
      `SELECT 1 FROM information_schema.statistics
        WHERE table_schema = ? AND table_name = 'users' AND index_name = 'uk_email' LIMIT 1`,
      [env.db.name]
    );
    if (emailIndex[0].length === 0) {
      await conn.query('ALTER TABLE users ADD UNIQUE KEY uk_email (email)');
      log('已加索引: users.uk_email');
    }

    // 金币钱包：在线/游戏时长按分钟结算
    await conn.query(
      `CREATE TABLE IF NOT EXISTS wallets (
         user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
         coins INT NOT NULL DEFAULT 0,
         total_earned INT NOT NULL DEFAULT 0,
         last_earned_at DATETIME NULL,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         CONSTRAINT fk_wallet_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await conn.query(
      `CREATE TABLE IF NOT EXISTS coin_transactions (
         id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
         user_id BIGINT UNSIGNED NOT NULL,
         amount INT NOT NULL,
         reason VARCHAR(32) NOT NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         INDEX idx_coin_user_time (user_id, created_at),
         CONSTRAINT fk_coin_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci`
    );

    // 排位：档案、队列、比赛、座位、竞猜、观战
    await conn.query(
      `CREATE TABLE IF NOT EXISTS ranked_profiles (
         user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
         rating INT NOT NULL DEFAULT 1000,
         wins INT NOT NULL DEFAULT 0,
         losses INT NOT NULL DEFAULT 0,
         matches INT NOT NULL DEFAULT 0,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         KEY idx_rp_rank (rating, wins),
         KEY idx_rp_matches (matches),
         CONSTRAINT fk_ranked_profile_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    // 排位名次统计与排行榜的索引（A3）。
    // 055_ranked_profiles_indexes.sql 会加 idx_rp_rank (rating, wins) 与 idx_rp_matches (matches)，
    // 但全新库时这张表是上面才建的（迁移文件循环跑在更前面，那时表还不存在，
    // 055 会安全跳过），所以这里补一次同样的检查，
    // 保证「全新建库」与「存量库升级」两种路径的表结构完全一致。
    for (const [indexName, columns] of [
      ['idx_rp_rank', '(rating, wins)'],
      ['idx_rp_matches', '(matches)'],
    ]) {
      const [indexRows] = await conn.query(
        `SELECT 1 FROM information_schema.statistics
          WHERE table_schema = ? AND table_name = 'ranked_profiles'
            AND index_name = ? LIMIT 1`,
        [env.db.name, indexName]
      );
      if (indexRows.length === 0) {
        await conn.query('ALTER TABLE ranked_profiles ADD KEY ' + indexName + ' ' + columns);
        log(`已加索引: ranked_profiles.${indexName}`);
      }
    }
    // 056: 1v1 / 2v2 两套独立积分池。旧 ranked_profiles 保留原值，不参与新结算。
    await conn.query(
      `CREATE TABLE IF NOT EXISTS ranked_mode_profiles (
         user_id BIGINT UNSIGNED NOT NULL,
         mode VARCHAR(8) NOT NULL,
         rating INT NOT NULL DEFAULT 1000,
         wins INT NOT NULL DEFAULT 0,
         losses INT NOT NULL DEFAULT 0,
         matches INT NOT NULL DEFAULT 0,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         PRIMARY KEY (user_id, mode),
         KEY idx_ranked_mode_rank (mode, rating, wins),
         KEY idx_ranked_mode_matches (mode, matches),
         CONSTRAINT fk_ranked_mode_profile_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    // 存量用户只回填 1v1（旧表就是 1v1 的分数）；2v2 是本赛季新池，没有历史对局，
    // 由 ensureProfile 以 1000 分、0 场开始，不能再复制一次旧 1v1 分数（见 057 对旧迁移的修正）。
    // INSERT IGNORE 保证重复 migrate 不覆盖新战绩。
    await conn.query(
      `INSERT IGNORE INTO ranked_mode_profiles (user_id, mode, rating, wins, losses, matches, updated_at)
       SELECT user_id, '1v1', rating, wins, losses, matches, updated_at FROM ranked_profiles`
    );

    await conn.query(
      `CREATE TABLE IF NOT EXISTS ranked_queue (
         id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
         user_id BIGINT UNSIGNED NOT NULL UNIQUE,
         mode VARCHAR(8) NOT NULL,
         rating INT NOT NULL DEFAULT 1000,
         joined_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         matched_match_id BIGINT UNSIGNED NULL,
         INDEX idx_ranked_queue_mode (mode, matched_match_id, joined_at)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await conn.query(
      `CREATE TABLE IF NOT EXISTS ranked_matches (
         id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
         mode VARCHAR(8) NOT NULL,
         server_key VARCHAR(32) NOT NULL,
         map VARCHAR(64) NULL,
         status ENUM('waiting','live','finished','cancelled') NOT NULL DEFAULT 'waiting',
         match_type ENUM('queue','arena') NOT NULL DEFAULT 'queue',
         winner ENUM('a','b') NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         started_at DATETIME NULL,
         finished_at DATETIME NULL,
         INDEX idx_ranked_match_server (server_key, status)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await conn.query(
      `CREATE TABLE IF NOT EXISTS ranked_match_players (
         match_id BIGINT UNSIGNED NOT NULL,
         user_id BIGINT UNSIGNED NOT NULL,
         team ENUM('a','b') NOT NULL,
         slot TINYINT UNSIGNED NOT NULL,
         ready TINYINT NOT NULL DEFAULT 0,
         afk TINYINT(1) NOT NULL DEFAULT 0,
         rating_before INT NOT NULL DEFAULT 1000,
         rating_after INT NULL,
         PRIMARY KEY (match_id, user_id),
         UNIQUE KEY uk_ranked_seat (match_id, team, slot),
         CONSTRAINT fk_rmp_match FOREIGN KEY (match_id) REFERENCES ranked_matches(id) ON DELETE CASCADE,
         CONSTRAINT fk_rmp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    // 排位成员表按 user_id 过滤（成员栏 / presence 轮询）。
    // 053_ranked_match_players_user_index.sql 会加 idx_rmp_user (user_id, match_id)，
    // 但全新库时这个表是在下面才建的、迁移文件循环跑在更前面（那时表还不存在，
    // 053 会安全跳过），所以这里补一次同样的检查，结构与线上保持一致。
    const rmpUserIndex = await conn.query(
      `SELECT 1 FROM information_schema.statistics
        WHERE table_schema = ? AND table_name = 'ranked_match_players'
          AND index_name = 'idx_rmp_user' LIMIT 1`,
      [env.db.name]
    );
    if (rmpUserIndex[0].length === 0) {
      await conn.query(
        'ALTER TABLE ranked_match_players ADD KEY idx_rmp_user (user_id, match_id)'
      );
      log('已加索引: ranked_match_players.idx_rmp_user');
    }

    await conn.query(
      `CREATE TABLE IF NOT EXISTS ranked_bets (
         id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
         match_id BIGINT UNSIGNED NOT NULL,
         user_id BIGINT UNSIGNED NOT NULL,
         team ENUM('a','b') NOT NULL,
         amount INT NOT NULL,
         settled TINYINT NOT NULL DEFAULT 0,
         payout INT NOT NULL DEFAULT 0,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         UNIQUE KEY uk_ranked_bet (match_id, user_id),
         CONSTRAINT fk_ranked_bet_match FOREIGN KEY (match_id) REFERENCES ranked_matches(id) ON DELETE CASCADE,
         CONSTRAINT fk_ranked_bet_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await conn.query(
      `CREATE TABLE IF NOT EXISTS ranked_spectators (
         match_id BIGINT UNSIGNED NOT NULL,
         user_id BIGINT UNSIGNED NOT NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         PRIMARY KEY (match_id, user_id),
         CONSTRAINT fk_spectate_match FOREIGN KEY (match_id) REFERENCES ranked_matches(id) ON DELETE CASCADE,
         CONSTRAINT fk_spectate_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci`
    );

    await conn.query(
      `CREATE TABLE IF NOT EXISTS arena_tickets (
         id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
         token CHAR(32) NOT NULL,
         user_id BIGINT UNSIGNED NOT NULL,
         server_key VARCHAR(32) NOT NULL,
         purpose ENUM('join','spectate','queue') NOT NULL DEFAULT 'join',
         state ENUM('waiting','in_server','queued','matched','spectating','closed') NOT NULL DEFAULT 'waiting',
         ready TINYINT(1) NOT NULL DEFAULT 0,
         match_id BIGINT UNSIGNED NULL,
         ip VARCHAR(45) NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         UNIQUE KEY uk_arena_ticket_token (token),
         KEY idx_arena_ticket_server (server_key, state, created_at),
         KEY idx_arena_ticket_user (user_id, state)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await ensureColumn(conn, env.db.name, 'arena_tickets', 'ready', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER state');
    await conn.query(
      `CREATE TABLE IF NOT EXISTS ranked_flags (
         id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
         match_id BIGINT UNSIGNED NULL,
         user_id BIGINT UNSIGNED NULL,
         opponent_id BIGINT UNSIGNED NULL,
         kind VARCHAR(32) NOT NULL,
         detail VARCHAR(255) NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         KEY idx_ranked_flags_match (match_id),
         KEY idx_ranked_flags_user (user_id, created_at)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci`
    );

    await conn.query("ALTER TABLE challenge_rooms MODIFY status ENUM('waiting','live','closed','cancelled') NOT NULL DEFAULT 'waiting'");
    await conn.query("ALTER TABLE challenge_results MODIFY victory_type ENUM('kills','deaths','series') NOT NULL");
    await conn.query(
      `CREATE TABLE IF NOT EXISTS titles (
         id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
         name VARCHAR(24) NOT NULL UNIQUE,
         color CHAR(7) NOT NULL DEFAULT '#94A0B8',
         sort_rank INT NOT NULL DEFAULT 0,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    const seedTitles = [
      ['所有者', '#FF8A1F', 100, 'owner'],
      ['管理员', '#FF5F6D', 80, 'admin'],
      ['运营', '#3FD0FF', 60, 'ops'],
      ['作者', '#A78BFA', 40, 'creator'],
      ['玩家', '#94A0B8', 10, 'user'],
    ];
    for (const [name, color, rank] of seedTitles) {
      await conn.query('INSERT IGNORE INTO titles (name, color, sort_rank) VALUES (?, ?, ?)', [
        name,
        color,
        rank,
      ]);
    }
    for (const [name, , , role] of seedTitles) {
      await conn.query(
        `UPDATE users u JOIN titles t ON t.name = ?
            SET u.title_id = t.id
          WHERE u.role = ? AND u.title_id IS NULL`,
        [name, role]
      );
    }

    // 2.5 授权兜底补签：全新库有些表是上面的内联 DDL 建的（建表在授权之后），
    //     这里再签一次，把刚才跳过的对象补上，保证游戏服账号权限完整。
    await grantAmxxPrivileges(conn, { includeRoutines: true });

    // 3. 汇总
    const [[{ tables }]] = await conn.query(
      'SELECT COUNT(*) AS tables FROM information_schema.tables WHERE table_schema = ? AND table_type = ?',
      [env.db.name, 'BASE TABLE']
    );
    const [[{ servers }]] = await conn.query(
      `SELECT COUNT(*) AS servers FROM \`${env.db.name}\`.servers`
    );

    log(`完成：${tables} 张表，${servers} 台服务器`);
    // 纯 ASCII 摘要：老日志路径（PowerShell 转码过的那份）里也还能看清数字
    log(`SUMMARY tables=${tables} servers=${servers}`);
    log(`应用账号 : ${env.db.user}@${env.db.host}:${env.db.port}/${env.db.name}`);
    log(`AMXX账号 : ${env.amxx.user}@${env.amxx.allowedHost}`);
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('[migrate] 失败:', err.message);
  if (err.code === 'ECONNREFUSED') {
    console.error('[migrate] 数据库没起来？先执行: npm run db:start');
  }
  process.exit(1);
});