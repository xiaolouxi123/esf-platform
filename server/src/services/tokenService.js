'use strict';

/**
 * 连服 Token 的签发逻辑。
 *
 * 设计要点：
 *  - 32 位 hex（16 字节随机），AMXX 侧只需做正则校验就能防注入
 *  - 绑定 server_key：A 服签的 token 拿到 B 服用不了
 *  - 120 秒有效期 + 单次消费（used_at）
 *  - 约战期间普通玩家签不到 token；参赛者签 join，观战者签 spectate
 *  - 10 秒内重复点击复用同一条未过期 token，避免玩家手抖刷出一串
 */

const crypto = require('crypto');
const { q, one } = require('../db');
const env = require('../env');
const { notFound, badRequest, ApiError } = require('../lib/errors');
const { canEnterServer } = require('./ranked');
const { challengeAccess, joinSpectate } = require('./challenges');
const { ensureTicket, maybeCreateArenaMatch, getArenaState } = require('./arena');

async function requireServer(serverKey) {
  const server = await one(
    'SELECT id, server_key, name, ip, port, enabled, mode, is_match FROM servers WHERE server_key = ? LIMIT 1',
    [serverKey]
  );
  if (!server) throw notFound('服务器不存在');
  if (!Number(server.enabled)) throw badRequest('该服务器已停用');
  return server;
}

async function issueLaunchToken(userId, serverKey, options = {}) {
  const server = await requireServer(serverKey);
  let purpose = options.purpose === 'spectate' ? 'spectate' : 'join';
  const challenge = await challengeAccess(userId, serverKey);
  const arena = Number(server.is_match) ? await getArenaState(userId, serverKey) : null;
  const arenaBusy = Boolean(arena && arena.phase !== 'idle');
  const rankedAccess = Number(server.is_match)
    ? await canEnterServer(userId, serverKey)
    : { allowed: true, matchId: null };
  const rankedBusy = Boolean(rankedAccess.matchId);
  const rankedAllowed = Boolean(rankedAccess.allowed);

  // 比赛服上已经有人在对打（平台没有比赛记录时也算）：后来的人只能排队或观战
  const live = await one(
    'SELECT COALESCE(players, 0) AS players FROM server_status WHERE server_id = ? LIMIT 1',
    [server.id]
  );
  const playing = Number(server.is_match) && Number(live?.players || 0) >= 2;
  const inPlayWithoutRecord = playing && !challenge.active && !arenaBusy && !rankedBusy;
  if (inPlayWithoutRecord && purpose !== 'spectate') {
    throw new ApiError(409, 'ARENA_IN_PROGRESS', '该房间比赛进行中，请排队等下一场，或选择观战');
  }

  if (purpose === 'spectate') {
    if (challenge.active) {
      if (challenge.participant) throw badRequest('参赛玩家不能以观战身份进入');
      // 统一走 joinSpectate：它用 FOR UPDATE 校验 4 人上限。
      await joinSpectate(userId, challenge.room.id);
    } else if (arenaBusy) {
      if (arena.participant) throw badRequest('参赛玩家不能以观战身份进入');
      if (arena.spectating) {
        // 自己已经占着观战席：重新签票时 ensureTicket 会在事务内先关闭旧票再计数
      } else if (arena.joinMode === 'spectate') {
        // 有观战席位；ensureTicket 仍会在事务内复核 4 人上限
      } else if (arena.joinMode === 'queue') {
        throw new ApiError(409, 'ARENA_SPECTATE_FULL', '观战席已满（最多 4 人），等这一场结束再来');
      } else {
        throw new ApiError(409, 'ARENA_LOCKED', '观战席与排队都已满，等这一场结束再来');
      }
    } else if (playing) {
      // 比赛服已开局但没有平台比赛记录：允许以原生观战进入，不占参赛席位
    } else {
      throw badRequest('公开服与新手房不支持观战，请在比赛服观战');
    }
  } else if (challenge.active) {
    if (!challenge.participant) {
      throw new ApiError(409, 'CHALLENGE_LOCKED', '该服务器正在进行约战，只有参赛玩家或观战者可以进入');
    }
  } else if (arenaBusy) {
    // 擂台分支只认真实参赛者（ranked_match_players 或参赛票），
    // 观战/排队票不会被当作 participant。
    if (arena.participant) {
      // 本场参赛者：签 join 票进服
    } else if (arena.joinMode === 'spectate') {
      // 观战席有空位：沿用既有语义，把非参赛者的加入意图转为观战
      purpose = 'spectate';
    } else if (arena.joinMode === 'queue') {
      // 观战席已满：拒绝签发 join token（否则进服后会被插件当作路人踢出）
      throw new ApiError(409, 'ARENA_LOCKED', '观战席已满，等这一场结束再来');
    } else {
      throw new ApiError(409, 'ARENA_LOCKED', '观战席与排队都已满，等这一场结束再来');
    }
  } else if (rankedBusy && !rankedAllowed) {
    // 只有存在有效排位局（match_type='queue'、未过期、确有参赛者）且当前用户不在名单里才返回
    throw new ApiError(400, 'RANKED_LOCKED', '该服务器正在进行排位赛，只有本场参赛玩家可以进入');
  } else if (!rankedAllowed) {
    throw new ApiError(400, 'RANKED_LOCKED', '该服务器正在进行排位赛，只有本场参赛玩家可以进入');
  }

  if (server.mode === '新手') {
    const user = await one('SELECT combat_level FROM users WHERE id = ? LIMIT 1', [userId]);
    if (Number(user?.combat_level || 0) > 0) {
      throw badRequest('你已有格斗等级，不能进入新手房');
    }
  }

  const reusable = await one(
    `SELECT token, expires_at FROM launch_tokens
      WHERE user_id = ? AND server_key = ? AND used_at IS NULL AND purpose = ?
        AND expires_at > (NOW() + INTERVAL 30 SECOND)
      ORDER BY id DESC LIMIT 1`,
    [userId, serverKey, purpose]
  );

  if (reusable) {
    if (Number(server.is_match)) {
      await ensureTicket(userId, serverKey, reusable.token, purpose, options.ip || null);
      await maybeCreateArenaMatch(serverKey);
    }
    // address 是**票绑定的权威地址**：客户端必须连这里，不能用前端传来的 ip/port
    return {
      token: reusable.token,
      expiresAt: reusable.expires_at,
      serverKey,
      reused: true,
      purpose,
      address: `${server.ip}:${server.port}`,
    };
  }

  const token = crypto.randomBytes(16).toString('hex');
  await q(
    'INSERT INTO launch_tokens (token, user_id, server_key, purpose, expires_at) VALUES (?, ?, ?, ?, (NOW() + INTERVAL ? SECOND))',
    [token, userId, serverKey, purpose, env.launchTokenTtlSeconds]
  );

  const created = await one('SELECT expires_at FROM launch_tokens WHERE token = ? LIMIT 1', [token]);

  if (Number(server.is_match)) {
    await ensureTicket(userId, serverKey, token, purpose, options.ip || null);
    await maybeCreateArenaMatch(serverKey);
  }

  // 顺手清理一天前的记录，表不会无限膨胀
  await q('DELETE FROM launch_tokens WHERE created_at < (NOW() - INTERVAL 1 DAY)').catch(() => {});

  return {
    token,
    expiresAt: created.expires_at,
    serverKey,
    reused: false,
    purpose,
    address: `${server.ip}:${server.port}`,
  };
}

module.exports = { issueLaunchToken, requireServer };
