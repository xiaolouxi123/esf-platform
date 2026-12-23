'use strict';

/**
 * 全项目唯一的数据库入口。
 * 所有 SQL 都走这里，参数化查询，不接受拼串。
 *
 * 连接池保护（A1）：
 *   池上限 10，排队上限 50，取连接最长等 DB_ACQUIRE_TIMEOUT_MS。
 *   之前是 waitForConnections + queueLimit: 0 —— 池满后请求无限排队，
 *   排队越久请求越慢、连接释放越慢，最后整条链路堵死。
 *   现在取不到连接就立刻返回 503 + code: DB_BUSY，
 *   客户端（esf-launcher/src/api.cjs）收到非 2xx 会抛 ApiError，
 *   界面保留旧数据，不会白屏。
 */

const mysql = require('mysql2/promise');
const env = require('./env');
const { ApiError } = require('./lib/errors');

function positiveInt(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const CONNECTION_LIMIT = positiveInt('DB_CONNECTION_LIMIT', 10);
const QUEUE_LIMIT = positiveInt('DB_QUEUE_LIMIT', 50);
const CONNECT_TIMEOUT_MS = positiveInt('DB_CONNECT_TIMEOUT_MS', 10_000);
const ACQUIRE_TIMEOUT_MS = positiveInt('DB_ACQUIRE_TIMEOUT_MS', 3_000);

const pool = mysql.createPool({
  host: env.db.host,
  port: env.db.port,
  user: env.db.user,
  password: env.db.password,
  database: env.db.name,
  waitForConnections: true,
  connectionLimit: CONNECTION_LIMIT,
  queueLimit: QUEUE_LIMIT,
  connectTimeout: CONNECT_TIMEOUT_MS,
  charset: 'utf8mb4',
  timezone: 'local',
  supportBigNumbers: true,
  bigNumberStrings: false,
});

/** 池满 / 排队超时：对外统一报 503 DB_BUSY，不把底层错误文案抖给客户端 */
function dbBusy(detail) {
  const message = '数据库繁忙，请稍后重试';
  return new ApiError(503, 'DB_BUSY', message, detail ? { detail } : undefined);
}

/** mysql2 池自身的两种「拿不到连接」文案 */
function isPoolExhausted(err) {
  const message = String((err && err.message) || '');
  return /Queue limit reached|No connections available/i.test(message);
}

/**
 * 取一个池连接，带超时上限。
 *
 * mysql2 只会「队列满就立刻报错」，不会替我们判断「排了太久」，
 * 所以这里自己加一道超时：超时后把迟到的连接还回池里（不能泄漏），
 * 并抛出 DB_BUSY。
 */
function acquireConnection() {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(dbBusy('等待数据库连接超时'));
    }, ACQUIRE_TIMEOUT_MS);
    if (timer.unref) timer.unref();

    pool.getConnection().then(
      (conn) => {
        if (settled) {
          // 超时之后才拿到连接：立刻还回池里
          try {
            conn.release();
          } catch {
            /* ignore */
          }
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(conn);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(isPoolExhausted(err) ? dbBusy('连接池已满') : err);
      }
    );
  });
}

/**
 * 单条语句遇到死锁 / 锁等待超时时有上限地重放。
 * 这类错误发生时 InnoDB 已经把这条语句回滚（自动提交下它就是整个事务），原样重放是安全的；
 * 只重试 2 次，超过就把原始错误抛出去。显式事务（withTransaction）由调用方自己决定重试。
 */
const RETRYABLE_STATEMENT_ERRORS = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);
const STATEMENT_RETRIES = 2;

/** 执行查询，返回行数组 */
async function q(sql, params = []) {
  let attempt = 0;
  for (;;) {
    const conn = await acquireConnection();
    try {
      const [rows] = await conn.query(sql, params);
      return rows;
    } catch (err) {
      if (RETRYABLE_STATEMENT_ERRORS.has(err && err.code) && attempt < STATEMENT_RETRIES) {
        attempt += 1;
        await new Promise((resolve) => setTimeout(resolve, 15 * attempt));
        continue;
      }
      throw err;
    } finally {
      conn.release();
    }
  }
}

/** 返回第一行或 null */
async function one(sql, params = []) {
  const rows = await q(sql, params);
  return rows[0] || null;
}

/** 数据库是否可用（健康检查用，不抛错） */
async function ping() {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

async function close() {
  await pool.end();
}

module.exports = {
  pool,
  q,
  one,
  ping,
  close,
  getConnection: acquireConnection,
  DB_POOL_LIMITS: {
    connectionLimit: CONNECTION_LIMIT,
    queueLimit: QUEUE_LIMIT,
    connectTimeoutMs: CONNECT_TIMEOUT_MS,
    acquireTimeoutMs: ACQUIRE_TIMEOUT_MS,
  },
};
