'use strict';

const crypto = require('crypto');
const net = require('net');
const express = require('express');
const { Query } = require('goldsrc-query');

const { q, one } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requireCapability } = require('../services/permissions');
const { badRequest, notFound, forbidden, conflict } = require('../lib/errors');
const { activeMatchesByServer } = require('../services/ranked');
const { getArenaStatesForUser } = require('../services/arena');
const {
  activeChallengesByServer,
  challengeAccessForUser,
  spectatorCountsByRoom,
  SPECTATOR_LIMIT,
} = require('../services/challenges');
const serversCache = require('../services/serversCache');
const { serversLimiter } = require('../middleware/rateLimit');

const router = express.Router();
const QUERY_TIMEOUT_MS = 3000;

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('A2S 查询超时')), ms)),
  ]);
}

router.get('/servers', requireAuth, serversLimiter, async (req, res, next) => {
  try {
    // A1：5s 短缓存（按用户分）。房态一变（写操作）缓存立刻失效，
    // 所以不会出现「服务端已经锁服，客户端还能点加入」的陈旧窗口。
    const cached = serversCache.get(req.user.id);
    if (cached) {
      res.json({ ok: true, data: { servers: cached } });
      return;
    }

    const rows = await q(
      `SELECT s.server_key, s.name AS display_name, s.mode, s.is_match, s.is_challenge, s.ip, s.port,
              COALESCE(st.online, 0)      AS online,
              COALESCE(st.players, 0)     AS players,
              COALESCE(st.max_players, 0) AS max_players,
              COALESCE(st.ping_ms, 0)     AS ping_ms,
              st.name AS live_name,
              st.map,
              st.updated_at
         FROM servers s
         LEFT JOIN server_status st ON st.server_id = s.id
        WHERE s.enabled = 1
        ORDER BY s.sort ASC, s.id ASC`
    );

    const activeRanked = await activeMatchesByServer();
    const activeChallenges = await activeChallengesByServer();

    // 预取：把原来「每台服务器各查几条」的 N+1 压成每类一条批量查询
    const challengeRoomIds = [];
    for (const challenge of activeChallenges.values()) challengeRoomIds.push(Number(challenge.id));
    const accessByRoom = await challengeAccessForUser(req.user.id, challengeRoomIds);
    const spectatorCounts = await spectatorCountsByRoom(challengeRoomIds);
    const arenaStates = await getArenaStatesForUser(
      req.user.id,
      rows.filter((row) => Number(row.is_match)).map((row) => row.server_key)
    );

    const servers = rows.map((row) => {
        const ranked = activeRanked.get(row.server_key) || null;
        const challenge = activeChallenges.get(row.server_key) || null;
        let challengeInfo = null;
        if (challenge) {
          const access = accessByRoom.get(Number(challenge.id)) || null;
          const spectators = spectatorCounts.get(Number(challenge.id)) || 0;
          challengeInfo = {
            ...challenge,
            participant: Boolean(access && access.participant),
            team: (access && access.team) || null,
            spectatorCount: spectators,
            spectatorLimit: SPECTATOR_LIMIT,
            spectatorAllowed: Boolean(Number(row.online)) && spectators < SPECTATOR_LIMIT,
          };
        }
        const arena = Number(row.is_match) ? arenaStates.get(row.server_key) || null : null;
        const arenaBusyForUser = Boolean(arena && arena.phase !== 'idle' && !arena.participant);
        const arenaSpectateOpen = Boolean(
          arenaBusyForUser && (arena.spectating || arena.joinMode === 'spectate')
        );
        const arenaLocked = Boolean(arenaBusyForUser && !arenaSpectateOpen);
        // 房间顶层观战位：约战房与擂台各有一套，这里并成一层；公开服与空闲比赛服没有平台观战位概念（limit 给 null）。
        // 排位对局的观战人数在 /api/ranked/state 的 ranked.match.spectatorCount，不在这里合并。
        const roomSpectators = challengeInfo
          ? {
              count: Number(challengeInfo.spectatorCount || 0),
              limit: Number(challengeInfo.spectatorLimit || SPECTATOR_LIMIT),
            }
          : arena && arena.phase !== 'idle'
            ? {
                count: Number(arena.spectatorCount || 0),
                limit: Number(arena.spectatorLimit || SPECTATOR_LIMIT),
              }
            : { count: 0, limit: null };
        return {
          serverKey: row.server_key,
          name: row.display_name || row.live_name,
          displayName: row.display_name || null,
          liveName: row.live_name || null,
          mode: row.mode || '混战',
          isMatch: Boolean(Number(row.is_match)),
          isChallenge: Boolean(Number(row.is_challenge)),
          ip: row.ip,
          port: Number(row.port),
          online: Boolean(Number(row.online)),
          players: Number(row.players),
          maxPlayers: Number(row.max_players),
          ping: Number(row.ping_ms),
          map: row.map || null,
          updatedAt: row.updated_at,
          ranked,
          challenge: challengeInfo,
          arena,
          // 房间锁只来自真实排位（ranked 字段已过滤 match_type='queue'）与约战；
          // 擂台锁用独立字段 arenaLocked，不再冒充「排位 1v1 进行中」。
          locked: Boolean(ranked || challenge),
          lockType: ranked ? 'ranked' : challenge ? 'challenge' : null,
          canJoin: !ranked && !challenge,
          arenaLocked,
          spectatorCount: roomSpectators.count,
          spectatorLimit: roomSpectators.limit,
          // 精确镜像 tokenService 的 spectate 放行条件：
          // challenge.active / 擂台有真实观战席位（或本人在席）/ playing（A2S 已有 2 人）。
          // 观战席满时仍返回 true，由客户端 spectateSeatsFull 禁用按钮；真正拒绝在 tokenService 返回 409 ARENA_SPECTATE_FULL。
          canSpectate: Boolean(
            challenge ||
              arenaBusyForUser ||
              (Number(row.is_match) && Number(row.players) >= 2)
          ),
        };
      });

    res.json({ ok: true, data: { servers } });
    serversCache.set(req.user.id, servers);
  } catch (err) {
    next(err);
  }
});

