'use strict';

/**
 * /api/servers 的短缓存（A1）。
 *
 * 为什么要缓存：客户端 15s 拉一次服务器列表，但一次请求原本要按
 * 「3 + 活跃排位局数 + Σ每台服务器(0|3|4|7)」条查询取数，
 * 4 台服全满时能到 30 条上下。轮询一多就把连接池（上限 10）打爆。
 *
 * 口径：
 *   TTL 默认 5s，SERVERS_CACHE_MS=0 即时关闭（不用发版）。
 *   缓存按 userId 分（响应里有「我是不是参赛者 / 我在哪个队」这类用户维度字段）。
 *   房态版本对不上（见 roomState.js）立刻作废 —— 写操作后不出现陈旧窗口。
 */

const { getRoomStateVersion } = require('./roomState');

const MAX_ENTRIES = 2000;

const cache = new Map();

function ttlMs() {
  const raw = process.env.SERVERS_CACHE_MS;
  if (raw === undefined || raw === '') return 5000;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return 5000;
  return value;
}

/** 顺带清掉过期条目，避免 Map 无限长 */
function sweep(now) {
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(key);
  }
}

function get(userId) {
  const ttl = ttlMs();
  if (ttl <= 0) return null;
  const key = String(userId);
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.version !== getRoomStateVersion()) {
    cache.delete(key);
    return null;
  }
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry.payload;
}

function set(userId, payload) {
  const ttl = ttlMs();
  if (ttl <= 0) return;
  const now = Date.now();
  if (cache.size >= MAX_ENTRIES) sweep(now);
  cache.set(String(userId), {
    payload,
    version: getRoomStateVersion(),
    expiresAt: now + ttl,
  });
}

function clear() {
  cache.clear();
}

module.exports = { get, set, clear, ttlMs };
