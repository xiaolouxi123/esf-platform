'use strict';

/**
 * 事务封装：统一 begin / commit / rollback / release，
 * 并在死锁（ER_LOCK_DEADLOCK）或锁等待超时（ER_LOCK_WAIT_TIMEOUT）时有上限地重试。
 *
 * 只用于「整段事务重放是安全的」场景：本项目的写事务都以行锁 + 状态判断开头，
 * 重放时状态已经变了就会直接回 409，不会重复退款或重复写入。
 * 重试次数有上限（默认 2 次），超过就把原始错误抛出去。
 */

const { getConnection } = require('../db');

const RETRYABLE = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);
const DEFAULT_RETRIES = 2;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTransaction(fn, options = {}) {
  const retries = Number.isInteger(options.retries) ? options.retries : DEFAULT_RETRIES;
  let attempt = 0;
  for (;;) {
    const conn = await getConnection();
    try {
      await conn.beginTransaction();
      const result = await fn(conn);
      await conn.commit();
      return result;
    } catch (err) {
      try {
        await conn.rollback();
      } catch {
        /* 保留原始错误 */
      }
      if (RETRYABLE.has(err && err.code) && attempt < retries) {
        attempt += 1;
        await sleep(30 * attempt);
        continue;
      }
      throw err;
    } finally {
      conn.release();
    }
  }
}

module.exports = { withTransaction, RETRYABLE };