/**
 * 按 IP:端口 现场查询一台服务器（不进数据库、不改列表）。
 * 用途：玩家在启动器里输入地址，立刻看到这台服活没活、在跑什么图；
 * 如果这台服已经在 servers 表里登记过，就顺带告诉前端能不能带平台身份加入。
 */
router.get('/servers/lookup', requireAuth, async (req, res, next) => {
  try {
    const address = String(req.query.address || '').trim();
    const matched = /^([0-9A-Za-z.-]{3,64}):(\d{2,5})$/.exec(address);
    if (!matched) throw badRequest('地址格式应为 IP:端口，例如 114.132.84.150:27016');

    const host = matched[1];
    const port = Number(matched[2]);
    if (port < 1 || port > 65535) throw badRequest('端口不合法');

    const registered = await one(
      'SELECT server_key, name FROM servers WHERE ip = ? AND port = ? AND enabled = 1 LIMIT 1',
      [host, port]
    );

    const result = {
      address: `${host}:${port}`,
      ip: host,
      port,
      registered: Boolean(registered),
      serverKey: registered ? registered.server_key : null,
      registryName: registered ? registered.name : null,
      online: false,
      name: null,
      map: null,
      players: 0,
      maxPlayers: 0,
      ping: -1,
    };

    const query = new Query(host, port);
    const startedAt = Date.now();
    try {
      query.connect();
      const info = await withTimeout(query.serverInfo(), QUERY_TIMEOUT_MS);
      result.online = true;
      result.name = info.name || null;
      result.map = info.map || null;
      result.players = Number(info.players) || 0;
      result.maxPlayers = Number(info.max_players) || 0;
      result.ping = Date.now() - startedAt;
    } catch (err) {
      result.error = err.message;
    } finally {
      try {
        query.close();
      } catch {
        /* ignore */
      }
    }

    res.json({ ok: true, data: { server: result } });
  } catch (err) {
    next(err);
  }
});

