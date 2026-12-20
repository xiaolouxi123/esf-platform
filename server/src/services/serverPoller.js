'use strict';

/**
 * 后台轮询服务器状态（A2S），结果写进 server_status。
 * 大厅只读缓存，不直接打游戏服务器 —— 否则每开一次大厅就扫一遍，延迟很高。
 */

const { Query } = require('goldsrc-query');
const env = require('../env');
const { q } = require('../db');
const { expireStaleRooms } = require('./challenges');
const { expireStaleArena } = require('./arena');
const { expireStaleRankedMatches, expireStaleLiveMatches } = require('./ranked');

const POLL_INTERVAL_MS = 15_000;
const QUERY_TIMEOUT_MS = 3_000;

let timer = null;
let inFlight = false;

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} 超时`)), ms)),
  ]);
}

async function pollServer(server) {
  const query = new Query(server.ip, server.port);
  const startedAt = Date.now();
  try {
    query.connect();
    const info = await withTimeout(query.serverInfo(), QUERY_TIMEOUT_MS, 'A2S_INFO');
    const ping = Date.now() - startedAt;

    await q(
      `INSERT INTO server_status (server_id, name, map, players, max_players, ping_ms, online, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, NOW())
       ON DUPLICATE KEY UPDATE
         name = VALUES(name), map = VALUES(map), players = VALUES(players),
         max_players = VALUES(max_players), ping_ms = VALUES(ping_ms),
         online = 1, updated_at = NOW()`,
      [
        server.id,
        (info.name || '').slice(0, 96),
        (info.map || '').slice(0, 64),
        Number(info.players) || 0,
        Number(info.max_players) || 0,
        ping,
      ]
    );
  } catch (err) {
    console.warn(`[poller] ${server.server_key} 查询失败: ${err.message}`);
    await q(
      `INSERT INTO server_status (server_id, online, updated_at) VALUES (?, 0, NOW())
       ON DUPLICATE KEY UPDATE online = 0, updated_at = NOW()`,
      [server.id]
    ).catch(() => {});
  } finally {
    try { query.close(); } catch { /* ignore */ }
  }
}

/**
 * 约战房过期回收（A2）。
 *
 * 以前这个回收是由读接口（GET /api/challenges）顺手触发的：
 * 客户端 5s 轮询一次 → 每 5 秒 3 条 UPDATE，读接口变成了写接口。
 * 现在读接口只做「读时判定过期」（查询里带状态谓词），真正的回收交给
 * 这个已有的 15s 定时器 —— 没有人访问大厅时房也会被回收。
 */
async function expireChallenges() {
  try {
    await expireStaleRooms();
  } catch (err) {
    console.warn('[poller] 约战房过期回收失败:', err.message);
  }
}

/**
 * 对局/票据过期回收（2026-12-21）：
 *  - 平台侧等待 1 分钟：回收超时的排位等待局与票据；擂台 waiting 局仅在确认没人在服时按 1 分钟取消，
 *    有人在服/无法确认时保留给插件，最长 15 分钟兜底（ARENA_OCCUPIED_WAIT_TIMEOUT_SEC）；
 *  - 进游戏 3 分钟：只在插件信号接入且 INGAME_FORFEIT_ENABLED=1 时生效，
 *    默认/未接入信号时 expireStaleLiveMatches 直接跳过，不误杀正常对局。
 */
async function expireRankedAndArena(options = {}) {
  const result = { arena: null, ranked: null, live: null };
  try {
    result.arena = await expireStaleArena(options);
  } catch (err) {
    console.warn('[poller] 擂台对局/票据过期回收失败:', err.message);
  }
  try {
    result.ranked = await expireStaleRankedMatches(options);
  } catch (err) {
    console.warn('[poller] 排位等待局过期回收失败:', err.message);
  }
  try {
    result.live = await expireStaleLiveMatches(options);
  } catch (err) {
    console.warn('[poller] 进游戏超时弃权回收失败:', err.message);
  }
  return result;
}

async function pollOnce() {
  // 上一轮还没结束就跳过：服务器卡住时 15 秒定时器会不断叠加连接，
  // 反而把 A2S 查询和事件循环拖慢。
  if (inFlight) return;
  inFlight = true;
  try {
    const servers = await q('SELECT id, server_key, ip, port FROM servers WHERE enabled = 1');
    // 四台服务器并行查询；单台超时 3 秒，最坏一轮 3 秒，而不是 12 秒。
    await Promise.allSettled(servers.map((server) => pollServer(server)));
    // 约战房过期回收：跟 A2S 轮询同一个 15s 定时器，不新增第二套定时器
    await expireChallenges();
    // 排位/擂台等待局与票据回收，同一 15s 定时器
    await expireRankedAndArena();
  } finally {
    inFlight = false;
  }
}

function scheduleNext() {
  timer = setTimeout(async () => {
    try {
      await pollOnce();
    } catch (err) {
      console.warn('[poller] 轮询失败:', err.message);
    }
    scheduleNext();
  }, POLL_INTERVAL_MS);
  timer.unref?.();
}

function startPoller() {
  // 开发实例的服务器地址是 RFC 5737 文档地址，A2S 必然查不通，
  // 轮询只会把 server_status 刷成「离线」，演示数据就没了。
  // 需要真实轮询时不要设置 DISABLE_SERVER_POLLER（生产默认开启）。
  if (env.nodeEnv === 'development' && process.env.DISABLE_SERVER_POLLER === '1') {
    console.log('[poller] DISABLE_SERVER_POLLER=1，开发模式已跳过 A2S 轮询');
    return null;
  }
  if (timer) return timer;
  pollOnce().catch((err) => console.warn('[poller] 首轮轮询失败:', err.message));
  scheduleNext();
  return timer;
}

function stopPoller() {
  if (timer) clearTimeout(timer);
  timer = null;
}

module.exports = { startPoller, stopPoller, pollOnce, expireChallenges, expireRankedAndArena };