/** 单个房间详情：实时 A2S 查询 + 玩家列表（展开行用） */
router.get('/servers/detail', requireAuth, async (req, res, next) => {
  try {
    const serverKey = String(req.query.serverKey || '').trim();
    const address = String(req.query.address || '').trim();

    let host;
    let port;
    let registered = null;

    if (serverKey) {
      registered = await one(
        'SELECT server_key, name, ip, port FROM servers WHERE server_key = ? AND enabled = 1 LIMIT 1',
        [serverKey]
      );
      if (!registered) throw notFound('服务器不存在');
      host = registered.ip;
      port = Number(registered.port);
    } else if (address) {
      const matched = /^([0-9A-Za-z.-]{3,64}):(\d{2,5})$/.exec(address);
      if (!matched) throw badRequest('地址格式应为 IP:端口');
      host = matched[1];
      port = Number(matched[2]);
      registered = await one(
        'SELECT server_key, name FROM servers WHERE ip = ? AND port = ? AND enabled = 1 LIMIT 1',
        [host, port]
      );
    } else {
      throw badRequest('需要 serverKey 或 address');
    }

    const result = {
      serverKey: registered ? registered.server_key : null,
      address: `${host}:${port}`,
      registered: Boolean(registered),
      online: false,
      name: registered ? registered.name : null,
      map: null,
      players: 0,
      maxPlayers: 0,
      ping: -1,
      playerList: [],
      note: 'A2S 只提供玩家名、分数与在线时长；击杀/死亡需要 AMXX 统计插件上报',
    };

    const query = new Query(host, port);
    const startedAt = Date.now();
    try {
      query.connect();
      const info = await withTimeout(query.serverInfo(), QUERY_TIMEOUT_MS);
      result.online = true;
      result.liveName = info.name || null;
      if (!result.name) result.name = info.name || result.name;
      result.map = info.map || null;
      result.players = Number(info.players) || 0;
      result.maxPlayers = Number(info.max_players) || 0;
      result.ping = Date.now() - startedAt;

      try {
        const list = await withTimeout(query.players(), 2500);
        result.playerList = (list || []).slice(0, 64).map((player) => ({
          name: String(player.name || '').slice(0, 32),
          score: Number(player.score) || 0,
          durationSec: Number(player.time) || 0,
        }));
      } catch (err) {
        result.playersError = err.message;
      }
    } catch (err) {
      result.error = err.message;
    } finally {
      try {
        query.close();
      } catch {
        /* ignore */
      }
    }

    res.json({ ok: true, data: result });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------
// 社区服接入（BYOS）：认领 → A2S 验证 → 开放配置 → 管理撤销
// ---------------------------------------------------------------------

function hashClaimCode(code) {
  return crypto.createHash('sha256').update(code).digest('hex');
}

function a2sOnline(host, port) {
  return new Promise((resolve) => {
    const query = new Query(host, port);
    try {
      query.connect();
      withTimeout(query.serverInfo(), QUERY_TIMEOUT_MS)
        .then(() => resolve(true))
        .catch(() => resolve(false))
        .finally(() => {
          try {
            query.close();
          } catch {
            /* ignore */
          }
        });
    } catch {
      resolve(false);
    }
  });
}

function publicByosServer(row) {
  return {
    serverKey: row.server_key,
    name: row.name,
    ip: row.ip,
    port: Number(row.port),
    hostType: row.host_type,
    claimStatus: row.claim_status,
    allowChallenge: Boolean(Number(row.allow_challenge)),
    allowRanked: Boolean(Number(row.allow_ranked)),
    maxConcurrentRooms: Number(row.max_concurrent_rooms),
    openSchedule: row.open_schedule || null,
    verifiedAt: row.verified_at,
    lastSeenAt: row.last_seen_at,
    online: Boolean(Number(row.online)),
    players: Number(row.players),
    maxPlayers: Number(row.max_players),
    map: row.map || null,
    updatedAt: row.updated_at,
  };
}

/** 服主认领一台社区服：登记（或复用同地址未认领行）+ 生成一次性 6 位认领码 */
router.post('/servers/claim', requireAuth, async (req, res, next) => {
  try {
    const ip = String(req.body.ip || '').trim();
    const port = Number(req.body.port);
    const name = String(req.body.name || '').trim();
    const rawMax = req.body.maxPlayers;
    const maxPlayers = rawMax === undefined || rawMax === null || rawMax === '' ? null : Number(rawMax);

    if (!net.isIP(ip)) throw badRequest('IP 不合法');
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw badRequest('端口不合法');
    if (!name || name.length > 64) throw badRequest('名称需 1–64 字符');
    if (maxPlayers !== null && (!Number.isInteger(maxPlayers) || maxPlayers < 1 || maxPlayers > 64)) {
      throw badRequest('最大人数需 1–64');
    }

    const existing = await one('SELECT * FROM servers WHERE ip = ? AND port = ? LIMIT 1', [ip, port]);

    let serverKey;
    if (existing) {
      if (
        existing.claim_status === 'verified' ||
        (existing.owner_id && Number(existing.owner_id) !== Number(req.user.id))
      ) {
        throw conflict('该服务器已被其他玩家认领');
      }
      serverKey = existing.server_key;
    } else {
      for (let i = 0; i < 5 && !serverKey; i++) {
        const candidate = `byo-${crypto.randomBytes(4).toString('hex')}`;
        const clash = await one('SELECT id FROM servers WHERE server_key = ? LIMIT 1', [candidate]);
        if (!clash) serverKey = candidate;
      }
      if (!serverKey) throw badRequest('服务器标识生成失败，请重试');
      await q(
        `INSERT INTO servers (server_key, name, ip, port, mode, sort, enabled)
         VALUES (?, ?, ?, ?, '社区服', 1000, 1)`,
        [serverKey, name, ip, port]
      );
    }

    const code = crypto.randomInt(100000, 1000000).toString();
    await q(
      `UPDATE servers
          SET owner_id = ?, host_type = 'community', claim_status = 'pending',
              claim_token_hash = ?, allow_challenge = 0, allow_ranked = 0,
              max_concurrent_rooms = 1, name = ?
        WHERE server_key = ?`,
      [req.user.id, hashClaimCode(code), name, serverKey]
    );

    res.status(201).json({ ok: true, data: { serverKey, code } });
  } catch (err) {
    next(err);
  }
});

/** 服主验证认领：认领码正确 + A2S 在线 → 转 verified */
router.post('/servers/claim/verify', requireAuth, async (req, res, next) => {
  try {
    const serverKey = String(req.body.serverKey || '').trim();
    const code = String(req.body.code || '').trim();
    const row = await one('SELECT * FROM servers WHERE server_key = ? LIMIT 1', [serverKey]);
    if (!row) throw notFound('服务器不存在');
    if (!row.owner_id || Number(row.owner_id) !== Number(req.user.id)) throw forbidden('只有认领人可以验证');
    if (row.claim_status === 'verified') throw conflict('已经验证通过');
    if (row.claim_status === 'revoked') throw conflict('该认领已被撤销');
    if (!/^\d{6}$/.test(code)) throw badRequest('认领码是 6 位数字');
    if (hashClaimCode(code) !== row.claim_token_hash) throw badRequest('认领码不正确');

    const online = await a2sOnline(row.ip, Number(row.port));
    if (!online) {
      return res.json({ ok: true, data: { verified: false, reason: 'offline' } });
    }

    await q(
      `UPDATE servers
          SET claim_status = 'verified', claim_token_hash = NULL, verified_at = NOW(), last_seen_at = NOW()
        WHERE server_key = ?`,
      [serverKey]
    );
    res.json({ ok: true, data: { verified: true } });
  } catch (err) {
    next(err);
  }
});

/** 本人认领过的服务器列表（含在线状态） */
router.get('/servers/mine', requireAuth, async (req, res, next) => {
  try {
    const rows = await q(
      `SELECT s.server_key, s.name, s.ip, s.port, s.host_type, s.claim_status, s.allow_challenge,
              s.allow_ranked, s.max_concurrent_rooms, s.open_schedule, s.verified_at, s.last_seen_at,
              COALESCE(st.online, 0) AS online, COALESCE(st.players, 0) AS players,
              COALESCE(st.max_players, 0) AS max_players, st.map, st.updated_at
         FROM servers s
         LEFT JOIN server_status st ON st.server_id = s.id
        WHERE s.owner_id = ?
        ORDER BY s.id DESC`,
      [req.user.id]
    );
    res.json({ ok: true, data: { servers: rows.map(publicByosServer) } });
  } catch (err) {
    next(err);
  }
});

/** 服主更新开放配置：是否承办约战、并发房数、开放时段 */
router.post('/servers/mine/:key/settings', requireAuth, async (req, res, next) => {
  try {
    const serverKey = String(req.params.key || '');
    const row = await one('SELECT * FROM servers WHERE server_key = ? LIMIT 1', [serverKey]);
    if (!row) throw notFound('服务器不存在');
    if (!row.owner_id || Number(row.owner_id) !== Number(req.user.id)) throw forbidden('只有认领人可以修改');

    const allowChallenge = Boolean(req.body.allowChallenge);
    const allowRanked = Boolean(req.body.allowRanked);
    const maxConcurrentRooms = Number(req.body.maxConcurrentRooms);
    const openSchedule = String(req.body.openSchedule || '').trim().slice(0, 128);
    if (!Number.isInteger(maxConcurrentRooms) || maxConcurrentRooms < 1 || maxConcurrentRooms > 8) {
      throw badRequest('并发房数需 1–8');
    }

    await q(
      `UPDATE servers
          SET allow_challenge = ?, allow_ranked = ?, max_concurrent_rooms = ?, open_schedule = ?
        WHERE server_key = ?`,
      [allowChallenge ? 1 : 0, allowRanked ? 1 : 0, maxConcurrentRooms, openSchedule, serverKey]
    );
    const updated = await one('SELECT * FROM servers WHERE server_key = ? LIMIT 1', [serverKey]);
    res.json({ ok: true, data: { server: publicByosServer(updated) } });
  } catch (err) {
    next(err);
  }
});

/** 运营代验：房主拿不到认领码时的兜底，A2S 在线才通过 */
router.post('/servers/claim/:key/ops-verify', requireAuth, requireCapability('servers.manage'), async (req, res, next) => {
  try {
    const serverKey = String(req.params.key || '');
    const row = await one(
      'SELECT id, server_key, ip, port, claim_status FROM servers WHERE server_key = ? LIMIT 1',
      [serverKey]
    );
    if (!row) throw notFound('服务器不存在');
    if (row.claim_status === 'verified') throw conflict('已经验证通过');
    if (!(await a2sOnline(row.ip, row.port))) throw badRequest('服务器当前离线，无法核验');
    await q(
      `UPDATE servers SET claim_status = 'verified', claim_token_hash = NULL,
              verified_at = NOW(), last_seen_at = NOW()
        WHERE id = ?`,
      [row.id]
    );
    res.json({ ok: true, data: { serverKey, verified: true } });
  } catch (err) {
    next(err);
  }
});

/** 运营/管理员撤销认领 */
router.post('/servers/claim/:key/revoke', requireAuth, requireCapability('servers.manage'), async (req, res, next) => {
  try {
    const serverKey = String(req.params.key || '');
    const row = await one('SELECT * FROM servers WHERE server_key = ? LIMIT 1', [serverKey]);
    if (!row) throw notFound('服务器不存在');
    await q(
      `UPDATE servers SET claim_status = 'revoked', claim_token_hash = NULL, owner_id = NULL WHERE server_key = ?`,
      [serverKey]
    );
    res.json({ ok: true, data: { revoked: true } });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
